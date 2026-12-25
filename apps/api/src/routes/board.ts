import { randomUUID } from "node:crypto";
import { recordAuditEvent } from "@stepfield/auth/hooks";
import { getConnector } from "@stepfield/connectors";
import {
  BlueprintPresetSchema,
  CORE_DEPLOY_PROVIDERS,
  CreateDraftServiceSchema,
  CreateServiceEdgeSchema,
  SaveBoardLayoutSchema,
  UpsertServiceEnvVarSchema,
  type ProviderId,
} from "@stepfield/contracts";
import { buildVaultAad, decryptSecret, encryptSecret } from "@stepfield/crypto";
import {
  deployments,
  projects,
  providerConnections,
  serviceEdges,
  serviceEnvVars,
  services,
  stackDeployRuns,
  stackDeploySteps,
} from "@stepfield/db/schema";
import { and, asc, desc, eq, inArray, or } from "@stepfield/db/operators";
import { Hono } from "hono";
import type { ApiEnvVariables, ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import {
  buildDeployPlan,
  hasDeployProfileScopes,
  runStackDeploy,
} from "../jobs/stack-deployer";
import { requireOrgAuth } from "../middleware/auth";

function inferAttachedLabel(svc: typeof services.$inferSelect): string | null {
  const cfg = (svc.config ?? {}) as Record<string, unknown>;
  const meta = (svc.metadata ?? {}) as Record<string, unknown>;
  if (typeof cfg.attachedLabel === "string" && cfg.attachedLabel.trim()) {
    return cfg.attachedLabel.trim();
  }
  if (typeof cfg.customDomain === "string" && cfg.customDomain.trim()) {
    return cfg.customDomain.trim();
  }
  if (svc.kind === "database") {
    const branch = typeof meta.branch === "string" ? meta.branch : "main";
    return `${svc.provider}-pg · ${branch}`;
  }
  if (svc.kind === "cache") {
    return `${svc.provider}-redis${svc.region ? ` · ${svc.region}` : ""}`;
  }
  if (svc.kind === "repo") {
    const branch = typeof meta.defaultBranch === "string" ? meta.defaultBranch : "main";
    return `branch · ${branch}`;
  }
  if (svc.url) {
    try {
      return new URL(svc.url).host;
    } catch {
      return svc.url;
    }
  }
  if (typeof cfg.rootDirectory === "string" && cfg.rootDirectory.trim()) {
    return `dir · ${cfg.rootDirectory.trim()}`;
  }
  return svc.region ?? null;
}

async function resolveProject(
  api: ApiServices,
  organizationId: string,
  idOrSlug: string,
) {
  const [proj] = await api.db
    .select()
    .from(projects)
    .where(
      and(
        eq(projects.organizationId, organizationId),
        or(eq(projects.id, idOrSlug), eq(projects.slug, idOrSlug)),
      ),
    )
    .limit(1);
  return proj ?? null;
}

export function createBoardRouter(api: ApiServices) {
  const router = new Hono<{ Variables: ApiEnvVariables }>();

  router.get("/:projectId/board", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");
    const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
    if (!proj) {
      return c.json(
        { error: { code: "not_found", message: "Project not found.", requestId } },
        404,
      );
    }

    const [svcRows, edgeRows, envRows, depRows, connRows, recentRuns] = await Promise.all([
      api.db
        .select()
        .from(services)
        .where(
          and(eq(services.organizationId, actor.organizationId), eq(services.projectId, proj.id)),
        )
        .orderBy(asc(services.createdAt)),
      api.db
        .select()
        .from(serviceEdges)
        .where(
          and(
            eq(serviceEdges.organizationId, actor.organizationId),
            eq(serviceEdges.projectId, proj.id),
          ),
        ),
      api.db
        .select({ serviceId: serviceEnvVars.serviceId })
        .from(serviceEnvVars)
        .where(
          and(
            eq(serviceEnvVars.organizationId, actor.organizationId),
            eq(serviceEnvVars.projectId, proj.id),
          ),
        ),
      api.db
        .select()
        .from(deployments)
        .where(
          and(
            eq(deployments.organizationId, actor.organizationId),
            eq(deployments.projectId, proj.id),
          ),
        )
        .orderBy(desc(deployments.startedAt))
        .limit(100),
      api.db
        .select()
        .from(providerConnections)
        .where(
          and(
            eq(providerConnections.organizationId, actor.organizationId),
            eq(providerConnections.status, "active"),
          ),
        )
        .orderBy(desc(providerConnections.updatedAt)),
      api.db
        .select()
        .from(stackDeployRuns)
        .where(
          and(
            eq(stackDeployRuns.organizationId, actor.organizationId),
            eq(stackDeployRuns.projectId, proj.id),
          ),
        )
        .orderBy(desc(stackDeployRuns.startedAt))
        .limit(1),
    ]);

    const envCountBySvc = new Map<string, number>();
    for (const row of envRows) {
      envCountBySvc.set(row.serviceId, (envCountBySvc.get(row.serviceId) ?? 0) + 1);
    }

    const latestDepBySvc = new Map<
      string,
      { sha: string | null; status: string; startedAt: string }
    >();
    for (const d of depRows) {
      if (d.serviceId && !latestDepBySvc.has(d.serviceId)) {
        latestDepBySvc.set(d.serviceId, {
          sha: d.commitSha ? d.commitSha.slice(0, 7) : null,
          status: d.status,
          startedAt: d.startedAt.toISOString(),
        });
      }
    }

    const connByProvider = new Map<string, typeof providerConnections.$inferSelect>();
    for (const conn of connRows) {
      if (!connByProvider.has(conn.provider)) connByProvider.set(conn.provider, conn);
    }

    // Build implicit deploys edges from repo node to hosting services if no explicit edge exists
    const explicitPairs = new Set(edgeRows.map((e) => `${e.sourceServiceId}->${e.targetServiceId}`));
    const edges = edgeRows.map((e) => {
      const mappings = Array.isArray(e.envMappings) ? e.envMappings : [];
      return {
        id: e.id,
        source: e.sourceServiceId,
        target: e.targetServiceId,
        edgeKind: e.edgeKind as "deploys" | "env_wire" | "dns_route" | "observes",
        label:
          mappings.length > 0
            ? mappings.map((m) => m.targetKey).join(", ")
            : e.edgeKind === "deploys"
              ? "deploys"
              : e.edgeKind === "dns_route"
                ? "routes"
                : undefined,
        envMappings: mappings,
      };
    });

    const repoNode = svcRows.find((s) => s.kind === "repo");
    if (repoNode) {
      for (const s of svcRows) {
        if (
          (s.kind === "frontend" || s.kind === "api" || s.kind === "worker") &&
          !explicitPairs.has(`${repoNode.id}->${s.id}`)
        ) {
          edges.push({
            id: `implicit-${repoNode.id}->${s.id}`,
            source: repoNode.id,
            target: s.id,
            edgeKind: "deploys",
            label: "deploys",
            envMappings: [],
          });
        }
      }
    }

    const capabilities = CORE_DEPLOY_PROVIDERS.map((prov) => {
      const conn = connByProvider.get(prov);
      const connector = getConnector(prov);
      return {
        provider: prov,
        connected: Boolean(conn),
        connectionId: conn?.id ?? null,
        displayName: conn?.displayName ?? null,
        hasDeployProfile: conn ? hasDeployProfileScopes(conn.scopes) : false,
        canProvision: Boolean(connector.capabilities?.canProvision),
        canDeploy: Boolean(connector.capabilities?.canDeploy),
        canSyncEnv: Boolean(connector.capabilities?.canSyncEnv),
      };
    });

    let activeRun = null;
    const latestRun = recentRuns[0];
    if (latestRun) {
      const steps = await api.db
        .select()
        .from(stackDeploySteps)
        .where(eq(stackDeploySteps.runId, latestRun.id))
        .orderBy(asc(stackDeploySteps.stage), asc(stackDeploySteps.stepOrder));
      const svcNameById = new Map(svcRows.map((s) => [s.id, s.name]));
      activeRun = {
        id: latestRun.id,
        organizationId: latestRun.organizationId,
        projectId: latestRun.projectId,
        triggeredByUserId: latestRun.triggeredByUserId,
        triggerSource: latestRun.triggerSource as "console_human" | "mcp_approved",
        status: latestRun.status as "queued" | "running" | "succeeded" | "partial" | "failed",
        errorMessage: latestRun.errorMessage,
        startedAt: latestRun.startedAt.toISOString(),
        finishedAt: latestRun.finishedAt ? latestRun.finishedAt.toISOString() : null,
        steps: steps.map((st) => ({
          id: st.id,
          runId: st.runId,
          serviceId: st.serviceId,
          serviceName: svcNameById.get(st.serviceId) ?? st.serviceId,
          provider: st.provider as ProviderId,
          stage: st.stage,
          stepOrder: st.stepOrder,
          action: st.action as "provision" | "sync_env" | "deploy" | "dns_record",
          status: st.status as "pending" | "running" | "succeeded" | "failed" | "skipped",
          summary: st.summary,
          externalResourceId: st.externalResourceId,
          externalDeploymentId: st.externalDeploymentId,
          startedAt: st.startedAt ? st.startedAt.toISOString() : null,
          finishedAt: st.finishedAt ? st.finishedAt.toISOString() : null,
        })),
      };
    }

    const pendingDeployCount = svcRows.filter(
      (s) => s.provisionState === "draft" || s.provisionState === "failed",
    ).length;

    return c.json({
      projectId: proj.id,
      nodes: svcRows.map((s) => {
        const dep = latestDepBySvc.get(s.id);
        const conn = connByProvider.get(s.provider);
        return {
          id: s.id,
          label: s.name,
          provider: s.provider as ProviderId,
          kind: s.kind,
          status: s.status,
          provisionState: s.provisionState,
          managedByStepfield: s.managedByStepfield,
          url: s.url,
          region: s.region,
          latestCommitSha: dep?.sha ?? null,
          latestDeploymentStatus: dep?.status ?? null,
          latestDeploymentAt: dep?.startedAt ?? null,
          positionX: s.positionX,
          positionY: s.positionY,
          attachedLabel: inferAttachedLabel(s),
          envVarCount: envCountBySvc.get(s.id) ?? 0,
          config: s.config ?? {},
          accountLabel: conn?.displayName ?? null,
        };
      }),
      edges,
      activeRun,
      capabilities,
      pendingDeployCount,
      generatedAt: new Date().toISOString(),
    });
  });

  router.patch(
    "/:projectId/board/layout",
    requireOrgAuth(api, { project: ["update"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) {
        return c.json(
          { error: { code: "not_found", message: "Project not found.", requestId } },
          404,
        );
      }
      const body = await c.req.json().catch(() => null);
      const parsed = SaveBoardLayoutSchema.safeParse(body);
      if (!parsed.success) {
        return c.json(
          { error: { code: "validation_error", message: "Invalid layout payload.", requestId } },
          400,
        );
      }

      await Promise.all(
        parsed.data.positions.map((p) =>
          api.db
            .update(services)
            .set({ positionX: p.x, positionY: p.y, updatedAt: new Date() })
            .where(
              and(
                eq(services.id, p.serviceId),
                eq(services.organizationId, actor.organizationId),
                eq(services.projectId, proj.id),
              ),
            ),
        ),
      );

      return c.json({ ok: true });
    },
  );

  router.post(
    "/:projectId/board/services",
    requireOrgAuth(api, { project: ["update"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) {
        return c.json(
          { error: { code: "not_found", message: "Project not found.", requestId } },
          404,
        );
      }

      const body = await c.req.json().catch(() => null);
      const parsed = CreateDraftServiceSchema.safeParse(body);
      if (!parsed.success) {
        return c.json(
          {
            error: {
              code: "validation_error",
              message: parsed.error.issues[0]?.message ?? "Invalid service payload.",
              requestId,
            },
          },
          400,
        );
      }

      const [conn] = await api.db
        .select({ id: providerConnections.id })
        .from(providerConnections)
        .where(
          and(
            eq(providerConnections.organizationId, actor.organizationId),
            eq(providerConnections.provider, parsed.data.provider),
            eq(providerConnections.status, "active"),
          ),
        )
        .limit(1);

      const id = randomUUID();
      const [created] = await api.db
        .insert(services)
        .values({
          id,
          organizationId: actor.organizationId,
          projectId: proj.id,
          providerConnectionId: conn?.id ?? null,
          provider: parsed.data.provider,
          externalId: `draft:${id}`,
          name: parsed.data.name,
          kind: parsed.data.kind,
          region: parsed.data.region ?? null,
          status: "unknown",
          provisionState: "draft",
          managedByStepfield: true,
          positionX: parsed.data.positionX ?? null,
          positionY: parsed.data.positionY ?? null,
          config: parsed.data.config ?? {},
          metadata: { repo: proj.repoFullName ?? null },
        })
        .returning();

      if (!created) {
        return c.json(
          { error: { code: "insert_failed", message: "Could not add service node.", requestId } },
          500,
        );
      }

      // Wire requested upstream edges automatically
      for (const sourceId of parsed.data.wireFromServiceIds) {
        await api.db
          .insert(serviceEdges)
          .values({
            id: randomUUID(),
            organizationId: actor.organizationId,
            projectId: proj.id,
            sourceServiceId: sourceId,
            targetServiceId: created.id,
            edgeKind: created.kind === "dns" ? "dns_route" : "env_wire",
            envMappings: [],
          })
          .onConflictDoNothing();
      }

      api.events.publish(
        makeStreamEvent(actor.organizationId, "topology.updated", { projectId: proj.id }),
      );

      let deployResult: { ok: boolean; runId: string; summary: string } | null = null;
      if (parsed.data.deployImmediately) {
        deployResult = await runStackDeploy(api, {
          organizationId: actor.organizationId,
          projectId: proj.id,
          triggeredByUserId: actor.userId ?? null,
          triggerSource: "console_human",
          serviceIds: [created.id],
        });
      }

      return c.json(
        {
          service: {
            ...created,
            lastSeenAt: created.lastSeenAt.toISOString(),
            createdAt: created.createdAt.toISOString(),
            updatedAt: created.updatedAt.toISOString(),
          },
          deployResult,
        },
        201,
      );
    },
  );

  router.post(
    "/:projectId/board/blueprint",
    requireOrgAuth(api, { project: ["update"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) {
        return c.json(
          { error: { code: "not_found", message: "Project not found.", requestId } },
          404,
        );
      }

      const body = await c.req.json().catch(() => null);
      const parsed = BlueprintPresetSchema.safeParse(body);
      if (!parsed.success) {
        return c.json(
          { error: { code: "validation_error", message: "Invalid blueprint configuration.", requestId } },
          400,
        );
      }

      const slug = proj.slug;
      const createdIds: Record<string, string> = {};
      const addNode = async (spec: {
        key: string;
        provider: ProviderId;
        name: string;
        kind: string;
        x: number;
        y: number;
        config?: Record<string, unknown>;
      }) => {
        const id = randomUUID();
        await api.db.insert(services).values({
          id,
          organizationId: actor.organizationId,
          projectId: proj.id,
          provider: spec.provider,
          externalId: `draft:${id}`,
          name: spec.name,
          kind: spec.kind,
          status: "unknown",
          provisionState: "draft",
          managedByStepfield: true,
          positionX: spec.x,
          positionY: spec.y,
          config: spec.config ?? {},
          metadata: { repo: proj.repoFullName ?? null },
        });
        createdIds[spec.key] = id;
        return id;
      };

      const addEdge = async (
        sourceId: string,
        targetId: string,
        edgeKind: "env_wire" | "dns_route" = "env_wire",
      ) => {
        await api.db
          .insert(serviceEdges)
          .values({
            id: randomUUID(),
            organizationId: actor.organizationId,
            projectId: proj.id,
            sourceServiceId: sourceId,
            targetServiceId: targetId,
            edgeKind,
            envMappings: [],
          })
          .onConflictDoNothing();
      };

      const dbProvider = parsed.data.databaseProvider ?? "neon";
      const dbId = await addNode({
        key: "db",
        provider: dbProvider,
        name: `${slug}-postgres`,
        kind: "database",
        x: 700,
        y: 280,
      });

      let redisId: string | null = null;
      if (parsed.data.includeRedis || parsed.data.preset === "api_postgres_redis") {
        redisId = await addNode({
          key: "redis",
          provider: "upstash",
          name: `${slug}-redis`,
          kind: "cache",
          x: 700,
          y: 100,
        });
      }

      let apiId: string | null = null;
      if (parsed.data.preset !== "nextjs_postgres") {
        const backendProv = parsed.data.backendProvider ?? "render";
        apiId = await addNode({
          key: "api",
          provider: backendProv,
          name: `${slug}-api`,
          kind: "api",
          x: 380,
          y: 240,
        });
        await addEdge(dbId, apiId, "env_wire");
        if (redisId) await addEdge(redisId, apiId, "env_wire");
      }

      let webId: string | null = null;
      if (parsed.data.preset !== "api_postgres_redis") {
        webId = await addNode({
          key: "web",
          provider: parsed.data.frontendProvider ?? "vercel",
          name: `${slug}-web`,
          kind: "frontend",
          x: 380,
          y: 80,
          config: { framework: "nextjs" },
        });
        if (apiId) {
          await addEdge(apiId, webId, "env_wire");
        } else {
          await addEdge(dbId, webId, "env_wire");
          if (redisId) await addEdge(redisId, webId, "env_wire");
        }
      }

      if (parsed.data.includeDns && parsed.data.customDomain?.trim()) {
        const target = webId ?? apiId;
        const dnsId = await addNode({
          key: "dns",
          provider: "cloudflare_dns",
          name: parsed.data.customDomain.trim(),
          kind: "dns",
          x: 80,
          y: 80,
          config: {
            customDomain: parsed.data.customDomain.trim(),
            recordType: "CNAME",
            targetServiceId: target ?? undefined,
            proxied: true,
          },
        });
        if (target) await addEdge(target, dnsId, "dns_route");
      }

      api.events.publish(
        makeStreamEvent(actor.organizationId, "topology.updated", { projectId: proj.id }),
      );

      return c.json({ ok: true, createdIds }, 201);
    },
  );

  router.delete(
    "/:projectId/board/services/:serviceId",
    requireOrgAuth(api, { project: ["update"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) {
        return c.json(
          { error: { code: "not_found", message: "Project not found.", requestId } },
          404,
        );
      }
      const serviceId = c.req.param("serviceId");
      const [svc] = await api.db
        .select()
        .from(services)
        .where(
          and(
            eq(services.id, serviceId),
            eq(services.organizationId, actor.organizationId),
            eq(services.projectId, proj.id),
          ),
        )
        .limit(1);

      if (!svc) {
        return c.json(
          { error: { code: "not_found", message: "Service not found in project.", requestId } },
          404,
        );
      }

      if (svc.provisionState === "draft") {
        await api.db.delete(services).where(eq(services.id, svc.id));
      } else {
        await api.db
          .update(services)
          .set({ projectId: null, positionX: null, positionY: null, updatedAt: new Date() })
          .where(eq(services.id, svc.id));
        await api.db
          .delete(serviceEdges)
          .where(
            and(
              eq(serviceEdges.projectId, proj.id),
              or(
                eq(serviceEdges.sourceServiceId, svc.id),
                eq(serviceEdges.targetServiceId, svc.id),
              ),
            ),
          );
      }

      api.events.publish(
        makeStreamEvent(actor.organizationId, "topology.updated", { projectId: proj.id }),
      );

      return c.json({ ok: true, deleted: svc.provisionState === "draft" });
    },
  );

  router.post(
    "/:projectId/board/edges",
    requireOrgAuth(api, { project: ["update"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) {
        return c.json(
          { error: { code: "not_found", message: "Project not found.", requestId } },
          404,
        );
      }
      const body = await c.req.json().catch(() => null);
      const parsed = CreateServiceEdgeSchema.safeParse(body);
      if (!parsed.success) {
        return c.json(
          { error: { code: "validation_error", message: "Invalid edge payload.", requestId } },
          400,
        );
      }
      const id = randomUUID();
      await api.db
        .insert(serviceEdges)
        .values({
          id,
          organizationId: actor.organizationId,
          projectId: proj.id,
          sourceServiceId: parsed.data.sourceServiceId,
          targetServiceId: parsed.data.targetServiceId,
          edgeKind: parsed.data.edgeKind,
          envMappings: parsed.data.envMappings,
        })
        .onConflictDoUpdate({
          target: [
            serviceEdges.projectId,
            serviceEdges.sourceServiceId,
            serviceEdges.targetServiceId,
            serviceEdges.edgeKind,
          ],
          set: { envMappings: parsed.data.envMappings },
        });

      api.events.publish(
        makeStreamEvent(actor.organizationId, "topology.updated", { projectId: proj.id }),
      );

      return c.json({ ok: true, id }, 201);
    },
  );

  router.delete(
    "/:projectId/board/edges/:edgeId",
    requireOrgAuth(api, { project: ["update"] }),
    async (c) => {
      const actor = c.get("actor");
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) return c.json({ error: { code: "not_found", message: "Project not found." } }, 404);
      await api.db
        .delete(serviceEdges)
        .where(
          and(
            eq(serviceEdges.id, c.req.param("edgeId")),
            eq(serviceEdges.organizationId, actor.organizationId),
            eq(serviceEdges.projectId, proj.id),
          ),
        );
      api.events.publish(
        makeStreamEvent(actor.organizationId, "topology.updated", { projectId: proj.id }),
      );
      return c.json({ ok: true });
    },
  );

  router.get(
    "/:projectId/services/:serviceId/env",
    requireOrgAuth(api, { project: ["read"] }),
    async (c) => {
      const actor = c.get("actor");
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) return c.json({ error: { code: "not_found", message: "Project not found." } }, 404);
      const serviceId = c.req.param("serviceId");

      const [rows, projSvcs] = await Promise.all([
        api.db
          .select()
          .from(serviceEnvVars)
          .where(
            and(
              eq(serviceEnvVars.organizationId, actor.organizationId),
              eq(serviceEnvVars.projectId, proj.id),
              eq(serviceEnvVars.serviceId, serviceId),
            ),
          )
          .orderBy(asc(serviceEnvVars.key)),
        api.db
          .select({ id: services.id, name: services.name, provider: services.provider })
          .from(services)
          .where(
            and(eq(services.organizationId, actor.organizationId), eq(services.projectId, proj.id)),
          ),
      ]);
      const nameById = new Map(projSvcs.map((s) => [s.id, s.name]));

      return c.json({
        items: rows.map((r) => {
          let preview: string | null = null;
          if (r.sourceType === "service_output") {
            preview = `${nameById.get(r.sourceServiceId ?? "") ?? "upstream"}.${r.sourceOutputKey ?? "OUTPUT"}`;
          } else if (!r.isSecret && r.encryptedValue && r.wrappedDek && r.kmsKeyVersion && api.kekRing) {
            try {
              const svc = projSvcs.find((s) => s.id === serviceId);
              const aad = buildVaultAad({
                organizationId: actor.organizationId,
                provider: svc?.provider ?? "unknown",
                externalAccountId: serviceId,
              });
              preview = decryptSecret(
                {
                  encryptedPayload: r.encryptedValue,
                  wrappedDek: r.wrappedDek,
                  kmsKeyVersion: r.kmsKeyVersion,
                },
                aad,
                api.kekRing,
              );
            } catch {
              preview = "••••••••";
            }
          } else if (r.encryptedValue) {
            preview = "••••••••";
          }
          return {
            id: r.id,
            serviceId: r.serviceId,
            key: r.key,
            sourceType: r.sourceType as "literal" | "service_output",
            sourceServiceId: r.sourceServiceId,
            sourceServiceName: r.sourceServiceId ? (nameById.get(r.sourceServiceId) ?? null) : null,
            sourceOutputKey: r.sourceOutputKey,
            isSecret: r.isSecret,
            hasValue: Boolean(r.encryptedValue || r.sourceOutputKey),
            preview,
            lastSyncedAt: r.lastSyncedAt ? r.lastSyncedAt.toISOString() : null,
          };
        }),
      });
    },
  );

  router.put(
    "/:projectId/services/:serviceId/env",
    requireOrgAuth(api, { project: ["update"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) {
        return c.json(
          { error: { code: "not_found", message: "Project not found.", requestId } },
          404,
        );
      }
      const serviceId = c.req.param("serviceId");
      const [svc] = await api.db
        .select()
        .from(services)
        .where(
          and(
            eq(services.id, serviceId),
            eq(services.organizationId, actor.organizationId),
            eq(services.projectId, proj.id),
          ),
        )
        .limit(1);
      if (!svc) {
        return c.json(
          { error: { code: "not_found", message: "Service not found.", requestId } },
          404,
        );
      }

      const body = await c.req.json().catch(() => null);
      const parsed = UpsertServiceEnvVarSchema.safeParse(body);
      if (!parsed.success) {
        return c.json(
          {
            error: {
              code: "validation_error",
              message: parsed.error.issues[0]?.message ?? "Invalid env variable payload.",
              requestId,
            },
          },
          400,
        );
      }

      let encryptedValue: string | null = null;
      let wrappedDek: string | null = null;
      let kmsKeyVersion: number | null = null;

      if (parsed.data.sourceType === "literal") {
        if (!api.kekRing) {
          return c.json(
            {
              error: {
                code: "vault_unconfigured",
                message: "STEPFIELD_KEK_BASE64 must be configured to store encrypted env vars.",
                requestId,
              },
            },
            503,
          );
        }
        const aad = buildVaultAad({
          organizationId: actor.organizationId,
          provider: svc.provider,
          externalAccountId: svc.id,
        });
        const envEnc = encryptSecret(
          parsed.data.value ?? "",
          aad,
          api.kekRing,
          api.kekVersion,
        );
        encryptedValue = envEnc.encryptedPayload;
        wrappedDek = envEnc.wrappedDek;
        kmsKeyVersion = envEnc.kmsKeyVersion;
      }

      const id = randomUUID();
      await api.db
        .insert(serviceEnvVars)
        .values({
          id,
          organizationId: actor.organizationId,
          projectId: proj.id,
          serviceId: svc.id,
          key: parsed.data.key,
          sourceType: parsed.data.sourceType,
          sourceServiceId: parsed.data.sourceServiceId ?? null,
          sourceOutputKey: parsed.data.sourceOutputKey ?? null,
          encryptedValue,
          wrappedDek,
          kmsKeyVersion,
          isSecret: parsed.data.isSecret,
        })
        .onConflictDoUpdate({
          target: [serviceEnvVars.serviceId, serviceEnvVars.key],
          set: {
            sourceType: parsed.data.sourceType,
            sourceServiceId: parsed.data.sourceServiceId ?? null,
            sourceOutputKey: parsed.data.sourceOutputKey ?? null,
            encryptedValue,
            wrappedDek,
            kmsKeyVersion,
            isSecret: parsed.data.isSecret,
            updatedAt: new Date(),
          },
        });

      await recordAuditEvent(api.db, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        action: "service.env.updated",
        resourceType: "service",
        resourceId: svc.id,
        requestId,
        metadata: { key: parsed.data.key, sourceType: parsed.data.sourceType },
      });

      return c.json({ ok: true, key: parsed.data.key });
    },
  );

  router.delete(
    "/:projectId/services/:serviceId/env/:key",
    requireOrgAuth(api, { project: ["update"] }),
    async (c) => {
      const actor = c.get("actor");
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) return c.json({ error: { code: "not_found", message: "Project not found." } }, 404);
      await api.db
        .delete(serviceEnvVars)
        .where(
          and(
            eq(serviceEnvVars.organizationId, actor.organizationId),
            eq(serviceEnvVars.projectId, proj.id),
            eq(serviceEnvVars.serviceId, c.req.param("serviceId")),
            eq(serviceEnvVars.key, c.req.param("key")),
          ),
        );
      return c.json({ ok: true });
    },
  );

  router.get(
    "/:projectId/deploy-plan",
    requireOrgAuth(api, { project: ["read"] }),
    async (c) => {
      const actor = c.get("actor");
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) return c.json({ error: { code: "not_found", message: "Project not found." } }, 404);
      const svcParam = c.req.query("serviceId")?.trim();
      const plan = await buildDeployPlan(
        api,
        actor.organizationId,
        proj.id,
        svcParam ? [svcParam] : undefined,
      );
      return c.json(plan);
    },
  );

  /**
   * Direct human-initiated Whole-Stack Deploy from the Project Infra Board.
   * Executes immediately (audited in audit.audit_events); AI MCP proposals continue to route via /approvals.
   */
  router.post(
    "/:projectId/deploy-stack",
    requireOrgAuth(api, { project: ["update"], deployment: ["create"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");
      if (!actor.userId) {
        return c.json(
          {
            error: {
              code: "human_required",
              message: "Direct stack deploy requires a signed-in human user. AI agents must submit via /approvals.",
              requestId,
            },
          },
          403,
        );
      }

      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) {
        return c.json(
          { error: { code: "not_found", message: "Project not found.", requestId } },
          404,
        );
      }

      const body = (await c.req.json().catch(() => null)) as { serviceIds?: string[] } | null;
      const result = await runStackDeploy(api, {
        organizationId: actor.organizationId,
        projectId: proj.id,
        triggeredByUserId: actor.userId,
        triggerSource: "console_human",
        serviceIds: Array.isArray(body?.serviceIds) ? body.serviceIds : undefined,
      });

      return c.json(result, result.ok ? 200 : 409);
    },
  );

  router.post(
    "/:projectId/services/:serviceId/deploy",
    requireOrgAuth(api, { project: ["update"], deployment: ["create"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");
      if (!actor.userId) {
        return c.json(
          {
            error: {
              code: "human_required",
              message: "Direct service deploy requires a signed-in human user.",
              requestId,
            },
          },
          403,
        );
      }
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) {
        return c.json(
          { error: { code: "not_found", message: "Project not found.", requestId } },
          404,
        );
      }
      const serviceId = c.req.param("serviceId");
      const result = await runStackDeploy(api, {
        organizationId: actor.organizationId,
        projectId: proj.id,
        triggeredByUserId: actor.userId,
        triggerSource: "console_human",
        serviceIds: [serviceId],
      });
      return c.json(result, result.ok ? 200 : 409);
    },
  );

  router.get(
    "/:projectId/deploy-runs",
    requireOrgAuth(api, { project: ["read"] }),
    async (c) => {
      const actor = c.get("actor");
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) return c.json({ error: { code: "not_found", message: "Project not found." } }, 404);

      const runs = await api.db
        .select()
        .from(stackDeployRuns)
        .where(
          and(
            eq(stackDeployRuns.organizationId, actor.organizationId),
            eq(stackDeployRuns.projectId, proj.id),
          ),
        )
        .orderBy(desc(stackDeployRuns.startedAt))
        .limit(15);

      const runIds = runs.map((r) => r.id);
      const stepRows =
        runIds.length > 0
          ? await api.db
              .select()
              .from(stackDeploySteps)
              .where(inArray(stackDeploySteps.runId, runIds))
              .orderBy(asc(stackDeploySteps.stage), asc(stackDeploySteps.stepOrder))
          : [];

      const stepsByRun = new Map<string, typeof stepRows>();
      for (const s of stepRows) {
        const list = stepsByRun.get(s.runId) ?? [];
        list.push(s);
        stepsByRun.set(s.runId, list);
      }

      return c.json({
        items: runs.map((r) => ({
          id: r.id,
          organizationId: r.organizationId,
          projectId: r.projectId,
          triggeredByUserId: r.triggeredByUserId,
          triggerSource: r.triggerSource,
          status: r.status,
          errorMessage: r.errorMessage,
          startedAt: r.startedAt.toISOString(),
          finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
          steps: (stepsByRun.get(r.id) ?? []).map((st) => ({
            id: st.id,
            runId: st.runId,
            serviceId: st.serviceId,
            provider: st.provider,
            stage: st.stage,
            stepOrder: st.stepOrder,
            action: st.action,
            status: st.status,
            summary: st.summary,
            externalResourceId: st.externalResourceId,
            externalDeploymentId: st.externalDeploymentId,
            startedAt: st.startedAt ? st.startedAt.toISOString() : null,
            finishedAt: st.finishedAt ? st.finishedAt.toISOString() : null,
          })),
        })),
      });
    },
  );

  return router;
}
