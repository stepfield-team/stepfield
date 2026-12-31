import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeTurnCredits, getAiPeriodKey, getNextPeriodResetIso } from "./credits";
import {
  checkAndAcquireAiGuard,
  recordAiGuardUsage,
  releaseAiGuard,
  type RedisLike,
} from "./guard";
import { isModelAllowedForPlan, resolveExecutableModel } from "./models";
import { sanitizeToolOutput } from "./redactor";
import { deriveChatTitleFromPrompt } from "./runner";
import { buildReadOnlyQueryPlan } from "./tools";

function createMemoryRedis(): RedisLike {
  const store = new Map<string, string>();
  return {
    async get(key) {
      return store.get(key) ?? null;
    },
    async set(key, value, _ex, _seconds, nx) {
      if (nx === "NX" && store.has(key)) return null;
      store.set(key, value);
      return "OK";
    },
    async incr(key) {
      const next = Number(store.get(key) ?? 0) + 1;
      store.set(key, String(next));
      return next;
    },
    async incrby(key, increment) {
      const next = Number(store.get(key) ?? 0) + increment;
      store.set(key, String(next));
      return next;
    },
    async decr(key) {
      const next = Number(store.get(key) ?? 0) - 1;
      store.set(key, String(next));
      return next;
    },
    async expire() {
      return 1;
    },
    async del(...keys) {
      let n = 0;
      for (const k of keys) {
        if (store.delete(k)) n += 1;
      }
      return n;
    },
  };
}

describe("@stepfield/ai credit math & Gemini plan routing", () => {
  it("computes weighted credits accurately including Gemini thought tokens and prompt caching", () => {
    assert.equal(
      computeTurnCredits({ inputTokens: 800, outputTokens: 150 }, "gemini-flash"),
      1,
    );

    // Standard 1.0x turn: (4000 uncached + 4 * (500 output + 500 thought)) / 4000 = 2.0 -> 2 credits
    assert.equal(
      computeTurnCredits(
        { inputTokens: 4000, outputTokens: 500, thoughtTokens: 500 },
        "claude-sonnet",
      ),
      2,
    );

    // Prompt caching discounts cached input by 80%:
    assert.equal(
      computeTurnCredits(
        { inputTokens: 4000, cachedTokens: 4000, outputTokens: 200 },
        "claude-sonnet",
      ),
      1,
    );

    // Deep 2.0x turn: (4000 + 4 * 1000) / 4000 * 2.0 = 4 credits
    assert.equal(
      computeTurnCredits({ inputTokens: 4000, outputTokens: 1000 }, "gpt-5"),
      4,
    );
  });

  it("routes each (plan, mode) to current Gemini models with native thinking levels & fallbacks", () => {
    assert.equal(isModelAllowedForPlan("claude-sonnet", ["fast", "standard"]), true);
    assert.equal(isModelAllowedForPlan("gpt-5", ["fast", "standard"]), false);
    assert.equal(isModelAllowedForPlan("gpt-5", ["fast", "standard", "deep"]), true);

    assert.throws(() =>
      resolveExecutableModel("claude-sonnet-high", ["fast", "standard"], {
        geminiApiKey: "test-key",
      }),
    );

    const starterFast = resolveExecutableModel(
      "gemini-flash",
      ["fast", "standard", "deep"],
      { geminiApiKey: "test-key" },
      "starter",
    );
    assert.equal(starterFast.executable?.provider, "google");
    assert.equal(starterFast.executable?.upstreamModel, "gemini-3.5-flash-lite");
    assert.equal(starterFast.executable?.thinkingLevel, "low");
    assert.equal(starterFast.fallbackModel, "gemini-3.8-flash");

    const proStandard = resolveExecutableModel(
      "claude-sonnet",
      ["fast", "standard", "deep"],
      { geminiApiKey: "test-key" },
      "pro",
    );
    assert.equal(proStandard.executable?.upstreamModel, "gemini-helium");
    assert.equal(proStandard.executable?.thinkingLevel, "medium");

    const proDeep = resolveExecutableModel(
      "claude-sonnet-high",
      ["fast", "standard", "deep"],
      { geminiApiKey: "test-key" },
      "pro",
    );
    assert.equal(proDeep.executable?.upstreamModel, "gemini-4-neon");
    assert.equal(proDeep.executable?.thinkingLevel, "high");

    const teamDeep = resolveExecutableModel(
      "claude-sonnet-high",
      ["fast", "standard", "deep"],
      { geminiApiKey: "test-key" },
      "team",
    );
    assert.equal(teamDeep.executable?.upstreamModel, "gemini-4-carbon");
    assert.equal(teamDeep.executable?.thinkingLevel, "high");
    assert.equal(teamDeep.fallbackModel, "gemini-4-neon");

    // Plan-specific override wins cleanly
    const overridden = resolveExecutableModel(
      "claude-sonnet",
      ["fast", "standard", "deep"],
      { geminiApiKey: "test-key", geminiModelProStandard: "gemini-4-neon" },
      "pro",
    );
    assert.equal(overridden.executable?.upstreamModel, "gemini-4-neon");

    // Keyless diagnostics fallback when GEMINI_API_KEY is absent
    const keyless = resolveExecutableModel("claude-sonnet", ["fast", "standard"], {});
    assert.equal(keyless.executable, null);
  });

  it("formats UTC period keys and next-month reset timestamps cleanly", () => {
    const sample = new Date("2026-12-31T18:45:00.000Z");
    assert.equal(getAiPeriodKey(sample), "2026-12");
    assert.equal(getNextPeriodResetIso(sample), "2027-01-01T00:00:00.000Z");
  });
});

