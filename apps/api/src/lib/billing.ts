import { createHash } from "node:crypto";
import { recordAuditEvent } from "@stepfield/auth/hooks";
import {
  PLAN_RANK,
  getHighestPlan,
  getPlanEntitlements,
  type BillingCycle,
  type BillingInvoice,
  type BillingInvoiceStatus,
  type BillingSummary,
  type PaidPlanTier,
  type PlanTier,
  type SubscriptionStatus,
  type VerifyCheckoutInput,
} from "@stepfield/contracts/billing";
import type { StepfieldDb } from "@stepfield/db/client";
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
  entitlements: ReturnType<typeof getPlanEntitlements>;
}> {
  const [sub] = await db
    .select()
    .from(organizationSubscriptions)
    .where(eq(organizationSubscriptions.organizationId, organizationId))
    .limit(1);

  const plan = getHighestPlan([sub?.plan]);
  const rawStatus = sub?.status ?? "active";
  const status: SubscriptionStatus =
    rawStatus === "trialing" || rawStatus === "past_due" || rawStatus === "canceled"
      ? rawStatus
      : "active";

  return {
    plan,
    status,
    billingCycle: normalizeBillingCycle(sub?.billingCycle),
    cancelAtPeriodEnd: Boolean(sub?.cancelAtPeriodEnd),
    dodoCustomerId: sub?.dodoCustomerId ?? null,
    dodoSubscriptionId: sub?.dodoSubscriptionId ?? null,
    dodoProductId: sub?.dodoProductId ?? null,
    currentPeriodEnd: sub?.currentPeriodEnd ?? null,
    entitlements: getPlanEntitlements(plan),
  };
}

