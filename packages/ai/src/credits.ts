import { randomUUID } from "node:crypto";
import { AI_MODEL_CATALOG, type AiModelId } from "@stepfield/contracts/ai";
import type { StepfieldDb } from "@stepfield/db/client";
import { and, eq, lt, sql } from "@stepfield/db/operators";
import { aiCreditLedger, aiMessages, aiUsageMonthly } from "@stepfield/db/schema";

export function getAiPeriodKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7); // YYYY-MM (UTC)
}

export function getNextPeriodResetIso(now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  return new Date(Date.UTC(year, month + 1, 1, 0, 0, 0, 0)).toISOString();
}

export interface TokenUsageInput {
  inputTokens: number;
  outputTokens: number;
  thoughtTokens?: number;
  cachedTokens?: number;
}

/**
 * Computes the credit charge for a completed assistant turn using weighted token usage:
 *   credits = max(1, ceil(((uncachedInput + 0.2 * cachedInput + 4 * (output + thought)) / 4000) * multiplier))
 * Note: Gemini bills thinking tokens at the output token rate, so `thoughtTokens` is weighted equally with output.
 */
export function computeTurnCredits(
  usage: TokenUsageInput,
  modelId: AiModelId,
): number {
  const spec = AI_MODEL_CATALOG[modelId];
  const cached = Math.max(0, Math.min(usage.inputTokens, usage.cachedTokens ?? 0));
  const uncached = Math.max(0, usage.inputTokens - cached);
  const output = Math.max(0, usage.outputTokens) + Math.max(0, usage.thoughtTokens ?? 0);
  const weightedTokens = uncached + 0.2 * cached + 4 * output;
  const raw = (weightedTokens / 4000) * spec.creditMultiplier;
  return Math.max(1, Math.ceil(raw));
}

export interface OrgAiCreditUsage {
  periodKey: string;
  used: number;
  reserved: number;
  bonus: number;
  requestsCount: number;
}

export async function getOrgAiCreditUsage(
  db: StepfieldDb,
  organizationId: string,
  periodKey: string = getAiPeriodKey(),
): Promise<OrgAiCreditUsage> {
  const [row] = await db
    .select()
    .from(aiUsageMonthly)
    .where(
      and(
        eq(aiUsageMonthly.organizationId, organizationId),
        eq(aiUsageMonthly.periodKey, periodKey),
      ),
    )
    .limit(1);

  return {
    periodKey,
    used: row?.creditsUsed ?? 0,
    reserved: row?.creditsReserved ?? 0,
    bonus: row?.creditsBonus ?? 0,
    requestsCount: row?.requestsCount ?? 0,
  };
}

export interface ReserveAiCreditsResult {
  ok: boolean;
  reservedAmount: number;
  periodKey: string;
  used: number;
  reserved: number;
  remaining: number;
}

/**
 * Atomically reserves credits before executing an AI turn.
 * Prevents concurrent bursts from overspending the organization's monthly budget.
 */
export async function reserveAiCredits(
  db: StepfieldDb,
  params: {
    organizationId: string;
    userId: string | null;
    chatId: string;
    messageId: string;
    modelId: AiModelId;
    monthlyLimit: number;
    reserveAmount?: number;
    periodKey?: string;
  },
): Promise<ReserveAiCreditsResult> {
  const periodKey = params.periodKey ?? getAiPeriodKey();
  const reserveAmount = Math.max(
    1,
    params.reserveAmount ?? AI_MODEL_CATALOG[params.modelId].reserveCredits,
  );
  const limit = Math.max(0, Math.floor(params.monthlyLimit));

  return db.transaction(async (tx) => {
    const res = await tx.execute(sql`
      INSERT INTO "ai_usage_monthly" (
        "organization_id",
        "period_key",
        "credits_used",
        "credits_reserved",
        "credits_bonus",
        "requests_count",
        "updated_at"
      )
      SELECT ${params.organizationId}, ${periodKey}, 0, ${reserveAmount}, 0, 0, now()
      WHERE ${reserveAmount} <= ${limit}
      ON CONFLICT ("organization_id", "period_key") DO UPDATE
      SET
        "credits_reserved" = "ai_usage_monthly"."credits_reserved" + ${reserveAmount},
        "updated_at" = now()
      WHERE
        ("ai_usage_monthly"."credits_used" + "ai_usage_monthly"."credits_reserved" + ${reserveAmount})
        <= (${limit} + "ai_usage_monthly"."credits_bonus")
      RETURNING
        "credits_used",
        "credits_reserved",
        "credits_bonus"
    `);

    const rows = (res.rows ?? []) as Array<{
      credits_used: number;
      credits_reserved: number;
      credits_bonus: number;
    }>;

    if (rows.length === 0) {
      const current = await getOrgAiCreditUsage(tx as unknown as StepfieldDb, params.organizationId, periodKey);
      const totalCap = limit + current.bonus;
      return {
        ok: false,
        reservedAmount: 0,
        periodKey,
        used: current.used,
        reserved: current.reserved,
        remaining: Math.max(0, totalCap - current.used - current.reserved),
      };
    }

    const row = rows[0]!;
    await tx
      .insert(aiCreditLedger)
      .values({
        id: `led_${randomUUID().replace(/-/g, "")}`,
        organizationId: params.organizationId,
        userId: params.userId,
        chatId: params.chatId,
        messageId: params.messageId,
        periodKey,
        entryType: "reserve",
        creditsDelta: -reserveAmount,
        modelId: params.modelId,
        inputTokens: 0,
        outputTokens: 0,
        idempotencyKey: `reserve:${params.messageId}`,
      })
      .onConflictDoNothing();

    const totalCap = limit + Number(row.credits_bonus ?? 0);
    const used = Number(row.credits_used ?? 0);
    const reserved = Number(row.credits_reserved ?? 0);
    return {
      ok: true,
      reservedAmount: reserveAmount,
      periodKey,
      used,
      reserved,
      remaining: Math.max(0, totalCap - used - reserved),
    };
  });
}

