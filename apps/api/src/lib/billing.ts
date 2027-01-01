import { createHash } from "node:crypto";
import { getOrgAiCreditUsage } from "@stepfield/ai/credits";
import { recordAuditEvent } from "@stepfield/auth/hooks";
import {
  PLAN_RANK,
  REFUND_WINDOW_DAYS,
  classifyPlanTransition,
  getHighestPlan,
  getPlanEntitlements,
  type BillingCycle,
  type BillingInvoice,
  type BillingInvoiceStatus,
  type BillingSummary,
  type EligibleRefund,
  type PaidPlanTier,
  type PlanTier,
  type SubscriptionStatus,
  type VerifyCheckoutInput,
} from "@stepfield/contracts/billing";
import type { StepfieldDb } from "@stepfield/db/client";
import type { Redis } from "ioredis";
import { and, count, desc, eq } from "@stepfield/db/operators";
import {
  billingInvoices,
  billingWebhookEvents,
  member,
  organization,
  organizationSubscriptions,
  projects,
  providerConnections,
  services,
  user,
} from "@stepfield/db/schema";
import type { ApiServices } from "../context";
import { EMAIL_ADDRESSES, renderBillingNoticeEmail } from "../email";
import { makeStreamEvent } from "../events";
import {
  mapDodoSubscriptionStatus,
  type DodoBillingService,
} from "./dodo-payments";
import { getMonthlyLogUsage } from "./log-quota";

function normalizeBillingCycle(raw: unknown): BillingCycle | null {
  return raw === "monthly" || raw === "annual" ? raw : null;
}

function normalizePlanTier(raw: unknown): PlanTier | null {
  return raw === "starter" || raw === "pro" || raw === "team" ? raw : null;
}

function normalizeInvoiceStatus(raw: unknown): BillingInvoiceStatus {
  const s = String(raw ?? "").toLowerCase();
  if (s === "succeeded" || s === "paid") return "succeeded";
  if (s === "failed" || s === "cancelled" || s === "canceled") return "failed";
  if (s === "refunded") return "refunded";
  if (s === "processing") return "processing";
  return "pending";
}

function safeDate(raw: unknown): Date | null {
  if (typeof raw !== "string" && !(raw instanceof Date)) return null;
  const d = raw instanceof Date ? raw : new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

function getMetadataString(
  metadata: Record<string, unknown> | null | undefined,
  key: string,
): string | null {
  if (!metadata) return null;
  const v = metadata[key];
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

export function formatInvoiceAmount(amountCents: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency.toUpperCase() || "USD",
    }).format(amountCents / 100);
  } catch {
    return `${currency} ${(amountCents / 100).toFixed(2)}`;
  }
}

export function computeEligibleRefund(
  invoices: ReadonlyArray<BillingInvoice>,
  hasActivePaidSubscription: boolean,
  nowMs: number = Date.now(),
): EligibleRefund | null {
  if (!hasActivePaidSubscription) return null;

  const latestPaid = invoices.find(
    (inv) => inv.status === "succeeded" && inv.amountCents > 0,
  );
  if (!latestPaid) return null;

  const paidAtMs = Date.parse(latestPaid.paidAt ?? latestPaid.createdAt);
  if (!Number.isFinite(paidAtMs)) return null;

  const windowMs = REFUND_WINDOW_DAYS * 86_400_000;
  const expiresAtMs = paidAtMs + windowMs;
  if (expiresAtMs <= nowMs) return null;

  const daysRemaining = Math.max(1, Math.ceil((expiresAtMs - nowMs) / 86_400_000));
  return {
    paymentId: latestPaid.id,
    amountCents: latestPaid.amountCents,
    currency: latestPaid.currency,
    paidAt: new Date(paidAtMs).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(),
    daysRemaining,
  };
}

function deriveTrialStateFromDodoSub(
  sub: {
    trial_period_days?: number | null;
    created_at?: string | null;
    next_billing_date?: string | null;
  },
  existing: { trialUsedAt?: Date | null } | undefined,
  hasPositivePaidInvoice: boolean,
  nowMs: number = Date.now(),
): { isTrialing: boolean; trialEndsAt: Date | null; trialUsedAt: Date | null } {
  const trialDays =
    typeof sub.trial_period_days === "number" && sub.trial_period_days > 0
      ? sub.trial_period_days
      : 0;
  if (trialDays === 0) {
    return {
      isTrialing: false,
      trialEndsAt: null,
      trialUsedAt: existing?.trialUsedAt ?? null,
    };
  }

  const createdAt = safeDate(sub.created_at) ?? new Date(nowMs);
  const nextBilling = safeDate(sub.next_billing_date);
  const trialUsedAt = existing?.trialUsedAt ?? createdAt;

  const withinTrialWindow = Boolean(
    nextBilling &&
      nextBilling.getTime() > nowMs &&
      nextBilling.getTime() <= createdAt.getTime() + (trialDays + 1) * 86_400_000 &&
      !hasPositivePaidInvoice,
  );

  return {
    isTrialing: withinTrialWindow,
    trialEndsAt: withinTrialWindow ? nextBilling : null,
    trialUsedAt,
  };
}

export function resolveEffectivePlan(
  storedPlan: string | null | undefined,
  status: SubscriptionStatus,
  hasConfirmedPaidInvoice: boolean,
): PlanTier {
  if (status === "canceled") return "starter";
  if (status === "past_due" && !hasConfirmedPaidInvoice) return "starter";
  return getHighestPlan([storedPlan]);
}

export function resolveWebhookTargetPlan(params: {
  mappedStatus: SubscriptionStatus;
  currentPlan: PlanTier;
  currentSubscriptionId: string | null | undefined;
  webhookSubscriptionId: string;
  resolvedPlan: PlanTier | null | undefined;
  hasConfirmedPaidInvoice: boolean;
}): {
  targetPlan: PlanTier;
  targetStatus: SubscriptionStatus;
  keepCurrentSubscriptionId: boolean;
} {
  if (params.mappedStatus === "canceled") {
    return {
      targetPlan: "starter",
      targetStatus: "canceled",
      keepCurrentSubscriptionId: false,
    };
  }

  const isUnpaidNonActive = params.mappedStatus === "past_due" && !params.hasConfirmedPaidInvoice;
  const isDifferentUnpaidSub =
    params.mappedStatus === "past_due" &&
    (!params.currentSubscriptionId ||
      params.currentSubscriptionId !== params.webhookSubscriptionId);

  // Failed / pending / on_hold initial checkouts (including repeat webhooks or
  // `subscription.updated` with non-active status) must never promote Starter -> Pro/Team
  // or leave a Starter workspace stuck in `past_due`.
  if (isUnpaidNonActive || isDifferentUnpaidSub) {
    return {
      targetPlan: params.currentPlan,
      targetStatus: params.currentPlan === "starter" ? "active" : params.mappedStatus,
      keepCurrentSubscriptionId: true,
    };
  }

  if (params.mappedStatus === "past_due") {
    // Existing paying subscriber whose renewal failed: retain current plan grace period
    // without upgrading to a higher tier from an unpaid change.
    return {
      targetPlan: params.currentPlan,
      targetStatus: "past_due",
      keepCurrentSubscriptionId: false,
    };
  }

  return {
    targetPlan: params.resolvedPlan ?? params.currentPlan,
    targetStatus: params.mappedStatus,
    keepCurrentSubscriptionId: false,
  };
}

