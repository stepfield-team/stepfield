import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildPostHogCapturePayload,
  createStepfieldPostHog,
  DEFAULT_POSTHOG_EU_HOST,
} from "./lib/posthog";

describe("PostHog EU server analytics", () => {
  it("defaults to EU ingestion host", () => {
    assert.equal(DEFAULT_POSTHOG_EU_HOST, "https://eu.i.posthog.com");
  });

  it("stays a safe no-op when POSTHOG_API_KEY is unset", async () => {
    const ph = createStepfieldPostHog({ apiKey: "" });
    assert.equal(ph.isEnabled(), false);
    ph.capture({
      distinctId: "user_1",
      event: "project_created",
      organizationId: "org_1",
      properties: { project_slug: "demo" },
    });
    ph.identifyUser("user_1", { email: "dev@stepfield.dev" });
    ph.groupIdentifyOrganization("org_1", { plan: "pro" });
    await ph.shutdown();
  });

  it("attaches organization group and api source metadata to captured payloads", () => {
    const payload = buildPostHogCapturePayload({
      distinctId: "user_42",
      event: "provider_connected",
      organizationId: "org_99",
      properties: { provider: "coolify", auth_method: "token" },
    });

    assert.equal(payload.distinctId, "user_42");
    assert.equal(payload.event, "provider_connected");
    assert.deepEqual(payload.groups, { organization: "org_99" });
    assert.deepEqual(payload.properties, {
      source: "api",
      provider: "coolify",
      auth_method: "token",
    });
  });

  it("omits groups when organizationId is absent", () => {
    const payload = buildPostHogCapturePayload({
      distinctId: "user_42",
      event: "auth_signed_in",
    });

    assert.equal("groups" in payload, false);
    assert.deepEqual(payload.properties, { source: "api" });
  });
});
