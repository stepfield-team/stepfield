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
  deployments,
  incidents,
  projectServices,
  projects,
  providerConnections,
  services,
  spendSnapshots,
} from "@stepfield/db/schema";
import { and, count, desc, eq, gte, inArray, isNotNull, ne, or, sql } from "@stepfield/db/operators";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { ApiEnvVariables, ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import { getOrgPlanContext } from "../lib/billing";
import { getFreshCredentials } from "../lib/credentials";
import { syncConnectionSpend } from "../lib/spend-sync";
import {
  linkServicesToProject,
  listProjectServiceIds,
  listProjectServices,
} from "../lib/project-services";
import { buildReleaseGroups } from "../lib/release-groups";
import { requireOrgAuth } from "../middleware/auth";

export function createOperationsRouter(api: ApiServices) {
  const router = new Hono<{ Variables: ApiEnvVariables }>();

  router.get("/overview", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const orgId = actor.organizationId;
    const projectId = c.req.query("projectId")?.trim() || null;
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const projectSvcIds = projectId
      ? await listProjectServiceIds(api.db, orgId, projectId)
      : [];

    const incOpenWhere = projectId
      ? and(
          eq(incidents.organizationId, orgId),
          projectSvcIds.length > 0
            ? or(eq(incidents.projectId, projectId), inArray(incidents.serviceId, projectSvcIds))
            : eq(incidents.projectId, projectId),
          ne(incidents.status, "resolved"),
        )
      : and(eq(incidents.organizationId, orgId), ne(incidents.status, "resolved"));
    const depScopedClause = and(
      ne(deployments.origin, "legacy_unscoped"),
      isNotNull(deployments.projectId),
    );
    const dep24hWhere = projectId
      ? and(
          eq(deployments.organizationId, orgId),
          projectSvcIds.length > 0
            ? or(
                eq(deployments.projectId, projectId),
                inArray(deployments.serviceId, projectSvcIds),
              )
            : eq(deployments.projectId, projectId),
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
          projectSvcIds.length > 0
            ? or(
                eq(deployments.projectId, projectId),
                inArray(deployments.serviceId, projectSvcIds),
              )
            : eq(deployments.projectId, projectId),
          depScopedClause,
        )
      : and(eq(deployments.organizationId, orgId), depScopedClause);

    const [
      projectCount,
      connCount,
      svcCount,
      openIncCount,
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
      projectId
        ? Promise.resolve([{ v: projectSvcIds.length }])
        : api.db
            .select({ v: count() })
            .from(services)
            .where(eq(services.organizationId, orgId)),
      api.db.select({ v: count() }).from(incidents).where(incOpenWhere),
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
    });
  });

  router.get("/services", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const projectId = c.req.query("projectId")?.trim() || null;
    const rows = projectId
      ? await listProjectServices(api.db, actor.organizationId, projectId)
      : await api.db
          .select()
          .from(services)
          .where(eq(services.organizationId, actor.organizationId))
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

    if (parsed.data.projectId) {
      await linkServicesToProject(api.db, actor.organizationId, parsed.data.projectId, [updated.id]);
    } else {
      await Promise.all([
        api.db
          .delete(projectServices)
          .where(
            and(
              eq(projectServices.organizationId, actor.organizationId),
              eq(projectServices.serviceId, updated.id),
            ),
          ),
        api.db
          .update(deployments)
          .set({ projectId: null })
          .where(
            and(
              eq(deployments.organizationId, actor.organizationId),
              eq(deployments.serviceId, updated.id),
            ),
          ),
        api.db
          .update(incidents)
          .set({ projectId: null, updatedAt: new Date() })
          .where(
            and(
              eq(incidents.organizationId, actor.organizationId),
              eq(incidents.serviceId, updated.id),
            ),
          ),
      ]);
    }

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

    const svcRows = projectId
      ? await listProjectServices(api.db, actor.organizationId, projectId)
      : await api.db
          .select()
          .from(services)
          .where(eq(services.organizationId, actor.organizationId));

    const svcIds = svcRows.map((s) => s.id);
    const depRows = await api.db
      .select()
      .from(deployments)
      .where(
        projectId
          ? and(
              eq(deployments.organizationId, actor.organizationId),
              svcIds.length > 0
                ? or(eq(deployments.projectId, projectId), inArray(deployments.serviceId, svcIds))
                : eq(deployments.projectId, projectId),
            )
          : eq(deployments.organizationId, actor.organizationId),
      )
      .orderBy(desc(deployments.startedAt))
      .limit(100);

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
    const statusFilter = c.req.query("status")?.trim() || null;
    const providerFilter = c.req.query("provider")?.trim() || null;
    const environmentFilter = c.req.query("environment")?.trim() || null;
    const searchFilter = c.req.query("search")?.trim() || null;

    const rawPage = Number(c.req.query("page") ?? 1);
    const rawPageSize = Number(c.req.query("pageSize") ?? c.req.query("limit") ?? 25);
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const pageSize =
      Number.isFinite(rawPageSize) && rawPageSize >= 1
        ? Math.min(200, Math.floor(rawPageSize))
        : 25;
    const offset = (page - 1) * pageSize;

    const baseConditions = [
      eq(deployments.organizationId, actor.organizationId),
      ne(deployments.origin, "legacy_unscoped"),
      isNotNull(deployments.projectId),
    ];
    if (projectId) {
      const projectSvcIds = await listProjectServiceIds(api.db, actor.organizationId, projectId);
      baseConditions.push(
        projectSvcIds.length > 0
          ? or(eq(deployments.projectId, projectId), inArray(deployments.serviceId, projectSvcIds))!
          : eq(deployments.projectId, projectId),
      );
    }
    if (originFilter === "github_repo" || originFilter === "provider_sync") {
      baseConditions.push(eq(deployments.origin, originFilter));
    }
    if (providerFilter && providerFilter !== "all") {
      baseConditions.push(eq(deployments.provider, providerFilter));
    }
    if (environmentFilter && environmentFilter !== "all") {
      baseConditions.push(eq(deployments.environment, environmentFilter));
    }
    if (searchFilter) {
      const pattern = `%${searchFilter.replace(/[%_\\]/g, "\\$&")}%`;
      baseConditions.push(
        sql`(
          coalesce(${deployments.commitSha}, '') ILIKE ${pattern}
          OR coalesce(${deployments.commitMessage}, '') ILIKE ${pattern}
          OR coalesce(${deployments.branch}, '') ILIKE ${pattern}
          OR ${deployments.provider} ILIKE ${pattern}
          OR ${deployments.environment} ILIKE ${pattern}
          OR ${deployments.externalDeploymentId} ILIKE ${pattern}
        )`,
      );
    }

    const filteredConditions = [...baseConditions];
    if (statusFilter === "building") {
      filteredConditions.push(inArray(deployments.status, ["building", "queued"]));
    } else if (
      statusFilter === "ready" ||
      statusFilter === "error" ||
      statusFilter === "canceled" ||
      statusFilter === "rolled_back"
    ) {
      filteredConditions.push(eq(deployments.status, statusFilter));
    }

    const [rows, statusCountRows] = await Promise.all([
      api.db
        .select()
        .from(deployments)
        .where(and(...filteredConditions))
        .orderBy(desc(deployments.startedAt))
        .limit(pageSize)
        .offset(offset),
      api.db
        .select({
          status: deployments.status,
          cnt: count(),
        })
        .from(deployments)
        .where(and(...baseConditions))
        .groupBy(deployments.status),
    ]);

    const countsByStatus = { all: 0, ready: 0, building: 0, error: 0 };
    for (const r of statusCountRows) {
      const n = Number(r.cnt ?? 0);
      countsByStatus.all += n;
      if (r.status === "ready") countsByStatus.ready += n;
      else if (r.status === "building" || r.status === "queued") countsByStatus.building += n;
      else if (r.status === "error") countsByStatus.error += n;
    }

    const total =
      statusFilter === "ready"
        ? countsByStatus.ready
        : statusFilter === "building"
          ? countsByStatus.building
          : statusFilter === "error"
            ? countsByStatus.error
            : statusFilter === "canceled" || statusFilter === "rolled_back"
              ? Number(statusCountRows.find((r) => r.status === statusFilter)?.cnt ?? 0)
              : countsByStatus.all;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    return c.json({
      items: rows.map((d) => ({
        ...d,
        startedAt: d.startedAt.toISOString(),
        finishedAt: d.finishedAt ? d.finishedAt.toISOString() : null,
      })),
      page,
      pageSize,
      total,
      totalPages,
      countsByStatus,
    });
  });

  // Commit-correlated grouped releases view (merges GitHub anchor + all linked hosting deploys)
  router.get("/releases", requireOrgAuth(api, { deployment: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const orgId = actor.organizationId;
    const projectId = c.req.query("projectId")?.trim() || null;
    const statusFilter = c.req.query("status")?.trim() || "all";
    const scopeFilter = c.req.query("scope")?.trim() || "all";
    const providerFilter = c.req.query("provider")?.trim() || "all";
    const environmentFilter = c.req.query("environment")?.trim() || "all";
    const searchFilter = c.req.query("search")?.trim() || null;

    const rawPage = Number(c.req.query("page") ?? 1);
    const rawPageSize = Number(c.req.query("pageSize") ?? 20);
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const pageSize =
      Number.isFinite(rawPageSize) && rawPageSize >= 1
        ? Math.min(100, Math.floor(rawPageSize))
        : 20;

    const projectSvcIds = projectId ? await listProjectServiceIds(api.db, orgId, projectId) : [];

    const depWhere = projectId
      ? and(
          eq(deployments.organizationId, orgId),
          ne(deployments.origin, "legacy_unscoped"),
          isNotNull(deployments.projectId),
          projectSvcIds.length > 0
            ? or(
                eq(deployments.projectId, projectId),
                inArray(deployments.serviceId, projectSvcIds),
              )!
            : eq(deployments.projectId, projectId),
        )
      : and(
          eq(deployments.organizationId, orgId),
          ne(deployments.origin, "legacy_unscoped"),
          isNotNull(deployments.projectId),
        );

    const [depRows, svcRows, linkRows, projRows] = await Promise.all([
      api.db
        .select()
        .from(deployments)
        .where(depWhere)
        .orderBy(desc(deployments.startedAt))
        .limit(800),
      api.db
        .select({
          id: services.id,
          name: services.name,
          kind: services.kind,
          provider: services.provider,
          projectId: services.projectId,
        })
        .from(services)
        .where(eq(services.organizationId, orgId)),
      api.db
        .select({
          projectId: projectServices.projectId,
          serviceId: projectServices.serviceId,
        })
        .from(projectServices)
        .where(eq(projectServices.organizationId, orgId)),
      api.db
        .select({ id: projects.id, name: projects.name })
        .from(projects)
        .where(eq(projects.organizationId, orgId)),
    ]);

    const projectIdsBySvc = new Map<string, string[]>();
    for (const l of linkRows) {
      const list = projectIdsBySvc.get(l.serviceId) ?? [];
      list.push(l.projectId);
      projectIdsBySvc.set(l.serviceId, list);
    }

    const enrichedServices = svcRows.map((s) => ({
      ...s,
      projectIds: projectIdsBySvc.get(s.id) ?? (s.projectId ? [s.projectId] : []),
    }));

    const result = buildReleaseGroups({
      deployments: depRows,
      services: projectId
        ? enrichedServices.filter(
            (s) => s.projectId === projectId || s.projectIds.includes(projectId),
          )
        : enrichedServices,
      projects: projRows,
      status: statusFilter,
      scope: scopeFilter,
      provider: providerFilter,
      environment: environmentFilter,
      search: searchFilter,
      page,
      pageSize,
    });

    return c.json(result);
  });

  router.get("/incidents", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const projectId = c.req.query("projectId")?.trim() || null;
    const projectSvcIds = projectId
      ? await listProjectServiceIds(api.db, actor.organizationId, projectId)
      : [];
    const rows = await api.db
      .select()
      .from(incidents)
      .where(
        projectId
          ? and(
              eq(incidents.organizationId, actor.organizationId),
              projectSvcIds.length > 0
                ? or(
                    eq(incidents.projectId, projectId),
                    inArray(incidents.serviceId, projectSvcIds),
                  )
                : eq(incidents.projectId, projectId),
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

    api.posthog.capture({
      distinctId: actor.userId ?? actor.actorId,
      event: "incident_updated",
      organizationId: actor.organizationId,
      properties: {
        incident_id: updated.id,
        status: updated.status,
        severity: updated.severity,
        project_id: updated.projectId ?? null,
      },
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
    const orgId = actor.organizationId;
    const projectId = c.req.query("projectId")?.trim() || null;

    const [rows, conns, planCtx] = await Promise.all([
      api.db
        .select()
        .from(spendSnapshots)
        .where(
          projectId
            ? and(
                eq(spendSnapshots.organizationId, orgId),
                eq(spendSnapshots.projectId, projectId),
              )
            : eq(spendSnapshots.organizationId, orgId),
        )
        .orderBy(desc(spendSnapshots.recordedAt))
        .limit(120),
      api.db
        .select()
        .from(providerConnections)
        .where(eq(providerConnections.organizationId, orgId))
        .orderBy(desc(providerConnections.createdAt)),
      getOrgPlanContext(api.db, orgId),
    ]);

    // Deduplicate to latest snapshot per (connectionId ?? provider, projectId)
    const latestByKey = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      const key = `${r.providerConnectionId ?? r.provider}:${r.projectId ?? "org"}`;
      if (!latestByKey.has(key)) {
        latestByKey.set(key, r);
      }
    }
    const deduped = Array.from(latestByKey.values());

    // Stepfield's own active subscription plan (monthly run-rate equivalent)
    const sfMonthlyUsd =
      planCtx.plan === "starter"
        ? 0
        : planCtx.billingCycle === "annual"
          ? planCtx.entitlements.yearlyPriceUsd
          : planCtx.entitlements.monthlyPriceUsd;
    const stepfieldMonthlyCents = Math.round(sfMonthlyUsd * 100);
    const stepfieldPlan = {
      plan: planCtx.plan,
      planName: planCtx.entitlements.name,
      billingCycle: planCtx.billingCycle,
      status: planCtx.status,
      isTrialing: planCtx.isTrialing,
      trialEndsAt: planCtx.trialEndsAt ? planCtx.trialEndsAt.toISOString() : null,
      currentPeriodEnd: planCtx.currentPeriodEnd ? planCtx.currentPeriodEnd.toISOString() : null,
      monthlyEquivalentCents: stepfieldMonthlyCents,
    };

    const snapByConn = new Map<string, (typeof rows)[number]>();
    for (const r of deduped) {
      if (r.providerConnectionId && !snapByConn.has(r.providerConnectionId)) {
        snapByConn.set(r.providerConnectionId, r);
      }
    }

    const connectedAccounts = conns.map((cn) => {
      const snap = snapByConn.get(cn.id);
      const bd = (snap?.breakdown ?? {}) as Record<string, unknown>;
      const planName =
        typeof bd.planName === "string"
          ? bd.planName
          : cn.provider === "coolify"
            ? "Self-hosted"
            : "Connected";
      const planTier =
        typeof bd.planTier === "string"
          ? bd.planTier
          : cn.provider === "coolify"
            ? "self_hosted"
            : "unknown";
      const baseMonthlyCents =
        typeof bd.baseMonthlyCents === "number" ? bd.baseMonthlyCents : (snap?.amountCents ?? 0);
      const usageCents = typeof bd.usageCents === "number" ? bd.usageCents : 0;
      const overageCents = typeof bd.overageCents === "number" ? bd.overageCents : 0;
      const statusNote = typeof bd.statusNote === "string" ? bd.statusNote : null;
      const meters = Array.isArray(bd.meters)
        ? (bd.meters as Array<{
            label: string;
            used: string;
            limit?: string;
            overage?: boolean;
          }>)
        : [];
      return {
        connectionId: cn.id,
        provider: cn.provider as ProviderId,
        displayName: cn.displayName,
        status: cn.status,
        planName,
        planTier,
        amountCents: snap?.amountCents ?? 0,
        baseMonthlyCents,
        usageCents,
        overageCents,
        currency: snap?.currency ?? "USD",
        statusNote,
        meters,
        recordedAt: snap ? snap.recordedAt.toISOString() : null,
      };
    });

    let baseMonthlyCents = projectId ? 0 : stepfieldMonthlyCents;
    let usageCents = 0;
    let overageCents = 0;
    let totalMonthlyCents = projectId ? 0 : stepfieldMonthlyCents;
    for (const r of deduped) {
      const bd = (r.breakdown ?? {}) as Record<string, unknown>;
      totalMonthlyCents += r.amountCents;
      baseMonthlyCents +=
        typeof bd.baseMonthlyCents === "number" ? bd.baseMonthlyCents : r.amountCents;
      usageCents += typeof bd.usageCents === "number" ? bd.usageCents : 0;
      overageCents += typeof bd.overageCents === "number" ? bd.overageCents : 0;
    }

    return c.json({
      items: deduped.map((r) => ({
        ...r,
        periodStart: r.periodStart.toISOString(),
        periodEnd: r.periodEnd.toISOString(),
        recordedAt: r.recordedAt.toISOString(),
      })),
      stepfieldPlan,
      connectedAccounts,
      summary: {
        totalMonthlyCents,
        baseMonthlyCents,
        usageCents,
        overageCents,
        overageProvidersCount: connectedAccounts.filter((a) => a.overageCents > 0).length,
      },
    });
  });

  router.post("/spend/refresh", requireOrgAuth(api, { spend: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const orgId = actor.organizationId;
    const conns = await api.db
      .select()
      .from(providerConnections)
      .where(
        and(
          eq(providerConnections.organizationId, orgId),
          eq(providerConnections.status, "active"),
        ),
      );
    let updated = 0;
    await Promise.allSettled(
      conns.map(async (conn) => {
        const creds = await getFreshCredentials(api, conn);
        updated += await syncConnectionSpend(api, orgId, conn, creds);
      }),
    );
    return c.json({ ok: true, updated });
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
    changed: boolean;
  }> {
    const connector = getConnector(targetSvc.provider as ProviderId);
    if (!connector?.getDeploymentStatus) {
      return {
        deploymentId: deploymentIdHint ?? null,
        status: null,
        serviceStatus: targetSvc.status,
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

      if (targetSvc.status !== nextSvcStatus) {
        await api.db
          .update(services)
          .set({
            status: nextSvcStatus,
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
        changed,
      };
    } catch {
      return {
        deploymentId: deploymentIdHint ?? null,
        status: null,
        serviceStatus: targetSvc.status,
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
      const MAX_SEEN_ENTRIES = 2_000;
      const seenIds = new Set<string>();
      const seenFingerprints = new Set<string>();
      const rememberBounded = (set: Set<string>, value: string) => {
        if (set.size >= MAX_SEEN_ENTRIES) {
          const oldest = set.values().next().value;
          if (oldest !== undefined) set.delete(oldest);
        }
        set.add(value);
      };
      let lastStatusKey = "";
      let isInitialPoll = true;
      let lastTailAtMs = Date.now() - 3_600_000;
      let closed = false;
      let busy = false;
      let pollTimer: ReturnType<typeof setInterval> | null = null;
      let hbTimer: ReturnType<typeof setInterval> | null = null;
      let resolveDone: (() => void) | null = null;

      const teardown = () => {
        if (closed) return;
        closed = true;
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        if (hbTimer) {
          clearInterval(hbTimer);
          hbTimer = null;
        }
        resolveDone?.();
      };

      const safeWriteSSE = async (payload: { event: string; data: string }) => {
        if (closed) return false;
        try {
          await stream.writeSSE(payload);
          return true;
        } catch {
          teardown();
          return false;
        }
      };

      const parseLiveHttpFields = (msg: string) => {
        const trimmed = msg.trim();
        if (!trimmed.startsWith("{")) return {};
        try {
          const parsed = JSON.parse(trimmed) as Record<string, unknown>;
          const req =
            parsed.req && typeof parsed.req === "object"
              ? (parsed.req as Record<string, unknown>)
              : null;
          const method =
            typeof parsed.method === "string"
              ? parsed.method
              : typeof req?.method === "string"
                ? req.method
                : null;
          const routePattern =
            typeof parsed.routePattern === "string"
              ? parsed.routePattern
              : typeof parsed.path === "string"
                ? parsed.path
                : typeof req?.url === "string"
                  ? req.url
                  : null;
          const statusRaw = Number(parsed.statusCode ?? parsed.status ?? NaN);
          const statusCode =
            Number.isInteger(statusRaw) && statusRaw >= 100 && statusRaw <= 599
              ? statusRaw
              : null;
          const durationMs =
            typeof parsed.durationMs === "number" && Number.isFinite(parsed.durationMs)
              ? Math.round(parsed.durationMs)
              : null;
          return { method, routePattern, statusCode, durationMs };
        } catch {
          return {};
        }
      };

      const emitBatch = async () => {
        if (closed || busy) return;
        busy = true;
        try {
        const [svcRows, conns] = await Promise.all([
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

        if (targetSvc) {
          if (isInitialPoll && api.telemetry.clickhouse.isConfigured()) {
            try {
              const chPage = await api.telemetry.clickhouse.queryLogsPage({
                orgId: actor.organizationId,
                projectId,
                serviceId: targetSvc.id,
                since: new Date(Date.now() - 24 * 3_600_000),
                limit,
                offset: 0,
              });
              for (const row of chPage.items) {
                batch.push({
                  id: row.id,
                  timestamp: row.timestamp,
                  level: row.level,
                  provider: row.provider,
                  serviceId: row.serviceId,
                  serviceName: row.serviceName || targetSvc.name,
                  deploymentId: row.deploymentId,
                  routePattern: row.routePattern,
                  method: row.method,
                  statusCode: row.statusCode,
                  durationMs: row.durationMs,
                  message: row.message,
                });
              }
            } catch {
              // Fall back to live connector tailing if ClickHouse query fails
            }
          }

          const conn =
            (targetSvc.providerConnectionId
              ? conns.find((cn) => cn.id === targetSvc.providerConnectionId)
              : undefined) ?? conns.find((cn) => cn.provider === targetSvc.provider);
          const connector = conn ? getConnector(targetSvc.provider as ProviderId) : null;
          if (conn && connector) {
            const liveState = await reconcileLiveServiceStatus(
              actor.organizationId,
              targetSvc,
              conn,
              deploymentId,
            );
            const statusKey = `${liveState.status ?? ""}:${liveState.serviceStatus}`;
            if (statusKey !== lastStatusKey) {
              lastStatusKey = statusKey;
              await safeWriteSSE({
                event: "status",
                data: JSON.stringify({
                  serviceId: targetSvc.id,
                  deploymentId: liveState.deploymentId,
                  deploymentStatus: liveState.status,
                  serviceStatus: liveState.serviceStatus,
                }),
              });
            }

            try {
              const creds = await getFreshCredentials(api, conn);
              const pollSince = isInitialPoll
                ? new Date(Date.now() - 3_600_000)
                : new Date(lastTailAtMs - 15_000);
              const pollStartedMs = Date.now();
              const providerLogs = await connector.tailLogs(creds, {
                resourceId: targetSvc.externalId,
                deploymentId: deploymentId ?? liveState.deploymentId ?? undefined,
                limit,
                since: pollSince,
                serviceKind: targetSvc.kind as import("@stepfield/connectors").SyncedService["kind"],
                metadata: (targetSvc.metadata ?? {}) as Record<string, unknown>,
              });
              lastTailAtMs = pollStartedMs;
              for (const item of providerLogs) {
                const redacted = redactSecrets(item.message);
                const parsedHttp = parseLiveHttpFields(redacted);
                batch.push({
                  id: item.id,
                  timestamp: item.timestamp,
                  level: item.level,
                  provider: conn.provider,
                  serviceId: targetSvc.id,
                  serviceName: targetSvc.name,
                  deploymentId: item.deploymentId,
                  ...parsedHttp,
                  message: redacted,
                });
              }
            } catch {
              // Keep stream alive cleanly even if a single poll fails
            }
          }
        }

        isInitialPoll = false;
        batch.sort((a, b) => (a.timestamp > b.timestamp ? 1 : -1));
        const fresh = batch.filter((entry) => {
          const fp = `${entry.timestamp.slice(0, 19)}|${entry.message.slice(0, 160)}`;
          if (seenIds.has(entry.id) || seenFingerprints.has(fp)) return false;
          rememberBounded(seenIds, entry.id);
          rememberBounded(seenFingerprints, fp);
          return true;
        });

        if (fresh.length > 0 && !closed) {
          await safeWriteSSE({
            event: "logs",
            data: JSON.stringify({ items: fresh }),
          });
        }
        } finally {
          busy = false;
        }
      };

      if (
        !(await safeWriteSSE({
          event: "connected",
          data: JSON.stringify({ serviceId, projectId }),
        }))
      ) {
        return;
      }

      await emitBatch();
      if (closed) return;

      pollTimer = setInterval(() => {
        void emitBatch();
      }, 4_000);

      hbTimer = setInterval(() => {
        if (!closed) {
          void safeWriteSSE({ event: "heartbeat", data: "{}" });
        }
      }, 20_000);

      await new Promise<void>((resolve) => {
        resolveDone = resolve;
        stream.onAbort(() => {
          teardown();
        });
      });
    });
  });

  router.get("/logs", requireOrgAuth(api, { deployment: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const deploymentId = c.req.query("deploymentId")?.trim() || undefined;
    const projectId = c.req.query("projectId")?.trim() || null;
    const serviceId = c.req.query("serviceId")?.trim() || null;
    const providerRaw = c.req.query("provider")?.trim() || null;
    const provider = providerRaw && providerRaw !== "all" ? (providerRaw as ProviderId) : null;
    const routePattern = c.req.query("routePattern")?.trim() || null;
    const search = c.req.query("search")?.trim() || null;
    const rawLevel = c.req.query("level")?.trim() || null;
    const level =
      rawLevel === "info" || rawLevel === "warn" || rawLevel === "error" ? rawLevel : null;
    const rawStatusClass = c.req.query("statusClass")?.trim() || null;
    const statusClass =
      rawStatusClass === "2xx" ||
      rawStatusClass === "3xx" ||
      rawStatusClass === "4xx" ||
      rawStatusClass === "5xx"
        ? rawStatusClass
        : null;
    const rangeParam = c.req.query("range")?.trim() || "all";

    const rawPage = Number(c.req.query("page") ?? 1);
    const rawPageSize = Number(c.req.query("pageSize") ?? c.req.query("limit") ?? 50);
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const pageSize =
      Number.isFinite(rawPageSize) && rawPageSize >= 1
        ? Math.min(200, Math.floor(rawPageSize))
        : 50;
    const offset = (page - 1) * pageSize;

    const planCtx = await getOrgPlanContext(api.db, actor.organizationId);
    const retentionDays = planCtx.entitlements.logRetentionDays;
    const retentionMs = retentionDays * 86_400_000;
    const rangeMsMap: Record<string, number> = {
      "1h": 3_600_000,
      "6h": 6 * 3_600_000,
      "24h": 86_400_000,
      "7d": 7 * 86_400_000,
      "30d": 30 * 86_400_000,
    };
    const requestedWindowMs = rangeMsMap[rangeParam] ?? retentionMs;
    const effectiveSince = new Date(Date.now() - Math.min(requestedWindowMs, retentionMs));

    // 1. Strictly prefer ClickHouse persistent plan-retained redacted logs (enforces org plan retentionDays)
    if (api.telemetry.clickhouse.isConfigured() && !deploymentId) {
      try {
        const projectSvcIds =
          projectId && !serviceId
            ? await listProjectServiceIds(api.db, actor.organizationId, projectId)
            : [];
        const chPage = await api.telemetry.clickhouse.queryLogsPage({
          orgId: actor.organizationId,
          projectId,
          serviceId,
          serviceIds: projectSvcIds.length > 0 ? projectSvcIds : undefined,
          provider,
          level,
          statusClass,
          routePattern,
          search,
          since: effectiveSince,
          limit: pageSize,
          offset,
        });
        const totalPages = Math.max(1, Math.ceil(chPage.total / pageSize));
        return c.json({
          items: chPage.items.map((row) => ({
            id: row.id,
            timestamp: row.timestamp,
            level: row.level,
            provider: row.provider,
            serviceId: row.serviceId,
            serviceName: row.serviceName,
            deploymentId: row.deploymentId,
            routePattern: row.routePattern,
            method: row.method,
            statusCode: row.statusCode,
            durationMs: row.durationMs,
            message: row.message,
          })),
          page,
          pageSize,
          total: chPage.total,
          totalPages,
          countsByLevel: chPage.countsByLevel,
          retentionDays,
          planTier: planCtx.plan,
          source: "clickhouse" as const,
        });
      } catch {
        // Gracefully fall through to live provider tailing only when ClickHouse is unreachable.
      }
    }

    const limit = pageSize;

    const entries: LogEntry[] = [];

    const [scopedSvcs, conns] = await Promise.all([
      serviceId
        ? api.db
            .select()
            .from(services)
            .where(and(eq(services.organizationId, actor.organizationId), eq(services.id, serviceId)))
        : projectId
          ? listProjectServices(api.db, actor.organizationId, projectId)
          : api.db
              .select()
              .from(services)
              .where(eq(services.organizationId, actor.organizationId)),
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

    const connById = new Map<string, typeof providerConnections.$inferSelect>();
    const connByProvider = new Map<string, typeof providerConnections.$inferSelect>();
    for (const conn of conns) {
      connById.set(conn.id, conn);
      if (!connByProvider.has(conn.provider)) connByProvider.set(conn.provider, conn);
    }

    if (serviceId) {
      const targetSvc = scopedSvcs[0];
      if (targetSvc) {
        const conn =
          (targetSvc.providerConnectionId ? connById.get(targetSvc.providerConnectionId) : undefined) ??
          connByProvider.get(targetSvc.provider);
        const connector = conn ? getConnector(targetSvc.provider as ProviderId) : null;
        if (conn && connector) {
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
              since: effectiveSince,
              serviceKind: targetSvc.kind as import("@stepfield/connectors").SyncedService["kind"],
              metadata: (targetSvc.metadata ?? {}) as Record<string, unknown>,
            });
            for (const item of batch) {
              entries.push({
                id: item.id,
                timestamp: item.timestamp,
                level: item.level,
                provider: conn.provider,
                serviceId: targetSvc.id,
                serviceName: targetSvc.name,
                deploymentId: item.deploymentId,
                message: redactSecrets(item.message),
              });
            }
          } catch {
            // Skip unreadable provider gracefully
          }
        }
      }
      entries.sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
      const allCount = entries.length;
      const countsByLevel = {
        all: allCount,
        info: entries.filter((e) => e.level === "info").length,
        warn: entries.filter((e) => e.level === "warn").length,
        error: entries.filter((e) => e.level === "error").length,
      };
      const filtered = entries.filter((e) => {
        if (level && e.level !== level) return false;
        if (search && !e.message.toLowerCase().includes(search.toLowerCase())) return false;
        return true;
      });
      return c.json({
        items: filtered.slice(0, limit),
        page: 1,
        pageSize: limit,
        total: filtered.length,
        totalPages: 1,
        countsByLevel,
        retentionDays,
        planTier: planCtx.plan,
        source: "live_tail" as const,
      });
    }

    if (projectId) {
      for (const svc of scopedSvcs.slice(0, 8)) {
        const conn =
          (svc.providerConnectionId ? connById.get(svc.providerConnectionId) : undefined) ??
          connByProvider.get(svc.provider);
        const connector = conn ? getConnector(svc.provider as ProviderId) : null;
        if (!conn || !connector) continue;
        try {
          const creds = await getFreshCredentials(api, conn);
          const batch = await connector.tailLogs(creds, {
            resourceId: svc.externalId,
            deploymentId,
            limit: Math.min(40, limit),
            since: effectiveSince,
            serviceKind: svc.kind as import("@stepfield/connectors").SyncedService["kind"],
            metadata: (svc.metadata ?? {}) as Record<string, unknown>,
          });
          for (const item of batch) {
            entries.push({
              id: item.id,
              timestamp: item.timestamp,
              level: item.level,
              provider: conn.provider,
              serviceId: svc.id,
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
      return c.json({
        items: entries.slice(0, limit),
        retentionDays,
        planTier: planCtx.plan,
        source: "live_tail" as const,
      });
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
    return c.json({
      items: entries.slice(0, limit),
      retentionDays,
      planTier: planCtx.plan,
      source: "live_tail" as const,
    });
  });

  return router;
}
