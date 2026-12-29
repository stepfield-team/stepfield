import {
  getHighestPlan,
  getPlanEntitlements,
  type BillingSummary,
  type PlanTier,
} from "@stepfield/contracts/billing";
import {
  member,
  organizationSubscriptions,
  projects,
  providerConnections,
  services,
} from "@stepfield/db/schema";
import { and, count, eq } from "@stepfield/db/operators";
import type { StepfieldDb } from "@stepfield/db/client";

export async function getOrgPlanContext(
  db: StepfieldDb,
  organizationId: string,
): Promise<{
  plan: PlanTier;
  status: "active" | "trialing" | "past_due" | "canceled";
  currentPeriodEnd: Date | null;
  entitlements: ReturnType<typeof getPlanEntitlements>;
}> {
  const [sub] = await db
    .select()
    .from(organizationSubscriptions)
    .where(eq(organizationSubscriptions.organizationId, organizationId))
    .limit(1);

  const plan = getHighestPlan([sub?.plan]);
  const rawStatus = sub?.status ?? "active";
  const status =
    rawStatus === "trialing" || rawStatus === "past_due" || rawStatus === "canceled"
      ? rawStatus
      : "active";

  return {
    plan,
    status,
    currentPeriodEnd: sub?.currentPeriodEnd ?? null,
    entitlements: getPlanEntitlements(plan),
  };
}

export async function getOrgBillingSummary(
  db: StepfieldDb,
  organizationId: string,
  userId?: string | null,
): Promise<BillingSummary> {
  const [planCtx, projectRow, connRow, svcRow, memberRow, ownerOrgs] = await Promise.all([
    getOrgPlanContext(db, organizationId),
    db
      .select({ v: count() })
      .from(projects)
      .where(and(eq(projects.organizationId, organizationId), eq(projects.status, "active"))),
    db
      .select({ v: count() })
      .from(providerConnections)
      .where(eq(providerConnections.organizationId, organizationId)),
    db
      .select({ v: count() })
      .from(services)
      .where(eq(services.organizationId, organizationId)),
    db
      .select({ v: count() })
      .from(member)
      .where(eq(member.organizationId, organizationId)),
    userId
      ? db
          .select({
            plan: organizationSubscriptions.plan,
          })
          .from(member)
          .leftJoin(
            organizationSubscriptions,
            eq(organizationSubscriptions.organizationId, member.organizationId),
          )
          .where(and(eq(member.userId, userId), eq(member.role, "owner")))
      : Promise.resolve([] as Array<{ plan: string | null }>),
  ]);

  const effectiveOwnerPlan = userId
    ? getHighestPlan([planCtx.plan, ...ownerOrgs.map((r) => r.plan)])
    : planCtx.plan;
  const ownerEntitlements = getPlanEntitlements(effectiveOwnerPlan);
  const { entitlements } = planCtx;

  return {
    organizationId,
    plan: planCtx.plan,
    planName: entitlements.name,
    status: planCtx.status,
    monthlyPriceUsd: entitlements.monthlyPriceUsd,
    yearlyPriceUsd: entitlements.yearlyPriceUsd,
    currentPeriodEnd: planCtx.currentPeriodEnd ? planCtx.currentPeriodEnd.toISOString() : null,
    entitlements: {
      maxOrgsPerOwner: ownerEntitlements.maxOrgsPerOwner,
      maxProjectsPerOrg: entitlements.maxProjectsPerOrg,
      maxConnectionsPerOrg: entitlements.maxConnectionsPerOrg,
      maxServicesPerOrg: entitlements.maxServicesPerOrg,
      maxMembersPerOrg: entitlements.maxMembersPerOrg,
      logRetentionDays: entitlements.logRetentionDays,
      metricRetentionDays: entitlements.metricRetentionDays,
      telemetryPollIntervalMinutes: entitlements.telemetryPollIntervalMinutes,
      maxLogLinesPerPoll: entitlements.maxLogLinesPerPoll,
      auditRetentionDays: entitlements.auditRetentionDays,
      aiInsightsEnabled: entitlements.aiInsightsEnabled,
      customMcpPoliciesEnabled: entitlements.customMcpPoliciesEnabled,
    },
    usage: {
      orgsOwned: {
        used: ownerOrgs.length,
        limit: ownerEntitlements.maxOrgsPerOwner,
      },
      projects: {
        used: Number(projectRow[0]?.v ?? 0),
        limit: entitlements.maxProjectsPerOrg,
      },
      connections: {
        used: Number(connRow[0]?.v ?? 0),
        limit: entitlements.maxConnectionsPerOrg,
      },
      services: {
        used: Number(svcRow[0]?.v ?? 0),
        limit: entitlements.maxServicesPerOrg,
      },
      members: {
        used: Number(memberRow[0]?.v ?? 0),
        limit: entitlements.maxMembersPerOrg,
      },
    },
  };
}
