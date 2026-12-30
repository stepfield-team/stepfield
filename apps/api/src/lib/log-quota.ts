import type { PlanEntitlements } from "@stepfield/contracts/billing";
import type { NormalizedLogEvent } from "@stepfield/telemetry";
import type { Redis } from "ioredis";

function monthKeyFor(orgId: string, now = new Date()): string {
  const ym = now.toISOString().slice(0, 7); // YYYY-MM (UTC)
  return `telemetry:quota:logs:month:${orgId}:${ym}`;
}

function hourKeyFor(orgId: string, now = new Date()): string {
  const ymdh = now.toISOString().slice(0, 13); // YYYY-MM-DDTHH (UTC)
  return `telemetry:quota:logs:hour:${orgId}:${ymdh}`;
}

export async function getMonthlyLogUsage(
  redis: Redis | undefined,
  orgId: string,
  now = new Date(),
): Promise<number> {
  if (!redis) return 0;
  try {
    const raw = await redis.get(monthKeyFor(orgId, now));
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  } catch {
    return 0;
  }
}

export interface LogQuotaDecision {
  allowed: NormalizedLogEvent[];
  dropped: number;
  limitHit: "monthly" | "hourly" | null;
  monthlyUsed: number;
  monthlyLimit: number;
}

/**
 * Enforces generous per-tier monthly and hourly burst log ingestion caps so
 * runaway application logging loops never exhaust ClickHouse storage/CPU.
 * When partially over quota, prioritizes `error` and `warn` lines first so
 * real incidents remain visible.
 */
export async function enforceLogIngestionQuota(
  redis: Redis | undefined,
  orgId: string,
  events: readonly NormalizedLogEvent[],
  entitlements: Pick<PlanEntitlements, "maxLogsPerMonth" | "maxLogsPerHour">,
  now = new Date(),
): Promise<LogQuotaDecision> {
  const monthlyLimit = entitlements.maxLogsPerMonth;
  const hourlyLimit = entitlements.maxLogsPerHour;

  if (events.length === 0) {
    const monthlyUsed = await getMonthlyLogUsage(redis, orgId, now);
    return { allowed: [], dropped: 0, limitHit: null, monthlyUsed, monthlyLimit };
  }

  if (!redis) {
    return {
      allowed: [...events],
      dropped: 0,
      limitHit: null,
      monthlyUsed: events.length,
      monthlyLimit,
    };
  }

  const mKey = monthKeyFor(orgId, now);
  const hKey = hourKeyFor(orgId, now);

  let currentMonth = 0;
  let currentHour = 0;
  try {
    const [mRaw, hRaw] = await redis.mget(mKey, hKey);
    currentMonth = mRaw ? Math.max(0, Math.floor(Number(mRaw) || 0)) : 0;
    currentHour = hRaw ? Math.max(0, Math.floor(Number(hRaw) || 0)) : 0;
  } catch {
    // Fail open on transient Redis lookup errors rather than blocking telemetry
    return {
      allowed: [...events],
      dropped: 0,
      limitHit: null,
      monthlyUsed: currentMonth,
      monthlyLimit,
    };
  }

  const monthRemaining = Math.max(0, monthlyLimit - currentMonth);
  const hourRemaining = Math.max(0, hourlyLimit - currentHour);
  const budget = Math.min(monthRemaining, hourRemaining);

  if (budget <= 0) {
    const limitHit = monthRemaining <= 0 ? "monthly" : "hourly";
    return {
      allowed: [],
      dropped: events.length,
      limitHit,
      monthlyUsed: currentMonth,
      monthlyLimit,
    };
  }

  let admitted: NormalizedLogEvent[];
  let dropped = 0;
  let limitHit: "monthly" | "hourly" | null = null;

  if (events.length <= budget) {
    admitted = [...events];
  } else {
    // Prioritize error -> warn -> info so outages aren't lost during truncation
    const errors: NormalizedLogEvent[] = [];
    const warns: NormalizedLogEvent[] = [];
    const infos: NormalizedLogEvent[] = [];
    for (const ev of events) {
      if (ev.level === "error") errors.push(ev);
      else if (ev.level === "warn") warns.push(ev);
      else infos.push(ev);
    }
    admitted = [...errors, ...warns, ...infos].slice(0, budget);
    dropped = events.length - admitted.length;
    limitHit = monthRemaining <= hourRemaining ? "monthly" : "hourly";
  }

  if (admitted.length > 0) {
    try {
      await redis
        .multi()
        .incrby(mKey, admitted.length)
        .expire(mKey, 35 * 86_400)
        .incrby(hKey, admitted.length)
        .expire(hKey, 7200)
        .exec();
    } catch {
      // Non-fatal counter update failure
    }
  }

  return {
    allowed: admitted,
    dropped,
    limitHit,
    monthlyUsed: currentMonth + admitted.length,
    monthlyLimit,
  };
}
