import { createHash } from "node:crypto";
import { getPlanProtectionLimits, type AiPlanTier } from "@stepfield/contracts/ai";

export interface RedisLike {
  get(key: string): Promise<string | null>;
  set(
    key: string,
    value: string,
    secondsToken: "EX",
    seconds: number,
    nx: "NX",
  ): Promise<unknown>;
  incr(key: string): Promise<number>;
  incrby(key: string, increment: number): Promise<number>;
  decr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
}

export type AiGuardBlockCode =
  | "ai_duplicate_request"
  | "ai_concurrency_limit"
  | "ai_user_rate_limit"
  | "ai_hourly_limit"
  | "ai_daily_credit_limit"
  | "ai_service_budget_guard";

export interface AiGuardLease {
  orgConcurrencyKey: string;
  userConcurrencyKey: string;
  orgDailyCreditsKey: string;
  globalDailyTokensKey: string;
  released: boolean;
}

export type AiGuardResult =
  | { ok: true; lease: AiGuardLease }
  | {
      ok: false;
      code: AiGuardBlockCode;
      httpStatus: 429 | 503;
      message: string;
      retryAfterSeconds: number;
    };

export interface AiGuardInput {
  redis: RedisLike;
  organizationId: string;
  userId: string;
  chatId: string;
  plan: AiPlanTier;
  maxRequestsPerHour: number;
  promptContent: string;
  globalDailyRequestCap?: number;
  globalDailyTokenCap?: number;
}

const DEFAULT_GLOBAL_DAILY_REQUEST_CAP = 5_000;
const DEFAULT_GLOBAL_DAILY_TOKEN_CAP = 20_000_000;
const CONCURRENCY_TTL_SECONDS = 120;
const DUPLICATE_PROMPT_TTL_SECONDS = 3;

function utcDayKey(now: Date): string {
  return now.toISOString().slice(0, 10); // YYYY-MM-DD
}

function utcHourKey(now: Date): string {
  return now.toISOString().slice(0, 13); // YYYY-MM-DDTHH
}

function utcMinuteKey(now: Date): string {
  return now.toISOString().slice(0, 16); // YYYY-MM-DDTHH:MM
}

function hashPrompt(content: string): string {
  return createHash("sha256").update(content.trim().toLowerCase()).digest("hex").slice(0, 16);
}

/**
 * Multi-layer production abuse & spend guard:
 * 1. Duplicate rapid-repeat prompt debounce (3s window)
 * 2. Global API-key daily request & token circuit breaker
 * 3. Per-org daily credit spend cap (prevents draining monthly budget in minutes)
 * 4. Per-user short-window burst rate limit (requests/min)
 * 5. Per-org hourly rate limit (requests/hr)
 * 6. Per-org & per-user active stream concurrency semaphore (auto-expires on crash)
 */
