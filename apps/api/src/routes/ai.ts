import { randomUUID } from "node:crypto";
import {
  computeTurnCredits,
  getAiPeriodKey,
  getNextPeriodResetIso,
  getOrgAiCreditUsage,
  refundAiCredits,
  reserveAiCredits,
  settleAiCredits,
} from "@stepfield/ai/credits";
import {
  checkAndAcquireAiGuard,
  recordAiGuardUsage,
  releaseAiGuard,
  type AiGuardLease,
} from "@stepfield/ai/guard";
import { getConfiguredProviders, resolveExecutableModel } from "@stepfield/ai/models";
import { deriveChatTitleFromPrompt, runAiTurn } from "@stepfield/ai/runner";
import { buildReadOnlyQueryPlan } from "@stepfield/ai/tools";
import { recordAuditEvent } from "@stepfield/auth/hooks";
import {
  AI_MODEL_CATALOG,
  ApproveAiPlanInputSchema,
  CreateAiChatInputSchema,
  SendAiMessageInputSchema,
  UpdateAiChatInputSchema,
  getPlanProtectionLimits,
  type AiChatSummary,
  type AiCreditsBalance,
  type AiMessage,
  type AiMessageParts,
  type AiModelId,
  type AiReviewMode,
} from "@stepfield/contracts/ai";
import { and, asc, desc, eq, sql } from "@stepfield/db/operators";
import { aiChats, aiMessages, organization, projects } from "@stepfield/db/schema";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { ApiEnvVariables, ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import { getOrgPlanContext } from "../lib/billing";
import { fetchOrgCommitChanges } from "../lib/commit-changes";
import { requireOrgAuth } from "../middleware/auth";
import { computeAnalyticsSummary, computeServiceMetricsDetail } from "./analytics";

async function buildCompactAnalyticsForAi(
  api: ApiServices,
  organizationId: string,
  args: {
    range: "24h" | "7d" | "14d" | "30d";
    projectId?: string | null;
    layer?: "overview" | "api" | "frontend" | "database" | "cache" | "jobs";
  },
): Promise<Record<string, unknown>> {
  const summary = await computeAnalyticsSummary(
    api,
    organizationId,
    args.range,
    args.projectId ?? null,
    args.layer ? { layer: args.layer } : undefined,
  );
  const { series: _httpSeries, ...httpRest } = summary.httpApi;
  const { series: _dbSeries, ...dbRest } = summary.database;
  const { series: _cacheSeries, ...cacheRest } = summary.cache;
  const { series: _jobsSeries, ...jobsRest } = summary.jobs;
  const { heatmap: _synHeatmap, ...syntheticRest } = summary.synthetic;
  const { series: _computeSeries, ...computeRest } = summary.compute;

  return {
    range: summary.range,
    granularity: summary.granularity,
    projectId: args.projectId ?? null,
    layer: args.layer ?? "overview",
    kpis: summary.kpis,
    dora: summary.dora,
    telemetryEngine: summary.telemetryEngine,
    activeSpikes: summary.activeSpikes,
    riskRadar: summary.riskRadar,
    providerNotices: summary.providerNotices,
    httpApi: { ...httpRest, endpoints: summary.httpApi.endpoints.slice(0, 8) },
    database: dbRest,
    cache: cacheRest,
    jobs: jobsRest,
    synthetic: syntheticRest,
    compute: computeRest,
    projectBreakdown: summary.projectBreakdown.slice(0, 10),
  };
}

function serializeChat(row: typeof aiChats.$inferSelect): AiChatSummary {
  const modelId: AiModelId =
    row.modelId in AI_MODEL_CATALOG ? (row.modelId as AiModelId) : "claude-sonnet";
  const reviewMode: AiReviewMode =
    row.reviewMode === "request_review" ||
    row.reviewMode === "inspect" ||
    row.reviewMode === "triage"
      ? row.reviewMode
      : "inspect";
  const status = row.status === "archived" ? "archived" : "active";

  return {
    id: row.id,
    organizationId: row.organizationId,
    projectId: row.projectId ?? null,
    createdByUserId: row.createdByUserId,
    title: row.title,
    modelId,
    reviewMode,
    status,
    messageCount: row.messageCount,
    totalCreditsUsed: row.totalCreditsUsed,
    lastMessageAt: row.lastMessageAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function serializeMessage(row: typeof aiMessages.$inferSelect): AiMessage {
  const rawParts = row.partsJson as AiMessageParts | null;
  const status =
    row.status === "streaming" ||
    row.status === "awaiting_approval" ||
    row.status === "completed" ||
    row.status === "failed" ||
    row.status === "canceled"
      ? row.status
      : "completed";

  return {
    id: row.id,
    chatId: row.chatId,
    organizationId: row.organizationId,
    role: row.role === "assistant" ? "assistant" : "user",
    content: row.content,
    parts: rawParts
      ? {
          toolCalls: Array.isArray(rawParts.toolCalls) ? rawParts.toolCalls : [],
          citations: Array.isArray(rawParts.citations) ? rawParts.citations : [],
          thoughtSummary: rawParts.thoughtSummary ?? null,
          thoughtTokens: rawParts.thoughtTokens ?? null,
          thinkingLevel: rawParts.thinkingLevel ?? null,
          reviewPlan: rawParts.reviewPlan ?? null,
          errorMessage: rawParts.errorMessage ?? null,
        }
      : null,
    modelId: row.modelId ?? null,
    status,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    cachedTokens: row.cachedTokens,
    creditsCharged: row.creditsCharged,
    latencyMs: row.latencyMs ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createAiRouter(api: ApiServices) {
  const router = new Hono<{ Variables: ApiEnvVariables }>();

  router.get("/credits", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const [planCtx, usage] = await Promise.all([
      getOrgPlanContext(api.db, actor.organizationId),
      getOrgAiCreditUsage(api.db, actor.organizationId),
    ]);
    const totalCap = planCtx.entitlements.monthlyAiCredits + usage.bonus;
    const balance: AiCreditsBalance = {
      organizationId: actor.organizationId,
      periodKey: usage.periodKey,
      plan: planCtx.plan,
      monthlyLimit: planCtx.entitlements.monthlyAiCredits,
      bonusCredits: usage.bonus,
      used: usage.used,
      reserved: usage.reserved,
      remaining: Math.max(0, totalCap - usage.used - usage.reserved),
      requestsThisPeriod: usage.requestsCount,
      maxRequestsPerHour: planCtx.entitlements.maxAiRequestsPerHour,
      allowedModelTiers: [...planCtx.entitlements.allowedAiModelTiers],
      resetsAt: getNextPeriodResetIso(),
      configuredProviders: getConfiguredProviders(api.aiConfig ?? {}),
    };
    return c.json(balance);
  });

  router.get("/chats", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const projectId = c.req.query("projectId")?.trim() || null;
    const limit = Math.min(50, Math.max(1, Number(c.req.query("limit") ?? 25) || 25));

    const conds = [
      eq(aiChats.organizationId, actor.organizationId),
      eq(aiChats.status, "active"),
    ];
    if (projectId) conds.push(eq(aiChats.projectId, projectId));

    const rows = await api.db
      .select()
      .from(aiChats)
      .where(and(...conds))
      .orderBy(desc(aiChats.lastMessageAt))
      .limit(limit);

    return c.json({ items: rows.map(serializeChat) });
  });

  router.post("/chats", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");
    const body = await c.req.json().catch(() => ({}));
    const parsed = CreateAiChatInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: "invalid_request", message: "Invalid chat payload.", requestId } },
        400,
      );
    }

    const { projectId = null, title, modelId, reviewMode } = parsed.data;
    if (projectId) {
      const [proj] = await api.db
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.id, projectId),
            eq(projects.organizationId, actor.organizationId),
          ),
        )
        .limit(1);
      if (!proj) {
        return c.json(
          { error: { code: "not_found", message: "Selected project not found.", requestId } },
          404,
        );
      }
    }

    const planCtx = await getOrgPlanContext(api.db, actor.organizationId);
    const effectiveModelId: AiModelId = planCtx.entitlements.allowedAiModelTiers.includes(
      AI_MODEL_CATALOG[modelId].tier,
    )
      ? modelId
      : "claude-sonnet";

    const now = new Date();
    const id = `chat_${randomUUID().replace(/-/g, "")}`;
    const [created] = await api.db
      .insert(aiChats)
      .values({
        id,
        organizationId: actor.organizationId,
        projectId,
        createdByUserId: actor.userId ?? actor.actorId,
        title: title?.trim() || "New chat",
        modelId: effectiveModelId,
        reviewMode,
        status: "active",
        messageCount: 0,
        totalCreditsUsed: 0,
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    api.events.publish(
      makeStreamEvent(actor.organizationId, "chat.updated", { chatId: id }),
    );

    return c.json(serializeChat(created!), 201);
  });

  router.get("/chats/:chatId", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");
    const chatId = c.req.param("chatId");

    const [chat] = await api.db
      .select()
      .from(aiChats)
      .where(and(eq(aiChats.id, chatId), eq(aiChats.organizationId, actor.organizationId)))
      .limit(1);

    if (!chat) {
      return c.json(
        { error: { code: "not_found", message: "Chat not found.", requestId } },
        404,
      );
    }

    const messages = await api.db
      .select()
      .from(aiMessages)
      .where(
        and(
          eq(aiMessages.chatId, chat.id),
          eq(aiMessages.organizationId, actor.organizationId),
        ),
      )
      .orderBy(asc(aiMessages.createdAt))
      .limit(200);

    return c.json({
      chat: serializeChat(chat),
      messages: messages.map(serializeMessage),
    });
  });

  router.patch("/chats/:chatId", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");
    const chatId = c.req.param("chatId");

    const body = await c.req.json().catch(() => null);
    const parsed = UpdateAiChatInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: "invalid_request", message: "Invalid update payload.", requestId } },
        400,
      );
    }

    const [existing] = await api.db
      .select()
      .from(aiChats)
      .where(and(eq(aiChats.id, chatId), eq(aiChats.organizationId, actor.organizationId)))
      .limit(1);

    if (!existing) {
      return c.json(
        { error: { code: "not_found", message: "Chat not found.", requestId } },
        404,
      );
    }

    const isAdminOrOwner = actor.role === "owner" || actor.role === "admin";
    const isCreator = existing.createdByUserId === (actor.userId ?? actor.actorId);
    if (!isAdminOrOwner && !isCreator) {
      return c.json(
        {
          error: {
            code: "forbidden",
            message: "Only the chat creator or a workspace admin can update this chat.",
            requestId,
          },
        },
        403,
      );
    }

    if (parsed.data.projectId) {
      const [validProj] = await api.db
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.id, parsed.data.projectId),
            eq(projects.organizationId, actor.organizationId),
          ),
        )
        .limit(1);
      if (!validProj) {
        return c.json(
          { error: { code: "not_found", message: "Selected project not found.", requestId } },
          404,
        );
      }
    }

    const [updated] = await api.db
      .update(aiChats)
      .set({
        ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
        ...(parsed.data.projectId !== undefined ? { projectId: parsed.data.projectId } : {}),
        ...(parsed.data.modelId !== undefined ? { modelId: parsed.data.modelId } : {}),
        ...(parsed.data.reviewMode !== undefined ? { reviewMode: parsed.data.reviewMode } : {}),
        ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(aiChats.id, chatId), eq(aiChats.organizationId, actor.organizationId)))
      .returning();

    api.events.publish(
      makeStreamEvent(actor.organizationId, "chat.updated", { chatId }),
    );

    return c.json(serializeChat(updated!));
  });

  router.delete("/chats/:chatId", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");
    const chatId = c.req.param("chatId");

    const [existing] = await api.db
      .select()
      .from(aiChats)
      .where(and(eq(aiChats.id, chatId), eq(aiChats.organizationId, actor.organizationId)))
      .limit(1);

    if (!existing) {
      return c.json(
        { error: { code: "not_found", message: "Chat not found.", requestId } },
        404,
      );
    }

    const isAdminOrOwner = actor.role === "owner" || actor.role === "admin";
    const isCreator = existing.createdByUserId === (actor.userId ?? actor.actorId);
    if (!isAdminOrOwner && !isCreator) {
      return c.json(
        {
          error: {
            code: "forbidden",
            message: "Only the chat creator or a workspace admin can delete this chat.",
            requestId,
          },
        },
        403,
      );
    }

    await api.db
      .delete(aiChats)
      .where(and(eq(aiChats.id, chatId), eq(aiChats.organizationId, actor.organizationId)));

    api.events.publish(
      makeStreamEvent(actor.organizationId, "chat.updated", { chatId, deleted: true }),
    );

    return c.json({ ok: true, id: chatId });
  });

  router.post("/chats/:chatId/messages", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");
    const chatId = c.req.param("chatId");

    const body = await c.req.json().catch(() => null);
    const parsed = SendAiMessageInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: "invalid_request", message: "Enter a prompt to continue.", requestId } },
        400,
      );
    }

    const [[chat], [orgRow], planCtx] = await Promise.all([
      api.db
        .select()
        .from(aiChats)
        .where(and(eq(aiChats.id, chatId), eq(aiChats.organizationId, actor.organizationId)))
        .limit(1),
      api.db
        .select({ id: organization.id, name: organization.name, slug: organization.slug })
        .from(organization)
        .where(eq(organization.id, actor.organizationId))
        .limit(1),
      getOrgPlanContext(api.db, actor.organizationId),
    ]);

    if (!chat || !orgRow) {
      return c.json(
        { error: { code: "not_found", message: "Chat not found.", requestId } },
        404,
      );
    }

    const requestedModelId: AiModelId =
      parsed.data.modelId ??
      (chat.modelId in AI_MODEL_CATALOG ? (chat.modelId as AiModelId) : "claude-sonnet");
    const effectiveReviewMode: AiReviewMode =
      parsed.data.reviewMode ??
      (chat.reviewMode === "request_review" ||
      chat.reviewMode === "inspect" ||
      chat.reviewMode === "triage"
        ? chat.reviewMode
        : "inspect");
    let effectiveProjectId =
      parsed.data.projectId !== undefined ? parsed.data.projectId : chat.projectId;
    if (effectiveProjectId) {
      const [validProj] = await api.db
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.id, effectiveProjectId),
            eq(projects.organizationId, actor.organizationId),
          ),
        )
        .limit(1);
      if (!validProj) {
        effectiveProjectId = null;
      }
    }

    const planLimits = getPlanProtectionLimits(planCtx.plan);
    if (parsed.data.content.length > planLimits.maxPromptChars) {
      return c.json(
        {
          error: {
            code: "prompt_too_long",
            message: `Prompt exceeds the ${planLimits.maxPromptChars.toLocaleString()}-character limit on the ${planCtx.entitlements.name} plan.`,
            requestId,
          },
        },
        400,
      );
    }

    let resolvedModel;
    try {
      resolvedModel = resolveExecutableModel(
        requestedModelId,
        planCtx.entitlements.allowedAiModelTiers,
        api.aiConfig ?? {},
        planCtx.plan,
      );
    } catch (err) {
      return c.json(
        {
          error: {
            code: "plan_upgrade_required",
            message: err instanceof Error ? err.message : "Upgrade plan to use this model.",
            plan: planCtx.plan,
            requestId,
          },
        },
        403,
      );
    }

    let guardLease: AiGuardLease | null = null;
    if (effectiveReviewMode !== "request_review") {
      const guard = await checkAndAcquireAiGuard({
        redis: api.redis,
        organizationId: actor.organizationId,
        userId: actor.userId ?? actor.actorId,
        chatId: chat.id,
        plan: planCtx.plan,
        maxRequestsPerHour: planCtx.entitlements.maxAiRequestsPerHour,
        promptContent: parsed.data.content,
        globalDailyRequestCap: api.aiConfig?.globalDailyRequestCap,
        globalDailyTokenCap: api.aiConfig?.globalDailyTokenCap,
      });
      if (!guard.ok) {
        c.header("Retry-After", String(guard.retryAfterSeconds));
        return c.json(
          {
            error: {
              code: guard.code,
              message: guard.message,
              retryAfterSeconds: guard.retryAfterSeconds,
              requestId,
            },
          },
          guard.httpStatus,
        );
      }
      guardLease = guard.lease;
    }

    const now = new Date();
    const userMsgId = `msg_${randomUUID().replace(/-/g, "")}`;
    const assistantMsgId = `msg_${randomUUID().replace(/-/g, "")}`;
    const nextTitle =
      chat.messageCount === 0 && chat.title === "New chat"
        ? deriveChatTitleFromPrompt(parsed.data.content)
        : chat.title;

    // Persist user message immediately
    await api.db.insert(aiMessages).values({
      id: userMsgId,
      chatId: chat.id,
      organizationId: actor.organizationId,
      role: "user",
      content: parsed.data.content,
      partsJson: null,
      modelId: requestedModelId,
      status: "completed",
      createdAt: now,
    });

    // Branch A: Request Review mode — generate transparent read-only plan (0 credits until approved)
    if (effectiveReviewMode === "request_review") {
      const plan = buildReadOnlyQueryPlan(
        parsed.data.content,
        resolvedModel.requested.reserveCredits,
      );
      const assistantParts: AiMessageParts = {
        toolCalls: [],
        citations: [],
        reviewPlan: plan,
      };
      const planContent = `Proposed read-only inspection plan (${plan.steps.length} queries, ~${plan.estimatedCredits} credits). Approve below to run these queries.`;

      const [assistantRow] = await api.db
        .insert(aiMessages)
        .values({
          id: assistantMsgId,
          chatId: chat.id,
          organizationId: actor.organizationId,
          role: "assistant",
          content: planContent,
          partsJson: assistantParts as unknown as Record<string, unknown>,
          modelId: requestedModelId,
          status: "awaiting_approval",
          createdAt: new Date(now.getTime() + 1),
        })
        .returning();

      await api.db
        .update(aiChats)
        .set({
          title: nextTitle,
          projectId: effectiveProjectId,
          modelId: requestedModelId,
          reviewMode: effectiveReviewMode,
          messageCount: sql`${aiChats.messageCount} + 2`,
          lastMessageAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(aiChats.id, chat.id));

      api.events.publish(
        makeStreamEvent(actor.organizationId, "chat.updated", { chatId: chat.id }),
      );

      return streamSSE(c, async (stream) => {
        await stream.writeSSE({
          event: "review_plan",
          data: JSON.stringify({
            messageId: assistantMsgId,
            title: nextTitle,
            message: serializeMessage(assistantRow!),
          }),
        });
        await stream.writeSSE({
          event: "done",
          data: JSON.stringify({
            messageId: assistantMsgId,
            status: "awaiting_approval",
            creditsCharged: 0,
          }),
        });
      });
    }

    // Branch B: Direct Read-Only Inspect / Triage — atomically reserve credits before streaming
    const periodKey = getAiPeriodKey(now);
    const reservation = await reserveAiCredits(api.db, {
      organizationId: actor.organizationId,
      userId: actor.userId,
      chatId: chat.id,
      messageId: assistantMsgId,
      modelId: requestedModelId,
      monthlyLimit: planCtx.entitlements.monthlyAiCredits,
      periodKey,
    });

    if (!reservation.ok) {
      if (guardLease) await releaseAiGuard(api.redis, guardLease);
      await recordAuditEvent(api.db, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        action: "ai.credits_exhausted",
        resourceType: "ai_chat",
        resourceId: chat.id,
        requestId,
        metadata: { plan: planCtx.plan, used: reservation.used, periodKey },
      });

      const modelSpec = AI_MODEL_CATALOG[requestedModelId];
      const exhaustionMessage =
        reservation.remaining > 0
          ? `Only ${reservation.remaining} AI credit${reservation.remaining === 1 ? "" : "s"} left this month — ${modelSpec.label} mode needs at least ${modelSpec.reserveCredits}. Switch to Fast mode or upgrade your plan.`
          : `Monthly AI credit limit (${planCtx.entitlements.monthlyAiCredits} credits) reached on ${planCtx.entitlements.name}. Upgrade your plan to continue.`;

      return c.json(
        {
          error: {
            code: "ai_credits_exhausted",
            message: exhaustionMessage,
            plan: planCtx.plan,
            used: reservation.used,
            remaining: reservation.remaining,
            limit: planCtx.entitlements.monthlyAiCredits,
            requestId,
          },
        },
        402,
      );
    }

    const priorMessages = await api.db
      .select({ role: aiMessages.role, content: aiMessages.content })
      .from(aiMessages)
      .where(and(eq(aiMessages.chatId, chat.id), eq(aiMessages.status, "completed")))
      .orderBy(asc(aiMessages.createdAt))
      .limit(24);

    let projectName: string | null = null;
    if (effectiveProjectId) {
      const [projRow] = await api.db
        .select({ name: projects.name })
        .from(projects)
        .where(
          and(
            eq(projects.id, effectiveProjectId),
            eq(projects.organizationId, actor.organizationId),
          ),
        )
        .limit(1);
      projectName = projRow?.name ?? null;
    }

    await api.db.insert(aiMessages).values({
      id: assistantMsgId,
      chatId: chat.id,
      organizationId: actor.organizationId,
      role: "assistant",
      content: "",
      partsJson: { toolCalls: [], citations: [] },
      modelId: requestedModelId,
      status: "streaming",
      createdAt: new Date(now.getTime() + 1),
    });

    await api.db
      .update(aiChats)
      .set({
        title: nextTitle,
        projectId: effectiveProjectId,
        modelId: requestedModelId,
        reviewMode: effectiveReviewMode,
        messageCount: sql`${aiChats.messageCount} + 2`,
        lastMessageAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(aiChats.id, chat.id));

    api.events.publish(
      makeStreamEvent(actor.organizationId, "chat.updated", { chatId: chat.id }),
    );

    const startedMs = Date.now();
    const abortController = new AbortController();

    c.header("X-Accel-Buffering", "no");
    c.header("Cache-Control", "no-cache, no-transform");

    return streamSSE(c, async (stream) => {
      stream.onAbort(() => abortController.abort());

      let emittedAnyToken = false;
      let partialContent = "";
      let partialThought = "";
      const emittedTools = new Map<string, AiMessageParts["toolCalls"][number]>();
      const emittedCitations: AiMessageParts["citations"] = [];
      try {
        await stream.writeSSE({
          event: "meta",
          data: JSON.stringify({
            chatId: chat.id,
            title: nextTitle,
            userMessageId: userMsgId,
            assistantMessageId: assistantMsgId,
            modelId: requestedModelId,
          }),
        });

        const result = await runAiTurn({
          model: resolvedModel.executable,
          fallbackModel: resolvedModel.fallbackModel,
          providerConfig: api.aiConfig ?? {},
          toolCtx: {
            db: api.db,
            telemetry: api.telemetry,
            organizationId: actor.organizationId,
            orgSlug: orgRow.slug,
            projectId: effectiveProjectId,
            fetchCommitChanges: async ({ commitSha, projectId: pid, repo }) => {
              const res = await fetchOrgCommitChanges(api, actor.organizationId, {
                commitSha,
                projectId: pid ?? effectiveProjectId,
                repo,
              });
              return res.found
                ? { found: true, commit: res.commit as unknown as Record<string, unknown> }
                : { found: false, reason: res.reason };
            },
            fetchServiceMetrics: async ({ serviceId, range }) => {
              const detail = await computeServiceMetricsDetail(
                api,
                actor.organizationId,
                serviceId,
                range,
              );
              return detail ? (detail as unknown as Record<string, unknown>) : null;
            },
            fetchAnalyticsSummary: async ({ range, projectId: pid, layer }) =>
              buildCompactAnalyticsForAi(api, actor.organizationId, {
                range,
                projectId: pid ?? effectiveProjectId,
                layer,
              }),
          },
          history: priorMessages
            .filter((m) => m.content.trim().length > 0 && m.content !== parsed.data.content)
            .map((m) => ({
              role: m.role === "assistant" ? "assistant" : "user",
              content: m.content,
            })),
          userPrompt: parsed.data.content,
          reviewMode: effectiveReviewMode,
          maxToolSteps: planCtx.entitlements.maxAiToolSteps,
          maxHistoryMessages: planLimits.maxHistoryMessages,
          orgName: orgRow.name,
          projectName,
          signal: abortController.signal,
          onEvent: (ev) => {
            if (ev.type === "thought") {
              partialThought += ev.text;
            } else if (ev.type === "token") {
              emittedAnyToken = true;
              partialContent += ev.text;
            } else if (ev.type === "tool_start" || ev.type === "tool_result") {
              emittedTools.set(ev.tool.id, ev.tool);
            } else if (ev.type === "citation") {
              emittedCitations.push(ev.citation);
            }
            void stream.writeSSE({
              event: ev.type,
              data: JSON.stringify(ev),
            });
          },
        });

        const latencyMs = Date.now() - startedMs;
        const actualCredits = computeTurnCredits(
          {
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            thoughtTokens: result.thoughtTokens,
            cachedTokens: result.cachedTokens,
          },
          requestedModelId,
        );

        await settleAiCredits(api.db, {
          organizationId: actor.organizationId,
          userId: actor.userId,
          chatId: chat.id,
          messageId: assistantMsgId,
          modelId: requestedModelId,
          periodKey,
          reservedAmount: reservation.reservedAmount,
          actualCredits,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens + result.thoughtTokens,
        });

        if (guardLease) {
          await recordAiGuardUsage(api.redis, guardLease, {
            creditsCharged: actualCredits,
            totalTokens: result.inputTokens + result.outputTokens + result.thoughtTokens,
          });
        }

        const parts: AiMessageParts = {
          toolCalls: result.toolCalls,
          citations: result.citations,
          thoughtSummary: result.thoughtSummary || null,
          thoughtTokens: result.thoughtTokens > 0 ? result.thoughtTokens : null,
          thinkingLevel: result.thinkingLevel,
          reviewPlan: null,
        };

        await api.db
          .update(aiMessages)
          .set({
            content: result.content,
            partsJson: parts as unknown as Record<string, unknown>,
            status: "completed",
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens + result.thoughtTokens,
            cachedTokens: result.cachedTokens,
            creditsCharged: actualCredits,
            latencyMs,
          })
          .where(eq(aiMessages.id, assistantMsgId));

        await api.db
          .update(aiChats)
          .set({
            totalCreditsUsed: sql`${aiChats.totalCreditsUsed} + ${actualCredits}`,
            lastMessageAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(aiChats.id, chat.id));

        await recordAuditEvent(api.db, {
          organizationId: actor.organizationId,
          actorUserId: actor.userId,
          actorType: actor.actorType,
          actorId: actor.actorId,
          action: "ai.message_completed",
          resourceType: "ai_chat",
          resourceId: chat.id,
          requestId,
          metadata: {
            modelId: requestedModelId,
            geminiModel: resolvedModel.executable?.upstreamModel ?? "diagnostics",
            thinkingLevel: result.thinkingLevel,
            creditsCharged: actualCredits,
            thoughtTokens: result.thoughtTokens,
            toolCount: result.toolCalls.length,
            latencyMs,
          },
        });

        api.posthog.capture({
          distinctId: actor.userId ?? actor.actorId,
          event: "ai_chat_message_sent",
          organizationId: actor.organizationId,
          properties: {
            model_id: requestedModelId,
            review_mode: effectiveReviewMode,
            credits_charged: actualCredits,
            thought_tokens: result.thoughtTokens,
            tool_calls: result.toolCalls.length,
            latency_ms: latencyMs,
          },
        });

        api.events.publish(
          makeStreamEvent(actor.organizationId, "billing.updated", {
            source: "ai_credits",
          }),
        );

        await stream.writeSSE({
          event: "done",
          data: JSON.stringify({
            messageId: assistantMsgId,
            status: "completed",
            creditsCharged: actualCredits,
            latencyMs,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            thoughtTokens: result.thoughtTokens,
          }),
        });
      } catch (err) {
        const wasAborted = abortController.signal.aborted;
        const message = wasAborted
          ? "Generation stopped before completion."
          : err instanceof Error && err.message
            ? err.message
            : "Gemini could not complete this request.";
        const creditsChargedOnError = emittedAnyToken ? 1 : 0;

        if (!emittedAnyToken) {
          await refundAiCredits(api.db, {
            organizationId: actor.organizationId,
            userId: actor.userId,
            chatId: chat.id,
            messageId: assistantMsgId,
            modelId: requestedModelId,
            periodKey,
            reservedAmount: reservation.reservedAmount,
          });
        } else {
          await settleAiCredits(api.db, {
            organizationId: actor.organizationId,
            userId: actor.userId,
            chatId: chat.id,
            messageId: assistantMsgId,
            modelId: requestedModelId,
            periodKey,
            reservedAmount: reservation.reservedAmount,
            actualCredits: 1,
            inputTokens: 0,
            outputTokens: 0,
          });
          if (guardLease) {
            await recordAiGuardUsage(api.redis, guardLease, {
              creditsCharged: 1,
              totalTokens: Math.ceil(partialContent.length / 4),
            });
          }
        }

        const preservedTools = Array.from(emittedTools.values()).map((t) =>
          t.status === "running" || t.status === "pending"
            ? { ...t, status: "error" as const, summary: t.summary || "Interrupted" }
            : t,
        );

        await api.db
          .update(aiMessages)
          .set({
            content: partialContent,
            status: wasAborted ? "canceled" : "failed",
            creditsCharged: creditsChargedOnError,
            latencyMs: Date.now() - startedMs,
            partsJson: {
              toolCalls: preservedTools,
              citations: emittedCitations,
              thoughtSummary: partialThought.trim() || null,
              thinkingLevel: resolvedModel.requested.thinkingLevel,
              errorMessage: message,
            } as unknown as Record<string, unknown>,
          })
          .where(eq(aiMessages.id, assistantMsgId));

        if (!wasAborted) {
          await stream.writeSSE({
            event: "error",
            data: JSON.stringify({
              message,
              creditsRefunded: !emittedAnyToken,
            }),
          });
        }
      } finally {
        if (guardLease) {
          await releaseAiGuard(api.redis, guardLease);
        }
      }
    });
  });

  router.post("/chats/:chatId/approve", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");
    const chatId = c.req.param("chatId");

    const body = await c.req.json().catch(() => null);
    const parsed = ApproveAiPlanInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: "invalid_request", message: "Invalid approval payload.", requestId } },
        400,
      );
    }

    const [[chat], [targetMsg], [orgRow], planCtx] = await Promise.all([
      api.db
        .select()
        .from(aiChats)
        .where(and(eq(aiChats.id, chatId), eq(aiChats.organizationId, actor.organizationId)))
        .limit(1),
      api.db
        .select()
        .from(aiMessages)
        .where(
          and(
            eq(aiMessages.id, parsed.data.messageId),
            eq(aiMessages.chatId, chatId),
            eq(aiMessages.organizationId, actor.organizationId),
          ),
        )
        .limit(1),
      api.db
        .select({ id: organization.id, name: organization.name, slug: organization.slug })
        .from(organization)
        .where(eq(organization.id, actor.organizationId))
        .limit(1),
      getOrgPlanContext(api.db, actor.organizationId),
    ]);

    if (!chat || !targetMsg || !orgRow) {
      return c.json(
        { error: { code: "not_found", message: "Pending plan message not found.", requestId } },
        404,
      );
    }

    const rawParts = (targetMsg.partsJson ?? {}) as AiMessageParts;
    if (targetMsg.status !== "awaiting_approval" || !rawParts.reviewPlan) {
      return c.json(
        {
          error: {
            code: "invalid_state",
            message: "This message is not awaiting review approval.",
            requestId,
          },
        },
        409,
      );
    }

    if (parsed.data.decision === "reject") {
      const rejectedParts: AiMessageParts = {
        ...rawParts,
        reviewPlan: { ...rawParts.reviewPlan, status: "rejected" },
      };
      await api.db
        .update(aiMessages)
        .set({
          status: "canceled",
          content: "Read-only query plan canceled. No queries were run and 0 credits were charged.",
          partsJson: rejectedParts as unknown as Record<string, unknown>,
        })
        .where(eq(aiMessages.id, targetMsg.id));

      return c.json({ ok: true, status: "canceled", creditsCharged: 0 });
    }

    const requestedModelId: AiModelId =
      targetMsg.modelId && targetMsg.modelId in AI_MODEL_CATALOG
        ? (targetMsg.modelId as AiModelId)
        : "claude-sonnet";
    const resolvedModel = resolveExecutableModel(
      requestedModelId,
      planCtx.entitlements.allowedAiModelTiers,
      api.aiConfig ?? {},
      planCtx.plan,
    );

    const planLimits = getPlanProtectionLimits(planCtx.plan);
    const guard = await checkAndAcquireAiGuard({
      redis: api.redis,
      organizationId: actor.organizationId,
      userId: actor.userId ?? actor.actorId,
      chatId: chat.id,
      plan: planCtx.plan,
      maxRequestsPerHour: planCtx.entitlements.maxAiRequestsPerHour,
      promptContent: `approve:${targetMsg.id}`,
      globalDailyRequestCap: api.aiConfig?.globalDailyRequestCap,
      globalDailyTokenCap: api.aiConfig?.globalDailyTokenCap,
    });
    if (!guard.ok) {
      c.header("Retry-After", String(guard.retryAfterSeconds));
      return c.json(
        {
          error: {
            code: guard.code,
            message: guard.message,
            retryAfterSeconds: guard.retryAfterSeconds,
            requestId,
          },
        },
        guard.httpStatus,
      );
    }

    const periodKey = getAiPeriodKey();
    const reservation = await reserveAiCredits(api.db, {
      organizationId: actor.organizationId,
      userId: actor.userId,
      chatId: chat.id,
      messageId: targetMsg.id,
      modelId: requestedModelId,
      monthlyLimit: planCtx.entitlements.monthlyAiCredits,
      periodKey,
    });

    if (!reservation.ok) {
      await releaseAiGuard(api.redis, guard.lease);
      const modelSpec = AI_MODEL_CATALOG[requestedModelId];
      const exhaustionMessage =
        reservation.remaining > 0
          ? `Only ${reservation.remaining} AI credit${reservation.remaining === 1 ? "" : "s"} left this month — ${modelSpec.label} mode needs at least ${modelSpec.reserveCredits}. Switch to Fast mode or upgrade your plan.`
          : `Monthly AI credit limit (${planCtx.entitlements.monthlyAiCredits} credits) reached. Upgrade your plan to continue.`;
      return c.json(
        {
          error: {
            code: "ai_credits_exhausted",
            message: exhaustionMessage,
            remaining: reservation.remaining,
            limit: planCtx.entitlements.monthlyAiCredits,
            requestId,
          },
        },
        402,
      );
    }

    const approvedPlan = { ...rawParts.reviewPlan, status: "approved" as const };
    await api.db
      .update(aiMessages)
      .set({
        status: "streaming",
        content: "",
        partsJson: { ...rawParts, reviewPlan: approvedPlan } as unknown as Record<string, unknown>,
      })
      .where(eq(aiMessages.id, targetMsg.id));

    const priorMessages = await api.db
      .select({ role: aiMessages.role, content: aiMessages.content })
      .from(aiMessages)
      .where(and(eq(aiMessages.chatId, chat.id), eq(aiMessages.status, "completed")))
      .orderBy(asc(aiMessages.createdAt))
      .limit(24);
    const lastUserPrompt =
      [...priorMessages].reverse().find((m) => m.role === "user")?.content ??
      "Inspect workspace state";

    let projectName: string | null = null;
    if (chat.projectId) {
      const [projRow] = await api.db
        .select({ name: projects.name })
        .from(projects)
        .where(
          and(
            eq(projects.id, chat.projectId),
            eq(projects.organizationId, actor.organizationId),
          ),
        )
        .limit(1);
      projectName = projRow?.name ?? null;
    }

    const startedMs = Date.now();
    const abortController = new AbortController();

    c.header("X-Accel-Buffering", "no");
    c.header("Cache-Control", "no-cache, no-transform");

    return streamSSE(c, async (stream) => {
      stream.onAbort(() => abortController.abort());

      try {
        const result = await runAiTurn({
          model: resolvedModel.executable,
          fallbackModel: resolvedModel.fallbackModel,
          providerConfig: api.aiConfig ?? {},
          toolCtx: {
            db: api.db,
            telemetry: api.telemetry,
            organizationId: actor.organizationId,
            orgSlug: orgRow.slug,
            projectId: chat.projectId,
            fetchCommitChanges: async ({ commitSha, projectId: pid, repo }) => {
              const res = await fetchOrgCommitChanges(api, actor.organizationId, {
                commitSha,
                projectId: pid ?? chat.projectId,
                repo,
              });
              return res.found
                ? { found: true, commit: res.commit as unknown as Record<string, unknown> }
                : { found: false, reason: res.reason };
            },
            fetchServiceMetrics: async ({ serviceId, range }) => {
              const detail = await computeServiceMetricsDetail(
                api,
                actor.organizationId,
                serviceId,
                range,
              );
              return detail ? (detail as unknown as Record<string, unknown>) : null;
            },
            fetchAnalyticsSummary: async ({ range, projectId: pid, layer }) =>
              buildCompactAnalyticsForAi(api, actor.organizationId, {
                range,
                projectId: pid ?? chat.projectId,
                layer,
              }),
          },
          history: priorMessages.slice(0, -1).map((m) => ({
            role: m.role === "assistant" ? "assistant" : "user",
            content: m.content,
          })),
          userPrompt: lastUserPrompt,
          reviewMode: "inspect",
          maxToolSteps: planCtx.entitlements.maxAiToolSteps,
          maxHistoryMessages: planLimits.maxHistoryMessages,
          approvedPlanSteps: approvedPlan.steps,
          orgName: orgRow.name,
          projectName,
          signal: abortController.signal,
          onEvent: (ev) => {
            void stream.writeSSE({
              event: ev.type,
              data: JSON.stringify(ev),
            });
          },
        });

        const latencyMs = Date.now() - startedMs;
        const actualCredits = computeTurnCredits(
          {
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            thoughtTokens: result.thoughtTokens,
            cachedTokens: result.cachedTokens,
          },
          requestedModelId,
        );

        await settleAiCredits(api.db, {
          organizationId: actor.organizationId,
          userId: actor.userId,
          chatId: chat.id,
          messageId: targetMsg.id,
          modelId: requestedModelId,
          periodKey,
          reservedAmount: reservation.reservedAmount,
          actualCredits,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens + result.thoughtTokens,
        });

        await recordAiGuardUsage(api.redis, guard.lease, {
          creditsCharged: actualCredits,
          totalTokens: result.inputTokens + result.outputTokens + result.thoughtTokens,
        });

        const finalParts: AiMessageParts = {
          toolCalls: result.toolCalls,
          citations: result.citations,
          thoughtSummary: result.thoughtSummary || null,
          thoughtTokens: result.thoughtTokens > 0 ? result.thoughtTokens : null,
          thinkingLevel: result.thinkingLevel,
          reviewPlan: approvedPlan,
        };

        await api.db
          .update(aiMessages)
          .set({
            content: result.content,
            partsJson: finalParts as unknown as Record<string, unknown>,
            status: "completed",
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens + result.thoughtTokens,
            cachedTokens: result.cachedTokens,
            creditsCharged: actualCredits,
            latencyMs,
          })
          .where(eq(aiMessages.id, targetMsg.id));

        await api.db
          .update(aiChats)
          .set({
            totalCreditsUsed: sql`${aiChats.totalCreditsUsed} + ${actualCredits}`,
            lastMessageAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(aiChats.id, chat.id));

        api.events.publish(
          makeStreamEvent(actor.organizationId, "billing.updated", {
            source: "ai_credits",
          }),
        );

        await stream.writeSSE({
          event: "done",
          data: JSON.stringify({
            messageId: targetMsg.id,
            status: "completed",
            creditsCharged: actualCredits,
            latencyMs,
          }),
        });
      } catch (err) {
        await refundAiCredits(api.db, {
          organizationId: actor.organizationId,
          userId: actor.userId,
          chatId: chat.id,
          messageId: targetMsg.id,
          modelId: requestedModelId,
          periodKey,
          reservedAmount: reservation.reservedAmount,
        });
        await api.db
          .update(aiMessages)
          .set({
            status: "failed",
            partsJson: {
              ...rawParts,
              reviewPlan: approvedPlan,
              errorMessage: err instanceof Error ? err.message : "Execution failed.",
            } as unknown as Record<string, unknown>,
          })
          .where(eq(aiMessages.id, targetMsg.id));
        await stream.writeSSE({
          event: "error",
          data: JSON.stringify({
            message: err instanceof Error ? err.message : "Execution failed.",
          }),
        });
      } finally {
        await releaseAiGuard(api.redis, guard.lease);
      }
    });
  });

  return router;
}
