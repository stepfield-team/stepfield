import type {
  BillingCycle,
  PaidPlanTier,
  SubscriptionStatus,
} from "@stepfield/contracts/billing";
import DodoPayments from "dodopayments";

export type DodoEnvironment = "test_mode" | "live_mode";

export interface DodoProductEnv {
  proMonthly?: string;
  proAnnual?: string;
  teamMonthly?: string;
  teamAnnual?: string;
}

export interface DodoBillingConfig extends DodoProductEnv {
  apiKey?: string;
  webhookKey?: string;
  environment?: DodoEnvironment;
}

export interface DodoProductDescriptor {
  plan: PaidPlanTier;
  billingCycle: BillingCycle;
  productId: string;
}

export interface DodoProductAvailability {
  proMonthly: boolean;
  proAnnual: boolean;
  teamMonthly: boolean;
  teamAnnual: boolean;
}

/**
 * Bidirectional catalog mapping Stepfield (plan, billingCycle) pairs to Dodo product IDs.
 */
export function createDodoProductCatalog(env: DodoProductEnv) {
  const proMonthly = env.proMonthly?.trim() || undefined;
  const proAnnual = env.proAnnual?.trim() || undefined;
  const teamMonthly = env.teamMonthly?.trim() || undefined;
  const teamAnnual = env.teamAnnual?.trim() || undefined;

  const byProductId = new Map<string, { plan: PaidPlanTier; billingCycle: BillingCycle }>();
  if (proMonthly) byProductId.set(proMonthly, { plan: "pro", billingCycle: "monthly" });
  if (proAnnual) byProductId.set(proAnnual, { plan: "pro", billingCycle: "annual" });
  if (teamMonthly) byProductId.set(teamMonthly, { plan: "team", billingCycle: "monthly" });
  if (teamAnnual) byProductId.set(teamAnnual, { plan: "team", billingCycle: "annual" });

  return {
    getProductId(plan: PaidPlanTier, billingCycle: BillingCycle): string | null {
      if (plan === "pro" && billingCycle === "monthly") return proMonthly ?? null;
      if (plan === "pro" && billingCycle === "annual") return proAnnual ?? null;
      if (plan === "team" && billingCycle === "monthly") return teamMonthly ?? null;
      if (plan === "team" && billingCycle === "annual") return teamAnnual ?? null;
      return null;
    },

    resolveProduct(
      productId: string | null | undefined,
    ): { plan: PaidPlanTier; billingCycle: BillingCycle } | null {
      if (!productId) return null;
      return byProductId.get(productId.trim()) ?? null;
    },

    getAvailability(): DodoProductAvailability {
      return {
        proMonthly: Boolean(proMonthly),
        proAnnual: Boolean(proAnnual),
        teamMonthly: Boolean(teamMonthly),
        teamAnnual: Boolean(teamAnnual),
      };
    },

    hasAnyProduct(): boolean {
      return byProductId.size > 0;
    },
  };
}

/**
 * Maps Dodo Payments subscription statuses to Stepfield's canonical SubscriptionStatus union.
 * Never treats `pending` or unknown statuses as active/trialing — a pending subscription in
 * Dodo means payment has not succeeded yet.
 */
export function mapDodoSubscriptionStatus(
  rawStatus: string | null | undefined,
): SubscriptionStatus {
  switch ((rawStatus ?? "").toLowerCase()) {
    case "active":
      return "active";
    case "pending":
    case "on_hold":
    case "past_due":
    case "failed":
    case "paused":
      return "past_due";
    case "cancelled":
    case "canceled":
    case "expired":
      return "canceled";
    default:
      return "past_due";
  }
}

/**
 * Builds a safe return URL on the Stepfield Console origin, rejecting open redirects.
 */
export function buildCheckoutReturnUrl(
  consoleOrigin: string,
  orgSlug: string,
  plan: PaidPlanTier,
  billingCycle: BillingCycle,
  returnPath?: string,
): string {
  const baseOrigin = consoleOrigin.replace(/\/$/, "");
  const fallbackPath = orgSlug ? `/${encodeURIComponent(orgSlug)}/billing` : "/";
  let safePath = fallbackPath;

  if (typeof returnPath === "string") {
    const trimmed = returnPath.trim();
    if (
      trimmed.startsWith("/") &&
      !trimmed.startsWith("//") &&
      !trimmed.includes("\\") &&
      !trimmed.includes("\r") &&
      !trimmed.includes("\n")
    ) {
      safePath = trimmed;
    }
  }

  const url = new URL(safePath, baseOrigin);
  if (url.origin !== new URL(baseOrigin).origin) {
    const safeUrl = new URL(fallbackPath, baseOrigin);
    safeUrl.searchParams.set("checkout", "success");
    safeUrl.searchParams.set("targetPlan", plan);
    safeUrl.searchParams.set("cycle", billingCycle);
    return safeUrl.toString();
  }

  url.searchParams.set("checkout", "success");
  url.searchParams.set("targetPlan", plan);
  url.searchParams.set("cycle", billingCycle);
  return url.toString();
}

