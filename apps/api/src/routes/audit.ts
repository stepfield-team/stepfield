import type { AuditCategory } from "@stepfield/contracts";
import {
  agentPolicies,
  auditEvents,
  incidents,
  projects,
  providerConnections,
  services,
  user,
} from "@stepfield/db/schema";
import { and, count, desc, eq, gte, inArray, sql } from "@stepfield/db/operators";
import { Hono } from "hono";
import type { ApiEnvVariables, ApiServices } from "../context";
import { getOrgPlanContext } from "../lib/billing";
import { requireOrgAuth } from "../middleware/auth";

function classifyAuditCategory(action: string, resourceType: string): AuditCategory {
  if (action.startsWith("board.")) return "board";
  if (action.startsWith("project.") || action.startsWith("service.")) return "projects";
  if (action.startsWith("connection.")) return "connections";
  if (action.startsWith("incident.")) return "incidents";
  if (action.startsWith("billing.")) return "billing";
  if (action.startsWith("policy.") || action.startsWith("mcp.") || resourceType === "agent_policy") {
    return "mcp";
  }
  return "security";
}

function strMeta(meta: Record<string, unknown>, key: string): string | null {
  const v = meta[key];
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function numMeta(meta: Record<string, unknown>, key: string): number | null {
  const v = meta[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function describeAuditEvent(args: {
  action: string;
  resourceType: string;
  resourceId: string | null;
  metadata: Record<string, unknown>;
  resolvedResourceName: string | null;
}): { title: string; summary: string; resourceLabel: string } {
  const { action, resourceType, resourceId, metadata, resolvedResourceName } = args;
  const displayName = strMeta(metadata, "displayName");
  const provider = strMeta(metadata, "provider");
  const slug = strMeta(metadata, "slug");
  const repoFullName = strMeta(metadata, "repoFullName");
  const status = strMeta(metadata, "status");
  const targetPlan = strMeta(metadata, "targetPlan") ?? strMeta(metadata, "plan");

  const defaultResLabel =
    resolvedResourceName ??
    displayName ??
    slug ??
    provider ??
    (resourceType === "organization"
      ? "Workspace"
      : resourceType === "provider_connection"
        ? "Provider connection"
        : resourceType.replaceAll("_", " "));

  switch (action) {
    case "project.created":
      return {
        title: "Created project",
        summary: repoFullName
          ? `Connected repository ${repoFullName}`
          : `Created ${defaultResLabel}`,
        resourceLabel: defaultResLabel,
      };
    case "project.updated":
      return {
        title: "Updated project settings",
        summary: `Modified configuration for ${defaultResLabel}`,
        resourceLabel: defaultResLabel,
      };
    case "project.deleted":
      return {
        title: "Deleted project",
        summary: `Removed ${slug ?? defaultResLabel} and its tracked project data`,
        resourceLabel: slug ?? defaultResLabel,
      };
    case "board.services_linked": {
      const linked = numMeta(metadata, "linkedCount") ?? (Array.isArray(metadata.serviceIds) ? metadata.serviceIds.length : null);
      return {
        title: "Mapped services on Infra Board",
        summary: linked
          ? `Linked ${linked} service${linked === 1 ? "" : "s"} onto ${defaultResLabel}`
          : `Updated service mappings on ${defaultResLabel}`,
        resourceLabel: defaultResLabel,
      };
    }
    case "board.service_unlinked":
      return {
        title: "Removed service from Infra Board",
        summary: `Detached a service from ${defaultResLabel}`,
        resourceLabel: defaultResLabel,
      };
    case "service.linked_to_project":
      return {
        title: "Assigned service to project",
        summary: `Linked ${defaultResLabel} to a project`,
        resourceLabel: defaultResLabel,
      };
    case "service.unlinked_from_project":
      return {
        title: "Unlinked service from project",
        summary: `Detached ${defaultResLabel} from its project`,
        resourceLabel: defaultResLabel,
      };
    case "connection.created":
      return {
        title: "Connected provider",
        summary: `Added read-only ${displayName ?? provider ?? "provider"} connection`,
        resourceLabel: displayName ?? resolvedResourceName ?? provider ?? "Connection",
      };
    case "connection.reconnected":
    case "connection.updated":
      return {
        title: "Reconnected provider",
        summary: `Refreshed credentials for ${displayName ?? provider ?? "provider"}`,
        resourceLabel: displayName ?? resolvedResourceName ?? provider ?? "Connection",
      };
    case "connection.synced": {
      const svcs = numMeta(metadata, "servicesSynced");
      const deps = numMeta(metadata, "deploymentsSynced");
      const errMsg = strMeta(metadata, "message");
      return {
        title: status === "error" ? "Provider sync failed" : "Synced provider",
        summary:
          status === "error" && errMsg
            ? errMsg
            : svcs !== null
              ? `Synced ${svcs} service${svcs === 1 ? "" : "s"}${deps ? ` and ${deps} deployment${deps === 1 ? "" : "s"}` : ""}`
              : `Completed sync for ${defaultResLabel}`,
        resourceLabel: resolvedResourceName ?? displayName ?? provider ?? "Connection",
      };
    }
    case "connection.deleted":
      return {
        title: "Disconnected provider",
        summary: `Removed ${provider ?? defaultResLabel} credentials from vault`,
        resourceLabel: provider ?? defaultResLabel,
      };
    case "incident.updated":
      return {
        title:
          status === "resolved"
            ? "Resolved incident"
            : status === "investigating"
              ? "Started investigating incident"
              : "Reopened incident",
        summary: resolvedResourceName
          ? `${resolvedResourceName}`
          : status
            ? `Updated incident status to ${status}`
            : "Updated incident status",
        resourceLabel: resolvedResourceName ?? (resourceId ? `Incident #${resourceId.slice(0, 6)}` : "Incident"),
      };
    case "policy.updated":
      return {
        title: "Updated MCP agent policy",
        summary: `Updated read-only agent rules for ${defaultResLabel}`,
        resourceLabel: defaultResLabel,
      };
    case "billing.checkout_started":
    case "billing.upgrade_checkout_started":
      return {
        title: "Started plan checkout",
        summary: targetPlan ? `Initiated checkout for ${targetPlan} plan` : "Opened subscription checkout",
        resourceLabel: "Workspace billing",
      };
    case "billing.checkout_verified":
    case "billing.subscription_verified":
      return {
        title: "Activated workspace plan",
        summary: targetPlan ? `Confirmed ${targetPlan} subscription` : "Verified active subscription",
        resourceLabel: "Workspace billing",
      };
    case "billing.plan_change_scheduled":
      return {
        title: "Scheduled plan change",
        summary: targetPlan ? `Scheduled switch to ${targetPlan} at period end` : "Scheduled upcoming plan change",
        resourceLabel: "Workspace billing",
      };
    case "billing.scheduled_plan_change_canceled":
      return {
        title: "Canceled scheduled plan change",
        summary: "Kept current subscription plan active",
        resourceLabel: "Workspace billing",
      };
    case "billing.subscription_cancel_scheduled":
      return {
        title: "Scheduled subscription cancellation",
        summary: "Subscription will end at the current billing period",
        resourceLabel: "Workspace billing",
      };
    case "billing.subscription_resumed":
      return {
        title: "Resumed subscription",
        summary: "Re-enabled automatic renewal for workspace plan",
        resourceLabel: "Workspace billing",
      };
    case "billing.refund_requested":
      return {
        title: "Requested 7-day refund",
        summary: "Canceled subscription and submitted full refund request",
        resourceLabel: "Workspace billing",
      };
    case "spend.plan_changed": {
      const prevPlan = strMeta(metadata, "previousPlan");
      const nextPlan = strMeta(metadata, "nextPlan");
      return {
        title: "Detected provider plan change",
        summary:
          prevPlan && nextPlan
            ? `${provider ?? defaultResLabel} changed from ${prevPlan} to ${nextPlan}`
            : `Updated detected plan for ${provider ?? defaultResLabel}`,
        resourceLabel: resolvedResourceName ?? provider ?? defaultResLabel,
      };
    }
    default: {
      const readableAction = action
        .replace(/[._]+/g, " ")
        .replace(/^\w/, (ch) => ch.toUpperCase());
      return {
        title: readableAction,
        summary: defaultResLabel,
        resourceLabel: defaultResLabel,
      };
    }
  }
}

export function createAuditRouter(api: ApiServices) {
  const router = new Hono<{ Variables: ApiEnvVariables }>();

  router.get("/", requireOrgAuth(api, { auditLog: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const orgId = actor.organizationId;
    const planCtx = await getOrgPlanContext(api.db, orgId);
    const retentionDays = planCtx.entitlements.auditRetentionDays;
    const retentionMs = retentionDays * 86_400_000;

    const categoryFilter = c.req.query("category")?.trim() || "all";
    const actorTypeFilter = c.req.query("actorType")?.trim() || "all";
    const searchFilter = c.req.query("search")?.trim() || "";
    const rangeParam = c.req.query("range")?.trim() || "all";
    const rawPage = Number(c.req.query("page") ?? 1);
    const rawPageSize = Number(c.req.query("pageSize") ?? c.req.query("limit") ?? 25);
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const pageSize =
      Number.isFinite(rawPageSize) && rawPageSize >= 1
        ? Math.min(100, Math.floor(rawPageSize))
        : 25;
    const offset = (page - 1) * pageSize;

    const rangeMsMap: Record<string, number> = {
      "24h": 86_400_000,
      "7d": 7 * 86_400_000,
      "30d": 30 * 86_400_000,
      "90d": 90 * 86_400_000,
    };
    const requestedWindowMs = rangeMsMap[rangeParam] ?? retentionMs;
    const cutoff = new Date(Date.now() - Math.min(requestedWindowMs, retentionMs));

    const baseConditions = [
      eq(auditEvents.organizationId, orgId),
      gte(auditEvents.createdAt, cutoff),
    ];

    if (
      actorTypeFilter === "user" ||
      actorTypeFilter === "agent" ||
      actorTypeFilter === "api_key" ||
      actorTypeFilter === "system"
    ) {
      baseConditions.push(eq(auditEvents.actorType, actorTypeFilter));
    }

    if (searchFilter) {
      const pattern = `%${searchFilter.replace(/[%_\\]/g, "\\$&")}%`;
      baseConditions.push(
        sql`(
          ${auditEvents.action} ILIKE ${pattern}
          OR ${auditEvents.resourceType} ILIKE ${pattern}
          OR coalesce(${auditEvents.resourceId}, '') ILIKE ${pattern}
          OR ${auditEvents.metadata}::text ILIKE ${pattern}
        )`,
      );
    }

    const filteredConditions = [...baseConditions];
    if (categoryFilter === "projects") {
      filteredConditions.push(
        sql`(${auditEvents.action} LIKE 'project.%' OR ${auditEvents.action} LIKE 'service.%' OR ${auditEvents.action} LIKE 'board.%')`,
      );
    } else if (categoryFilter === "connections") {
      filteredConditions.push(sql`${auditEvents.action} LIKE 'connection.%'`);
    } else if (categoryFilter === "incidents") {
      filteredConditions.push(sql`${auditEvents.action} LIKE 'incident.%'`);
    } else if (categoryFilter === "billing") {
      filteredConditions.push(
        sql`(${auditEvents.action} LIKE 'billing.%' OR ${auditEvents.action} LIKE 'spend.%')`,
      );
    } else if (categoryFilter === "mcp") {
      filteredConditions.push(
        sql`(${auditEvents.action} LIKE 'policy.%' OR ${auditEvents.action} LIKE 'mcp.%' OR ${auditEvents.resourceType} = 'agent_policy')`,
      );
    }

    const [rows, totalRows, allCountRows] = await Promise.all([
      api.db
        .select({
          id: auditEvents.id,
          organizationId: auditEvents.organizationId,
          actorUserId: auditEvents.actorUserId,
          actorType: auditEvents.actorType,
          actorId: auditEvents.actorId,
          action: auditEvents.action,
          resourceType: auditEvents.resourceType,
          resourceId: auditEvents.resourceId,
          requestId: auditEvents.requestId,
          metadata: auditEvents.metadata,
          createdAt: auditEvents.createdAt,
        })
        .from(auditEvents)
        .where(and(...filteredConditions))
        .orderBy(desc(auditEvents.createdAt))
        .limit(pageSize)
        .offset(offset),
      api.db
        .select({ v: count() })
        .from(auditEvents)
        .where(and(...filteredConditions)),
      api.db
        .select({
          action: auditEvents.action,
          resourceType: auditEvents.resourceType,
          cnt: count(),
        })
        .from(auditEvents)
        .where(and(...baseConditions))
        .groupBy(auditEvents.action, auditEvents.resourceType),
    ]);

    const total = Number(totalRows[0]?.v ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    const countsByCategory = {
      all: 0,
      projects: 0,
      connections: 0,
      incidents: 0,
      billing: 0,
      mcp: 0,
    };
    for (const r of allCountRows) {
      const n = Number(r.cnt ?? 0);
      countsByCategory.all += n;
      const cat = classifyAuditCategory(r.action, r.resourceType);
      if (cat === "projects" || cat === "board") countsByCategory.projects += n;
      else if (cat === "connections") countsByCategory.connections += n;
      else if (cat === "incidents") countsByCategory.incidents += n;
      else if (cat === "billing") countsByCategory.billing += n;
      else if (cat === "mcp") countsByCategory.mcp += n;
    }

    // Batch-resolve actor names & human resource names with zero N+1 queries
    const userIds = Array.from(
      new Set(
        rows
          .map((r) => r.actorUserId ?? (r.actorType === "user" ? r.actorId : null))
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const projectIds = Array.from(
      new Set(
        rows
          .filter((r) => r.resourceType === "project" && r.resourceId)
          .map((r) => r.resourceId!),
      ),
    );
    const connIds = Array.from(
      new Set(
        rows
          .filter((r) => r.resourceType === "provider_connection" && r.resourceId)
          .map((r) => r.resourceId!),
      ),
    );
    const svcIds = Array.from(
      new Set(
        rows
          .filter((r) => r.resourceType === "service" && r.resourceId)
          .map((r) => r.resourceId!),
      ),
    );
    const incIds = Array.from(
      new Set(
        rows
          .filter((r) => r.resourceType === "incident" && r.resourceId)
          .map((r) => r.resourceId!),
      ),
    );
    const policyIds = Array.from(
      new Set(
        rows
          .filter((r) => r.resourceType === "agent_policy" && r.resourceId)
          .map((r) => r.resourceId!),
      ),
    );

    const [userRows, projectRows, connRows, svcRows, incRows, policyRows] = await Promise.all([
      userIds.length > 0
        ? api.db
            .select({ id: user.id, name: user.name, email: user.email })
            .from(user)
            .where(inArray(user.id, userIds))
        : Promise.resolve([]),
      projectIds.length > 0
        ? api.db
            .select({ id: projects.id, name: projects.name })
            .from(projects)
            .where(and(eq(projects.organizationId, orgId), inArray(projects.id, projectIds)))
        : Promise.resolve([]),
      connIds.length > 0
        ? api.db
            .select({ id: providerConnections.id, displayName: providerConnections.displayName })
            .from(providerConnections)
            .where(
              and(
                eq(providerConnections.organizationId, orgId),
                inArray(providerConnections.id, connIds),
              ),
            )
        : Promise.resolve([]),
      svcIds.length > 0
        ? api.db
            .select({ id: services.id, name: services.name })
            .from(services)
            .where(and(eq(services.organizationId, orgId), inArray(services.id, svcIds)))
        : Promise.resolve([]),
      incIds.length > 0
        ? api.db
            .select({ id: incidents.id, title: incidents.title })
            .from(incidents)
            .where(and(eq(incidents.organizationId, orgId), inArray(incidents.id, incIds)))
        : Promise.resolve([]),
      policyIds.length > 0
        ? api.db
            .select({ id: agentPolicies.id, name: agentPolicies.name })
            .from(agentPolicies)
            .where(
              and(eq(agentPolicies.organizationId, orgId), inArray(agentPolicies.id, policyIds)),
            )
        : Promise.resolve([]),
    ]);

    const userById = new Map(userRows.map((u) => [u.id, u]));
    const projectById = new Map(projectRows.map((p) => [p.id, p.name]));
    const connById = new Map(connRows.map((cn) => [cn.id, cn.displayName]));
    const svcById = new Map(svcRows.map((s) => [s.id, s.name]));
    const incById = new Map(incRows.map((i) => [i.id, i.title]));
    const policyById = new Map(policyRows.map((p) => [p.id, p.name]));

    const items = rows.map((r) => {
      const uid = r.actorUserId ?? (r.actorType === "user" ? r.actorId : null);
      const u = uid ? userById.get(uid) : undefined;
      const actorLabel = u
        ? u.name?.trim() || u.email
        : r.actorType === "system"
          ? "Stepfield System"
          : r.actorType === "agent"
            ? "MCP Agent"
            : r.actorType === "api_key"
              ? "API Key"
              : "Team member";

      let resolvedResourceName: string | null = null;
      if (r.resourceId) {
        if (r.resourceType === "project") resolvedResourceName = projectById.get(r.resourceId) ?? null;
        else if (r.resourceType === "provider_connection")
          resolvedResourceName = connById.get(r.resourceId) ?? null;
        else if (r.resourceType === "service") resolvedResourceName = svcById.get(r.resourceId) ?? null;
        else if (r.resourceType === "incident") resolvedResourceName = incById.get(r.resourceId) ?? null;
        else if (r.resourceType === "agent_policy")
          resolvedResourceName = policyById.get(r.resourceId) ?? null;
      }

      const described = describeAuditEvent({
        action: r.action,
        resourceType: r.resourceType,
        resourceId: r.resourceId,
        metadata: r.metadata ?? {},
        resolvedResourceName,
      });

      return {
        ...r,
        createdAt: r.createdAt.toISOString(),
        title: described.title,
        summary: described.summary,
        category: classifyAuditCategory(r.action, r.resourceType),
        actorLabel,
        actorEmail: u?.email ?? null,
        resourceLabel: described.resourceLabel,
      };
    });

    return c.json({
      items,
      page,
      pageSize,
      total,
      totalPages,
      countsByCategory,
      retentionDays,
      planTier: planCtx.plan,
    });
  });

  return router;
}
