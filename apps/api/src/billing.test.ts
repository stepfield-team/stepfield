import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import {
  buildCheckoutCancelUrl,
  buildCheckoutReturnUrl,
  createDodoBillingService,
  createDodoProductCatalog,
  mapDodoSubscriptionStatus,
} from "./lib/dodo-payments";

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
    assert.equal(mapDodoSubscriptionStatus("pending"), "trialing");
    assert.equal(mapDodoSubscriptionStatus("on_hold"), "past_due");
    assert.equal(mapDodoSubscriptionStatus("past_due"), "past_due");
    assert.equal(mapDodoSubscriptionStatus("paused"), "past_due");
    assert.equal(mapDodoSubscriptionStatus("failed"), "past_due");
    assert.equal(mapDodoSubscriptionStatus("cancelled"), "canceled");
    assert.equal(mapDodoSubscriptionStatus("canceled"), "canceled");
    assert.equal(mapDodoSubscriptionStatus("expired"), "canceled");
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
});