export async function getOrgPlanContext(
  db: StepfieldDb,
  organizationId: string,
): Promise<{
  plan: PlanTier;
  status: SubscriptionStatus;
  billingCycle: BillingCycle | null;
  cancelAtPeriodEnd: boolean;
  dodoCustomerId: string | null;
  dodoSubscriptionId: string | null;
  dodoProductId: string | null;
  currentPeriodEnd: Date | null;
  scheduledPlan: PaidPlanTier | null;
  scheduledBillingCycle: BillingCycle | null;
  scheduledProductId: string | null;
  scheduledEffectiveAt: Date | null;
  trialEndsAt: Date | null;
  trialUsedAt: Date | null;
  isTrialing: boolean;
  entitlements: ReturnType<typeof getPlanEntitlements>;
}> {
  const [sub] = await db
    .select()
    .from(organizationSubscriptions)
    .where(eq(organizationSubscriptions.organizationId, organizationId))
    .limit(1);

  const rawStatus = sub?.status ?? "active";
  const status: SubscriptionStatus =
    rawStatus === "trialing" || rawStatus === "past_due" || rawStatus === "canceled"
      ? rawStatus
      : "active";
  const storedPlan = getHighestPlan([sub?.plan]);
  let hasConfirmedPaidInvoice = true;
  if (status === "past_due" && storedPlan !== "starter") {
    const paidRows = await db
      .select({ amountCents: billingInvoices.amountCents })
      .from(billingInvoices)
      .where(
        and(
          eq(billingInvoices.organizationId, organizationId),
          eq(billingInvoices.status, "succeeded"),
        ),
      )
      .limit(5)
      .catch(() => []);
    hasConfirmedPaidInvoice = paidRows.some((r) => r.amountCents > 0);
  }
  const plan: PlanTier = resolveEffectivePlan(sub?.plan, status, hasConfirmedPaidInvoice);
  const rawScheduledPlan = sub?.scheduledPlan;
  const scheduledPlan: PaidPlanTier | null =
    rawScheduledPlan === "pro" || rawScheduledPlan === "team" ? rawScheduledPlan : null;
  const trialEndsAt = sub?.trialEndsAt ?? null;
  const isTrialing = Boolean(
    status === "trialing" ||
      (plan !== "starter" &&
        status !== "canceled" &&
        trialEndsAt &&
        trialEndsAt.getTime() > Date.now()),
  );

  return {
    plan,
    status,
    billingCycle: plan === "starter" ? null : normalizeBillingCycle(sub?.billingCycle),
    cancelAtPeriodEnd: Boolean(sub?.cancelAtPeriodEnd),
    dodoCustomerId: sub?.dodoCustomerId ?? null,
    dodoSubscriptionId: sub?.dodoSubscriptionId ?? null,
    dodoProductId: sub?.dodoProductId ?? null,
    currentPeriodEnd: sub?.currentPeriodEnd ?? null,
    scheduledPlan,
    scheduledBillingCycle: normalizeBillingCycle(sub?.scheduledBillingCycle),
    scheduledProductId: sub?.scheduledProductId ?? null,
    scheduledEffectiveAt: sub?.scheduledEffectiveAt ?? null,
    trialEndsAt,
    trialUsedAt: sub?.trialUsedAt ?? null,
    isTrialing,
    entitlements: getPlanEntitlements(plan),
  };
}

export async function getOrgBillingSummary(
  db: StepfieldDb,
  organizationId: string,
  userId?: string | null,
  dodoBilling?: DodoBillingService,
  actorRole?: string | null,
  redis?: Redis,
): Promise<BillingSummary> {
  const [
    planCtx,
    projectRow,
    connRow,
    svcRow,
    memberRow,
    ownerOrgs,
    invoiceRows,
    logsThisMonthUsed,
    aiCreditUsage,
  ] = await Promise.all([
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
            status: organizationSubscriptions.status,
          })
          .from(member)
          .leftJoin(
            organizationSubscriptions,
            eq(organizationSubscriptions.organizationId, member.organizationId),
          )
          .where(and(eq(member.userId, userId), eq(member.role, "owner")))
      : Promise.resolve([] as Array<{ plan: string | null; status: string | null }>),
    db
      .select()
      .from(billingInvoices)
      .where(eq(billingInvoices.organizationId, organizationId))
      .orderBy(desc(billingInvoices.createdAt))
      .limit(20),
    getMonthlyLogUsage(redis, organizationId),
    getOrgAiCreditUsage(db, organizationId).catch(() => ({
      periodKey: "",
      used: 0,
      reserved: 0,
      bonus: 0,
      requestsCount: 0,
    })),
  ]);

  const effectiveOwnerPlan = userId
    ? getHighestPlan([
        planCtx.plan,
        ...ownerOrgs.map((r) =>
          r.status === "active" || r.status === "trialing" ? r.plan : "starter",
        ),
      ])
    : planCtx.plan;
  const ownerEntitlements = getPlanEntitlements(effectiveOwnerPlan);
  const { entitlements } = planCtx;
  const availability = dodoBilling?.getAvailability() ?? {
    proMonthly: false,
    proAnnual: false,
    teamMonthly: false,
    teamAnnual: false,
  };

  const invoices: BillingInvoice[] = invoiceRows.map((row) => ({
    id: row.id,
    amountCents: row.amountCents,
    currency: row.currency,
    status: normalizeInvoiceStatus(row.status),
    plan: normalizePlanTier(row.plan),
    billingCycle: normalizeBillingCycle(row.billingCycle),
    invoiceUrl: row.invoiceUrl ?? null,
    paidAt: row.paidAt ? row.paidAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  }));

  const hasActiveSubscription = Boolean(
    planCtx.dodoSubscriptionId &&
      planCtx.plan !== "starter" &&
      (planCtx.status === "active" ||
        planCtx.status === "trialing" ||
        planCtx.status === "past_due"),
  );
  const trialEligible = Boolean(
    !planCtx.trialUsedAt && !planCtx.dodoSubscriptionId && invoiceRows.length === 0,
  );
  const eligibleRefund = computeEligibleRefund(invoices, hasActiveSubscription);

  return {
    organizationId,
    plan: planCtx.plan,
    planName: entitlements.name,
    status: planCtx.status,
    billingProvider: "dodo",
    billingCycle: planCtx.billingCycle,
    cancelAtPeriodEnd: planCtx.cancelAtPeriodEnd,
    hasCustomerPortal: Boolean(planCtx.dodoCustomerId && dodoBilling?.isConfigured()),
    hasActiveSubscription,
    checkoutEnabled: Boolean(dodoBilling?.isConfigured()),
    environment: dodoBilling?.environment ?? "test_mode",
    canManageBilling: actorRole === "owner" || actorRole === "admin",
    availableProducts: availability,
    monthlyPriceUsd: entitlements.monthlyPriceUsd,
    yearlyPriceUsd: entitlements.yearlyPriceUsd,
    currentPeriodEnd: planCtx.currentPeriodEnd ? planCtx.currentPeriodEnd.toISOString() : null,
    scheduledChange:
      planCtx.scheduledPlan && planCtx.scheduledEffectiveAt
        ? {
            plan: planCtx.scheduledPlan,
            billingCycle: planCtx.scheduledBillingCycle,
            effectiveAt: planCtx.scheduledEffectiveAt.toISOString(),
          }
        : null,
    trialEligible,
    isTrialing: planCtx.isTrialing,
    trialEndsAt: planCtx.trialEndsAt ? planCtx.trialEndsAt.toISOString() : null,
    refundWindowDays: REFUND_WINDOW_DAYS,
    eligibleRefund,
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
      maxLogsPerMonth: entitlements.maxLogsPerMonth,
      maxLogsPerHour: entitlements.maxLogsPerHour,
      auditRetentionDays: entitlements.auditRetentionDays,
      aiInsightsEnabled: entitlements.aiInsightsEnabled,
      customMcpPoliciesEnabled: entitlements.customMcpPoliciesEnabled,
      monthlyAiCredits: entitlements.monthlyAiCredits,
      aiChatRetentionDays: entitlements.aiChatRetentionDays,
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
      logsThisMonth: {
        used: logsThisMonthUsed,
        limit: entitlements.maxLogsPerMonth,
      },
      aiCredits: {
        used: aiCreditUsage.used,
        limit: entitlements.monthlyAiCredits + aiCreditUsage.bonus,
      },
    },
    invoices,
  };
}

