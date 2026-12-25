import { recordAuditEvent } from "@stepfield/auth/hooks";
import { getConnector } from "@stepfield/connectors";
import {
  UpdateIncidentSchema,
  UpdateServiceSchema,
  type LogEntry,
  type ProviderId,
} from "@stepfield/contracts";
import { redactSecrets } from "@stepfield/crypto";
import {
  approvalRequests,
  deployments,
  incidents,
  projects,
  providerConnections,
  services,
  spendSnapshots,
  stackDeploySteps,
} from "@stepfield/db/schema";
import { and, count, desc, eq, gte, isNotNull, ne, or } from "@stepfield/db/operators";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { ApiEnvVariables, ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import { getFreshCredentials } from "../lib/credentials";
import { requireOrgAuth } from "../middleware/auth";

export function createOperationsRouter(api: ApiServices) {
  const router = new Hono<{ Variables: ApiEnvVariables }>();

  router.get("/overview", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const orgId = actor.organizationId;
    const projectId = c.req.query("projectId")?.trim() || null;
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const svcWhere = projectId
      ? and(eq(services.organizationId, orgId), eq(services.projectId, projectId))
      : eq(services.organizationId, orgId);
    const incOpenWhere = projectId
      ? and(
          eq(incidents.organizationId, orgId),
          eq(incidents.projectId, projectId),
          ne(incidents.status, "resolved"),
        )
      : and(eq(incidents.organizationId, orgId), ne(incidents.status, "resolved"));
    const appPendingWhere = projectId
      ? and(
          eq(approvalRequests.organizationId, orgId),
          eq(approvalRequests.projectId, projectId),
          eq(approvalRequests.status, "pending"),
        )
      : and(eq(approvalRequests.organizationId, orgId), eq(approvalRequests.status, "pending"));
    const depScopedClause = and(
      ne(deployments.origin, "legacy_unscoped"),
      or(isNotNull(deployments.projectId), eq(deployments.origin, "stepfield")),
    );
    const dep24hWhere = projectId
      ? and(
          eq(deployments.organizationId, orgId),
          eq(deployments.projectId, projectId),
          depScopedClause,
          gte(deployments.startedAt, since24h),
        )
      : and(
          eq(deployments.organizationId, orgId),
          depScopedClause,
          gte(deployments.startedAt, since24h),
        );
    const depListWhere = projectId
      ? and(
          eq(deployments.organizationId, orgId),
          eq(deployments.projectId, projectId),
          depScopedClause,
        )
      : and(eq(deployments.organizationId, orgId), depScopedClause);

    const [
      projectCount,
      connCount,
      svcCount,
      openIncCount,
      pendingAppCount,
      dep24hCount,
      recentDepRows,
      openIncRows,
    ] = await Promise.all([
      api.db
        .select({ v: count() })
        .from(projects)
        .where(and(eq(projects.organizationId, orgId), eq(projects.status, "active"))),
      api.db
        .select({ v: count() })
        .from(providerConnections)
        .where(eq(providerConnections.organizationId, orgId)),
      api.db.select({ v: count() }).from(services).where(svcWhere),
      api.db.select({ v: count() }).from(incidents).where(incOpenWhere),
      api.db.select({ v: count() }).from(approvalRequests).where(appPendingWhere),
      api.db.select({ v: count() }).from(deployments).where(dep24hWhere),
      api.db
        .select()
        .from(deployments)
        .where(depListWhere)
        .orderBy(desc(deployments.startedAt))
        .limit(10),
      api.db
        .select()
        .from(incidents)
        .where(incOpenWhere)
        .orderBy(desc(incidents.detectedAt))
        .limit(8),
    ]);

    return c.json({
      organizationId: orgId,
      counts: {
        projects: Number(projectCount[0]?.v ?? 0),
        connections: Number(connCount[0]?.v ?? 0),
        services: Number(svcCount[0]?.v ?? 0),
        openIncidents: Number(openIncCount[0]?.v ?? 0),
        pendingApprovals: Number(pendingAppCount[0]?.v ?? 0),
        deployments24h: Number(dep24hCount[0]?.v ?? 0),
      },
      recentDeployments: recentDepRows.map((d) => ({
        ...d,
        provider: d.provider as ProviderId,
        startedAt: d.startedAt.toISOString(),
        finishedAt: d.finishedAt ? d.finishedAt.toISOString() : null,
      })),
      openIncidents: openIncRows.map((i) => ({
        ...i,
        detectedAt: i.detectedAt.toISOString(),
        resolvedAt: i.resolvedAt ? i.resolvedAt.toISOString() : null,
      })),
      pendingApprovalsCount: Number(pendingAppCount[0]?.v ?? 0),
    });
  });

  router.get("/services", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const projectId = c.req.query("projectId")?.trim() || null;
    const rows = await api.db
      .select()
      .from(services)
      .where(
        projectId
          ? and(
              eq(services.organizationId, actor.organizationId),
              eq(services.projectId, projectId),
            )
          : eq(services.organizationId, actor.organizationId),
      )
      .orderBy(desc(services.lastSeenAt));

    return c.json({
      items: rows.map((s) => ({
        ...s,
        lastSeenAt: s.lastSeenAt.toISOString(),
        createdAt: s.createdAt.toISOString(),
        updatedAt: s.updatedAt.toISOString(),
      })),
    });
  });

  /**
   * Assign or detach a synced service to a project inside the same organization.
   * Cascades `projectId` onto that service's existing deployments and incidents
   * so project-scoped release history updates immediately.
   */
  router.patch("/services/:id", requireOrgAuth(api, { project: ["update"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => null);
    const parsed = UpdateServiceSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: "validation_error", message: "Invalid service update.", requestId } },
        400,
      );
    }

    if (parsed.data.projectId) {
      const [targetProject] = await api.db
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.id, parsed.data.projectId),
            eq(projects.organizationId, actor.organizationId),
          ),
        )
        .limit(1);
      if (!targetProject) {
        return c.json(
          { error: { code: "not_found", message: "Target project not found.", requestId } },
          404,
        );
      }
    }

    const [updated] = await api.db
      .update(services)
      .set({ projectId: parsed.data.projectId, updatedAt: new Date() })
      .where(and(eq(services.id, id), eq(services.organizationId, actor.organizationId)))
      .returning();

    if (!updated) {
      return c.json(
        { error: { code: "not_found", message: "Service not found.", requestId } },
        404,
      );
    }

    await Promise.all([
      api.db
        .update(deployments)
        .set({ projectId: parsed.data.projectId })
        .where(
          and(
            eq(deployments.organizationId, actor.organizationId),
            eq(deployments.serviceId, updated.id),
          ),
        ),
      api.db
        .update(incidents)
        .set({ projectId: parsed.data.projectId, updatedAt: new Date() })
        .where(
          and(
            eq(incidents.organizationId, actor.organizationId),
            eq(incidents.serviceId, updated.id),
          ),
        ),
    ]);

    await recordAuditEvent(api.db, {
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      action: parsed.data.projectId ? "service.linked_to_project" : "service.unlinked_from_project",
      resourceType: "service",
      resourceId: updated.id,
      requestId,
      metadata: { projectId: parsed.data.projectId },
    });

    return c.json({
      ...updated,
      lastSeenAt: updated.lastSeenAt.toISOString(),
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    });
  });

  router.get("/topology", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const projectId = c.req.query("projectId")?.trim() || null;

    const [svcRows, depRows] = await Promise.all([
      api.db
        .select()
        .from(services)
        .where(
          projectId
            ? and(
                eq(services.organizationId, actor.organizationId),
                eq(services.projectId, projectId),
              )
            : eq(services.organizationId, actor.organizationId),
        ),
      api.db
        .select()
        .from(deployments)
        .where(
          projectId
            ? and(
                eq(deployments.organizationId, actor.organizationId),
                eq(deployments.projectId, projectId),
              )
            : eq(deployments.organizationId, actor.organizationId),
        )
        .orderBy(desc(deployments.startedAt))
        .limit(100),
    ]);

    const latestBySvc = new Map<string, string>();
    for (const d of depRows) {
      if (d.serviceId && d.commitSha && !latestBySvc.has(d.serviceId)) {
        latestBySvc.set(d.serviceId, d.commitSha.slice(0, 7));
      }
    }

    const repoByName = new Map<string, string>();
    for (const s of svcRows) {
      if (s.kind === "repo") repoByName.set(s.externalId, s.id);
    }

    const nodes = svcRows.map((s) => ({
      id: s.id,
      label: s.name,
      provider: s.provider as ProviderId,
      kind: s.kind,
      status: s.status,
      url: s.url,
      region: s.region,
      latestCommitSha: latestBySvc.get(s.id) ?? null,
    }));

    const edges: Array<{ id: string; source: string; target: string; label?: string }> = [];
    for (const s of svcRows) {
      const repoRef = typeof s.metadata.repo === "string" ? s.metadata.repo : null;
      if (repoRef && repoByName.has(repoRef)) {
        const repoId = repoByName.get(repoRef)!;
        edges.push({
          id: `${repoId}->${s.id}`,
          source: repoId,
          target: s.id,
          label: "deploys",
        });
      }
    }

    return c.json({ nodes, edges, generatedAt: new Date().toISOString() });
  });

  router.get("/deployments", requireOrgAuth(api, { deployment: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const projectId = c.req.query("projectId")?.trim() || null;
    const originFilter = c.req.query("origin")?.trim() || null;
    const limit = Math.min(Number(c.req.query("limit") ?? 50), 200);

    const conditions = [
      eq(deployments.organizationId, actor.organizationId),
      ne(deployments.origin, "legacy_unscoped"),
      or(isNotNull(deployments.projectId), eq(deployments.origin, "stepfield")),
    ];
    if (projectId) conditions.push(eq(deployments.projectId, projectId));
    if (originFilter === "stepfield" || originFilter === "github_repo") {
      conditions.push(eq(deployments.origin, originFilter));
    }

    const rows = await api.db
      .select()
      .from(deployments)
      .where(and(...conditions))
      .orderBy(desc(deployments.startedAt))
      .limit(Number.isFinite(limit) && limit > 0 ? limit : 50);

    return c.json({
      items: rows.map((d) => ({
        ...d,
        startedAt: d.startedAt.toISOString(),
        finishedAt: d.finishedAt ? d.finishedAt.toISOString() : null,
      })),
    });
  });

  router.get("/incidents", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const projectId = c.req.query("projectId")?.trim() || null;
    const rows = await api.db
      .select()
      .from(incidents)
      .where(
        projectId
          ? and(
              eq(incidents.organizationId, actor.organizationId),
              eq(incidents.projectId, projectId),
            )
          : eq(incidents.organizationId, actor.organizationId),
      )
      .orderBy(desc(incidents.detectedAt))
      .limit(100);

    return c.json({
      items: rows.map((i) => ({
        ...i,
        detectedAt: i.detectedAt.toISOString(),
        resolvedAt: i.resolvedAt ? i.resolvedAt.toISOString() : null,
      })),
    });
  });

  router.patch("/incidents/:id", requireOrgAuth(api, { project: ["update"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => null);
    const parsed = UpdateIncidentSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: "validation_error", message: "Invalid incident update.", requestId } },
        400,
      );
    }

    const [updated] = await api.db
      .update(incidents)
      .set({
        status: parsed.data.status,
        ...(parsed.data.summary ? { summary: parsed.data.summary } : {}),
        ...(parsed.data.rootCauseCommitSha !== undefined
          ? { rootCauseCommitSha: parsed.data.rootCauseCommitSha }
          : {}),
        resolvedAt: parsed.data.status === "resolved" ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(and(eq(incidents.id, id), eq(incidents.organizationId, actor.organizationId)))
      .returning();

    if (!updated) {
      return c.json(
        { error: { code: "not_found", message: "Incident not found.", requestId } },
        404,
      );
    }

    await recordAuditEvent(api.db, {
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      action: "incident.updated",
      resourceType: "incident",
      resourceId: updated.id,
      requestId,
      metadata: { status: updated.status },
    });

    api.events.publish(
      makeStreamEvent(actor.organizationId, "incident.updated", {
        incidentId: updated.id,
        status: updated.status,
      }),
    );

    return c.json({
      ...updated,
      detectedAt: updated.detectedAt.toISOString(),
      resolvedAt: updated.resolvedAt ? updated.resolvedAt.toISOString() : null,
    });
  });

  router.get("/spend", requireOrgAuth(api, { spend: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const projectId = c.req.query("projectId")?.trim() || null;
    const rows = await api.db
      .select()
      .from(spendSnapshots)
      .where(
        projectId
          ? and(
              eq(spendSnapshots.organizationId, actor.organizationId),
              eq(spendSnapshots.projectId, projectId),
            )
          : eq(spendSnapshots.organizationId, actor.organizationId),
      )
      .orderBy(desc(spendSnapshots.periodStart))
      .limit(120);

    return c.json({
      items: rows.map((r) => ({
        ...r,
        periodStart: r.periodStart.toISOString(),
        periodEnd: r.periodEnd.toISOString(),
        recordedAt: r.recordedAt.toISOString(),
      })),
    });
  });

  async function reconcileLiveServiceStatus(
    organizationId: string,
    targetSvc: typeof services.$inferSelect,
    conn: typeof providerConnections.$inferSelect,
    deploymentIdHint?: string,
  ): Promise<{
    deploymentId: string | null;
    status: "queued" | "building" | "ready" | "error" | "canceled" | "rolled_back" | null;
    serviceStatus: string;
    provisionState: string;
    changed: boolean;
  }> {
    const connector = getConnector(targetSvc.provider as ProviderId);
    if (!connector?.getDeploymentStatus || targetSvc.externalId.startsWith("draft:")) {
      return {
        deploymentId: deploymentIdHint ?? null,
        status: null,
        serviceStatus: targetSvc.status,
        provisionState: targetSvc.provisionState,
        changed: false,
      };
    }

    try {
      const creds = await getFreshCredentials(api, conn);
      const [latestDep] = await api.db
        .select()
        .from(deployments)
        .where(
          and(
            eq(deployments.organizationId, organizationId),
            eq(deployments.serviceId, targetSvc.id),
          ),
        )
        .orderBy(desc(deployments.startedAt))
        .limit(1);

      const live = await connector.getDeploymentStatus(creds, {
        resourceId: targetSvc.externalId,
        deploymentId: deploymentIdHint ?? latestDep?.externalDeploymentId ?? undefined,
      });
      if (!live) {
        return {
          deploymentId: latestDep?.externalDeploymentId ?? null,
          status: (latestDep?.status as
            | "queued"
            | "building"
            | "ready"
            | "error"
            | "canceled"
            | "rolled_back"
            | undefined) ?? null,
          serviceStatus: targetSvc.status,
          provisionState: targetSvc.provisionState,
          changed: false,
        };
      }

      const nextSvcStatus =
        live.status === "error"
          ? "down"
          : live.status === "ready"
            ? "healthy"
            : live.status === "building" || live.status === "queued"
              ? "unknown"
              : targetSvc.status;
      const nextProvState =
        live.status === "error"
          ? "failed"
          : live.status === "ready"
            ? "live"
            : targetSvc.provisionState;

      let changed = false;
      const now = new Date();
      const isTerminal =
        live.status === "ready" || live.status === "error" || live.status === "canceled";

      if (latestDep && (latestDep.status !== live.status || latestDep.externalDeploymentId !== live.deploymentId)) {
        await api.db
          .update(deployments)
          .set({
            status: live.status,
            ...(live.url ? { url: live.url } : {}),
            ...(isTerminal && !latestDep.finishedAt ? { finishedAt: now } : {}),
          })
          .where(eq(deployments.id, latestDep.id));
        changed = true;
      }

      if (targetSvc.status !== nextSvcStatus || targetSvc.provisionState !== nextProvState) {
        await api.db
          .update(services)
          .set({
            status: nextSvcStatus,
            provisionState: nextProvState,
            ...(live.url ? { url: live.url } : {}),
            lastSeenAt: now,
            updatedAt: now,
          })
          .where(eq(services.id, targetSvc.id));
        changed = true;
      }

      if (changed) {
        api.events.publish(
          makeStreamEvent(organizationId, "deployment.updated", {
            projectId: targetSvc.projectId,
            serviceId: targetSvc.id,
            status: live.status,
          }),
        );
        api.events.publish(
          makeStreamEvent(organizationId, "topology.updated", {
            projectId: targetSvc.projectId,
          }),
        );
      }

      return {
        deploymentId: live.deploymentId,
        status: live.status,
        serviceStatus: nextSvcStatus,
        provisionState: nextProvState,
        changed,
      };
    } catch {
      return {
        deploymentId: deploymentIdHint ?? null,
        status: null,
        serviceStatus: targetSvc.status,
        provisionState: targetSvc.provisionState,
        changed: false,
      };
    }
  }

  router.get("/logs/stream", requireOrgAuth(api, { deployment: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const projectId = c.req.query("projectId")?.trim() || null;
    const serviceId = c.req.query("serviceId")?.trim() || null;
    const deploymentId = c.req.query("deploymentId")?.trim() || undefined;
    const limit = Math.min(Number(c.req.query("limit") ?? 80), 150);

    return streamSSE(c, async (stream) => {
      const seenIds = new Set<string>();
      let lastStatusKey = "";
      let closed = false;

      const emitBatch = async () => {
        if (closed) return;
        const stepWhere = serviceId
          ? and(
              eq(stackDeploySteps.organizationId, actor.organizationId),
              eq(stackDeploySteps.serviceId, serviceId),
            )
          : projectId
            ? and(
                eq(stackDeploySteps.organizationId, actor.organizationId),
                eq(stackDeploySteps.projectId, projectId),
              )
            : eq(stackDeploySteps.organizationId, actor.organizationId);

        const [stepRows, svcRows, conns] = await Promise.all([
          api.db
            .select()
            .from(stackDeploySteps)
            .where(stepWhere)
            .orderBy(desc(stackDeploySteps.finishedAt), desc(stackDeploySteps.startedAt))
            .limit(20),
          serviceId
            ? api.db
                .select()
                .from(services)
                .where(
                  and(
                    eq(services.organizationId, actor.organizationId),
                    eq(services.id, serviceId),
                  ),
                )
                .limit(1)
            : Promise.resolve([]),
          api.db
            .select()
            .from(providerConnections)
            .where(
              and(
                eq(providerConnections.organizationId, actor.organizationId),
                eq(providerConnections.status, "active"),
              ),
            ),
        ]);

        const targetSvc = svcRows[0] ?? null;
        const batch: LogEntry[] = [];

        for (const st of stepRows) {
          if (!st.summary) continue;
          const ts = (st.finishedAt ?? st.startedAt ?? new Date()).toISOString();
          batch.push({
            id: `sf-step-${st.id}-${st.status}`,
            timestamp: ts,
            level: st.status === "failed" ? "error" : st.status === "skipped" ? "warn" : "info",
            provider: st.provider,
            serviceName: targetSvc?.name ?? st.provider,
            deploymentId: st.externalDeploymentId,
            message: `[${st.action}] ${redactSecrets(st.summary)}`,
          });
        }

        if (targetSvc && !targetSvc.externalId.startsWith("draft:")) {
          const conn = conns.find((cn) => cn.provider === targetSvc.provider);
          const connector = conn ? getConnector(targetSvc.provider as ProviderId) : null;
          if (conn && connector) {
            const liveState = await reconcileLiveServiceStatus(
              actor.organizationId,
              targetSvc,
              conn,
              deploymentId,
            );
            const statusKey = `${liveState.status ?? ""}:${liveState.serviceStatus}:${liveState.provisionState}`;
            if (statusKey !== lastStatusKey) {
              lastStatusKey = statusKey;
              await stream.writeSSE({
                event: "status",
                data: JSON.stringify({
                  serviceId: targetSvc.id,
                  deploymentId: liveState.deploymentId,
                  deploymentStatus: liveState.status,
                  serviceStatus: liveState.serviceStatus,
                  provisionState: liveState.provisionState,
                }),
              });
            }

            try {
              const creds = await getFreshCredentials(api, conn);
              const providerLogs = await connector.tailLogs(creds, {
                resourceId: targetSvc.externalId,
                deploymentId: deploymentId ?? liveState.deploymentId ?? undefined,
                limit,
              });
              for (const item of providerLogs) {
                batch.push({
                  id: item.id,
                  timestamp: item.timestamp,
                  level: item.level,
                  provider: conn.provider,
                  serviceName: targetSvc.name,
                  deploymentId: item.deploymentId,
                  message: redactSecrets(item.message),
                });
              }
            } catch {
              // Keep stream alive cleanly even if a single poll fails
            }
          }
        }

        // Send chronologically oldest -> newest so terminal streams naturally downward
        batch.sort((a, b) => (a.timestamp > b.timestamp ? 1 : -1));
        const fresh = batch.filter((entry) => {
          if (seenIds.has(entry.id)) return false;
          seenIds.add(entry.id);
          return true;
        });

        if (fresh.length > 0 && !closed) {
          await stream.writeSSE({
            event: "logs",
            data: JSON.stringify({ items: fresh }),
          });
        }
      };

      await stream.writeSSE({
        event: "connected",
        data: JSON.stringify({ serviceId, projectId }),
      });

      await emitBatch();

      const pollTimer = setInterval(() => {
        void emitBatch();
      }, 2500);

      const hbTimer = setInterval(() => {
        if (!closed) {
          void stream.writeSSE({ event: "heartbeat", data: "{}" });
        }
      }, 20_000);

      await new Promise<void>((resolve) => {
        stream.onAbort(() => {
          closed = true;
          clearInterval(pollTimer);
          clearInterval(hbTimer);
          resolve();
        });
      });
    });
  });

  router.get("/logs", requireOrgAuth(api, { deployment: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const deploymentId = c.req.query("deploymentId")?.trim() || undefined;
    const projectId = c.req.query("projectId")?.trim() || null;
    const serviceId = c.req.query("serviceId")?.trim() || null;
    const limit = Math.min(Number(c.req.query("limit") ?? 60), 200);

    const entries: LogEntry[] = [];

    // 1. Always surface Stepfield deploy/provision step logs (including failures before provider deployment exists)
    const stepWhere = serviceId
      ? and(
          eq(stackDeploySteps.organizationId, actor.organizationId),
          eq(stackDeploySteps.serviceId, serviceId),
        )
      : projectId
        ? and(
            eq(stackDeploySteps.organizationId, actor.organizationId),
            eq(stackDeploySteps.projectId, projectId),
          )
        : eq(stackDeploySteps.organizationId, actor.organizationId);

    const [stepRows, scopedSvcs, conns] = await Promise.all([
      api.db
        .select()
        .from(stackDeploySteps)
        .where(stepWhere)
        .orderBy(desc(stackDeploySteps.finishedAt), desc(stackDeploySteps.startedAt))
        .limit(30),
      api.db
        .select()
        .from(services)
        .where(
          serviceId
            ? and(eq(services.organizationId, actor.organizationId), eq(services.id, serviceId))
            : projectId
              ? and(
                  eq(services.organizationId, actor.organizationId),
                  eq(services.projectId, projectId),
                )
              : eq(services.organizationId, actor.organizationId),
        ),
      api.db
        .select()
        .from(providerConnections)
        .where(
          and(
            eq(providerConnections.organizationId, actor.organizationId),
            eq(providerConnections.status, "active"),
          ),
        ),
    ]);

    const svcNameById = new Map(scopedSvcs.map((s) => [s.id, s.name]));
    for (const st of stepRows) {
      if (!st.summary) continue;
      const ts = (st.finishedAt ?? st.startedAt ?? new Date()).toISOString();
      entries.push({
        id: `sf-step-${st.id}`,
        timestamp: ts,
        level: st.status === "failed" ? "error" : st.status === "skipped" ? "warn" : "info",
        provider: st.provider,
        serviceName: svcNameById.get(st.serviceId) ?? st.provider,
        deploymentId: st.externalDeploymentId,
        message: `[${st.action}] ${redactSecrets(st.summary)}`,
      });
    }

    const connByProvider = new Map<string, typeof providerConnections.$inferSelect>();
    for (const conn of conns) {
      if (!connByProvider.has(conn.provider)) connByProvider.set(conn.provider, conn);
    }

    // 2. Service-scoped live provider log streaming (exact resourceId + latest real deploymentId)
    if (serviceId) {
      const targetSvc = scopedSvcs[0];
      if (targetSvc) {
        const conn = connByProvider.get(targetSvc.provider);
        const connector = conn ? getConnector(targetSvc.provider as ProviderId) : null;
        if (conn && connector && !targetSvc.externalId.startsWith("draft:")) {
          try {
            const liveState = await reconcileLiveServiceStatus(
              actor.organizationId,
              targetSvc,
              conn,
              deploymentId,
            );
            const creds = await getFreshCredentials(api, conn);
            const targetDepId = deploymentId ?? liveState.deploymentId ?? undefined;
            const batch = await connector.tailLogs(creds, {
              resourceId: targetSvc.externalId,
              deploymentId: targetDepId,
              limit,
            });
            for (const item of batch) {
              entries.push({
                id: item.id,
                timestamp: item.timestamp,
                level: item.level,
                provider: conn.provider,
                serviceName: targetSvc.name,
                deploymentId: item.deploymentId,
                message: redactSecrets(item.message),
              });
            }
          } catch {
            // Keep step logs even if provider log endpoint fails
          }
        }
      }
      entries.sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
      return c.json({ items: entries.slice(0, limit) });
    }

    // 3. Project-scoped or org-wide live provider logs
    if (projectId) {
      for (const svc of scopedSvcs.slice(0, 8)) {
        if (svc.externalId.startsWith("draft:")) continue;
        const conn = connByProvider.get(svc.provider);
        const connector = conn ? getConnector(svc.provider as ProviderId) : null;
        if (!conn || !connector) continue;
        try {
          const creds = await getFreshCredentials(api, conn);
          const batch = await connector.tailLogs(creds, {
            resourceId: svc.externalId,
            deploymentId,
            limit: Math.min(25, limit),
          });
          for (const item of batch) {
            entries.push({
              id: item.id,
              timestamp: item.timestamp,
              level: item.level,
              provider: conn.provider,
              serviceName: svc.name,
              deploymentId: item.deploymentId,
              message: redactSecrets(item.message),
            });
          }
        } catch {
          // Skip unreadable connector gracefully
        }
      }
      entries.sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
      return c.json({ items: entries.slice(0, limit) });
    }

    for (const conn of conns) {
      const connector = getConnector(conn.provider as ProviderId);
      if (!connector) continue;
      try {
        const creds = await getFreshCredentials(api, conn);
        const batch = await connector.tailLogs(creds, { deploymentId, limit });
        for (const item of batch) {
          entries.push({
            id: item.id,
            timestamp: item.timestamp,
            level: item.level,
            provider: conn.provider,
            serviceName: item.serviceName,
            deploymentId: item.deploymentId,
            message: redactSecrets(item.message),
          });
        }
      } catch {
        // Skip unreadable connector gracefully without exposing raw errors
      }
    }

    entries.sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
    return c.json({ items: entries.slice(0, limit) });
  });

  return router;
}