export function buildCheckoutCancelUrl(
  consoleOrigin: string,
  orgSlug: string,
  returnPath?: string,
): string {
  const baseOrigin = consoleOrigin.replace(/\/$/, "");
  const fallbackPath = orgSlug ? `/${encodeURIComponent(orgSlug)}/billing` : "/";
  let safePath = fallbackPath;
  if (typeof returnPath === "string") {
    const trimmed = returnPath.trim();
    if (
      trimmed.startsWith("/") &&
      !trimmed.startsWith("//") &&
      !trimmed.includes("\\") &&
      !trimmed.includes("\r") &&
      !trimmed.includes("\n")
    ) {
      safePath = trimmed;
    }
  }
  const url = new URL(safePath, baseOrigin);
  if (url.origin !== new URL(baseOrigin).origin) {
    const safeUrl = new URL(fallbackPath, baseOrigin);
    safeUrl.searchParams.set("checkout", "cancelled");
    return safeUrl.toString();
  }
  url.searchParams.set("checkout", "cancelled");
  return url.toString();
}

export function isPaymentLinkCapabilityError(err: unknown): boolean {
  const status =
    typeof err === "object" && err !== null && "status" in err
      ? Number((err as { status?: unknown }).status)
      : NaN;
  const msg = (err instanceof Error ? err.message : String(err ?? "")).toLowerCase();
  if (
    msg.includes("allow_plan_change_via_payment_link") ||
    msg.includes("collect_via_payment_link") ||
    msg.includes("payment link") ||
    msg.includes("payment_link")
  ) {
    return true;
  }
  if ((status === 400 || status === 403 || status === 422) && msg.includes("not enabled")) {
    return true;
  }
  return false;
}

/**
 * Returns the proration billing mode required by Dodo Payments for a given `effective_at`.
 * Dodo strictly requires `full_immediately` when `effective_at === "next_billing_date"`;
 * passing `do_not_bill` returns HTTP 422.
 */
export function resolveChangePlanProrationMode(
  effectiveAt: "immediately" | "next_billing_date",
): "prorated_immediately" | "full_immediately" {
  return effectiveAt === "next_billing_date" ? "full_immediately" : "prorated_immediately";
}