export async function upsertBillingInvoice(
  db: StepfieldDb,
  params: {
    id: string;
    organizationId: string;
    dodoSubscriptionId?: string | null;
    dodoCustomerId?: string | null;
    amountCents: number;
    currency: string;
    status: BillingInvoiceStatus;
    plan?: PlanTier | null;
    billingCycle?: BillingCycle | null;
    invoiceUrl?: string | null;
    paidAt?: Date | null;
    createdAt?: Date | null;
  },
): Promise<void> {
  await db
    .insert(billingInvoices)
    .values({
      id: params.id,
      organizationId: params.organizationId,
      dodoSubscriptionId: params.dodoSubscriptionId ?? null,
      dodoCustomerId: params.dodoCustomerId ?? null,
      amountCents: Math.max(0, Math.round(params.amountCents)),
      currency: (params.currency || "USD").toUpperCase(),
      status: params.status,
      plan: params.plan ?? null,
      billingCycle: params.billingCycle ?? null,
      invoiceUrl: params.invoiceUrl ?? null,
      paidAt: params.paidAt ?? null,
      createdAt: params.createdAt ?? new Date(),
    })
    .onConflictDoUpdate({
      target: billingInvoices.id,
      set: {
        status: params.status,
        amountCents: Math.max(0, Math.round(params.amountCents)),
        currency: (params.currency || "USD").toUpperCase(),
        ...(params.plan ? { plan: params.plan } : {}),
        ...(params.billingCycle ? { billingCycle: params.billingCycle } : {}),
        ...(params.invoiceUrl ? { invoiceUrl: params.invoiceUrl } : {}),
        ...(params.paidAt ? { paidAt: params.paidAt } : {}),
      },
    });
}

