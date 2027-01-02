import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import type { ApiServices } from "./context";
import { createWebhooksRouter } from "./routes/webhooks";

function makeStubApi(
  oauthEnv: ApiServices["oauthEnv"],
  options?: { onSelect?: () => void; rateCount?: number },
): ApiServices {
  const db = {
    select: () => {
      options?.onSelect?.();
      return {
        from: () => ({
          where: () => Promise.resolve([]),
        }),
      };
    },
  };
  const redis =
    options?.rateCount !== undefined
      ? {
          multi: () => ({
            incr: () => ({
              expire: () => ({
                exec: () => Promise.resolve([[null, options.rateCount]]),
              }),
            }),
          }),
        }
      : undefined;
  return {
    db: db as unknown as ApiServices["db"],
    redis: redis as unknown as ApiServices["redis"],
    oauthEnv,
    kekRing: null,
    dodoBilling: { isWebhookConfigured: () => false } as unknown as ApiServices["dodoBilling"],
  } as ApiServices;
}

describe("app-level webhook endpoints", () => {
  it("handles POST /github ping with HMAC-SHA256 verification and rejects bad signatures", async () => {
    const secret = "gh_app_whsec_test";
    const router = createWebhooksRouter(
      makeStubApi({ githubAppWebhookSecret: secret }),
    );
    const payload = JSON.stringify({ zen: "Keep it logically awesome." });
    const sig = `sha256=${createHmac("sha256", secret).update(payload).digest("hex")}`;

    const badRes = await router.request("/github", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-github-event": "ping",
        "x-hub-signature-256": "sha256=invalid",
      },
      body: payload,
    });
    assert.equal(badRes.status, 401);

    const okRes = await router.request("/github", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-github-event": "ping",
        "x-hub-signature-256": sig,
      },
      body: payload,
    });
    assert.equal(okRes.status, 200);
    assert.deepEqual(await okRes.json(), { ok: true, ping: true });
  });

  it("handles POST /vercel with HMAC-SHA1 verification instead of returning 404", async () => {
    const secret = "vercel_oauth_client_secret_test";
    const router = createWebhooksRouter(
      makeStubApi({ vercelOauthClientSecret: secret }),
    );
    const payload = JSON.stringify({
      id: "evt_v1",
      type: "deployment.created",
      createdAt: Date.now(),
      payload: {
        team: { id: "team_missing" },
        project: { id: "prj_missing" },
        deployment: { id: "dpl_1", name: "web", url: "web.vercel.app" },
      },
    });
    const sig = createHmac("sha1", secret).update(payload).digest("hex");

    const badRes = await router.request("/vercel", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-vercel-signature": "bad",
      },
      body: payload,
    });
    assert.equal(badRes.status, 401);

    const okRes = await router.request("/vercel", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-vercel-signature": sig,
      },
      body: payload,
    });
    assert.equal(okRes.status, 200);
    assert.deepEqual(await okRes.json(), {
      ok: true,
      ignored: true,
      reason: "no_matching_connection",
    });
  });

  it("returns 400 webhook_not_configured when no app or connection secret exists", async () => {
    const router = createWebhooksRouter(makeStubApi({}));
    const res = await router.request("/github", {
      method: "POST",
      headers: { "content-type": "application/json", "x-github-event": "push" },
      body: "{}",
    });
    assert.equal(res.status, 400);
  });

  it("verifies app-level GitHub ping without scanning connections in Postgres", async () => {
    let selectCalls = 0;
    const secret = "gh_app_whsec_fast";
    const router = createWebhooksRouter(
      makeStubApi({ githubAppWebhookSecret: secret }, { onSelect: () => selectCalls++ }),
    );
    const payload = JSON.stringify({ zen: "Fast path." });
    const sig = `sha256=${createHmac("sha256", secret).update(payload).digest("hex")}`;
    const res = await router.request("/github", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-github-event": "ping",
        "x-hub-signature-256": sig,
      },
      body: payload,
    });
    assert.equal(res.status, 200);
    assert.equal(selectCalls, 0);
  });

  it("enforces per-IP rate limiting on webhook endpoints", async () => {
    const router = createWebhooksRouter(
      makeStubApi({ githubAppWebhookSecret: "secret" }, { rateCount: 121 }),
    );
    const res = await router.request("/github", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "203.0.113.55",
      },
      body: "{}",
    });
    assert.equal(res.status, 429);
    assert.equal(res.headers.get("retry-after"), "60");
  });
});
