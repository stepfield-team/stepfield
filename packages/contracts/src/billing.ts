import { z } from "zod";

export const TRIAL_PERIOD_DAYS = 7;
export const REFUND_WINDOW_DAYS = 7;

export const PLAN_TIERS = ["starter", "pro", "team"] as const;
export const PlanTierSchema = z.enum(PLAN_TIERS);
export type PlanTier = z.infer<typeof PlanTierSchema>;

export const PAID_PLAN_TIERS = ["pro", "team"] as const;
export const PaidPlanTierSchema = z.enum(PAID_PLAN_TIERS);
export type PaidPlanTier = z.infer<typeof PaidPlanTierSchema>;

export const BILLING_CYCLES = ["monthly", "annual"] as const;
export const BillingCycleSchema = z.enum(BILLING_CYCLES);
export type BillingCycle = z.infer<typeof BillingCycleSchema>;

export const SubscriptionStatusSchema = z.enum([
  "active",
  "trialing",
  "past_due",
  "canceled",
]);
export type SubscriptionStatus = z.infer<typeof SubscriptionStatusSchema>;

export const BillingInvoiceStatusSchema = z.enum([
  "succeeded",
  "failed",
  "refunded",
  "processing",
  "pending",
]);
export type BillingInvoiceStatus = z.infer<typeof BillingInvoiceStatusSchema>;

export const BillingInvoiceSchema = z.object({
  id: z.string(),
  amountCents: z.number().int(),
  currency: z.string(),
  status: BillingInvoiceStatusSchema,
  plan: PlanTierSchema.nullable(),
  billingCycle: BillingCycleSchema.nullable(),
  invoiceUrl: z.string().nullable(),
  paidAt: z.string().nullable(),
  createdAt: z.string(),
});
export type BillingInvoice = z.infer<typeof BillingInvoiceSchema>;

export const CreateCheckoutInputSchema = z.object({
  plan: PaidPlanTierSchema,
  billingCycle: BillingCycleSchema,
  returnPath: z.string().max(200).optional(),
});
export type CreateCheckoutInput = z.infer<typeof CreateCheckoutInputSchema>;

export const ChangePlanInputSchema = z.object({
  plan: PaidPlanTierSchema,
  billingCycle: BillingCycleSchema,
  returnPath: z.string().max(200).optional(),
});
export type ChangePlanInput = z.infer<typeof ChangePlanInputSchema>;

export const PreviewPlanChangeInputSchema = ChangePlanInputSchema;
export type PreviewPlanChangeInput = z.infer<typeof PreviewPlanChangeInputSchema>;

export const PlanChangeDirectionSchema = z.enum([
  "upgrade",
  "cycle_upgrade",
  "downgrade",
  "cycle_downgrade",
]);
export type PlanChangeDirection = z.infer<typeof PlanChangeDirectionSchema>;

export const PlanChangeEffectiveModeSchema = z.enum([
  "immediate_checkout",
  "scheduled_next_billing",
]);
export type PlanChangeEffectiveMode = z.infer<typeof PlanChangeEffectiveModeSchema>;

export const ScheduledPlanChangeSchema = z.object({
  plan: PaidPlanTierSchema,
  billingCycle: BillingCycleSchema.nullable(),
  effectiveAt: z.string(),
});
export type ScheduledPlanChange = z.infer<typeof ScheduledPlanChangeSchema>;

export const PlanChangePreviewSchema = z.object({
  direction: PlanChangeDirectionSchema,
  effectiveMode: PlanChangeEffectiveModeSchema,
  targetPlan: PaidPlanTierSchema,
  targetBillingCycle: BillingCycleSchema,
  immediateAmountCents: z.number().int(),
  taxCents: z.number().int(),
  customerCreditsCents: z.number().int(),
  currency: z.string(),
  effectiveAt: z.string().nullable(),
  nextBillingDate: z.string().nullable(),
  requiresHostedCheckout: z.boolean(),
  usedFallbackEstimate: z.boolean(),
  note: z.string(),
});
export type PlanChangePreview = z.infer<typeof PlanChangePreviewSchema>;