export function createDodoBillingService(config: DodoBillingConfig) {
  const environment: DodoEnvironment = config.environment ?? "test_mode";
  const apiKey = config.apiKey?.trim() || undefined;
  const webhookKey = config.webhookKey?.trim() || undefined;
  const catalog = createDodoProductCatalog(config);

  const client = apiKey
    ? new DodoPayments({
        bearerToken: apiKey,
        environment,
        webhookKey,
      })
    : null;

  function requireClient(): DodoPayments {
    if (!client) {
      throw new Error("Dodo Payments API key is not configured.");
    }
    return client;
  }

  return {
    environment,
    catalog,

    isConfigured(): boolean {
      return Boolean(client && catalog.hasAnyProduct());
    },

    isWebhookConfigured(): boolean {
      return Boolean(webhookKey);
    },

    getProductId(plan: PaidPlanTier, billingCycle: BillingCycle): string | null {
      return catalog.getProductId(plan, billingCycle);
    },

    resolveProduct(productId: string | null | undefined) {
      return catalog.resolveProduct(productId);
    },

    getAvailability(): DodoProductAvailability {
      return catalog.getAvailability();
    },

    async createCheckoutSession(params: {
      productId: string;
      customerEmail: string;
      customerName?: string | null;
      existingCustomerId?: string | null;
      returnUrl: string;
      cancelUrl: string;
      metadata: Record<string, string>;
      trialPeriodDays?: number | null;
    }): Promise<{ checkoutUrl: string; sessionId: string }> {
      const sdk = requireClient();
      const session = await sdk.checkoutSessions.create({
        product_cart: [{ product_id: params.productId, quantity: 1 }],
        customer: params.existingCustomerId
          ? { customer_id: params.existingCustomerId }
          : {
              email: params.customerEmail,
              name: params.customerName?.trim() || params.customerEmail.split("@")[0] || "Customer",
            },
        return_url: params.returnUrl,
        cancel_url: params.cancelUrl,
        metadata: params.metadata,
        ...(typeof params.trialPeriodDays === "number" && params.trialPeriodDays >= 0
          ? { subscription_data: { trial_period_days: params.trialPeriodDays } }
          : {}),
        feature_flags: {
          allow_currency_selection: true,
          allow_discount_code: true,
          allow_tax_id: true,
          redirect_immediately: false,
        },
        customization: {
          theme: "dark",
        },
      });

      if (!session.checkout_url) {
        throw new Error("Dodo Payments did not return a checkout URL.");
      }

      return {
        checkoutUrl: session.checkout_url,
        sessionId: session.session_id,
      };
    },

    async retrieveSubscription(subscriptionId: string) {
      const sdk = requireClient();
      return sdk.subscriptions.retrieve(subscriptionId);
    },

    async retrievePayment(paymentId: string) {
      const sdk = requireClient();
      return sdk.payments.retrieve(paymentId);
    },

    async retrieveCheckoutSession(sessionId: string) {
      const sdk = requireClient();
      return sdk.checkoutSessions.retrieve(sessionId);
    },

    async previewSubscriptionPlanChange(
      subscriptionId: string,
      params: {
        productId: string;
        effectiveAt: "immediately" | "next_billing_date";
        prorationBillingMode?: "prorated_immediately" | "full_immediately";
      },
    ) {
      const sdk = requireClient();
      const prorationMode =
        params.effectiveAt === "next_billing_date"
          ? "full_immediately"
          : params.prorationBillingMode ?? resolveChangePlanProrationMode(params.effectiveAt);
      return sdk.subscriptions.previewChangePlan(subscriptionId, {
        product_id: params.productId,
        quantity: 1,
        effective_at: params.effectiveAt,
        proration_billing_mode: prorationMode,
      });
    },

    async changeSubscriptionPlan(
      subscriptionId: string,
      params: {
        productId: string;
        prorationBillingMode?:
          | "prorated_immediately"
          | "full_immediately"
          | "difference_immediately"
          | "do_not_bill"
          | "prorated_immediately_keep_cycle";
        effectiveAt?: "immediately" | "next_billing_date";
        collectViaPaymentLink?: boolean;
        cancelOlderPaymentLink?: boolean;
        cancelScheduledChangePlan?: boolean;
        returnUrl?: string;
        metadata?: Record<string, string>;
      },
    ) {
      const sdk = requireClient();
      const effectiveAt = params.effectiveAt ?? "immediately";
      const prorationMode =
        effectiveAt === "next_billing_date"
          ? "full_immediately"
          : params.prorationBillingMode ?? resolveChangePlanProrationMode(effectiveAt);
      const usePaymentLink = Boolean(
        params.collectViaPaymentLink && params.returnUrl && effectiveAt === "immediately",
      );
      return sdk.subscriptions.changePlan(subscriptionId, {
        product_id: params.productId,
        quantity: 1,
        proration_billing_mode: prorationMode,
        effective_at: effectiveAt,
        on_payment_failure: "prevent_change",
        ...(params.cancelScheduledChangePlan ? { cancel_scheduled_change_plan: true } : {}),
        ...(usePaymentLink
          ? {
              collect_via_payment_link: true,
              cancel_older_payment_link: params.cancelOlderPaymentLink ?? true,
              return_url: params.returnUrl,
            }
          : {}),
        ...(params.metadata ? { metadata: params.metadata } : {}),
      });
    },

    async createRefund(params: {
      paymentId: string;
      reason?: string;
      metadata?: Record<string, string>;
    }) {
      const sdk = requireClient();
      return sdk.refunds.create({
        payment_id: params.paymentId,
        ...(params.reason ? { reason: params.reason } : {}),
        ...(params.metadata ? { metadata: params.metadata } : {}),
      });
    },

    async cancelScheduledPlanChange(subscriptionId: string) {
      const sdk = requireClient();
      await sdk.subscriptions.cancelChangePlan(subscriptionId);
    },

    async cancelSubscriptionImmediately(subscriptionId: string) {
      const sdk = requireClient();
      return sdk.subscriptions.update(subscriptionId, {
        status: "cancelled",
        cancel_reason: "cancelled_by_customer",
      });
    },

    async setCancelAtNextBillingDate(
      subscriptionId: string,
      cancelAtNextBillingDate: boolean,
    ) {
      const sdk = requireClient();
      return sdk.subscriptions.update(subscriptionId, {
        cancel_at_next_billing_date: cancelAtNextBillingDate,
        ...(cancelAtNextBillingDate
          ? { cancel_reason: "cancelled_by_customer" as const }
          : {}),
      });
    },

    async createCustomerPortalSession(
      customerId: string,
      returnUrl?: string,
    ): Promise<{ link: string }> {
      const sdk = requireClient();
      const portal = await sdk.customers.customerPortal.create(
        customerId,
        returnUrl ? { return_url: returnUrl } : undefined,
      );
      return { link: portal.link };
    },

    unwrapWebhook(
      rawBody: string,
      headers: {
        "webhook-id": string;
        "webhook-signature": string;
        "webhook-timestamp": string;
      },
    ) {
      if (!webhookKey) {
        throw new Error("Dodo Payments webhook key is not configured.");
      }
      // `webhooks.unwrap` performs cryptographic Standard Webhooks verification using `webhookKey`
      // even when API key isn't set (create a lightweight instance if needed).
      const verifier =
        client ??
        new DodoPayments({
          bearerToken: "webhook_only_verifier",
          environment,
          webhookKey,
        });
      return verifier.webhooks.unwrap(rawBody, {
        headers,
        key: webhookKey,
      });
    },
  };
}

export type DodoBillingService = ReturnType<typeof createDodoBillingService>;