/**
 * Settles a completed AI turn: releases the pre-flight reservation and commits the
 * exact computed credit charge in one idempotent transaction.
 */
export async function settleAiCredits(
  db: StepfieldDb,
  params: {
    organizationId: string;
    userId: string | null;
    chatId: string;
    messageId: string;
    modelId: AiModelId;
    periodKey: string;
    reservedAmount: number;
    actualCredits: number;
    inputTokens: number;
    outputTokens: number;
  },
): Promise<{ settled: boolean; creditsCharged: number }> {
  const actual = Math.max(1, Math.floor(params.actualCredits));
  const reserved = Math.max(0, Math.floor(params.reservedAmount));
  const idempotencyKey = `settle:${params.messageId}`;

  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(aiCreditLedger)
      .values({
        id: `led_${randomUUID().replace(/-/g, "")}`,
        organizationId: params.organizationId,
        userId: params.userId,
        chatId: params.chatId,
        messageId: params.messageId,
        periodKey: params.periodKey,
        entryType: "settle",
        creditsDelta: reserved - actual,
        modelId: params.modelId,
        inputTokens: Math.max(0, Math.floor(params.inputTokens)),
        outputTokens: Math.max(0, Math.floor(params.outputTokens)),
        idempotencyKey,
      })
      .onConflictDoNothing()
      .returning({ id: aiCreditLedger.id });

    if (inserted.length === 0) {
      return { settled: false, creditsCharged: actual };
    }

    await tx.execute(sql`
      UPDATE "ai_usage_monthly"
      SET
        "credits_reserved" = GREATEST(0, "credits_reserved" - ${reserved}),
        "credits_used" = "credits_used" + ${actual},
        "requests_count" = "requests_count" + 1,
        "updated_at" = now()
      WHERE "organization_id" = ${params.organizationId}
        AND "period_key" = ${params.periodKey}
    `);

    return { settled: true, creditsCharged: actual };
  });
}

/**
 * Releases a credit reservation without charging the organization (used on provider
 * error, abort before first token, or stale-stream cleanup).
 */
export async function refundAiCredits(
  db: StepfieldDb,
  params: {
    organizationId: string;
    userId: string | null;
    chatId: string;
    messageId: string;
    modelId: AiModelId;
    periodKey: string;
    reservedAmount: number;
  },
): Promise<{ refunded: boolean }> {
  const reserved = Math.max(0, Math.floor(params.reservedAmount));
  if (reserved === 0) return { refunded: false };

  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(aiCreditLedger)
      .values({
        id: `led_${randomUUID().replace(/-/g, "")}`,
        organizationId: params.organizationId,
        userId: params.userId,
        chatId: params.chatId,
        messageId: params.messageId,
        periodKey: params.periodKey,
        entryType: "refund",
        creditsDelta: reserved,
        modelId: params.modelId,
        inputTokens: 0,
        outputTokens: 0,
        idempotencyKey: `refund:${params.messageId}`,
      })
      .onConflictDoNothing()
      .returning({ id: aiCreditLedger.id });

    if (inserted.length === 0) {
      return { refunded: false };
    }

    await tx.execute(sql`
      UPDATE "ai_usage_monthly"
      SET
        "credits_reserved" = GREATEST(0, "credits_reserved" - ${reserved}),
        "updated_at" = now()
      WHERE "organization_id" = ${params.organizationId}
        AND "period_key" = ${params.periodKey}
    `);

    return { refunded: true };
  });
}

/**
 * Sweeps stuck `streaming` assistant messages older than `staleMinutes`, marks them
 * failed, and refunds their un-settled reservations safely.
 */
export async function sweepStaleAiReservations(
  db: StepfieldDb,
  staleMinutes = 5,
): Promise<{ sweptCount: number }> {
  const cutoff = new Date(Date.now() - staleMinutes * 60_000);
  const staleMessages = await db
    .select({
      id: aiMessages.id,
      chatId: aiMessages.chatId,
      organizationId: aiMessages.organizationId,
      modelId: aiMessages.modelId,
      createdAt: aiMessages.createdAt,
    })
    .from(aiMessages)
    .where(and(eq(aiMessages.status, "streaming"), lt(aiMessages.createdAt, cutoff)))
    .limit(50);

  let sweptCount = 0;
  for (const msg of staleMessages) {
    const [reserveRow] = await db
      .select({
        periodKey: aiCreditLedger.periodKey,
        creditsDelta: aiCreditLedger.creditsDelta,
        userId: aiCreditLedger.userId,
      })
      .from(aiCreditLedger)
      .where(eq(aiCreditLedger.idempotencyKey, `reserve:${msg.id}`))
      .limit(1);

    await db
      .update(aiMessages)
      .set({ status: "failed" })
      .where(and(eq(aiMessages.id, msg.id), eq(aiMessages.status, "streaming")));

    if (reserveRow && reserveRow.creditsDelta < 0) {
      const modelId = (msg.modelId && msg.modelId in AI_MODEL_CATALOG
        ? msg.modelId
        : "claude-sonnet") as AiModelId;
      await refundAiCredits(db, {
        organizationId: msg.organizationId,
        userId: reserveRow.userId,
        chatId: msg.chatId,
        messageId: msg.id,
        modelId,
        periodKey: reserveRow.periodKey,
        reservedAmount: Math.abs(reserveRow.creditsDelta),
      });
    }
    sweptCount += 1;
  }

  return { sweptCount };
}