export async function checkAndAcquireAiGuard(
  input: AiGuardInput,
  now: Date = new Date(),
): Promise<AiGuardResult> {
  const limits = getPlanProtectionLimits(input.plan);
  const day = utcDayKey(now);
  const hour = utcHourKey(now);
  const minute = utcMinuteKey(now);

  const globalReqCap = Math.max(
    1,
    input.globalDailyRequestCap ?? DEFAULT_GLOBAL_DAILY_REQUEST_CAP,
  );
  const globalTokenCap = Math.max(
    10_000,
    input.globalDailyTokenCap ?? DEFAULT_GLOBAL_DAILY_TOKEN_CAP,
  );

  const orgConcurrencyKey = `ai:conc:org:${input.organizationId}`;
  const userConcurrencyKey = `ai:conc:user:${input.userId}`;
  const orgDailyCreditsKey = `ai:daily:credits:${input.organizationId}:${day}`;
  const globalDailyReqKey = `ai:global:daily:reqs:${day}`;
  const globalDailyTokensKey = `ai:global:daily:tokens:${day}`;
  const userMinuteKey = `ai:rate:min:user:${input.userId}:${minute}`;
  const orgHourKey = `ai:rate:hour:${input.organizationId}:${hour}`;
  const dedupeKey = `ai:dedupe:${input.userId}:${input.chatId}:${hashPrompt(input.promptContent)}`;

  const lease: AiGuardLease = {
    orgConcurrencyKey,
    userConcurrencyKey,
    orgDailyCreditsKey,
    globalDailyTokensKey,
    released: false,
  };

  try {
    // 1. Short duplicate-submission debounce (blocks accidental double-clicks / retry loops)
    const dedupeSet = await input.redis.set(
      dedupeKey,
      "1",
      "EX",
      DUPLICATE_PROMPT_TTL_SECONDS,
      "NX",
    );
    if (dedupeSet === null) {
      return {
        ok: false,
        code: "ai_duplicate_request",
        httpStatus: 429,
        message: "That exact prompt was just submitted. Wait a moment before retrying.",
        retryAfterSeconds: DUPLICATE_PROMPT_TTL_SECONDS,
      };
    }

    // 2. Global API-key daily token & request safety guard
    const [globalTokensRaw, globalReqsRaw] = await Promise.all([
      input.redis.get(globalDailyTokensKey),
      input.redis.get(globalDailyReqKey),
    ]);
    const globalTokensUsed = Number(globalTokensRaw ?? 0);
    const globalReqsUsed = Number(globalReqsRaw ?? 0);
    if (globalTokensUsed >= globalTokenCap || globalReqsUsed >= globalReqCap) {
      return {
        ok: false,
        code: "ai_service_budget_guard",
        httpStatus: 503,
        message:
          "AI service daily safety capacity has been reached. Service resumes automatically at UTC midnight.",
        retryAfterSeconds: 300,
      };
    }

    // 3. Per-org daily credit spend circuit breaker
    const orgDailyCredits = Number((await input.redis.get(orgDailyCreditsKey)) ?? 0);
    if (orgDailyCredits >= limits.maxDailyCreditsOrg) {
      return {
        ok: false,
        code: "ai_daily_credit_limit",
        httpStatus: 429,
        message: `Daily AI safety cap (${limits.maxDailyCreditsOrg} credits/day on ${input.plan}) reached to protect your monthly allowance. Resets at UTC midnight.`,
        retryAfterSeconds: 3600,
      };
    }

    // 4. Per-user burst rate limit (requests per minute)
    const userMinCount = await input.redis.incr(userMinuteKey);
    if (userMinCount === 1) await input.redis.expire(userMinuteKey, 75);
    if (userMinCount > limits.maxRequestsPerMinuteUser) {
      return {
        ok: false,
        code: "ai_user_rate_limit",
        httpStatus: 429,
        message: `Too many prompts sent too quickly (${limits.maxRequestsPerMinuteUser}/min limit). Wait a few seconds and try again.`,
        retryAfterSeconds: 20,
      };
    }

    // 5. Per-org hourly rate limit
    const orgHourCount = await input.redis.incr(orgHourKey);
    if (orgHourCount === 1) await input.redis.expire(orgHourKey, 3700);
    if (orgHourCount > input.maxRequestsPerHour) {
      return {
        ok: false,
        code: "ai_hourly_limit",
        httpStatus: 429,
        message: `Hourly AI burst limit (${input.maxRequestsPerHour}/hr) reached for this workspace. Try again shortly.`,
        retryAfterSeconds: 60,
      };
    }

    // 6. Active stream concurrency semaphore (per-user & per-org)
    const userConc = await input.redis.incr(userConcurrencyKey);
    await input.redis.expire(userConcurrencyKey, CONCURRENCY_TTL_SECONDS);
    if (userConc > limits.maxConcurrentUser) {
      await input.redis.decr(userConcurrencyKey);
      return {
        ok: false,
        code: "ai_concurrency_limit",
        httpStatus: 429,
        message: "Another AI response is already running for your account. Wait for it to finish or stop it first.",
        retryAfterSeconds: 5,
      };
    }

    const orgConc = await input.redis.incr(orgConcurrencyKey);
    await input.redis.expire(orgConcurrencyKey, CONCURRENCY_TTL_SECONDS);
    if (orgConc > limits.maxConcurrentOrg) {
      await Promise.all([
        input.redis.decr(orgConcurrencyKey),
        input.redis.decr(userConcurrencyKey),
      ]);
      return {
        ok: false,
        code: "ai_concurrency_limit",
        httpStatus: 429,
        message: `Workspace concurrency limit (${limits.maxConcurrentOrg} active AI streams) reached. Wait a moment and retry.`,
        retryAfterSeconds: 5,
      };
    }

    // Record global request count now that all gates passed
    const globalReqNext = await input.redis.incr(globalDailyReqKey);
    if (globalReqNext === 1) await input.redis.expire(globalDailyReqKey, 90_000);

    return { ok: true, lease };
  } catch {
    // Fail-open on transient Redis connectivity hiccups (PostgreSQL atomic credit reservation still enforces hard budget)
    lease.released = true;
    return { ok: true, lease };
  }
}

/**
 * Records settled credits & token consumption into daily Redis circuit breakers.
 */
export async function recordAiGuardUsage(
  redis: RedisLike,
  lease: AiGuardLease,
  usage: { creditsCharged: number; totalTokens: number },
): Promise<void> {
  try {
    const credits = Math.max(0, Math.floor(usage.creditsCharged));
    const tokens = Math.max(0, Math.floor(usage.totalTokens));
    if (credits > 0) {
      const next = await redis.incrby(lease.orgDailyCreditsKey, credits);
      if (next === credits) await redis.expire(lease.orgDailyCreditsKey, 90_000);
    }
    if (tokens > 0) {
      const next = await redis.incrby(lease.globalDailyTokensKey, tokens);
      if (next === tokens) await redis.expire(lease.globalDailyTokensKey, 90_000);
    }
  } catch {
    // Non-fatal telemetry counter failure
  }
}

/**
 * Always releases concurrency slots once the AI turn finishes, fails, or disconnects.
 */
export async function releaseAiGuard(
  redis: RedisLike,
  lease: AiGuardLease,
): Promise<void> {
  if (lease.released) return;
  lease.released = true;
  try {
    const [orgVal, userVal] = await Promise.all([
      redis.decr(lease.orgConcurrencyKey),
      redis.decr(lease.userConcurrencyKey),
    ]);
    if (orgVal <= 0) await redis.del(lease.orgConcurrencyKey);
    if (userVal <= 0) await redis.del(lease.userConcurrencyKey);
  } catch {
    // Auto-expires via TTL
  }
}
