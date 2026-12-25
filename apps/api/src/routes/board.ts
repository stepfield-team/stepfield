import { randomUUID } from "node:crypto";
import { recordAuditEvent } from "@stepfield/auth/hooks";
import {
  CreateServiceEdgeSchema,
  LinkBoardServicesSchema,
  PROVIDER_IDS,
  SaveBoardLayoutSchema,
  type ProviderId,
} from "@stepfield/contracts";
import {
  deployments,
  incidents,
  projects,
  providerConnections,
  serviceEdges,
  services,
} from "@stepfield/db/schema";
import { and, asc, desc, eq, inArray, or } from "@stepfield/db/operators";
import { Hono } from "hono";
import type { ApiEnvVariables, ApiServices } from "../context";
import { makeStreamEvent } from "../events";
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
    return `${svc.provider} · ${branch}`;
  }
  if (svc.kind === "cache") {
    return `${svc.provider}${svc.region ? ` · ${svc.region}` : ""}`;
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
  return svc.region ?? null;
}

function edgeKindLabel(edgeKind: string): string | undefined {
  switch (edgeKind) {
    case "deploys":
      return "deploys";
    case "dns_route":
      return "routes";
    case "observes":
      return "observes";
    case "connects":
      return "connects";
    default:
      return undefined;
  }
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

    const [svcRows, edgeRows, depRows, connRows] = await Promise.all([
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
    ]);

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

    const explicitPairs = new Set(edgeRows.map((e) => `${e.sourceServiceId}->${e.targetServiceId}`));
    const edges = edgeRows.map((e) => {
      const normalizedKind = (
        e.edgeKind === "deploys" ||
        e.edgeKind === "dns_route" ||
        e.edgeKind === "observes"
          ? e.edgeKind
          : "connects"
      ) as "deploys" | "connects" | "dns_route" | "observes";
      return {
        id: e.id,
        source: e.sourceServiceId,
        target: e.targetServiceId,
        edgeKind: normalizedKind,
        label: edgeKindLabel(normalizedKind),
      };
    });

    // Build implicit deploys edges from attached GitHub repo nodes to linked hosting services
    const repoNodes = svcRows.filter((s) => s.kind === "repo");
    const primaryRepoNode = repoNodes[0];
    if (primaryRepoNode) {
      const repoNodeByLower = new Map(
        repoNodes.map((r) => [r.externalId.toLowerCase(), r]),
      );
      for (const s of svcRows) {
        if (s.kind === "frontend" || s.kind === "api" || s.kind === "worker") {
          const cfg = (s.config ?? {}) as Record<string, unknown>;
          const meta = (s.metadata ?? {}) as Record<string, unknown>;
          const preferredRepo =
            typeof cfg.repoFullName === "string" && cfg.repoFullName.trim()
              ? cfg.repoFullName.trim().toLowerCase()
              : typeof meta.repo === "string" && meta.repo.trim()
                ? meta.repo.trim().toLowerCase()
                : null;
          const sourceRepoNode =
            (preferredRepo ? repoNodeByLower.get(preferredRepo) : undefined) ?? primaryRepoNode;
          if (!explicitPairs.has(`${sourceRepoNode.id}->${s.id}`)) {
            edges.push({
              id: `implicit-${sourceRepoNode.id}->${s.id}`,
              source: sourceRepoNode.id,
              target: s.id,
              edgeKind: "deploys",
              label: "deploys",
            });
          }
        }
      }
    }

    const connectedProviders = PROVIDER_IDS.map((prov) => {
      const conn = connByProvider.get(prov);
      return {
        provider: prov,
        connected: Boolean(conn),
        connectionId: conn?.id ?? null,
        displayName: conn?.displayName ?? null,
      };
    });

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
          url: s.url,
          region: s.region,
          latestCommitSha: dep?.sha ?? null,
          latestDeploymentStatus: dep?.status ?? null,
          latestDeploymentAt: dep?.startedAt ?? null,
          positionX: s.positionX,
          positionY: s.positionY,
          attachedLabel: inferAttachedLabel(s),
          config: s.config ?? {},
          accountLabel: conn?.displayName ?? null,
        };
      }),
      edges,
      connectedProviders,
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

  /**
   * Link one or more live services discovered from connected providers onto this project's Infra Board.
   * Purely a Stepfield mapping update — never touches external providers.
   */
  router.post(
    "/:projectId/board/link",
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
      const parsed = LinkBoardServicesSchema.safeParse(body);
      if (!parsed.success) {
        return c.json(
          {
            error: {
              code: "validation_error",
              message: parsed.error.issues[0]?.message ?? "Select at least one service to map.",
              requestId,
            },
          },
          400,
        );
      }

      const uniqueIds = Array.from(new Set(parsed.data.serviceIds));
      const matched = await api.db
        .select({ id: services.id })
        .from(services)
        .where(
          and(
            eq(services.organizationId, actor.organizationId),
            inArray(services.id, uniqueIds),
          ),
        );

      if (matched.length === 0) {
        return c.json(
          { error: { code: "not_found", message: "No matching services found.", requestId } },
          404,
        );
      }

      const targetIds = matched.map((m) => m.id);
      const now = new Date();
      await Promise.all([
        api.db
          .update(services)
          .set({ projectId: proj.id, updatedAt: now })
          .where(
            and(
              eq(services.organizationId, actor.organizationId),
              inArray(services.id, targetIds),
            ),
          ),
        api.db
          .update(deployments)
          .set({ projectId: proj.id })
          .where(
            and(
              eq(deployments.organizationId, actor.organizationId),
              inArray(deployments.serviceId, targetIds),
            ),
          ),
        api.db
          .update(incidents)
          .set({ projectId: proj.id, updatedAt: now })
          .where(
            and(
              eq(incidents.organizationId, actor.organizationId),
              inArray(incidents.serviceId, targetIds),
            ),
          ),
      ]);

      await recordAuditEvent(api.db, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        action: "board.services_linked",
        resourceType: "project",
        resourceId: proj.id,
        requestId,
        metadata: { serviceIds: targetIds },
      });

      api.events.publish(
        makeStreamEvent(actor.organizationId, "topology.updated", { projectId: proj.id }),
      );

      return c.json({ ok: true, linkedCount: targetIds.length, serviceIds: targetIds });
    },
  );

  /**
   * Unlink a service from this project's Infra Board.
   * Strictly local to Stepfield — never modifies or deletes resources in external providers.
   */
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

      const [existing] = await api.db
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

      if (!existing) {
        return c.json(
          { error: { code: "not_found", message: "Service not found on this board.", requestId } },
          404,
        );
      }

      await Promise.all([
        api.db
          .delete(serviceEdges)
          .where(
            and(
              eq(serviceEdges.organizationId, actor.organizationId),
              eq(serviceEdges.projectId, proj.id),
              or(
                eq(serviceEdges.sourceServiceId, serviceId),
                eq(serviceEdges.targetServiceId, serviceId),
              ),
            ),
          ),
        api.db
          .update(services)
          .set({ projectId: null, positionX: null, positionY: null, updatedAt: new Date() })
          .where(eq(services.id, serviceId)),
      ]);

      await recordAuditEvent(api.db, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        action: "board.service_unlinked",
        resourceType: "service",
        resourceId: serviceId,
        requestId,
        metadata: { projectId: proj.id, name: existing.name, provider: existing.provider },
      });

      api.events.publish(
        makeStreamEvent(actor.organizationId, "topology.updated", { projectId: proj.id }),
      );

      return c.json({ ok: true, id: serviceId });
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
          { error: { code: "validation_error", message: "Invalid connection edge.", requestId } },
          400,
        );
      }

      if (parsed.data.sourceServiceId === parsed.data.targetServiceId) {
        return c.json(
          { error: { code: "validation_error", message: "Cannot connect a service to itself.", requestId } },
          400,
        );
      }

      const pair = await api.db
        .select({ id: services.id, name: services.name, kind: services.kind })
        .from(services)
        .where(
          and(
            eq(services.organizationId, actor.organizationId),
            eq(services.projectId, proj.id),
            inArray(services.id, [parsed.data.sourceServiceId, parsed.data.targetServiceId]),
          ),
        );

      const src = pair.find((s) => s.id === parsed.data.sourceServiceId);
      const tgt = pair.find((s) => s.id === parsed.data.targetServiceId);
      if (!src || !tgt) {
        return c.json(
          { error: { code: "not_found", message: "Both services must belong to this project board.", requestId } },
          404,
        );
      }

      const inferredKind =
        src.kind === "repo"
          ? "deploys"
          : src.kind === "dns" || tgt.kind === "dns"
            ? "dns_route"
            : src.kind === "observability" || tgt.kind === "observability"
              ? "observes"
              : parsed.data.edgeKind;

      const id = randomUUID();
      await api.db
        .insert(serviceEdges)
        .values({
          id,
          organizationId: actor.organizationId,
          projectId: proj.id,
          sourceServiceId: src.id,
          targetServiceId: tgt.id,
          edgeKind: inferredKind,
        })
        .onConflictDoNothing({
          target: [
            serviceEdges.projectId,
            serviceEdges.sourceServiceId,
            serviceEdges.targetServiceId,
            serviceEdges.edgeKind,
          ],
        });

      api.events.publish(
        makeStreamEvent(actor.organizationId, "topology.updated", { projectId: proj.id }),
      );

      return c.json(
        {
          id,
          edgeKind: inferredKind,
          sourceServiceId: src.id,
          targetServiceId: tgt.id,
          sourceName: src.name,
          targetName: tgt.name,
        },
        201,
      );
    },
  );

  router.patch(
    "/:projectId/board/edges/:edgeId",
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

      const edgeId = c.req.param("edgeId");
      const [existing] = await api.db
        .select()
        .from(serviceEdges)
        .where(
          and(
            eq(serviceEdges.id, edgeId),
            eq(serviceEdges.organizationId, actor.organizationId),
            eq(serviceEdges.projectId, proj.id),
          ),
        )
        .limit(1);

      if (!existing) {
        return c.json(
          { error: { code: "not_found", message: "Connection edge not found.", requestId } },
          404,
        );
      }

      const body = (await c.req.json().catch(() => null)) as {
        edgeKind?: string;
        reverse?: boolean;
      } | null;

      const allowedKinds = new Set(["deploys", "connects", "dns_route", "observes"]);
      const nextKind =
        body?.edgeKind && allowedKinds.has(body.edgeKind)
          ? body.edgeKind
          : existing.edgeKind;
      const nextSource = body?.reverse ? existing.targetServiceId : existing.sourceServiceId;
      const nextTarget = body?.reverse ? existing.sourceServiceId : existing.targetServiceId;

      await api.db
        .update(serviceEdges)
        .set({
          edgeKind: nextKind,
          sourceServiceId: nextSource,
          targetServiceId: nextTarget,
        })
        .where(eq(serviceEdges.id, existing.id));

      api.events.publish(
        makeStreamEvent(actor.organizationId, "topology.updated", { projectId: proj.id }),
      );

      return c.json({
        ok: true,
        id: existing.id,
        edgeKind: nextKind,
        sourceServiceId: nextSource,
        targetServiceId: nextTarget,
      });
    },
  );

  router.delete(
    "/:projectId/board/edges/:edgeId",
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

      const edgeId = c.req.param("edgeId");
      await api.db
        .delete(serviceEdges)
        .where(
          and(
            eq(serviceEdges.id, edgeId),
            eq(serviceEdges.organizationId, actor.organizationId),
            eq(serviceEdges.projectId, proj.id),
          ),
        );

      api.events.publish(
        makeStreamEvent(actor.organizationId, "topology.updated", { projectId: proj.id }),
      );

      return c.json({ ok: true, id: edgeId });
    },
  );

  return router;
}