export async function getOrgBillingSummary(
  db: StepfieldDb,
  organizationId: string,
  userId?: string | null,
  dodoBilling?: DodoBillingService,
  actorRole?: string | null,
): Promise<BillingSummary> {
  const [planCtx, projectRow, connRow, svcRow, memberRow, ownerOrgs, invoiceRows] =
    await Promise.all([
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
      db
        .select()
        .from(billingInvoices)
        .where(eq(billingInvoices.organizationId, organizationId))
        .orderBy(desc(billingInvoices.createdAt))
        .limit(20),
    ]);

  const effectiveOwnerPlan = userId
    ? getHighestPlan([planCtx.plan, ...ownerOrgs.map((r) => r.plan)])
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

  return {
    organizationId,
    plan: planCtx.plan,
    planName: entitlements.name,
    status: planCtx.status,
    billingProvider: "dodo",
    billingCycle: planCtx.billingCycle,
    cancelAtPeriodEnd: planCtx.cancelAtPeriodEnd,
    hasCustomerPortal: Boolean(planCtx.dodoCustomerId && dodoBilling?.isConfigured()),
    hasActiveSubscription: Boolean(
      planCtx.dodoSubscriptionId &&
        planCtx.plan !== "starter" &&
        planCtx.status !== "canceled",
    ),
    checkoutEnabled: Boolean(dodoBilling?.isConfigured()),
    environment: dodoBilling?.environment ?? "test_mode",
    canManageBilling: actorRole === "owner" || actorRole === "admin",
    availableProducts: availability,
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
): Promise<{ previousPlan: PlanTier; currentPlan: PlanTier; upgraded: boolean }> {
  const [existing] = await api.db
    .select()
    .from(organizationSubscriptions)
    .where(eq(organizationSubscriptions.organizationId, params.organizationId))
    .limit(1);

  const previousPlan = getHighestPlan([existing?.plan]);
  const nextPlan: PlanTier =
    params.status === "canceled" ? "starter" : params.plan;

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
      billingCycle:
        nextPlan === "starter"
          ? null
          : params.billingCycle ?? normalizeBillingCycle(existing?.billingCycle),
      cancelAtPeriodEnd: params.cancelAtPeriodEnd ?? false,
      lastPaymentId: params.lastPaymentId ?? existing?.lastPaymentId ?? null,
      currentPeriodEnd:
        params.currentPeriodEnd !== undefined
          ? params.currentPeriodEnd
          : existing?.currentPeriodEnd ?? null,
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
        billingCycle:
          nextPlan === "starter"
            ? null
            : params.billingCycle ?? normalizeBillingCycle(existing?.billingCycle),
        ...(params.cancelAtPeriodEnd !== undefined
          ? { cancelAtPeriodEnd: params.cancelAtPeriodEnd }
          : {}),
        ...(params.lastPaymentId ? { lastPaymentId: params.lastPaymentId } : {}),
        ...(params.currentPeriodEnd !== undefined
          ? { currentPeriodEnd: params.currentPeriodEnd }
          : {}),
        updatedAt: now,
      },
    });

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
      plan: nextPlan,
      status: params.status,
      billingCycle: params.billingCycle ?? null,
      ...(params.metadata ?? {}),
    },
  });

  api.events.publish(
    makeStreamEvent(params.organizationId, "billing.updated", {
      plan: nextPlan,
      status: params.status,
      previousPlan,
    }),
  );

  if (params.notifyEmail) {
    void notifyBillingOwner(api, params.organizationId, {
      ...params.notifyEmail,
      plan: nextPlan,
    });
  }

  return {
    previousPlan,
    currentPlan: nextPlan,
    upgraded: PLAN_RANK[nextPlan] > PLAN_RANK[previousPlan],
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

/**
 * Reconciles a Dodo Payments return-URL redirect with the live Dodo API.
 * Strictly enforces tenant ownership via `metadata.organization_id` or stored Dodo IDs.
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
  previousPlan: PlanTier;
  currentPlan: PlanTier;
}> {
  const [existing] = await api.db
    .select()
    .from(organizationSubscriptions)
    .where(eq(organizationSubscriptions.organizationId, organizationId))
    .limit(1);

  const previousPlan = getHighestPlan([existing?.plan]);

  if (!api.dodoBilling.isConfigured()) {
    return {
      reconciled: false,
      upgraded: false,
      previousPlan,
      currentPlan: previousPlan,
    };
  }

  let subscriptionId = input.subscriptionId?.trim() || null;
  let paymentId = input.paymentId?.trim() || null;

  if (!paymentId && input.sessionId?.trim()) {
    try {
      const session = await api.dodoBilling.retrieveCheckoutSession(input.sessionId.trim());
      if (session.payment_id) paymentId = session.payment_id;
    } catch {
      // Session lookup is best-effort if payment_id/subscription_id already present.
    }
  }

  let applied = false;
  let currentPlan: PlanTier = previousPlan;
  let upgraded = false;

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

    if (invStatus === "succeeded" && resolved && !subscriptionId) {
      const res = await applyDodoSubscriptionState(api, {
        organizationId,
        ownerUserId: actorUserId,
        plan: resolved.plan,
        status: "active",
        dodoCustomerId: payment.customer.customer_id,
        dodoProductId: firstProdId,
        billingCycle: resolved.billingCycle,
        lastPaymentId: payment.payment_id,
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

    const mappedStatus = mapDodoSubscriptionStatus(sub.status);
    const resolved = resolvePlanAndCycle(
      api.dodoBilling,
      sub.product_id,
      meta,
      sub.payment_frequency_interval,
    );
    const targetPlan: PlanTier =
      mappedStatus === "canceled" ? "starter" : resolved?.plan ?? previousPlan;

    if (mappedStatus === "active" || mappedStatus === "past_due" || mappedStatus === "canceled") {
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
        auditAction: "billing.subscription_verified",
        requestId,
      });
      applied = true;
      currentPlan = res.currentPlan;
      upgraded = res.upgraded || PLAN_RANK[currentPlan] > PLAN_RANK[previousPlan];
    }
  }

  return {
    reconciled: applied,
    upgraded,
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
        const mappedStatus = mapDodoSubscriptionStatus(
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

        const resolved = resolvePlanAndCycle(
          api.dodoBilling,
          sub.product_id,
          meta,
          sub.payment_frequency_interval,
        );

        const [currentRow] = await api.db
          .select({ plan: organizationSubscriptions.plan, billingCycle: organizationSubscriptions.billingCycle })
          .from(organizationSubscriptions)
          .where(eq(organizationSubscriptions.organizationId, resolvedOrgId))
          .limit(1);

        const targetPlan: PlanTier =
          mappedStatus === "canceled"
            ? "starter"
            : resolved?.plan ?? getHighestPlan([currentRow?.plan]);
        const targetCycle =
          resolved?.billingCycle ?? normalizeBillingCycle(currentRow?.billingCycle);

        const notifyEmail =
          event.type === "subscription.active"
            ? {
                headline: `Welcome to Stepfield ${getPlanEntitlements(targetPlan).name}`,
                summary:
                  "Your workspace subscription is now active and all expanded limits are unlocked immediately.",
                periodLabel: targetCycle === "annual" ? "Annual" : "Monthly",
              }
            : event.type === "subscription.plan_changed"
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
          status: mappedStatus,
          dodoCustomerId: sub.customer.customer_id,
          dodoSubscriptionId: sub.subscription_id,
          dodoProductId: sub.product_id,
          billingCycle: targetCycle,
          cancelAtPeriodEnd: Boolean(sub.cancel_at_next_billing_date),
          currentPeriodEnd: safeDate(sub.next_billing_date),
          auditAction: `billing.${event.type}`,
          requestId: webhookId,
          notifyEmail,
        });
        handled = true;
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
          .set({ lastPaymentId: payment.payment_id, updatedAt: new Date() })
          .where(eq(organizationSubscriptions.organizationId, resolvedOrgId));

        api.events.publish(
          makeStreamEvent(resolvedOrgId, "billing.updated", {
            paymentId: payment.payment_id,
            status: invStatus,
          }),
        );
        handled = true;
      }
    } else if (event.type === "refund.succeeded") {
      const refund = event.data;
      const [inv] = await api.db
        .select()
        .from(billingInvoices)
        .where(eq(billingInvoices.id, refund.payment_id))
        .limit(1);

      if (inv) {
        resolvedOrgId = inv.organizationId;
        await api.db
          .update(billingInvoices)
          .set({ status: "refunded" })
          .where(eq(billingInvoices.id, refund.payment_id));
        api.events.publish(
          makeStreamEvent(inv.organizationId, "billing.updated", {
            paymentId: refund.payment_id,
            status: "refunded",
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
        status: errorMessage ? "failed" : handled ? "processed" : "ignored",
        errorMessage,
        processedAt: new Date(),
      })
      .onConflictDoNothing();
  }

  return { ok: true, handled, eventType: event.type };
}
