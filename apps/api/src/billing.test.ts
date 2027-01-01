import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import {
  buildCheckoutCancelUrl,
  buildCheckoutReturnUrl,
  createDodoBillingService,
  createDodoProductCatalog,
  isPaymentLinkCapabilityError,
  mapDodoSubscriptionStatus,
  resolveChangePlanProrationMode,
} from "./lib/dodo-payments";
import {
  computeEligibleRefund,
  resolveEffectivePlan,
  resolveWebhookTargetPlan,
} from "./lib/billing";
import { classifyPlanTransition, type BillingInvoice } from "@stepfield/contracts/billing";

function signStandardWebhook(secret: string, id: string, timestamp: string, body: string): string {
  const keyBytes = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const signedContent = `${id}.${timestamp}.${body}`;
  const sig = createHmac("sha256", keyBytes).update(signedContent).digest("base64");
  return `v1,${sig}`;
}

describe("Dodo Payments catalog & helpers", () => {
  it("maps product IDs bidirectionally and reports availability", () => {
    const catalog = createDodoProductCatalog({
      proMonthly: "pdt_pro_mo",
      proAnnual: "pdt_pro_yr",
      teamMonthly: "pdt_team_mo",
    });

    assert.equal(catalog.getProductId("pro", "monthly"), "pdt_pro_mo");
    assert.equal(catalog.getProductId("pro", "annual"), "pdt_pro_yr");
    assert.equal(catalog.getProductId("team", "monthly"), "pdt_team_mo");
    assert.equal(catalog.getProductId("team", "annual"), null);

    assert.deepEqual(catalog.resolveProduct("pdt_pro_yr"), {
      plan: "pro",
      billingCycle: "annual",
    });
    assert.equal(catalog.resolveProduct("pdt_unknown"), null);

    assert.deepEqual(catalog.getAvailability(), {
      proMonthly: true,
      proAnnual: true,
      teamMonthly: true,
      teamAnnual: false,
    });
    assert.equal(catalog.hasAnyProduct(), true);
  });

  it("maps Dodo subscription statuses to Stepfield SubscriptionStatus", () => {
    assert.equal(mapDodoSubscriptionStatus("active"), "active");
    assert.equal(mapDodoSubscriptionStatus("pending"), "past_due");
    assert.equal(mapDodoSubscriptionStatus("on_hold"), "past_due");
    assert.equal(mapDodoSubscriptionStatus("past_due"), "past_due");
    assert.equal(mapDodoSubscriptionStatus("paused"), "past_due");
    assert.equal(mapDodoSubscriptionStatus("failed"), "past_due");
    assert.equal(mapDodoSubscriptionStatus("cancelled"), "canceled");
    assert.equal(mapDodoSubscriptionStatus("canceled"), "canceled");
    assert.equal(mapDodoSubscriptionStatus("expired"), "canceled");
    assert.equal(mapDodoSubscriptionStatus("unknown_status"), "past_due");
  });

  it("builds safe return and cancel URLs while blocking open redirects", () => {
    const ok = buildCheckoutReturnUrl(
      "https://console.stepfield.dev",
      "acme",
      "pro",
      "annual",
      "/acme/billing?tab=plan",
    );
    assert.equal(
      ok,
      "https://console.stepfield.dev/acme/billing?tab=plan&checkout=success&targetPlan=pro&cycle=annual",
    );

    const blocked = buildCheckoutReturnUrl(
      "https://console.stepfield.dev",
      "acme",
      "team",
      "monthly",
      "https://evil.example/steal",
    );
    assert.equal(
      blocked,
      "https://console.stepfield.dev/acme/billing?checkout=success&targetPlan=team&cycle=monthly",
    );

    const protoRelative = buildCheckoutReturnUrl(
      "https://console.stepfield.dev",
      "acme",
      "pro",
      "monthly",
      "//evil.example/steal",
    );
    assert.equal(
      protoRelative,
      "https://console.stepfield.dev/acme/billing?checkout=success&targetPlan=pro&cycle=monthly",
    );

    assert.equal(
      buildCheckoutCancelUrl("https://console.stepfield.dev", "acme"),
      "https://console.stepfield.dev/acme/billing?checkout=cancelled",
    );
  });

  it("verifies valid Standard Webhook signatures and rejects tampered payloads", () => {
    const rawSecret = Buffer.from("stepfield-dodo-test-webhook-key-32").toString("base64");
    const webhookKey = `whsec_${rawSecret}`;
    const service = createDodoBillingService({
      environment: "test_mode",
      webhookKey,
    });

    assert.equal(service.isConfigured(), false);
    assert.equal(service.isWebhookConfigured(), true);

    const payload = JSON.stringify({
      business_id: "bus_123",
      type: "subscription.active",
      timestamp: new Date().toISOString(),
      data: {
        subscription_id: "sub_123",
        product_id: "pdt_pro_mo",
        status: "active",
        customer: { customer_id: "cus_123", email: "founder@acme.dev", name: "Founder" },
        metadata: { organization_id: "org_123", plan: "pro", billing_cycle: "monthly" },
        next_billing_date: "2027-01-30T00:00:00Z",
        payment_frequency_interval: "Month",
        cancel_at_next_billing_date: false,
      },
    });

    const id = "msg_test_1";
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = signStandardWebhook(webhookKey, id, ts, payload);

    const verified = service.unwrapWebhook(payload, {
      "webhook-id": id,
      "webhook-timestamp": ts,
      "webhook-signature": sig,
    });
    assert.equal(verified.type, "subscription.active");

    assert.throws(() => {
      service.unwrapWebhook(payload.replace("sub_123", "sub_tampered"), {
        "webhook-id": id,
        "webhook-timestamp": ts,
        "webhook-signature": sig,
      });
    });

    assert.throws(() => {
      service.unwrapWebhook(payload, {
        "webhook-id": id,
        "webhook-timestamp": ts,
        "webhook-signature": "v1,invalid",
      });
    });
  });

  it("classifies all plan & cycle transitions accurately", () => {
    // Tier upgrades always require immediate hosted checkout
    assert.deepEqual(classifyPlanTransition("starter", null, "pro", "monthly"), {
      direction: "upgrade",
      effectiveMode: "immediate_checkout",
    });
    assert.deepEqual(classifyPlanTransition("starter", null, "pro", "annual"), {
      direction: "upgrade",
      effectiveMode: "immediate_checkout",
    });
    assert.deepEqual(classifyPlanTransition("starter", null, "team", "monthly"), {
      direction: "upgrade",
      effectiveMode: "immediate_checkout",
    });
    assert.deepEqual(classifyPlanTransition("starter", null, "team", "annual"), {
      direction: "upgrade",
      effectiveMode: "immediate_checkout",
    });
    assert.deepEqual(classifyPlanTransition("pro", "monthly", "team", "monthly"), {
      direction: "upgrade",
      effectiveMode: "immediate_checkout",
    });
    assert.deepEqual(classifyPlanTransition("pro", "monthly", "team", "annual"), {
      direction: "upgrade",
      effectiveMode: "immediate_checkout",
    });
    assert.deepEqual(classifyPlanTransition("pro", "annual", "team", "monthly"), {
      direction: "upgrade",
      effectiveMode: "immediate_checkout",
    });
    assert.deepEqual(classifyPlanTransition("pro", "annual", "team", "annual"), {
      direction: "upgrade",
      effectiveMode: "immediate_checkout",
    });

    // Same-tier monthly -> annual is a cycle upgrade (immediate hosted checkout)
    assert.deepEqual(classifyPlanTransition("pro", "monthly", "pro", "annual"), {
      direction: "cycle_upgrade",
      effectiveMode: "immediate_checkout",
    });
    assert.deepEqual(classifyPlanTransition("team", "monthly", "team", "annual"), {
      direction: "cycle_upgrade",
      effectiveMode: "immediate_checkout",
    });

    // Tier downgrades and annual -> monthly schedule at next billing date ($0 due today)
    assert.deepEqual(classifyPlanTransition("team", "monthly", "pro", "monthly"), {
      direction: "downgrade",
      effectiveMode: "scheduled_next_billing",
    });
    assert.deepEqual(classifyPlanTransition("team", "annual", "pro", "annual"), {
      direction: "downgrade",
      effectiveMode: "scheduled_next_billing",
    });
    assert.deepEqual(classifyPlanTransition("team", "annual", "pro", "monthly"), {
      direction: "downgrade",
      effectiveMode: "scheduled_next_billing",
    });
    assert.deepEqual(classifyPlanTransition("pro", "annual", "pro", "monthly"), {
      direction: "cycle_downgrade",
      effectiveMode: "scheduled_next_billing",
    });
    assert.deepEqual(classifyPlanTransition("team", "annual", "team", "monthly"), {
      direction: "cycle_downgrade",
      effectiveMode: "scheduled_next_billing",
    });

    // Identical plan & cycle returns null
    assert.equal(classifyPlanTransition("pro", "annual", "pro", "annual"), null);
    assert.equal(classifyPlanTransition("team", "monthly", "team", "monthly"), null);
  });

  it("detects Dodo payment link capability errors cleanly", () => {
    assert.equal(
      isPaymentLinkCapabilityError(
        new Error("422 allow_plan_change_via_payment_link is not enabled for this merchant"),
      ),
      true,
    );
    assert.equal(
      isPaymentLinkCapabilityError(new Error("collect_via_payment_link requires toggle")),
      true,
    );
    assert.equal(
      isPaymentLinkCapabilityError(Object.assign(new Error("feature not enabled"), { status: 403 })),
      true,
    );
    assert.equal(isPaymentLinkCapabilityError(new Error("network timeout")), false);
  });

  it("maps Dodo proration mode correctly for scheduled next_billing_date changes", () => {
    assert.equal(resolveChangePlanProrationMode("next_billing_date"), "full_immediately");
    assert.equal(resolveChangePlanProrationMode("immediately"), "prorated_immediately");
  });

  it("computes 7-day refund eligibility accurately across boundary cases", () => {
    const nowMs = Date.parse("2026-12-30T12:00:00.000Z");
    const makeInv = (overrides: Partial<BillingInvoice>): BillingInvoice => ({
      id: "pay_1",
      amountCents: 1900,
      currency: "USD",
      status: "succeeded",
      plan: "pro",
      billingCycle: "monthly",
      invoiceUrl: null,
      paidAt: new Date(nowMs - 2 * 86_400_000).toISOString(),
      createdAt: new Date(nowMs - 2 * 86_400_000).toISOString(),
      ...overrides,
    });

    // Day 2 charge on active subscription -> eligible with 5 days remaining
    const ok = computeEligibleRefund([makeInv({})], true, nowMs);
    assert.ok(ok);
    assert.equal(ok.paymentId, "pay_1");
    assert.equal(ok.daysRemaining, 5);

    // Day 6.5 charge -> eligible with 1 day remaining
    const nearEnd = computeEligibleRefund(
      [makeInv({ paidAt: new Date(nowMs - 6.5 * 86_400_000).toISOString() })],
      true,
      nowMs,
    );
    assert.ok(nearEnd);
    assert.equal(nearEnd.daysRemaining, 1);

    // Day 8 charge -> expired
    assert.equal(
      computeEligibleRefund(
        [makeInv({ paidAt: new Date(nowMs - 8 * 86_400_000).toISOString() })],
        true,
        nowMs,
      ),
      null,
    );

    // $0 trial invoice -> skipped
    assert.equal(
      computeEligibleRefund([makeInv({ amountCents: 0 })], true, nowMs),
      null,
    );

    // Refunded or failed invoice -> ineligible
    assert.equal(
      computeEligibleRefund([makeInv({ status: "refunded" })], true, nowMs),
      null,
    );
    assert.equal(
      computeEligibleRefund([makeInv({ status: "failed" })], true, nowMs),
      null,
    );

    // No active paid subscription -> ineligible
    assert.equal(computeEligibleRefund([makeInv({})], false, nowMs), null);
  });

  it("never promotes starter to pro/team on unpaid or failed checkouts", () => {
    assert.equal(resolveEffectivePlan("pro", "past_due", false), "starter");
    assert.equal(resolveEffectivePlan("team", "past_due", false), "starter");
    assert.equal(resolveEffectivePlan("pro", "past_due", true), "pro");
    assert.equal(resolveEffectivePlan("pro", "canceled", true), "starter");
    assert.equal(resolveEffectivePlan("pro", "trialing", false), "pro");
    assert.equal(resolveEffectivePlan("team", "active", false), "team");

    // Initial failed / pending / on_hold checkout stays on starter/active
    assert.deepEqual(
      resolveWebhookTargetPlan({
        mappedStatus: "past_due",
        currentPlan: "starter",
        currentSubscriptionId: null,
        webhookSubscriptionId: "sub_failed_1",
        resolvedPlan: "pro",
        hasConfirmedPaidInvoice: false,
      }),
      {
        targetPlan: "starter",
        targetStatus: "active",
        keepCurrentSubscriptionId: true,
      },
    );

    // Repeat failed webhook (even if subscription ID already matches) stays on starter/active
    assert.deepEqual(
      resolveWebhookTargetPlan({
        mappedStatus: "past_due",
        currentPlan: "starter",
        currentSubscriptionId: "sub_failed_1",
        webhookSubscriptionId: "sub_failed_1",
        resolvedPlan: "team",
        hasConfirmedPaidInvoice: false,
      }),
      {
        targetPlan: "starter",
        targetStatus: "active",
        keepCurrentSubscriptionId: true,
      },
    );

    // Existing paying Pro renewal failure retains Pro grace period without upgrading
    assert.deepEqual(
      resolveWebhookTargetPlan({
        mappedStatus: "past_due",
        currentPlan: "pro",
        currentSubscriptionId: "sub_active_1",
        webhookSubscriptionId: "sub_active_1",
        resolvedPlan: "team",
        hasConfirmedPaidInvoice: true,
      }),
      {
        targetPlan: "pro",
        targetStatus: "past_due",
        keepCurrentSubscriptionId: false,
      },
    );

    // Confirmed active webhook upgrades Starter -> Pro
    assert.deepEqual(
      resolveWebhookTargetPlan({
        mappedStatus: "active",
        currentPlan: "starter",
        currentSubscriptionId: null,
        webhookSubscriptionId: "sub_active_2",
        resolvedPlan: "pro",
        hasConfirmedPaidInvoice: true,
      }),
      {
        targetPlan: "pro",
        targetStatus: "active",
        keepCurrentSubscriptionId: false,
      },
    );

    // Canceled always resets to Starter
    assert.deepEqual(
      resolveWebhookTargetPlan({
        mappedStatus: "canceled",
        currentPlan: "pro",
        currentSubscriptionId: "sub_active_2",
        webhookSubscriptionId: "sub_active_2",
        resolvedPlan: "pro",
        hasConfirmedPaidInvoice: true,
      }),
      {
        targetPlan: "starter",
        targetStatus: "canceled",
        keepCurrentSubscriptionId: false,
      },
    );
  });
});