describe("@stepfield/ai production abuse & spend guards", () => {
  it("enforces duplicate debounce, concurrency limits, daily credit caps, and global token guard", async () => {
    const redis = createMemoryRedis();
    const now = new Date("2026-12-31T12:00:00.000Z");

    // 1. Acquire first slot on Starter (max 1 concurrent)
    const g1 = await checkAndAcquireAiGuard(
      {
        redis,
        organizationId: "org_1",
        userId: "usr_1",
        chatId: "chat_1",
        plan: "starter",
        maxRequestsPerHour: 10,
        promptContent: "Check production health",
      },
      now,
    );
    assert.equal(g1.ok, true);

    // 2. Same prompt immediately blocked by 3s duplicate debounce
    const dup = await checkAndAcquireAiGuard(
      {
        redis,
        organizationId: "org_1",
        userId: "usr_1",
        chatId: "chat_1",
        plan: "starter",
        maxRequestsPerHour: 10,
        promptContent: "Check production health",
      },
      now,
    );
    assert.equal(dup.ok, false);
    if (!dup.ok) assert.equal(dup.code, "ai_duplicate_request");

    // 3. Different prompt while first is still active hits concurrency limit
    const conc = await checkAndAcquireAiGuard(
      {
        redis,
        organizationId: "org_1",
        userId: "usr_1",
        chatId: "chat_1",
        plan: "starter",
        maxRequestsPerHour: 10,
        promptContent: "Compare last two releases",
      },
      now,
    );
    assert.equal(conc.ok, false);
    if (!conc.ok) assert.equal(conc.code, "ai_concurrency_limit");

    // 4. Release concurrency slot & record 25 daily credits -> trips Starter 25 cr/day cap
    if (g1.ok) {
      await recordAiGuardUsage(redis, g1.lease, { creditsCharged: 25, totalTokens: 12_000 });
      await releaseAiGuard(redis, g1.lease);
    }
    const dailyCap = await checkAndAcquireAiGuard(
      {
        redis,
        organizationId: "org_1",
        userId: "usr_1",
        chatId: "chat_1",
        plan: "starter",
        maxRequestsPerHour: 10,
        promptContent: "Another prompt after daily cap",
      },
      now,
    );
    assert.equal(dailyCap.ok, false);
    if (!dailyCap.ok) assert.equal(dailyCap.code, "ai_daily_credit_limit");

    // 5. Global daily token cap protects API key across all orgs
    const globalBlocked = await checkAndAcquireAiGuard(
      {
        redis,
        organizationId: "org_2",
        userId: "usr_2",
        chatId: "chat_2",
        plan: "team",
        maxRequestsPerHour: 200,
        promptContent: "New org prompt",
        globalDailyTokenCap: 10_000,
      },
      now,
    );
    assert.equal(globalBlocked.ok, false);
    if (!globalBlocked.ok) {
      assert.equal(globalBlocked.code, "ai_service_budget_guard");
      assert.equal(globalBlocked.httpStatus, 503);
    }
  });
});

describe("@stepfield/ai redaction & read-only query planner", () => {
  it("redacts secrets and truncates oversized tool payloads", () => {
    const sensitive = {
      log: ["Authorization: Bearer sk", "live", "supersecret1234567890123456"].join("_"),
      dsn: "postgres://admin:topsecret@db.internal:5432/prod",
      apiKey: "ghp_abcdefghijklmnopqrstuvwxyz123456",
    };
    const res = sanitizeToolOutput(sensitive);
    assert.equal(res.truncated, false);
    assert.equal(res.serialized.includes("topsecret"), false);
    assert.equal(res.serialized.includes("supersecret"), false);
    assert.equal(res.serialized.includes("ghp_"), false);

    const huge = sanitizeToolOutput({ blob: "x".repeat(25_000) }, 1024);
    assert.equal(huge.truncated, true);
    assert.ok(Buffer.byteLength(huge.serialized, "utf8") <= 1200);
  });

  it("builds targeted read-only plans and crisp chat titles", () => {
    const plan = buildReadOnlyQueryPlan(
      "Why did the last deploy fail and are there 5xx errors in logs?",
      3,
    );
    assert.equal(plan.status, "pending");
    assert.equal(plan.estimatedCredits, 3);
    const names = plan.steps.map((s) => s.toolName);
    assert.ok(names.includes("list_deployments"));
    assert.ok(names.includes("search_runtime_logs"));

    assert.equal(
      deriveChatTitleFromPrompt("@project Check slow routes on checkout API right now"),
      "Check slow routes on checkout API",
    );
  });
});
