import { z } from "zod";

export const PLAN_TIERS = ["starter", "pro", "team"] as const;
export const PlanTierSchema = z.enum(PLAN_TIERS);
export type PlanTier = z.infer<typeof PlanTierSchema>;

export const SubscriptionStatusSchema = z.enum([
  "active",
  "trialing",
  "past_due",
  "canceled",
]);
export type SubscriptionStatus = z.infer<typeof SubscriptionStatusSchema>;

export interface PlanEntitlements {
  id: PlanTier;
  name: string;
  tagline: string;
  monthlyPriceUsd: number;
  yearlyPriceUsd: number;
  /** `null` means unlimited. */
  maxOrgsPerOwner: number | null;
  /** `null` means unlimited. */
  maxProjectsPerOrg: number | null;
  /** `null` means unlimited. */
  maxConnectionsPerOrg: number | null;
  /** `null` means unlimited. */
  maxServicesPerOrg: number | null;
  /** `null` means unlimited. */
  maxMembersPerOrg: number | null;
  logRetentionDays: number;
  metricRetentionDays: number;
  telemetryPollIntervalMinutes: number;
  maxLogLinesPerPoll: number;
  auditRetentionDays: number;
  aiInsightsEnabled: boolean;
  customMcpPoliciesEnabled: boolean;
}

/**
 * Single source of truth for Stepfield tier limits across Auth, API, and Console.
 * Starter anchors on 1 org and 2 projects per org; Pro and Team align with stepfield.dev/pricing.
 */
export const PLAN_ENTITLEMENTS: Record<PlanTier, PlanEntitlements> = {
  starter: {
    id: "starter",
    name: "Starter",
    tagline: "For solo developers connecting their first production stack.",
    monthlyPriceUsd: 0,
    yearlyPriceUsd: 0,
    maxOrgsPerOwner: 1,
    maxProjectsPerOrg: 2,
    maxConnectionsPerOrg: 5,
    maxServicesPerOrg: 10,
    maxMembersPerOrg: 2,
    logRetentionDays: 7,
    metricRetentionDays: 7,
    telemetryPollIntervalMinutes: 10,
    maxLogLinesPerPoll: 150,
    auditRetentionDays: 7,
    aiInsightsEnabled: false,
    customMcpPoliciesEnabled: false,
  },
  pro: {
    id: "pro",
    name: "Pro",
    tagline: "For teams unifying multi-cloud analytics, topology, and AI insights.",
    monthlyPriceUsd: 19,
    yearlyPriceUsd: 15,
    maxOrgsPerOwner: 3,
    maxProjectsPerOrg: 10,
    maxConnectionsPerOrg: 17,
    maxServicesPerOrg: null,
    maxMembersPerOrg: 10,
    logRetentionDays: 30,
    metricRetentionDays: 30,
    telemetryPollIntervalMinutes: 5,
    maxLogLinesPerPoll: 400,
    auditRetentionDays: 90,
    aiInsightsEnabled: true,
    customMcpPoliciesEnabled: false,
  },
  team: {
    id: "team",
    name: "Team",
    tagline: "For multi-app agencies and orgs needing isolated workspaces and policies.",
    monthlyPriceUsd: 59,
    yearlyPriceUsd: 47,
    maxOrgsPerOwner: null,
    maxProjectsPerOrg: null,
    maxConnectionsPerOrg: null,
    maxServicesPerOrg: null,
    maxMembersPerOrg: null,
    logRetentionDays: 365,
    metricRetentionDays: 365,
    telemetryPollIntervalMinutes: 2,
    maxLogLinesPerPoll: 1000,
    auditRetentionDays: 365,
    aiInsightsEnabled: true,
    customMcpPoliciesEnabled: true,
  },
};

export const PLAN_RANK: Record<PlanTier, number> = {
  starter: 0,
  pro: 1,
  team: 2,
};

export function getPlanEntitlements(plan: string | null | undefined): PlanEntitlements {
  if (plan === "pro" || plan === "team") return PLAN_ENTITLEMENTS[plan];
  return PLAN_ENTITLEMENTS.starter;
}

export function getHighestPlan(plans: Array<string | null | undefined>): PlanTier {
  let best: PlanTier = "starter";
  for (const raw of plans) {
    const candidate = raw === "pro" || raw === "team" ? raw : "starter";
    if (PLAN_RANK[candidate] > PLAN_RANK[best]) best = candidate;
  }
  return best;
}

export function isWithinLimit(used: number, max: number | null): boolean {
  return max === null || used < max;
}

export const QuotaMeterSchema = z.object({
  used: z.number().int(),
  limit: z.number().int().nullable(),
});
export type QuotaMeter = z.infer<typeof QuotaMeterSchema>;

export const BillingSummarySchema = z.object({
  organizationId: z.string(),
  plan: PlanTierSchema,
  planName: z.string(),
  status: SubscriptionStatusSchema,
  monthlyPriceUsd: z.number().int(),
  yearlyPriceUsd: z.number().int(),
  currentPeriodEnd: z.string().nullable(),
  entitlements: z.object({
    maxOrgsPerOwner: z.number().int().nullable(),
    maxProjectsPerOrg: z.number().int().nullable(),
    maxConnectionsPerOrg: z.number().int().nullable(),
    maxServicesPerOrg: z.number().int().nullable(),
    maxMembersPerOrg: z.number().int().nullable(),
    logRetentionDays: z.number().int(),
    metricRetentionDays: z.number().int(),
    telemetryPollIntervalMinutes: z.number().int(),
    maxLogLinesPerPoll: z.number().int(),
    auditRetentionDays: z.number().int(),
    aiInsightsEnabled: z.boolean(),
    customMcpPoliciesEnabled: z.boolean(),
  }),
  usage: z.object({
    orgsOwned: QuotaMeterSchema,
    projects: QuotaMeterSchema,
    connections: QuotaMeterSchema,
    services: QuotaMeterSchema,
    members: QuotaMeterSchema,
  }),
});
export type BillingSummary = z.infer<typeof BillingSummarySchema>;
