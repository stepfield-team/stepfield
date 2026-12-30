import { recordAuditEvent } from "@stepfield/auth/hooks";
import {
  ChangePlanInputSchema,
  CreateCheckoutInputSchema,
  VerifyCheckoutInputSchema,
  getHighestPlan,
  PLAN_RANK,
} from "@stepfield/contracts/billing";
import { eq } from "@stepfield/db/operators";
import { organization, organizationSubscriptions, user } from "@stepfield/db/schema";
import { Hono } from "hono";
import type { ApiActor, ApiEnvVariables, ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import {
  applyDodoSubscriptionState,
  BillingTenantMismatchError,
  getOrgBillingSummary,
  reconcileDodoCheckoutReturn,
} from "../lib/billing";
import {
  buildCheckoutCancelUrl,
  buildCheckoutReturnUrl,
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

    try {
      const session = await api.dodoBilling.createCheckoutSession({
        productId,
        customerEmail: userRow.email,
        customerName: userRow.name,
        existingCustomerId: subRow?.dodoCustomerId ?? null,
        returnUrl,
        cancelUrl,
        metadata: {
          organization_id: orgRow.id,
          organization_slug: orgRow.slug,
          plan,
          billing_cycle: billingCycle,
          initiated_by_user_id: userRow.id,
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
        metadata: { provider: "dodo", plan, billingCycle, productId },
      });

      return c.json({
        checkoutUrl: session.checkoutUrl,
        sessionId: session.sessionId,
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

    const { plan, billingCycle } = parsed.data;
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

    const [[subRow], [orgRow], [userRow]] = await Promise.all([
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
    ]);

    if (!orgRow || !userRow?.email) {
      return c.json(
        { error: { code: "not_found", message: "Workspace not found.", requestId } },
        404,
      );
    }

    const returnUrl = buildCheckoutReturnUrl(api.consoleOrigin, orgRow.slug, plan, billingCycle);
    const cancelUrl = buildCheckoutCancelUrl(api.consoleOrigin, orgRow.slug);

    // If no active subscription yet, fall back cleanly to a hosted Checkout Session.
    if (!subRow?.dodoSubscriptionId || subRow.status === "canceled") {
      try {
        const session = await api.dodoBilling.createCheckoutSession({
          productId,
          customerEmail: userRow.email,
          customerName: userRow.name,
          existingCustomerId: subRow?.dodoCustomerId ?? null,
          returnUrl,
          cancelUrl,
          metadata: {
            organization_id: orgRow.id,
            organization_slug: orgRow.slug,
            plan,
            billing_cycle: billingCycle,
            initiated_by_user_id: userRow.id,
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

    const previousPlan = getHighestPlan([subRow.plan]);
    try {
      const changed = await api.dodoBilling.changeSubscriptionPlan(subRow.dodoSubscriptionId, {
        productId,
        prorationBillingMode:
          PLAN_RANK[plan] >= PLAN_RANK[previousPlan]
            ? "prorated_immediately"
            : "difference_immediately",
        metadata: {
          organization_id: orgRow.id,
          organization_slug: orgRow.slug,
          plan,
          billing_cycle: billingCycle,
        },
      });

      if (changed.payment_link) {
        return c.json({
          mode: "checkout" as const,
          checkoutUrl: changed.payment_link,
          upgraded: false,
        });
      }

      const applied = await applyDodoSubscriptionState(api, {
        organizationId: actor.organizationId,
        ownerUserId: actor.userId,
        plan,
        status: "active",
        dodoProductId: productId,
        billingCycle,
        cancelAtPeriodEnd: false,
        lastPaymentId: changed.payment_id ?? undefined,
        auditAction: "billing.plan_changed",
        requestId,
      });

      const summary = await getOrgBillingSummary(
        api.db,
        actor.organizationId,
        actor.userId,
        api.dodoBilling,
        actor.role,
      );

      return c.json({
        mode: "changed" as const,
        upgraded: applied.upgraded,
        previousPlan: applied.previousPlan,
        summary,
      });
    } catch (err) {
      return c.json(
        {
          error: {
            code: "change_plan_failed",
            message: err instanceof Error ? err.message : "Could not update subscription plan.",
            requestId,
          },
        },
        502,
      );
    }
  });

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