async function notifyBillingOwner(
  api: ApiServices,
  organizationId: string,
  params: {
    headline: string;
    summary: string;
    plan: PlanTier;
    amountLabel?: string;
    periodLabel?: string;
  },
): Promise<void> {
  if (!api.emailSender) return;
  try {
    const [[orgRow], [ownerRow]] = await Promise.all([
      api.db
        .select({ name: organization.name, slug: organization.slug })
        .from(organization)
        .where(eq(organization.id, organizationId))
        .limit(1),
      api.db
        .select({ email: user.email })
        .from(member)
        .innerJoin(user, eq(user.id, member.userId))
        .where(and(eq(member.organizationId, organizationId), eq(member.role, "owner")))
        .limit(1),
    ]);
    if (!orgRow || !ownerRow?.email) return;

    const rendered = renderBillingNoticeEmail({
      organizationName: orgRow.name,
      headline: params.headline,
      summary: params.summary,
      planName: getPlanEntitlements(params.plan).name,
      amountLabel: params.amountLabel,
      periodLabel: params.periodLabel,
      billingUrl: `${api.consoleOrigin}/${encodeURIComponent(orgRow.slug)}/billing`,
    });
    await api.emailSender.sendRendered({
      to: ownerRow.email,
      email: rendered,
      fromOverride: EMAIL_ADDRESSES.billing,
    });
  } catch (err) {
    console.warn(
      JSON.stringify({
        level: "warn",
        service: "stepfield-api",
        msg: "billing_email_notify_failed",
        organizationId,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
  }
}

export interface ExtractedScheduledChange {
  plan: PaidPlanTier;
  billingCycle: BillingCycle | null;
  productId: string | null;
  effectiveAt: Date;
}

export function extractScheduledChange(
  dodoBilling: DodoBillingService,
  sub: {
    scheduled_change?: {
      product_id?: string | null;
      effective_at?: string | null;
      payment_frequency_interval?: string | null;
    } | null;
  },
): ExtractedScheduledChange | null {
  const sc = sub.scheduled_change;
  if (!sc?.product_id || !sc.effective_at) return null;
  const effectiveAt = safeDate(sc.effective_at);
  if (!effectiveAt) return null;
  const resolved = dodoBilling.resolveProduct(sc.product_id);
  if (!resolved) return null;
  return {
    plan: resolved.plan,
    billingCycle: resolved.billingCycle,
    productId: sc.product_id,
    effectiveAt,
  };
}

async function cancelReplacedSubscriptionIfNeeded(
  api: ApiServices,
  organizationId: string,
  sub: {
    subscription_id: string;
    metadata?: unknown;
  },
  requestId?: string | null,
): Promise<void> {
  const meta = (sub.metadata ?? {}) as Record<string, unknown>;
  const oldSubId = getMetadataString(meta, "replaces_subscription_id");
  if (!oldSubId || oldSubId === sub.subscription_id) return;

  try {
    await api.dodoBilling.cancelSubscriptionImmediately(oldSubId);
    await recordAuditEvent(api.db, {
      organizationId,
      actorUserId: null,
      actorType: "system",
      actorId: "dodo_payments",
      action: "billing.replaced_subscription_canceled",
      resourceType: "billing_subscription",
      resourceId: oldSubId,
      requestId: requestId ?? "dodo-billing",
      metadata: {
        provider: "dodo",
        replacedBySubscriptionId: sub.subscription_id,
      },
    });
  } catch (err) {
    console.warn(
      JSON.stringify({
        level: "warn",
        service: "stepfield-api",
        msg: "billing_cancel_replaced_sub_failed",
        organizationId,
        oldSubId,
        newSubId: sub.subscription_id,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
  }
}

export async function applyDodoSubscriptionState(
  api: ApiServices,
  params: {
    organizationId: string;
    ownerUserId?: string | null;
    plan: PlanTier;
    status: SubscriptionStatus;
    dodoCustomerId?: string | null;
    dodoSubscriptionId?: string | null;
    dodoProductId?: string | null;
    billingCycle?: BillingCycle | null;
    cancelAtPeriodEnd?: boolean;
    lastPaymentId?: string | null;
    currentPeriodEnd?: Date | null;
    scheduledChange?: ExtractedScheduledChange | null;
    trialEndsAt?: Date | null;
    trialUsedAt?: Date | null;
    auditAction: string;
    requestId?: string | null;
    metadata?: Record<string, unknown>;
    notifyEmail?: {
      headline: string;
      summary: string;
      amountLabel?: string;
      periodLabel?: string;
    };
  },
): Promise<{
  previousPlan: PlanTier;
  previousCycle: BillingCycle | null;
  currentPlan: PlanTier;
  currentCycle: BillingCycle | null;
  upgraded: boolean;
}> {
  const [existing] = await api.db
    .select()
    .from(organizationSubscriptions)
    .where(eq(organizationSubscriptions.organizationId, params.organizationId))
    .limit(1);

  const rawStoredStatus = (existing?.status as SubscriptionStatus | undefined) ?? "active";
  const hasConfirmedPaidInvoiceForOrg =
    rawStoredStatus === "past_due" && getHighestPlan([existing?.plan]) !== "starter"
      ? await api.db
          .select({ id: billingInvoices.id, amountCents: billingInvoices.amountCents })
          .from(billingInvoices)
          .where(
            and(
              eq(billingInvoices.organizationId, params.organizationId),
              eq(billingInvoices.status, "succeeded"),
            ),
          )
          .limit(5)
          .then((rows) => rows.some((r) => r.amountCents > 0))
          .catch(() => false)
      : false;
  const previousPlan = existing
    ? resolveEffectivePlan(existing.plan, rawStoredStatus, hasConfirmedPaidInvoiceForOrg)
    : "starter";
  const previousCycle =
    previousPlan === "starter" ? null : normalizeBillingCycle(existing?.billingCycle);
  const nextPlan: PlanTier =
    params.status === "canceled"
      ? "starter"
      : params.status === "past_due" && previousPlan === "starter"
        ? "starter"
        : params.plan;
  const nextCycle: BillingCycle | null =
    nextPlan === "starter"
      ? null
      : params.billingCycle ?? normalizeBillingCycle(existing?.billingCycle);

  const scheduledSet =
    params.scheduledChange === undefined
      ? {}
      : params.scheduledChange === null
        ? {
            scheduledPlan: null,
            scheduledBillingCycle: null,
            scheduledProductId: null,
            scheduledEffectiveAt: null,
          }
        : {
            scheduledPlan: params.scheduledChange.plan,
            scheduledBillingCycle: params.scheduledChange.billingCycle,
            scheduledProductId: params.scheduledChange.productId,
            scheduledEffectiveAt: params.scheduledChange.effectiveAt,
          };

  const now = new Date();
  await api.db
    .insert(organizationSubscriptions)
    .values({
      organizationId: params.organizationId,
      ownerUserId: params.ownerUserId ?? existing?.ownerUserId ?? null,
      plan: nextPlan,
      status: params.status,
      billingProvider: "dodo",
      dodoCustomerId: params.dodoCustomerId ?? existing?.dodoCustomerId ?? null,
      dodoSubscriptionId: params.dodoSubscriptionId ?? existing?.dodoSubscriptionId ?? null,
      dodoProductId: params.dodoProductId ?? existing?.dodoProductId ?? null,
      billingCycle: nextCycle,
      cancelAtPeriodEnd: params.cancelAtPeriodEnd ?? false,
      lastPaymentId: params.lastPaymentId ?? existing?.lastPaymentId ?? null,
      currentPeriodEnd:
        params.currentPeriodEnd !== undefined
          ? params.currentPeriodEnd
          : existing?.currentPeriodEnd ?? null,
      scheduledPlan:
        params.scheduledChange === undefined
          ? existing?.scheduledPlan ?? null
          : params.scheduledChange?.plan ?? null,
      scheduledBillingCycle:
        params.scheduledChange === undefined
          ? existing?.scheduledBillingCycle ?? null
          : params.scheduledChange?.billingCycle ?? null,
      scheduledProductId:
        params.scheduledChange === undefined
          ? existing?.scheduledProductId ?? null
          : params.scheduledChange?.productId ?? null,
      scheduledEffectiveAt:
        params.scheduledChange === undefined
          ? existing?.scheduledEffectiveAt ?? null
          : params.scheduledChange?.effectiveAt ?? null,
      trialEndsAt:
        params.trialEndsAt === undefined
          ? existing?.trialEndsAt ?? null
          : params.trialEndsAt,
      trialUsedAt:
        params.trialUsedAt === undefined
          ? existing?.trialUsedAt ?? null
          : params.trialUsedAt,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: organizationSubscriptions.organizationId,
      set: {
        ...(params.ownerUserId ? { ownerUserId: params.ownerUserId } : {}),
        plan: nextPlan,
        status: params.status,
        billingProvider: "dodo",
        ...(params.dodoCustomerId ? { dodoCustomerId: params.dodoCustomerId } : {}),
        ...(params.dodoSubscriptionId ? { dodoSubscriptionId: params.dodoSubscriptionId } : {}),
        ...(params.dodoProductId ? { dodoProductId: params.dodoProductId } : {}),
        billingCycle: nextCycle,
        ...(params.cancelAtPeriodEnd !== undefined
          ? { cancelAtPeriodEnd: params.cancelAtPeriodEnd }
          : {}),
        ...(params.lastPaymentId ? { lastPaymentId: params.lastPaymentId } : {}),
        ...(params.currentPeriodEnd !== undefined
          ? { currentPeriodEnd: params.currentPeriodEnd }
          : {}),
        ...(params.trialEndsAt !== undefined
          ? { trialEndsAt: params.trialEndsAt }
          : {}),
        ...(params.trialUsedAt !== undefined
          ? { trialUsedAt: params.trialUsedAt }
          : {}),
        ...scheduledSet,
        updatedAt: now,
      },
    });

  // Unlock faster Pro/Team telemetry sync cadence immediately on plan change.
  if (nextPlan !== previousPlan) {
    await api.redis.del(`telemetry:sync:auto:${params.organizationId}`).catch(() => {});
  }

  await recordAuditEvent(api.db, {
    organizationId: params.organizationId,
    actorUserId: params.ownerUserId ?? null,
    actorType: "system",
    actorId: "dodo_payments",
    action: params.auditAction,
    resourceType: "billing_subscription",
    resourceId: params.dodoSubscriptionId ?? params.organizationId,
    requestId: params.requestId ?? "dodo-billing",
    metadata: {
      provider: "dodo",
      previousPlan,
      previousCycle,
      plan: nextPlan,
      status: params.status,
      billingCycle: nextCycle,
      ...(params.metadata ?? {}),
    },
  });

  api.events.publish(
    makeStreamEvent(params.organizationId, "billing.updated", {
      plan: nextPlan,
      status: params.status,
      previousPlan,
      billingCycle: nextCycle,
    }),
  );

  api.posthog.groupIdentifyOrganization(params.organizationId, {
    plan: nextPlan,
    billing_cycle: nextCycle,
    subscription_status: params.status,
  });

  api.posthog.capture({
    distinctId: params.ownerUserId ?? existing?.ownerUserId ?? params.organizationId,
    event:
      params.auditAction === "billing.refund_requested"
        ? "billing_refund_requested"
        : nextPlan !== previousPlan
          ? "billing_plan_changed"
          : "billing_subscription_updated",
    organizationId: params.organizationId,
    properties: {
      previous_plan: previousPlan,
      plan: nextPlan,
      billing_cycle: nextCycle,
      status: params.status,
      audit_action: params.auditAction,
    },
  });

  if (params.notifyEmail) {
    void notifyBillingOwner(api, params.organizationId, {
      ...params.notifyEmail,
      plan: nextPlan,
    });
  }

  const transition =
    nextPlan === "starter" || !nextCycle
      ? null
      : classifyPlanTransition(previousPlan, previousCycle, nextPlan, nextCycle);
  const upgraded =
    transition?.direction === "upgrade" || transition?.direction === "cycle_upgrade";

  return {
    previousPlan,
    previousCycle,
    currentPlan: nextPlan,
    currentCycle: nextCycle,
    upgraded,
  };
}

function resolvePlanAndCycle(
  dodoBilling: DodoBillingService,
  productId: string | null | undefined,
  metadata: Record<string, unknown> | null | undefined,
  interval?: string | null,
): { plan: PaidPlanTier; billingCycle: BillingCycle } | null {
  const fromCatalog = dodoBilling.resolveProduct(productId);
  if (fromCatalog) return fromCatalog;

  const metaPlan = getMetadataString(metadata, "plan");
  const metaCycle = getMetadataString(metadata, "billing_cycle");
  if (metaPlan === "pro" || metaPlan === "team") {
    const inferredCycle: BillingCycle =
      metaCycle === "monthly" || metaCycle === "annual"
        ? metaCycle
        : interval?.toLowerCase().includes("year")
          ? "annual"
          : "monthly";
    return { plan: metaPlan, billingCycle: inferredCycle };
  }
  return null;
}

export class BillingTenantMismatchError extends Error {
  constructor(message = "Payment or subscription does not belong to this workspace.") {
    super(message);
    this.name = "BillingTenantMismatchError";
  }
}

export type CheckoutVerifyOutcome = "upgraded" | "failed" | "pending" | "unchanged";

/**
 * Reconciles a Dodo Payments return-URL redirect with the live Dodo API.
 * Strictly enforces tenant ownership via `metadata.organization_id` or stored Dodo IDs.
 * Never upgrades an organization when payment or subscription status is failed, cancelled,
 * expired, on_hold, or pending.
 */
export async function reconcileDodoCheckoutReturn(
  api: ApiServices,
  organizationId: string,
  actorUserId: string | null,
  input: VerifyCheckoutInput,
  requestId?: string | null,
): Promise<{
  reconciled: boolean;
  upgraded: boolean;
  outcome: CheckoutVerifyOutcome;
  failureReason?: string;
  previousPlan: PlanTier;
  currentPlan: PlanTier;
}> {
  const [existing] = await api.db
    .select()
    .from(organizationSubscriptions)
    .where(eq(organizationSubscriptions.organizationId, organizationId))
    .limit(1);

  const rawStoredStatus = (existing?.status as SubscriptionStatus | undefined) ?? "active";
  const hasConfirmedPaidInvoiceForOrg =
    rawStoredStatus === "past_due" && getHighestPlan([existing?.plan]) !== "starter"
      ? await api.db
          .select({ id: billingInvoices.id, amountCents: billingInvoices.amountCents })
          .from(billingInvoices)
          .where(
            and(
              eq(billingInvoices.organizationId, organizationId),
              eq(billingInvoices.status, "succeeded"),
            ),
          )
          .limit(5)
          .then((rows) => rows.some((r) => r.amountCents > 0))
          .catch(() => false)
      : false;
  const previousPlan = existing
    ? resolveEffectivePlan(existing.plan, rawStoredStatus, hasConfirmedPaidInvoiceForOrg)
    : "starter";

  if (!api.dodoBilling.isConfigured()) {
    return {
      reconciled: false,
      upgraded: false,
      outcome: "unchanged",
      previousPlan,
      currentPlan: previousPlan,
    };
  }

  let subscriptionId = input.subscriptionId?.trim() || null;
  let paymentId = input.paymentId?.trim() || null;
  let sessionPaymentStatus: string | null = null;

  if (!paymentId && input.sessionId?.trim()) {
    try {
      const session = await api.dodoBilling.retrieveCheckoutSession(input.sessionId.trim());
      if (session.payment_id) paymentId = session.payment_id;
      if (session.payment_status) {
        sessionPaymentStatus = String(session.payment_status).toLowerCase();
      }
    } catch {
      // Session lookup is best-effort if payment_id/subscription_id already present.
    }
  }

  if (!subscriptionId && !paymentId && existing?.dodoSubscriptionId) {
    subscriptionId = existing.dodoSubscriptionId;
  }

  let applied = false;
  let currentPlan: PlanTier = previousPlan;
  let upgraded = false;
  let paymentFailed =
    sessionPaymentStatus === "failed" ||
    sessionPaymentStatus === "cancelled" ||
    sessionPaymentStatus === "canceled";
  let paymentPending =
    sessionPaymentStatus === "processing" || sessionPaymentStatus === "requires_customer_action";
  let failureReason: string | undefined = paymentFailed
    ? "Payment was not completed. No plan changes were applied."
    : undefined;

  if (paymentId) {
    const payment = await api.dodoBilling.retrievePayment(paymentId);
    const meta = (payment.metadata ?? {}) as Record<string, unknown>;
    const metaOrgId = getMetadataString(meta, "organization_id");
    const ownedByOrg =
      metaOrgId === organizationId ||
      (!metaOrgId &&
        existing?.dodoCustomerId &&
        payment.customer.customer_id === existing.dodoCustomerId);

    if (metaOrgId && metaOrgId !== organizationId) {
      throw new BillingTenantMismatchError();
    }
    if (!ownedByOrg) {
      throw new BillingTenantMismatchError();
    }

    if (!subscriptionId && payment.subscription_ids.length > 0) {
      subscriptionId = payment.subscription_ids[0] ?? null;
    }

    const firstProdId = payment.product_cart?.[0]?.product_id ?? null;
    const resolved = resolvePlanAndCycle(api.dodoBilling, firstProdId, meta);
    const invStatus = normalizeInvoiceStatus(payment.status);

    await upsertBillingInvoice(api.db, {
      id: payment.payment_id,
      organizationId,
      dodoSubscriptionId: subscriptionId,
      dodoCustomerId: payment.customer.customer_id,
      amountCents: payment.total_amount,
      currency: payment.currency,
      status: invStatus,
      plan: resolved?.plan ?? (existing ? getHighestPlan([existing.plan]) : null),
      billingCycle: resolved?.billingCycle ?? normalizeBillingCycle(existing?.billingCycle),
      invoiceUrl: payment.invoice_url ?? null,
      paidAt: invStatus === "succeeded" ? safeDate(payment.created_at) ?? new Date() : null,
      createdAt: safeDate(payment.created_at) ?? new Date(),
    });

    if (invStatus === "failed") {
      paymentFailed = true;
      failureReason =
        (typeof payment.error_message === "string" && payment.error_message.trim()) ||
        "Payment failed or was declined. Your workspace plan remains unchanged.";
    } else if (invStatus === "processing" || invStatus === "pending") {
      paymentPending = true;
    } else if (invStatus === "succeeded" && resolved && !subscriptionId) {
      const res = await applyDodoSubscriptionState(api, {
        organizationId,
        ownerUserId: actorUserId,
        plan: resolved.plan,
        status: "active",
        dodoCustomerId: payment.customer.customer_id,
        dodoProductId: firstProdId,
        billingCycle: resolved.billingCycle,
        lastPaymentId: payment.payment_id,
        scheduledChange: null,
        auditAction: "billing.checkout_verified",
        requestId,
      });
      applied = true;
      currentPlan = res.currentPlan;
      upgraded = res.upgraded;
    }
  }

  if (subscriptionId) {
    const sub = await api.dodoBilling.retrieveSubscription(subscriptionId);
    const meta = (sub.metadata ?? {}) as Record<string, unknown>;
    const metaOrgId = getMetadataString(meta, "organization_id");
    const ownedByOrg =
      metaOrgId === organizationId ||
      (!metaOrgId &&
        ((existing?.dodoSubscriptionId && sub.subscription_id === existing.dodoSubscriptionId) ||
          (existing?.dodoCustomerId && sub.customer.customer_id === existing.dodoCustomerId)));

    if (metaOrgId && metaOrgId !== organizationId) {
      throw new BillingTenantMismatchError();
    }
    if (!ownedByOrg) {
      throw new BillingTenantMismatchError();
    }

    const rawSubStatus = String(sub.status ?? "").toLowerCase();
    const isSubFailedOrCanceled =
      rawSubStatus === "failed" ||
      rawSubStatus === "cancelled" ||
      rawSubStatus === "canceled" ||
      rawSubStatus === "expired";
    const isSubPendingOrHold =
      rawSubStatus === "pending" || rawSubStatus === "on_hold" || rawSubStatus === "past_due";

    // Never upgrade the org if the payment failed or the new subscription is not active.
    if (paymentFailed || isSubFailedOrCanceled) {
      return {
        reconciled: true,
        upgraded: false,
        outcome: "failed",
        failureReason:
          failureReason ??
          "Payment was unsuccessful and the subscription was not activated. No upgrade was applied.",
        previousPlan,
        currentPlan: previousPlan,
      };
    }

    if (isSubPendingOrHold) {
      return {
        reconciled: false,
        upgraded: false,
        outcome: "pending",
        previousPlan,
        currentPlan: previousPlan,
      };
    }

    if (rawSubStatus === "active") {
      const resolved = resolvePlanAndCycle(
        api.dodoBilling,
        sub.product_id,
        meta,
        sub.payment_frequency_interval,
      );
      const existingPositivePaid = await api.db
        .select({ id: billingInvoices.id, amountCents: billingInvoices.amountCents })
        .from(billingInvoices)
        .where(
          and(
            eq(billingInvoices.organizationId, organizationId),
            eq(billingInvoices.status, "succeeded"),
          ),
        )
        .limit(5)
        .then((rows) => rows.some((r) => r.amountCents > 0))
        .catch(() => false);
      const trialState = deriveTrialStateFromDodoSub(sub, existing, existingPositivePaid);
      const mappedStatus: SubscriptionStatus = trialState.isTrialing ? "trialing" : "active";
      const targetPlan: PlanTier = resolved?.plan ?? previousPlan;
      const scheduledChange = extractScheduledChange(api.dodoBilling, sub);

      await cancelReplacedSubscriptionIfNeeded(api, organizationId, sub, requestId);

      const res = await applyDodoSubscriptionState(api, {
        organizationId,
        ownerUserId: actorUserId,
        plan: targetPlan,
        status: mappedStatus,
        dodoCustomerId: sub.customer.customer_id,
        dodoSubscriptionId: sub.subscription_id,
        dodoProductId: sub.product_id,
        billingCycle: resolved?.billingCycle ?? normalizeBillingCycle(existing?.billingCycle),
        cancelAtPeriodEnd: Boolean(sub.cancel_at_next_billing_date),
        lastPaymentId: paymentId ?? undefined,
        currentPeriodEnd: safeDate(sub.next_billing_date),
        trialEndsAt: trialState.trialEndsAt,
        trialUsedAt: trialState.trialUsedAt,
        scheduledChange,
        auditAction: "billing.subscription_verified",
        requestId,
      });
      applied = true;
      currentPlan = res.currentPlan;
      upgraded = res.upgraded || PLAN_RANK[currentPlan] > PLAN_RANK[previousPlan];
    }
  }

  const outcome: CheckoutVerifyOutcome = paymentFailed
    ? "failed"
    : upgraded
      ? "upgraded"
      : paymentPending
        ? "pending"
        : "unchanged";

  return {
    reconciled: applied,
    upgraded,
    outcome,
    ...(failureReason ? { failureReason } : {}),
    previousPlan,
    currentPlan,
  };
}

async function resolveOrganizationIdFromDodo(
  db: StepfieldDb,
  metadata: Record<string, unknown> | null | undefined,
  subscriptionId: string | null | undefined,
  customerId: string | null | undefined,
): Promise<string | null> {
  const metaOrg = getMetadataString(metadata, "organization_id");
  if (metaOrg) return metaOrg;

  if (subscriptionId) {
    const [row] = await db
      .select({ organizationId: organizationSubscriptions.organizationId })
      .from(organizationSubscriptions)
      .where(eq(organizationSubscriptions.dodoSubscriptionId, subscriptionId))
      .limit(1);
    if (row) return row.organizationId;
  }

  if (customerId) {
    const [row] = await db
      .select({ organizationId: organizationSubscriptions.organizationId })
      .from(organizationSubscriptions)
      .where(eq(organizationSubscriptions.dodoCustomerId, customerId))
      .limit(1);
    if (row) return row.organizationId;
  }

  return null;
}

export async function processDodoWebhookEvent(
  api: ApiServices,
  rawBody: string,
  headers: {
    "webhook-id": string;
    "webhook-signature": string;
    "webhook-timestamp": string;
  },
): Promise<{ ok: boolean; duplicate?: boolean; handled: boolean; eventType: string }> {
  const event = api.dodoBilling.unwrapWebhook(rawBody, headers);
  const webhookId = headers["webhook-id"];
  const payloadHash = createHash("sha256").update(rawBody).digest("hex");

  const [existingEvt] = await api.db
    .select({ webhookId: billingWebhookEvents.webhookId })
    .from(billingWebhookEvents)
    .where(eq(billingWebhookEvents.webhookId, webhookId))
    .limit(1);

  if (existingEvt) {
    return { ok: true, duplicate: true, handled: false, eventType: event.type };
  }

  let handled = false;
  let resolvedOrgId: string | null = null;
  let errorMessage: string | null = null;

  try {
    if (
      event.type === "subscription.active" ||
      event.type === "subscription.renewed" ||
      event.type === "subscription.plan_changed" ||
      event.type === "subscription.updated" ||
      event.type === "subscription.on_hold" ||
      event.type === "subscription.past_due" ||
      event.type === "subscription.paused" ||
      event.type === "subscription.unpaused" ||
      event.type === "subscription.failed" ||
      event.type === "subscription.cancelled" ||
      event.type === "subscription.expired"
    ) {
      const sub = event.data;
      const meta = (sub.metadata ?? {}) as Record<string, unknown>;
      resolvedOrgId = await resolveOrganizationIdFromDodo(
        api.db,
        meta,
        sub.subscription_id,
        sub.customer.customer_id,
      );

      if (resolvedOrgId) {
        const [currentRow] = await api.db
          .select({
            plan: organizationSubscriptions.plan,
            billingCycle: organizationSubscriptions.billingCycle,
            dodoSubscriptionId: organizationSubscriptions.dodoSubscriptionId,
            trialUsedAt: organizationSubscriptions.trialUsedAt,
          })
          .from(organizationSubscriptions)
          .where(eq(organizationSubscriptions.organizationId, resolvedOrgId))
          .limit(1);

        const isDeactivatingEvent =
          event.type === "subscription.cancelled" ||
          event.type === "subscription.expired" ||
          event.type === "subscription.on_hold" ||
          event.type === "subscription.past_due" ||
          event.type === "subscription.failed";

        // Guard against race conditions when replacing an old subscription via Checkout fallback:
        // never let a cancelled/failed event for the superseded subscription downgrade the new one.
        if (
          isDeactivatingEvent &&
          currentRow?.dodoSubscriptionId &&
          currentRow.dodoSubscriptionId !== sub.subscription_id
        ) {
          errorMessage = "superseded_subscription";
          handled = false;
        } else {
          const rawMappedStatus = mapDodoSubscriptionStatus(
            event.type === "subscription.cancelled" || event.type === "subscription.expired"
              ? "cancelled"
              : event.type === "subscription.on_hold" ||
                  event.type === "subscription.past_due" ||
                  event.type === "subscription.failed"
                ? "on_hold"
                : event.type === "subscription.active" ||
                    event.type === "subscription.renewed" ||
                    event.type === "subscription.unpaused"
                  ? "active"
                  : sub.status,
          );

          const hasPaidRow =
            event.type === "subscription.renewed"
              ? true
              : await api.db
                  .select({ id: billingInvoices.id, amountCents: billingInvoices.amountCents })
                  .from(billingInvoices)
                  .where(
                    and(
                      eq(billingInvoices.organizationId, resolvedOrgId),
                      eq(billingInvoices.status, "succeeded"),
                    ),
                  )
                  .limit(5)
                  .then((rows) => rows.some((r) => r.amountCents > 0))
                  .catch(() => false);

          const trialState =
            event.type === "subscription.renewed"
              ? {
                  isTrialing: false,
                  trialEndsAt: null,
                  trialUsedAt: currentRow?.trialUsedAt ?? null,
                }
              : deriveTrialStateFromDodoSub(sub, currentRow, hasPaidRow);

          const mappedStatus: SubscriptionStatus =
            rawMappedStatus === "canceled"
              ? "canceled"
              : rawMappedStatus === "active" && trialState.isTrialing
                ? "trialing"
                : rawMappedStatus;

          const resolved = resolvePlanAndCycle(
            api.dodoBilling,
            sub.product_id,
            meta,
            sub.payment_frequency_interval,
          );

          const currentPlan = getHighestPlan([currentRow?.plan]);
          const planDecision = resolveWebhookTargetPlan({
            mappedStatus,
            currentPlan,
            currentSubscriptionId: currentRow?.dodoSubscriptionId,
            webhookSubscriptionId: sub.subscription_id,
            resolvedPlan: resolved?.plan,
            hasConfirmedPaidInvoice: hasPaidRow,
          });
          const targetPlan = planDecision.targetPlan;
          const effectiveStatus = planDecision.targetStatus;
          const targetCycle =
            targetPlan === "starter"
              ? null
              : resolved?.billingCycle ?? normalizeBillingCycle(currentRow?.billingCycle);
          const scheduledChange = extractScheduledChange(api.dodoBilling, sub);

          if (event.type === "subscription.active") {
            await cancelReplacedSubscriptionIfNeeded(api, resolvedOrgId, sub, webhookId);
          }

          const notifyEmail =
            event.type === "subscription.active"
              ? trialState.isTrialing
                ? {
                    headline: `Your 7-day ${getPlanEntitlements(targetPlan).name} trial is active`,
                    summary:
                      "All expanded limits are unlocked immediately. Cancel before your trial ends for $0.",
                    periodLabel: targetCycle === "annual" ? "Annual" : "Monthly",
                  }
                : {
                    headline: `Welcome to Stepfield ${getPlanEntitlements(targetPlan).name}`,
                    summary:
                      "Your workspace subscription is now active and all expanded limits are unlocked immediately.",
                    periodLabel: targetCycle === "annual" ? "Annual" : "Monthly",
                  }
              : event.type === "subscription.plan_changed" && effectiveStatus === "active"
                ? {
                    headline: `Plan updated to ${getPlanEntitlements(targetPlan).name}`,
                    summary:
                      "Your Stepfield workspace plan and limits have been updated via Dodo Payments.",
                    periodLabel: targetCycle === "annual" ? "Annual" : "Monthly",
                  }
                : event.type === "subscription.cancelled" || event.type === "subscription.expired"
                  ? {
                      headline: "Subscription ended",
                      summary:
                        "Your workspace has returned to the Starter plan. Existing connections and projects remain safe.",
                    }
                  : event.type === "subscription.on_hold" ||
                      event.type === "subscription.past_due" ||
                      event.type === "subscription.failed"
                    ? {
                        headline: "Action needed: payment failed",
                        summary:
                          "Please update your payment method in the Dodo Payments customer portal to avoid interruption.",
                      }
                    : undefined;

          await applyDodoSubscriptionState(api, {
            organizationId: resolvedOrgId,
            plan: targetPlan,
            status: effectiveStatus,
            dodoCustomerId: sub.customer.customer_id,
            dodoSubscriptionId: planDecision.keepCurrentSubscriptionId
              ? currentRow?.dodoSubscriptionId ?? undefined
              : sub.subscription_id,
            dodoProductId: planDecision.keepCurrentSubscriptionId
              ? undefined
              : sub.product_id,
            billingCycle: targetCycle,
            cancelAtPeriodEnd: Boolean(sub.cancel_at_next_billing_date),
            currentPeriodEnd: safeDate(sub.next_billing_date),
            trialEndsAt: trialState.trialEndsAt,
            trialUsedAt: trialState.trialUsedAt,
            scheduledChange,
            auditAction: `billing.${event.type}`,
            requestId: webhookId,
            notifyEmail,
          });
          handled = true;
        }
      }
    } else if (
      event.type === "payment.succeeded" ||
      event.type === "payment.failed" ||
      event.type === "payment.processing" ||
      event.type === "payment.cancelled"
    ) {
      const payment = event.data;
      const meta = (payment.metadata ?? {}) as Record<string, unknown>;
      const subId = payment.subscription_ids[0] ?? null;
      resolvedOrgId = await resolveOrganizationIdFromDodo(
        api.db,
        meta,
        subId,
        payment.customer.customer_id,
      );

      if (resolvedOrgId) {
        const firstProdId = payment.product_cart?.[0]?.product_id ?? null;
        const resolved = resolvePlanAndCycle(api.dodoBilling, firstProdId, meta);
        const invStatus = normalizeInvoiceStatus(
          event.type === "payment.succeeded"
            ? "succeeded"
            : event.type === "payment.processing"
              ? "processing"
              : "failed",
        );

        await upsertBillingInvoice(api.db, {
          id: payment.payment_id,
          organizationId: resolvedOrgId,
          dodoSubscriptionId: subId,
          dodoCustomerId: payment.customer.customer_id,
          amountCents: payment.total_amount,
          currency: payment.currency,
          status: invStatus,
          plan: resolved?.plan ?? null,
          billingCycle: resolved?.billingCycle ?? null,
          invoiceUrl: payment.invoice_url ?? null,
          paidAt: invStatus === "succeeded" ? safeDate(payment.created_at) ?? new Date() : null,
          createdAt: safeDate(payment.created_at) ?? new Date(),
        });

        await api.db
          .update(organizationSubscriptions)
          .set({
            lastPaymentId: payment.payment_id,
            ...(invStatus === "succeeded" && payment.total_amount > 0
              ? { status: "active", trialEndsAt: null }
              : {}),
            updatedAt: new Date(),
          })
          .where(eq(organizationSubscriptions.organizationId, resolvedOrgId));

        api.events.publish(
          makeStreamEvent(resolvedOrgId, "billing.updated", {
            paymentId: payment.payment_id,
            status: invStatus,
          }),
        );
        handled = true;
      }
    } else if (event.type === "refund.succeeded" || event.type === "refund.failed") {
      const refund = event.data;
      const [inv] = await api.db
        .select()
        .from(billingInvoices)
        .where(eq(billingInvoices.id, refund.payment_id))
        .limit(1);

      if (inv) {
        resolvedOrgId = inv.organizationId;
        if (event.type === "refund.succeeded") {
          await api.db
            .update(billingInvoices)
            .set({ status: "refunded" })
            .where(eq(billingInvoices.id, refund.payment_id));
        }
        await recordAuditEvent(api.db, {
          organizationId: inv.organizationId,
          actorUserId: null,
          actorType: "system",
          actorId: "dodo_payments",
          action: `billing.${event.type}`,
          resourceType: "billing_refund",
          resourceId: refund.refund_id,
          requestId: webhookId,
          metadata: {
            provider: "dodo",
            paymentId: refund.payment_id,
            status: refund.status,
          },
        });
        api.events.publish(
          makeStreamEvent(inv.organizationId, "billing.updated", {
            paymentId: refund.payment_id,
            status: event.type === "refund.succeeded" ? "refunded" : "refund_failed",
          }),
        );
        handled = true;
      }
    }
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : String(err);
    throw err;
  } finally {
    await api.db
      .insert(billingWebhookEvents)
      .values({
        webhookId,
        eventType: event.type,
        organizationId: resolvedOrgId,
        payloadHash,
        status:
          errorMessage && errorMessage !== "superseded_subscription"
            ? "failed"
            : handled
              ? "processed"
              : "ignored",
        errorMessage,
        processedAt: new Date(),
      })
      .onConflictDoNothing();
  }

  return { ok: true, handled, eventType: event.type };
}
