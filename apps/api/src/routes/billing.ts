import { recordAuditEvent } from "@stepfield/auth/hooks";
import {
  CancelAndRefundInputSchema,
  ChangePlanInputSchema,
  CreateCheckoutInputSchema,
  PreviewPlanChangeInputSchema,
  TRIAL_PERIOD_DAYS,
  VerifyCheckoutInputSchema,
  classifyPlanTransition,
  getHighestPlan,
  getPlanEntitlements,
} from "@stepfield/contracts/billing";
import { and, count, eq, isNotNull } from "@stepfield/db/operators";
import {
  billingInvoices,
  organization,
  organizationSubscriptions,
  user,
} from "@stepfield/db/schema";
import { Hono } from "hono";
import type { ApiActor, ApiEnvVariables, ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import {
  BillingTenantMismatchError,
  applyDodoSubscriptionState,
  extractScheduledChange,
  formatInvoiceAmount,
  getOrgBillingSummary,
  getOrgPlanContext,
  reconcileDodoCheckoutReturn,
} from "../lib/billing";
import {
  buildCheckoutCancelUrl,
  buildCheckoutReturnUrl,
  isPaymentLinkCapabilityError,
  resolveChangePlanProrationMode,
} from "../lib/dodo-payments";
import { requireOrgAuth } from "../middleware/auth";

function canManageOrgBilling(actor: ApiActor): boolean {
  return actor.actorType === "user" && (actor.role === "owner" || actor.role === "admin");
}

export function createBillingRouter(api: ApiServices) {
  const router = new Hono<{ Variables: ApiEnvVariables }>();

  router.get("/", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const summary = await getOrgBillingSummary(
      api.db,
      actor.organizationId,
      actor.userId,
      api.dodoBilling,
      actor.actorType === "user" ? actor.role : null,
      api.redis,
    );
    return c.json(summary);
  });

  router.post("/checkout", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");

    if (!canManageOrgBilling(actor)) {
      return c.json(
        {
          error: {
            code: "forbidden",
            message: "Only workspace owners and admins can manage billing.",
            requestId,
          },
        },
        403,
      );
    }

    const body = await c.req.json().catch(() => null);
    const parsed = CreateCheckoutInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "invalid_request",
            message: "Choose a valid plan and billing cycle.",
            requestId,
          },
        },
        400,
      );
    }

    const { plan, billingCycle, returnPath } = parsed.data;
    const productId = api.dodoBilling.getProductId(plan, billingCycle);
    if (!api.dodoBilling.isConfigured() || !productId) {
      return c.json(
        {
          error: {
            code: "billing_not_configured",
            message:
              "Dodo Payments checkout is not configured for this plan yet. Add DODO_PAYMENTS_API_KEY and the Dodo product IDs.",
            requestId,
          },
        },
        503,
      );
    }

    const [[orgRow], [userRow], [subRow]] = await Promise.all([
      api.db
        .select({ id: organization.id, name: organization.name, slug: organization.slug })
        .from(organization)
        .where(eq(organization.id, actor.organizationId))
        .limit(1),
      actor.userId
        ? api.db
            .select({ id: user.id, name: user.name, email: user.email })
            .from(user)
            .where(eq(user.id, actor.userId))
            .limit(1)
        : Promise.resolve([]),
      api.db
        .select()
        .from(organizationSubscriptions)
        .where(eq(organizationSubscriptions.organizationId, actor.organizationId))
        .limit(1),
    ]);

    if (!orgRow || !userRow?.email) {
      return c.json(
        {
          error: {
            code: "not_found",
            message: "Workspace or billing contact email not found.",
            requestId,
          },
        },
        404,
      );
    }

    const returnUrl = buildCheckoutReturnUrl(
      api.consoleOrigin,
      orgRow.slug,
      plan,
      billingCycle,
      returnPath,
    );
    const cancelUrl = buildCheckoutCancelUrl(api.consoleOrigin, orgRow.slug, returnPath);

    const [[invCountRow], [userTrialRow]] = await Promise.all([
      api.db
        .select({ v: count() })
        .from(billingInvoices)
        .where(eq(billingInvoices.organizationId, actor.organizationId)),
      actor.userId
        ? api.db
            .select({ orgId: organizationSubscriptions.organizationId })
            .from(organizationSubscriptions)
            .where(
              and(
                eq(organizationSubscriptions.ownerUserId, actor.userId),
                isNotNull(organizationSubscriptions.trialUsedAt),
              ),
            )
            .limit(1)
        : Promise.resolve([]),
    ]);
    const trialEligible =
      !subRow?.trialUsedAt &&
      !subRow?.dodoSubscriptionId &&
      Number(invCountRow?.v ?? 0) === 0 &&
      !userTrialRow;
    const trialDays = trialEligible ? TRIAL_PERIOD_DAYS : 0;

    try {
      const session = await api.dodoBilling.createCheckoutSession({
        productId,
        customerEmail: userRow.email,
        customerName: userRow.name,
        existingCustomerId: subRow?.dodoCustomerId ?? null,
        returnUrl,
        cancelUrl,
        trialPeriodDays: trialDays,
        metadata: {
          organization_id: orgRow.id,
          organization_slug: orgRow.slug,
          plan,
          billing_cycle: billingCycle,
          initiated_by_user_id: userRow.id,
          trial_period_days: String(trialDays),
        },
      });

      await api.db
        .insert(organizationSubscriptions)
        .values({
          organizationId: orgRow.id,
          ownerUserId: actor.userId,
          plan: subRow?.plan ?? "starter",
          status: subRow?.status ?? "active",
          billingProvider: "dodo",
          lastCheckoutSessionId: session.sessionId,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: organizationSubscriptions.organizationId,
          set: {
            lastCheckoutSessionId: session.sessionId,
            updatedAt: new Date(),
          },
        });

      await recordAuditEvent(api.db, {
        organizationId: orgRow.id,
        actorUserId: actor.userId,
        actorType: "user",
        actorId: actor.actorId,
        action: "billing.checkout_started",
        resourceType: "billing_checkout",
        resourceId: session.sessionId,
        requestId,
        metadata: { provider: "dodo", plan, billingCycle, productId, trialDays },
      });

      api.posthog.capture({
        distinctId: actor.userId ?? actor.actorId,
        event: "billing_checkout_started",
        organizationId: orgRow.id,
        properties: {
          plan,
          billing_cycle: billingCycle,
          trial_days: trialDays,
        },
      });

      return c.json({
        checkoutUrl: session.checkoutUrl,
        sessionId: session.sessionId,
        trialDays,
      });
    } catch (err) {
      return c.json(
        {
          error: {
            code: "checkout_failed",
            message: err instanceof Error ? err.message : "Could not start Dodo checkout.",
            requestId,
          },
        },
        502,
      );
    }
  });

  router.post("/verify", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");

    if (!canManageOrgBilling(actor)) {
      return c.json(
        {
          error: {
            code: "forbidden",
            message: "Only workspace owners and admins can verify billing checkouts.",
            requestId,
          },
        },
        403,
      );
    }

    const body = await c.req.json().catch(() => ({}));
    const parsed = VerifyCheckoutInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "invalid_request",
            message: "Invalid verification parameters.",
            requestId,
          },
        },
        400,
      );
    }

    try {
      const result = await reconcileDodoCheckoutReturn(
        api,
        actor.organizationId,
        actor.userId,
        parsed.data,
        requestId,
      );
      const summary = await getOrgBillingSummary(
        api.db,
        actor.organizationId,
        actor.userId,
        api.dodoBilling,
        actor.actorType === "user" ? actor.role : null,
      );
      return c.json({
        reconciled: result.reconciled,
        upgraded: result.upgraded,
        outcome: result.outcome,
        ...(result.failureReason ? { failureReason: result.failureReason } : {}),
        previousPlan: result.previousPlan,
        currentPlan: result.currentPlan,
        summary,
      });
    } catch (err) {
      if (err instanceof BillingTenantMismatchError) {
        return c.json(
          { error: { code: "forbidden", message: err.message, requestId } },
          403,
        );
      }
      return c.json(
        {
          error: {
            code: "verify_failed",
            message: err instanceof Error ? err.message : "Could not verify payment status.",
            requestId,
          },
        },
        502,
      );
    }
  });

  router.post("/preview-change", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");

    if (!canManageOrgBilling(actor)) {
      return c.json(
        {
          error: {
            code: "forbidden",
            message: "Only workspace owners and admins can preview plan changes.",
            requestId,
          },
        },
        403,
      );
    }

    const body = await c.req.json().catch(() => null);
    const parsed = PreviewPlanChangeInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "invalid_request",
            message: "Choose a valid plan and billing cycle.",
            requestId,
          },
        },
        400,
      );
    }

    const { plan, billingCycle, returnPath } = parsed.data;
    const planCtx = await getOrgPlanContext(api.db, actor.organizationId);
    const transition = classifyPlanTransition(
      planCtx.plan,
      planCtx.billingCycle,
      plan,
      billingCycle,
    );
    if (!transition) {
      return c.json(
        {
          error: {
            code: "already_on_plan",
            message: "Your workspace is already on this plan and billing cycle.",
            requestId,
          },
        },
        400,
      );
    }

    const tier = getPlanEntitlements(plan);
    const listAmountCents =
      (billingCycle === "annual" ? tier.yearlyPriceUsd * 12 : tier.monthlyPriceUsd) * 100;
    const productId = api.dodoBilling.getProductId(plan, billingCycle);
    const hasActiveSub = Boolean(
      planCtx.dodoSubscriptionId && planCtx.status !== "canceled",
    );

    const upgradeNote =
      "You'll review and complete payment on Dodo Payments checkout — your card will not be charged automatically.";
    const downgradeNote = (dateIso: string | null) =>
      dateIso
        ? `No charge today. Your current ${planCtx.entitlements.name} limits stay active until ${new Date(dateIso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}, then switch automatically.`
        : `No charge today. Your current ${planCtx.entitlements.name} limits stay active until the end of the current billing cycle.`;

    if (!hasActiveSub || !api.dodoBilling.isConfigured() || !productId) {
      const effectiveAt =
        transition.effectiveMode === "scheduled_next_billing"
          ? planCtx.currentPeriodEnd?.toISOString() ?? null
          : null;
      return c.json({
        direction: transition.direction,
        effectiveMode: transition.effectiveMode,
        targetPlan: plan,
        targetBillingCycle: billingCycle,
        immediateAmountCents:
          transition.effectiveMode === "scheduled_next_billing" ? 0 : listAmountCents,
        taxCents: 0,
        customerCreditsCents: 0,
        currency: "USD",
        effectiveAt,
        nextBillingDate: planCtx.currentPeriodEnd?.toISOString() ?? null,
        requiresHostedCheckout: transition.effectiveMode === "immediate_checkout",
        usedFallbackEstimate: true,
        note:
          transition.effectiveMode === "scheduled_next_billing"
            ? downgradeNote(effectiveAt)
            : upgradeNote,
      });
    }

    try {
      const effectiveAt =
        transition.effectiveMode === "immediate_checkout"
          ? "immediately"
          : "next_billing_date";
      const preview = await api.dodoBilling.previewSubscriptionPlanChange(
        planCtx.dodoSubscriptionId!,
        {
          productId,
          effectiveAt,
          prorationBillingMode: resolveChangePlanProrationMode(effectiveAt),
        },
      );

      if (transition.effectiveMode === "scheduled_next_billing") {
        const effectiveAt =
          preview.new_plan.next_billing_date ??
          planCtx.currentPeriodEnd?.toISOString() ??
          null;
        return c.json({
          direction: transition.direction,
          effectiveMode: transition.effectiveMode,
          targetPlan: plan,
          targetBillingCycle: billingCycle,
          immediateAmountCents: 0,
          taxCents: 0,
          customerCreditsCents: 0,
          currency: preview.immediate_charge.summary.currency || "USD",
          effectiveAt,
          nextBillingDate: preview.new_plan.next_billing_date ?? null,
          requiresHostedCheckout: false,
          usedFallbackEstimate: false,
          note: downgradeNote(effectiveAt),
        });
      }

      const summary = preview.immediate_charge.summary;
      return c.json({
        direction: transition.direction,
        effectiveMode: transition.effectiveMode,
        targetPlan: plan,
        targetBillingCycle: billingCycle,
        immediateAmountCents: Math.max(0, Math.round(summary.total_amount)),
        taxCents: Math.round(summary.tax ?? 0),
        customerCreditsCents: Math.round(summary.customer_credits ?? 0),
        currency: summary.currency || "USD",
        effectiveAt: preview.immediate_charge.effective_at ?? null,
        nextBillingDate: preview.new_plan.next_billing_date ?? null,
        requiresHostedCheckout: true,
        usedFallbackEstimate: false,
        note: upgradeNote,
      });
    } catch {
      const effectiveAt =
        transition.effectiveMode === "scheduled_next_billing"
          ? planCtx.currentPeriodEnd?.toISOString() ?? null
          : null;
      return c.json({
        direction: transition.direction,
        effectiveMode: transition.effectiveMode,
        targetPlan: plan,
        targetBillingCycle: billingCycle,
        immediateAmountCents:
          transition.effectiveMode === "scheduled_next_billing" ? 0 : listAmountCents,
        taxCents: 0,
        customerCreditsCents: 0,
        currency: "USD",
        effectiveAt,
        nextBillingDate: planCtx.currentPeriodEnd?.toISOString() ?? null,
        requiresHostedCheckout: transition.effectiveMode === "immediate_checkout",
        usedFallbackEstimate: true,
        note:
          transition.effectiveMode === "scheduled_next_billing"
            ? downgradeNote(effectiveAt)
            : upgradeNote,
      });
    }
  });

  router.post("/change-plan", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");

    if (!canManageOrgBilling(actor)) {
      return c.json(
        {
          error: {
            code: "forbidden",
            message: "Only workspace owners and admins can change the plan.",
            requestId,
          },
        },
        403,
      );
    }

    const body = await c.req.json().catch(() => null);
    const parsed = ChangePlanInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "invalid_request",
            message: "Choose a valid plan and billing cycle.",
            requestId,
          },
        },
        400,
      );
    }

    const { plan, billingCycle, returnPath } = parsed.data;
    const productId = api.dodoBilling.getProductId(plan, billingCycle);
    if (!api.dodoBilling.isConfigured() || !productId) {
      return c.json(
        {
          error: {
            code: "billing_not_configured",
            message: "Dodo Payments product is not configured for this plan yet.",
            requestId,
          },
        },
        503,
      );
    }

    const [[subRow], [orgRow], [userRow], planCtx] = await Promise.all([
      api.db
        .select()
        .from(organizationSubscriptions)
        .where(eq(organizationSubscriptions.organizationId, actor.organizationId))
        .limit(1),
      api.db
        .select({ id: organization.id, slug: organization.slug })
        .from(organization)
        .where(eq(organization.id, actor.organizationId))
        .limit(1),
      actor.userId
        ? api.db
            .select({ id: user.id, name: user.name, email: user.email })
            .from(user)
            .where(eq(user.id, actor.userId))
            .limit(1)
        : Promise.resolve([]),
      getOrgPlanContext(api.db, actor.organizationId),
    ]);

    if (!orgRow || !userRow?.email) {
      return c.json(
        { error: { code: "not_found", message: "Workspace not found.", requestId } },
        404,
      );
    }

    const transition = classifyPlanTransition(
      planCtx.plan,
      planCtx.billingCycle,
      plan,
      billingCycle,
    );
    if (!transition) {
      return c.json(
        {
          error: {
            code: "already_on_plan",
            message: "Your workspace is already on this plan and billing cycle.",
            requestId,
          },
        },
        400,
      );
    }

    const returnUrl = buildCheckoutReturnUrl(
      api.consoleOrigin,
      orgRow.slug,
      plan,
      billingCycle,
      returnPath,
    );
    const cancelUrl = buildCheckoutCancelUrl(api.consoleOrigin, orgRow.slug, returnPath);

    // If no active subscription yet, start a standard hosted Checkout Session.
    if (!subRow?.dodoSubscriptionId || subRow.status === "canceled") {
      try {
        const [[invCountRow], [userTrialRow]] = await Promise.all([
          api.db
            .select({ v: count() })
            .from(billingInvoices)
            .where(eq(billingInvoices.organizationId, actor.organizationId)),
          actor.userId
            ? api.db
                .select({ orgId: organizationSubscriptions.organizationId })
                .from(organizationSubscriptions)
                .where(
                  and(
                    eq(organizationSubscriptions.ownerUserId, actor.userId),
                    isNotNull(organizationSubscriptions.trialUsedAt),
                  ),
                )
                .limit(1)
            : Promise.resolve([]),
        ]);
        const trialEligible =
          !subRow?.trialUsedAt &&
          !subRow?.dodoSubscriptionId &&
          Number(invCountRow?.v ?? 0) === 0 &&
          !userTrialRow;
        const trialDays = trialEligible ? TRIAL_PERIOD_DAYS : 0;

        const session = await api.dodoBilling.createCheckoutSession({
          productId,
          customerEmail: userRow.email,
          customerName: userRow.name,
          existingCustomerId: subRow?.dodoCustomerId ?? null,
          returnUrl,
          cancelUrl,
          trialPeriodDays: trialDays,
          metadata: {
            organization_id: orgRow.id,
            organization_slug: orgRow.slug,
            plan,
            billing_cycle: billingCycle,
            initiated_by_user_id: userRow.id,
            trial_period_days: String(trialDays),
          },
        });
        return c.json({
          mode: "checkout" as const,
          checkoutUrl: session.checkoutUrl,
          upgraded: false,
        });
      } catch (err) {
        return c.json(
          {
            error: {
              code: "checkout_failed",
              message: err instanceof Error ? err.message : "Could not start checkout.",
              requestId,
            },
          },
          502,
        );
      }
    }

    const currentSubId = subRow.dodoSubscriptionId;
    const previousPlan = getHighestPlan([subRow.plan]);

    // Branch A: Upgrades / cycle upgrades ALWAYS go through visual hosted checkout.
    // Never silently auto-charge the saved card off-session or optimistically mutate Postgres.
    if (transition.effectiveMode === "immediate_checkout") {
      let paymentLink: string | null = null;
      let fallbackReason: string | null = null;

      try {
        const changed = await api.dodoBilling.changeSubscriptionPlan(currentSubId, {
          productId,
          prorationBillingMode: "prorated_immediately",
          effectiveAt: "immediately",
          collectViaPaymentLink: true,
          cancelOlderPaymentLink: true,
          cancelScheduledChangePlan: true,
          returnUrl,
          metadata: {
            organization_id: orgRow.id,
            organization_slug: orgRow.slug,
            plan,
            billing_cycle: billingCycle,
          },
        });
        paymentLink = changed.payment_link ?? null;
        if (!paymentLink) {
          fallbackReason = "missing_payment_link";
        }
      } catch (err) {
        if (!isPaymentLinkCapabilityError(err)) {
          return c.json(
            {
              error: {
                code: "change_plan_failed",
                message:
                  err instanceof Error
                    ? err.message
                    : "Could not prepare upgrade checkout.",
                requestId,
              },
            },
            502,
          );
        }
        fallbackReason = err instanceof Error ? err.message : "payment_link_unavailable";
      }

      if (paymentLink) {
        await recordAuditEvent(api.db, {
          organizationId: orgRow.id,
          actorUserId: actor.userId,
          actorType: "user",
          actorId: actor.actorId,
          action: "billing.upgrade_checkout_started",
          resourceType: "billing_subscription",
          resourceId: currentSubId,
          requestId,
          metadata: {
            provider: "dodo",
            mode: "payment_link",
            previousPlan,
            targetPlan: plan,
            billingCycle,
          },
        });
        api.posthog.capture({
          distinctId: actor.userId ?? actor.actorId,
          event: "billing_upgrade_checkout_started",
          organizationId: orgRow.id,
          properties: {
            previous_plan: previousPlan,
            target_plan: plan,
            billing_cycle: billingCycle,
            mode: "payment_link",
          },
        });
        return c.json({
          mode: "checkout" as const,
          checkoutUrl: paymentLink,
          upgraded: false,
        });
      }

      // Fallback when `allow_plan_change_via_payment_link` is disabled in Dodo Dashboard:
      // launch a hosted Checkout Session that replaces and auto-cancels the old subscription
      // once the new subscription activates. Zero silent off-session charges.
      try {
        const session = await api.dodoBilling.createCheckoutSession({
          productId,
          customerEmail: userRow.email,
          customerName: userRow.name,
          existingCustomerId: subRow.dodoCustomerId ?? null,
          returnUrl,
          cancelUrl,
          // Never grant a second 7-day trial when replacing an existing subscription.
          trialPeriodDays: 0,
          metadata: {
            organization_id: orgRow.id,
            organization_slug: orgRow.slug,
            plan,
            billing_cycle: billingCycle,
            initiated_by_user_id: userRow.id,
            replaces_subscription_id: currentSubId,
          },
        });

        await api.db
          .update(organizationSubscriptions)
          .set({ lastCheckoutSessionId: session.sessionId, updatedAt: new Date() })
          .where(eq(organizationSubscriptions.organizationId, orgRow.id));

        await recordAuditEvent(api.db, {
          organizationId: orgRow.id,
          actorUserId: actor.userId,
          actorType: "user",
          actorId: actor.actorId,
          action: "billing.upgrade_checkout_started",
          resourceType: "billing_checkout",
          resourceId: session.sessionId,
          requestId,
          metadata: {
            provider: "dodo",
            fallbackMode: "hosted_checkout_replace",
            replacesSubscriptionId: currentSubId,
            previousPlan,
            targetPlan: plan,
            billingCycle,
            reason: fallbackReason,
          },
        });

        return c.json({
          mode: "checkout" as const,
          checkoutUrl: session.checkoutUrl,
          upgraded: false,
        });
      } catch (err) {
        return c.json(
          {
            error: {
              code: "checkout_failed",
              message: err instanceof Error ? err.message : "Could not start upgrade checkout.",
              requestId,
            },
          },
          502,
        );
      }
    }

    // Branch B: Downgrades / cycle downgrades schedule cleanly for next billing date.
    // Dodo strictly requires `proration_billing_mode: "full_immediately"` with
    // `effective_at: "next_billing_date"` (returning HTTP 422 for `"do_not_bill"`).
    try {
      await api.dodoBilling.changeSubscriptionPlan(currentSubId, {
        productId,
        prorationBillingMode: resolveChangePlanProrationMode("next_billing_date"),
        effectiveAt: "next_billing_date",
        cancelScheduledChangePlan: true,
        metadata: {
          organization_id: orgRow.id,
          organization_slug: orgRow.slug,
          plan,
          billing_cycle: billingCycle,
        },
      });

      let scheduledEffectiveAt: Date | null = subRow.currentPeriodEnd ?? null;
      try {
        const refreshed = await api.dodoBilling.retrieveSubscription(currentSubId);
        const extracted = extractScheduledChange(api.dodoBilling, refreshed);
        if (extracted?.effectiveAt) {
          scheduledEffectiveAt = extracted.effectiveAt;
        } else if (refreshed.next_billing_date) {
          const parsedDate = new Date(refreshed.next_billing_date);
          if (!Number.isNaN(parsedDate.getTime())) scheduledEffectiveAt = parsedDate;
        }
      } catch {
        // Best-effort refresh; keep currentPeriodEnd fallback.
      }

      await api.db
        .update(organizationSubscriptions)
        .set({
          scheduledPlan: plan,
          scheduledBillingCycle: billingCycle,
          scheduledProductId: productId,
          scheduledEffectiveAt: scheduledEffectiveAt ?? new Date(),
          updatedAt: new Date(),
        })
        .where(eq(organizationSubscriptions.organizationId, actor.organizationId));

      await recordAuditEvent(api.db, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        actorType: "user",
        actorId: actor.actorId,
        action: "billing.plan_change_scheduled",
        resourceType: "billing_subscription",
        resourceId: currentSubId,
        requestId,
        metadata: {
          provider: "dodo",
          previousPlan,
          scheduledPlan: plan,
          scheduledBillingCycle: billingCycle,
          effectiveAt: scheduledEffectiveAt?.toISOString() ?? null,
        },
      });

      api.posthog.capture({
        distinctId: actor.userId ?? actor.actorId,
        event: "billing_plan_change_scheduled",
        organizationId: actor.organizationId,
        properties: {
          previous_plan: previousPlan,
          scheduled_plan: plan,
          scheduled_billing_cycle: billingCycle,
        },
      });

      api.events.publish(
        makeStreamEvent(actor.organizationId, "billing.updated", {
          scheduledPlan: plan,
          scheduledBillingCycle: billingCycle,
        }),
      );

      const summary = await getOrgBillingSummary(
        api.db,
        actor.organizationId,
        actor.userId,
        api.dodoBilling,
        actor.role,
      );

      return c.json({
        mode: "scheduled" as const,
        upgraded: false,
        previousPlan,
        summary,
      });
    } catch (err) {
      return c.json(
        {
          error: {
            code: "change_plan_failed",
            message: err instanceof Error ? err.message : "Could not schedule plan change.",
            requestId,
          },
        },
        502,
      );
    }
  });

  router.post(
    "/cancel-scheduled-change",
    requireOrgAuth(api, { project: ["read"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");

      if (!canManageOrgBilling(actor)) {
        return c.json(
          {
            error: {
              code: "forbidden",
              message: "Only workspace owners and admins can cancel scheduled plan changes.",
              requestId,
            },
          },
          403,
        );
      }

      const [subRow] = await api.db
        .select()
        .from(organizationSubscriptions)
        .where(eq(organizationSubscriptions.organizationId, actor.organizationId))
        .limit(1);

      if (!subRow?.dodoSubscriptionId || subRow.status === "canceled") {
        return c.json(
          {
            error: {
              code: "not_found",
              message: "No active subscription found for this workspace.",
              requestId,
            },
          },
          404,
        );
      }

      try {
        await api.dodoBilling.cancelScheduledPlanChange(subRow.dodoSubscriptionId);
        await api.db
          .update(organizationSubscriptions)
          .set({
            scheduledPlan: null,
            scheduledBillingCycle: null,
            scheduledProductId: null,
            scheduledEffectiveAt: null,
            updatedAt: new Date(),
          })
          .where(eq(organizationSubscriptions.organizationId, actor.organizationId));

        await recordAuditEvent(api.db, {
          organizationId: actor.organizationId,
          actorUserId: actor.userId,
          actorType: "user",
          actorId: actor.actorId,
          action: "billing.scheduled_plan_change_canceled",
          resourceType: "billing_subscription",
          resourceId: subRow.dodoSubscriptionId,
          requestId,
          metadata: { provider: "dodo" },
        });

        api.events.publish(
          makeStreamEvent(actor.organizationId, "billing.updated", {
            scheduledPlan: null,
          }),
        );

        const summary = await getOrgBillingSummary(
          api.db,
          actor.organizationId,
          actor.userId,
          api.dodoBilling,
          actor.role,
        );
        return c.json({ summary });
      } catch (err) {
        return c.json(
          {
            error: {
              code: "cancel_scheduled_failed",
              message:
                err instanceof Error ? err.message : "Could not cancel scheduled plan change.",
              requestId,
            },
          },
          502,
        );
      }
    },
  );

  router.post("/portal", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");

    if (!canManageOrgBilling(actor)) {
      return c.json(
        {
          error: {
            code: "forbidden",
            message: "Only workspace owners and admins can open the customer portal.",
            requestId,
          },
        },
        403,
      );
    }

    const [[subRow], [orgRow]] = await Promise.all([
      api.db
        .select()
        .from(organizationSubscriptions)
        .where(eq(organizationSubscriptions.organizationId, actor.organizationId))
        .limit(1),
      api.db
        .select({ slug: organization.slug })
        .from(organization)
        .where(eq(organization.id, actor.organizationId))
        .limit(1),
    ]);

    if (!subRow?.dodoCustomerId) {
      return c.json(
        {
          error: {
            code: "not_found",
            message: "No Dodo Payments customer record exists for this workspace yet.",
            requestId,
          },
        },
        404,
      );
    }

    if (!api.dodoBilling.isConfigured()) {
      return c.json(
        {
          error: {
            code: "billing_not_configured",
            message: "Dodo Payments API key is not configured.",
            requestId,
          },
        },
        503,
      );
    }

    try {
      const returnUrl = orgRow
        ? `${api.consoleOrigin}/${encodeURIComponent(orgRow.slug)}/billing`
        : api.consoleOrigin;
      const portal = await api.dodoBilling.createCustomerPortalSession(
        subRow.dodoCustomerId,
        returnUrl,
      );
      return c.json({ url: portal.link });
    } catch (err) {
      return c.json(
        {
          error: {
            code: "portal_failed",
            message: err instanceof Error ? err.message : "Could not create portal session.",
            requestId,
          },
        },
        502,
      );
    }
  });

  router.post("/cancel", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");

    if (!canManageOrgBilling(actor)) {
      return c.json(
        {
          error: {
            code: "forbidden",
            message: "Only workspace owners and admins can cancel the subscription.",
            requestId,
          },
        },
        403,
      );
    }

    const [subRow] = await api.db
      .select()
      .from(organizationSubscriptions)
      .where(eq(organizationSubscriptions.organizationId, actor.organizationId))
      .limit(1);

    if (!subRow?.dodoSubscriptionId || subRow.status === "canceled") {
      return c.json(
        {
          error: {
            code: "not_found",
            message: "No active paid subscription to cancel.",
            requestId,
          },
        },
        404,
      );
    }

    try {
      await api.dodoBilling.setCancelAtNextBillingDate(subRow.dodoSubscriptionId, true);
      await api.db
        .update(organizationSubscriptions)
        .set({ cancelAtPeriodEnd: true, updatedAt: new Date() })
        .where(eq(organizationSubscriptions.organizationId, actor.organizationId));

      await recordAuditEvent(api.db, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        actorType: "user",
        actorId: actor.actorId,
        action: "billing.subscription_cancel_scheduled",
        resourceType: "billing_subscription",
        resourceId: subRow.dodoSubscriptionId,
        requestId,
        metadata: { provider: "dodo", currentPeriodEnd: subRow.currentPeriodEnd?.toISOString() ?? null },
      });

      api.events.publish(
        makeStreamEvent(actor.organizationId, "billing.updated", {
          cancelAtPeriodEnd: true,
        }),
      );

      const summary = await getOrgBillingSummary(
        api.db,
        actor.organizationId,
        actor.userId,
        api.dodoBilling,
        actor.role,
      );
      return c.json({ summary });
    } catch (err) {
      return c.json(
        {
          error: {
            code: "cancel_failed",
            message: err instanceof Error ? err.message : "Could not schedule cancellation.",
            requestId,
          },
        },
        502,
      );
    }
  });

  router.post(
    "/cancel-and-refund",
    requireOrgAuth(api, { project: ["read"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");

      if (!canManageOrgBilling(actor)) {
        return c.json(
          {
            error: {
              code: "forbidden",
              message: "Only workspace owners and admins can request a refund.",
              requestId,
            },
          },
          403,
        );
      }

      const body = await c.req.json().catch(() => ({}));
      const parsed = CancelAndRefundInputSchema.safeParse(body);
      if (!parsed.success) {
        return c.json(
          {
            error: {
              code: "invalid_request",
              message: "Invalid refund request details.",
              requestId,
            },
          },
          400,
        );
      }

      const [subRow, currentSummary] = await Promise.all([
        api.db
          .select()
          .from(organizationSubscriptions)
          .where(eq(organizationSubscriptions.organizationId, actor.organizationId))
          .limit(1)
          .then((r) => r[0] ?? null),
        getOrgBillingSummary(
          api.db,
          actor.organizationId,
          actor.userId,
          api.dodoBilling,
          actor.role,
        ),
      ]);

      const eligible = currentSummary.eligibleRefund;
      if (!subRow?.dodoSubscriptionId || subRow.status === "canceled" || !eligible) {
        return c.json(
          {
            error: {
              code: "refund_window_expired",
              message:
                "No eligible charge is within the 7-day refund window. You can schedule cancellation at period end or email billing@stepfield.dev.",
              requestId,
            },
          },
          400,
        );
      }

      const reason =
        parsed.data.reason?.trim() ||
        "Customer requested cancellation and refund within 7-day guarantee window";

      const refundLockKey = `billing:refund:lock:${actor.organizationId}`;
      const lockAcquired = await api.redis
        .set(refundLockKey, requestId, "EX", 60, "NX")
        .catch(() => "OK");
      if (!lockAcquired) {
        return c.json(
          {
            error: {
              code: "refund_in_progress",
              message: "A refund request is already being processed for this workspace.",
              requestId,
            },
          },
          409,
        );
      }

      let claimedInvoiceId: string | null = null;
      try {
        const [claimed] = await api.db
          .update(billingInvoices)
          .set({ status: "processing" })
          .where(
            and(
              eq(billingInvoices.id, eligible.paymentId),
              eq(billingInvoices.organizationId, actor.organizationId),
              eq(billingInvoices.status, "succeeded"),
            ),
          )
          .returning({ id: billingInvoices.id });
        if (!claimed) {
          return c.json(
            {
              error: {
                code: "refund_already_processed",
                message: "This invoice is already refunded or being processed.",
                requestId,
              },
            },
            409,
          );
        }
        claimedInvoiceId = claimed.id;

        const refund = await api.dodoBilling.createRefund({
          paymentId: eligible.paymentId,
          reason,
          metadata: {
            organization_id: actor.organizationId,
            requested_by_user_id: actor.userId ?? "",
            policy: "7_day_refund",
          },
        });

        await api.dodoBilling
          .cancelSubscriptionImmediately(subRow.dodoSubscriptionId)
          .catch((err) => {
            console.warn(
              JSON.stringify({
                level: "warn",
                service: "stepfield-api",
                msg: "billing_cancel_after_refund_failed",
                organizationId: actor.organizationId,
                subscriptionId: subRow.dodoSubscriptionId,
                error: err instanceof Error ? err.message : String(err),
              }),
            );
          });

        await api.db
          .update(billingInvoices)
          .set({ status: "refunded" })
          .where(
            and(
              eq(billingInvoices.id, eligible.paymentId),
              eq(billingInvoices.organizationId, actor.organizationId),
            ),
          );
        claimedInvoiceId = null;

        await applyDodoSubscriptionState(api, {
          organizationId: actor.organizationId,
          ownerUserId: actor.userId,
          plan: "starter",
          status: "canceled",
          dodoSubscriptionId: subRow.dodoSubscriptionId,
          billingCycle: null,
          cancelAtPeriodEnd: false,
          scheduledChange: null,
          trialEndsAt: null,
          auditAction: "billing.refund_requested",
          requestId,
          metadata: {
            refundId: refund.refund_id,
            refundStatus: refund.status,
            paymentId: eligible.paymentId,
            amountCents: eligible.amountCents,
            currency: eligible.currency,
            reason,
          },
          notifyEmail: {
            headline: "7-day refund submitted",
            amountLabel: formatInvoiceAmount(eligible.amountCents, eligible.currency),
            summary:
              "Your subscription has been canceled and a full refund was submitted through Dodo Payments. Funds return to your original payment method in 5–10 business days (3–7 business days for UPI/RuPay).",
          },
        });

        const summary = await getOrgBillingSummary(
          api.db,
          actor.organizationId,
          actor.userId,
          api.dodoBilling,
          actor.role,
        );

        return c.json({
          refundId: refund.refund_id,
          refundStatus: refund.status,
          amountCents: eligible.amountCents,
          currency: eligible.currency,
          summary,
        });
      } catch (err) {
        if (claimedInvoiceId) {
          await api.db
            .update(billingInvoices)
            .set({ status: "succeeded" })
            .where(
              and(
                eq(billingInvoices.id, claimedInvoiceId),
                eq(billingInvoices.organizationId, actor.organizationId),
                eq(billingInvoices.status, "processing"),
              ),
            )
            .catch(() => undefined);
        }
        return c.json(
          {
            error: {
              code: "refund_failed",
              message: err instanceof Error ? err.message : "Could not process refund request.",
              requestId,
            },
          },
          502,
        );
      } finally {
        await api.redis.del(refundLockKey).catch(() => undefined);
      }
    },
  );

  router.post("/resume", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");

    if (!canManageOrgBilling(actor)) {
      return c.json(
        {
          error: {
            code: "forbidden",
            message: "Only workspace owners and admins can resume the subscription.",
            requestId,
          },
        },
        403,
      );
    }

    const [subRow] = await api.db
      .select()
      .from(organizationSubscriptions)
      .where(eq(organizationSubscriptions.organizationId, actor.organizationId))
      .limit(1);

    if (!subRow?.dodoSubscriptionId || subRow.status === "canceled") {
      return c.json(
        {
          error: {
            code: "not_found",
            message: "No active subscription scheduled for cancellation.",
            requestId,
          },
        },
        404,
      );
    }

    try {
      await api.dodoBilling.setCancelAtNextBillingDate(subRow.dodoSubscriptionId, false);
      await api.db
        .update(organizationSubscriptions)
        .set({ cancelAtPeriodEnd: false, updatedAt: new Date() })
        .where(eq(organizationSubscriptions.organizationId, actor.organizationId));

      await recordAuditEvent(api.db, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        actorType: "user",
        actorId: actor.actorId,
        action: "billing.subscription_resumed",
        resourceType: "billing_subscription",
        resourceId: subRow.dodoSubscriptionId,
        requestId,
        metadata: { provider: "dodo" },
      });

      api.events.publish(
        makeStreamEvent(actor.organizationId, "billing.updated", {
          cancelAtPeriodEnd: false,
        }),
      );

      const summary = await getOrgBillingSummary(
        api.db,
        actor.organizationId,
        actor.userId,
        api.dodoBilling,
        actor.role,
      );
      return c.json({ summary });
    } catch (err) {
      return c.json(
        {
          error: {
            code: "resume_failed",
            message: err instanceof Error ? err.message : "Could not resume subscription.",
            requestId,
          },
        },
        502,
      );
    }
  });

  return router;
}