export const VerifyCheckoutInputSchema = z.object({
  subscriptionId: z.string().min(1).max(200).optional(),
  paymentId: z.string().min(1).max(200).optional(),
  sessionId: z.string().min(1).max(200).optional(),
});
export type VerifyCheckoutInput = z.infer<typeof VerifyCheckoutInputSchema>;

export const EligibleRefundSchema = z.object({
  paymentId: z.string(),
  amountCents: z.number().int(),
  currency: z.string(),
  paidAt: z.string(),
  expiresAt: z.string(),
  daysRemaining: z.number().int(),
});
export type EligibleRefund = z.infer<typeof EligibleRefundSchema>;

export const CancelAndRefundInputSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});
export type CancelAndRefundInput = z.infer<typeof CancelAndRefundInputSchema>;

export interface PlanEntitlements {
  id: PlanTier;
  name: string;
  tagline: string;
  monthlyPriceUsd: number;
  yearlyPriceUsd: number;
  trialDays: number;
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
  maxLogsPerMonth: number;
  maxLogsPerHour: number;
  auditRetentionDays: number;
  aiInsightsEnabled: boolean;
  customMcpPoliciesEnabled: boolean;
  monthlyAiCredits: number;
  maxAiRequestsPerHour: number;
  aiChatRetentionDays: number;
  maxAiToolSteps: number;
  allowedAiModelTiers: readonly ("fast" | "standard" | "deep")[];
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
    trialDays: 0,
    maxOrgsPerOwner: 1,
    maxProjectsPerOrg: 2,
    maxConnectionsPerOrg: 5,
    maxServicesPerOrg: 10,
    maxMembersPerOrg: 2,
    logRetentionDays: 7,
    metricRetentionDays: 7,
    telemetryPollIntervalMinutes: 10,
    maxLogLinesPerPoll: 500,
    maxLogsPerMonth: 250_000,
    maxLogsPerHour: 15_000,
    auditRetentionDays: 7,
    aiInsightsEnabled: false,
    customMcpPoliciesEnabled: false,
    monthlyAiCredits: 20,
    maxAiRequestsPerHour: 10,
    aiChatRetentionDays: 7,
    maxAiToolSteps: 4,
    allowedAiModelTiers: ["fast", "standard", "deep"],
  },
  pro: {
    id: "pro",
    name: "Pro",
    tagline: "For teams unifying multi-cloud analytics, topology, and AI insights.",
    monthlyPriceUsd: 19,
    yearlyPriceUsd: 15,
    trialDays: TRIAL_PERIOD_DAYS,
    maxOrgsPerOwner: 3,
    maxProjectsPerOrg: 10,
    maxConnectionsPerOrg: 17,
    maxServicesPerOrg: null,
    maxMembersPerOrg: 10,
    logRetentionDays: 30,
    metricRetentionDays: 30,
    telemetryPollIntervalMinutes: 5,
    maxLogLinesPerPoll: 2000,
    maxLogsPerMonth: 5_000_000,
    maxLogsPerHour: 250_000,
    auditRetentionDays: 90,
    aiInsightsEnabled: true,
    customMcpPoliciesEnabled: false,
    monthlyAiCredits: 1_000,
    maxAiRequestsPerHour: 60,
    aiChatRetentionDays: 90,
    maxAiToolSteps: 8,
    allowedAiModelTiers: ["fast", "standard", "deep"],
  },
  team: {
    id: "team",
    name: "Team",
    tagline: "For multi-app agencies and orgs needing isolated workspaces and policies.",
    monthlyPriceUsd: 59,
    yearlyPriceUsd: 47,
    trialDays: TRIAL_PERIOD_DAYS,
    maxOrgsPerOwner: null,
    maxProjectsPerOrg: null,
    maxConnectionsPerOrg: null,
    maxServicesPerOrg: null,
    maxMembersPerOrg: null,
    logRetentionDays: 365,
    metricRetentionDays: 365,
    telemetryPollIntervalMinutes: 2,
    maxLogLinesPerPoll: 5000,
    maxLogsPerMonth: 25_000_000,
    maxLogsPerHour: 1_000_000,
    auditRetentionDays: 365,
    aiInsightsEnabled: true,
    customMcpPoliciesEnabled: true,
    monthlyAiCredits: 5_000,
    maxAiRequestsPerHour: 200,
    aiChatRetentionDays: 365,
    maxAiToolSteps: 12,
    allowedAiModelTiers: ["fast", "standard", "deep"],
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

/**
 * Classifies a requested transition from `(currentPlan, currentCycle)` to a paid target.
 * Returns `null` when the workspace is already on the exact same plan and cycle.
 */
export function classifyPlanTransition(
  currentPlan: PlanTier,
  currentCycle: BillingCycle | null,
  targetPlan: PaidPlanTier,
  targetCycle: BillingCycle,
): { direction: PlanChangeDirection; effectiveMode: PlanChangeEffectiveMode } | null {
  if (PLAN_RANK[targetPlan] > PLAN_RANK[currentPlan]) {
    return { direction: "upgrade", effectiveMode: "immediate_checkout" };
  }
  if (PLAN_RANK[targetPlan] < PLAN_RANK[currentPlan]) {
    return { direction: "downgrade", effectiveMode: "scheduled_next_billing" };
  }
  if (currentCycle === "monthly" && targetCycle === "annual") {
    return { direction: "cycle_upgrade", effectiveMode: "immediate_checkout" };
  }
  if (currentCycle === "annual" && targetCycle === "monthly") {
    return { direction: "cycle_downgrade", effectiveMode: "scheduled_next_billing" };
  }
  return null;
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
  billingProvider: z.literal("dodo"),
  billingCycle: BillingCycleSchema.nullable(),
  cancelAtPeriodEnd: z.boolean(),
  hasCustomerPortal: z.boolean(),
  hasActiveSubscription: z.boolean(),
  checkoutEnabled: z.boolean(),
  environment: z.enum(["test_mode", "live_mode"]),
  canManageBilling: z.boolean(),
  availableProducts: z.object({
    proMonthly: z.boolean(),
    proAnnual: z.boolean(),
    teamMonthly: z.boolean(),
    teamAnnual: z.boolean(),
  }),
  monthlyPriceUsd: z.number().int(),
  yearlyPriceUsd: z.number().int(),
  currentPeriodEnd: z.string().nullable(),
  scheduledChange: ScheduledPlanChangeSchema.nullable(),
  trialEligible: z.boolean(),
  isTrialing: z.boolean(),
  trialEndsAt: z.string().nullable(),
  refundWindowDays: z.number().int(),
  eligibleRefund: EligibleRefundSchema.nullable(),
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
    maxLogsPerMonth: z.number().int(),
    maxLogsPerHour: z.number().int(),
    auditRetentionDays: z.number().int(),
    aiInsightsEnabled: z.boolean(),
    customMcpPoliciesEnabled: z.boolean(),
    monthlyAiCredits: z.number().int(),
    aiChatRetentionDays: z.number().int(),
  }),
  usage: z.object({
    orgsOwned: QuotaMeterSchema,
    projects: QuotaMeterSchema,
    connections: QuotaMeterSchema,
    services: QuotaMeterSchema,
    members: QuotaMeterSchema,
    logsThisMonth: QuotaMeterSchema,
    aiCredits: QuotaMeterSchema,
  }),
  invoices: z.array(BillingInvoiceSchema),
});
export type BillingSummary = z.infer<typeof BillingSummarySchema>;
