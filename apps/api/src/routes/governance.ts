import { recordAuditEvent } from "@stepfield/auth/hooks";
import { UpdateAgentPolicySchema } from "@stepfield/contracts";
import { agentPolicies } from "@stepfield/db/schema";
import { and, desc, eq } from "@stepfield/db/operators";
import { Hono } from "hono";
import type { ApiEnvVariables, ApiServices } from "../context";
import { getOrgPlanContext } from "../lib/billing";
import { requireOrgAuth } from "../middleware/auth";

export function createGovernanceRouter(api: ApiServices) {
  const router = new Hono<{ Variables: ApiEnvVariables }>();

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
