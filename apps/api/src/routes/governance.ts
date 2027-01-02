import { recordAuditEvent } from "@stepfield/auth/hooks";
import {
  MCP_PROMPT_CATALOG,
  MCP_RESOURCE_CATALOG,
  MCP_SCOPES,
  MCP_TOOL_CATALOG,
  UpdateAgentPolicySchema,
  type McpScope,
  type McpToolStatus,
} from "@stepfield/contracts";
import { agentPolicies, auditEvents } from "@stepfield/db/schema";
import { and, desc, eq } from "@stepfield/db/operators";
import { Hono } from "hono";
import type { ApiEnvVariables, ApiServices } from "../context";
import { getOrgPlanContext } from "../lib/billing";
import { requireOrgAuth } from "../middleware/auth";

const SCOPE_META: Record<McpScope, { label: string; description: string }> = {
  "releases:read": {
    label: "Releases & topology",
    description:
      "Read mapped services, provider deployments, analytics summaries, and commit links.",
  },
  "logs:read": {
    label: "Logs & traces",
    description:
      "Tail redacted logs, fetch distributed trace waterfalls, search error clusters, and run safe telemetry queries.",
  },
  "spend:read": {
    label: "Spend snapshots",
    description: "Inspect cross-provider infrastructure spend totals recorded for the workspace.",
  },
};

export function createGovernanceRouter(api: ApiServices) {
  const router = new Hono<{ Variables: ApiEnvVariables }>();

  router.get("/mcp/overview", requireOrgAuth(api, { policy: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const [planCtx, [defaultPolicy], activityRows] = await Promise.all([
      getOrgPlanContext(api.db, actor.organizationId),
      api.db
        .select()
        .from(agentPolicies)
        .where(
          and(
            eq(agentPolicies.organizationId, actor.organizationId),
            eq(agentPolicies.isDefault, true),
          ),
        )
        .limit(1),
      api.db
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, actor.organizationId),
            eq(auditEvents.actorType, "agent"),
          ),
        )
        .orderBy(desc(auditEvents.createdAt))
        .limit(20),
    ]);

    const clickhouseConfigured = api.telemetry.clickhouse.isConfigured();
    const policyAllowsRead = defaultPolicy ? defaultPolicy.allowReadTools : true;
    const rawPolicyScopes = defaultPolicy?.allowedScopes ?? [];
    const scopeSet =
      rawPolicyScopes.length > 0
        ? new Set(rawPolicyScopes)
        : new Set<string>(MCP_SCOPES);

    const tools: McpToolStatus[] = MCP_TOOL_CATALOG.map((tool) => {
      const missingScopes = tool.requiredScopes.filter((scope) => !scopeSet.has(scope));

      if (!policyAllowsRead) {
        return {
          ...tool,
          requiredScopes: [...tool.requiredScopes],
          available: false,
          status: "paused",
          blockedReason: "Read tools are paused by the workspace agent policy.",
          missingScopes,
        };
      }

      if (missingScopes.length > 0) {
        return {
          ...tool,
          requiredScopes: [...tool.requiredScopes],
          available: false,
          status: "scope_disabled",
          blockedReason: `Disabled by scope policy: missing ${missingScopes.join(", ")}.`,
          missingScopes,
        };
      }

      if (tool.requiresClickHouse && !clickhouseConfigured) {
        return {
          ...tool,
          requiredScopes: [...tool.requiredScopes],
          available: false,
          status: "telemetry_unavailable",
          blockedReason: "Requires ClickHouse telemetry storage to be configured.",
          missingScopes: [],
        };
      }

      return {
        ...tool,
        requiredScopes: [...tool.requiredScopes],
        available: true,
        status: "available",
        blockedReason: null,
        missingScopes: [],
      };
    });

    const scopes = MCP_SCOPES.map((scope) => ({
      scope,
      label: SCOPE_META[scope].label,
      description: SCOPE_META[scope].description,
      toolCount: MCP_TOOL_CATALOG.filter((t) => t.requiredScopes.includes(scope)).length,
      enabled: policyAllowsRead && scopeSet.has(scope),
    }));

    const availableTools = tools.filter((t) => t.available).length;

    return c.json({
      endpoint: api.mcpResource,
      transport: "Streamable HTTP",
      authMethod: "OAuth 2.1 (CIMD + DCR)",
      serverVersion: "2.0.0",
      readOnlyMode: true,
      plan: planCtx.plan,
      canEditPolicies: planCtx.entitlements.customMcpPoliciesEnabled,
      clickhouseConfigured,
      policy: defaultPolicy
        ? {
            ...defaultPolicy,
            createdAt: defaultPolicy.createdAt.toISOString(),
            updatedAt: defaultPolicy.updatedAt.toISOString(),
          }
        : null,
      scopes,
      tools,
      prompts: MCP_PROMPT_CATALOG.map((p) => ({ ...p })),
      resources: MCP_RESOURCE_CATALOG.map((r) => ({
        ...r,
        requiredScopes: [...r.requiredScopes],
      })),
      summary: {
        totalTools: tools.length,
        availableTools,
        restrictedTools: tools.length - availableTools,
      },
      recentActivity: activityRows.map((row) => ({
        id: row.id,
        action: row.action,
        toolName: row.resourceId ?? row.action.replace(/^mcp\./, ""),
        clientId: row.actorId ?? "mcp-client",
        scopes: Array.isArray(row.metadata?.scopes)
          ? row.metadata.scopes.filter((s): s is string => typeof s === "string")
          : [],
        createdAt: row.createdAt.toISOString(),
      })),
    });
  });

  router.get("/policies", requireOrgAuth(api, { policy: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const rows = await api.db
      .select()
      .from(agentPolicies)
      .where(eq(agentPolicies.organizationId, actor.organizationId))
      .orderBy(desc(agentPolicies.isDefault), desc(agentPolicies.createdAt));

    return c.json({
      items: rows.map((p) => ({
        ...p,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
      })),
    });
  });

  router.patch("/policies/:id", requireOrgAuth(api, { policy: ["update"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");
    const planCtx = await getOrgPlanContext(api.db, actor.organizationId);
    if (!planCtx.entitlements.customMcpPoliciesEnabled) {
      return c.json(
        {
          error: {
            code: "plan_limit_reached",
            message:
              "Custom MCP agent policies require the Team plan. Upgrade to edit workspace policies.",
            requestId,
            plan: planCtx.plan,
          },
        },
        403,
      );
    }

    const id = c.req.param("id");
    const body = await c.req.json().catch(() => null);
    const parsed = UpdateAgentPolicySchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: "validation_error", message: "Invalid policy payload.", requestId } },
        400,
      );
    }

    const [updated] = await api.db
      .update(agentPolicies)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(
        and(eq(agentPolicies.id, id), eq(agentPolicies.organizationId, actor.organizationId)),
      )
      .returning();

    if (!updated) {
      return c.json(
        { error: { code: "not_found", message: "Policy not found.", requestId } },
        404,
      );
    }

    await recordAuditEvent(api.db, {
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      action: "policy.updated",
      resourceType: "agent_policy",
      resourceId: updated.id,
      requestId,
      metadata: parsed.data as Record<string, unknown>,
    });

    return c.json({
      ...updated,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    });
  });

  return router;
}
