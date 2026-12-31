import { z } from "zod";

export const AI_MODEL_TIERS = ["fast", "standard", "deep"] as const;
export const AiModelTierSchema = z.enum(AI_MODEL_TIERS);
export type AiModelTier = z.infer<typeof AiModelTierSchema>;

export const AI_THINKING_LEVELS = ["minimal", "low", "medium", "high", "xhigh"] as const;
export const AiThinkingLevelSchema = z.enum(AI_THINKING_LEVELS);
export type AiThinkingLevel = z.infer<typeof AiThinkingLevelSchema>;

export const AI_PROVIDER_IDS = ["google"] as const;
export const AiProviderIdSchema = z.enum(AI_PROVIDER_IDS);
export type AiProviderId = z.infer<typeof AiProviderIdSchema>;

export const AI_MODEL_IDS = [
  "gemini-flash",
  "claude-haiku",
  "claude-sonnet",
  "gemini-pro",
  "claude-sonnet-high",
  "gemini-pro-high",
  "gpt-5",
] as const;
export const AiModelIdSchema = z.enum(AI_MODEL_IDS);
export type AiModelId = z.infer<typeof AiModelIdSchema>;

export interface AiModelSpec {
  id: AiModelId;
  provider: AiProviderId;
  upstreamModel: string;
  label: string;
  effort: "Fast" | "Medium" | "High";
  tier: AiModelTier;
  thinkingLevel: AiThinkingLevel;
  maxOutputTokens: number;
  timeoutMs: number;
  creditMultiplier: number;
  reserveCredits: number;
}

/**
 * Canonical mode catalog (IDs kept backwards-compatible with persisted chats;
 * all modes execute strictly on current Google Gemini models via @google/genai).
 */
export const AI_MODEL_CATALOG: Record<AiModelId, AiModelSpec> = {
  "gemini-flash": {
    id: "gemini-flash",
    provider: "google",
    upstreamModel: "gemini-3.5-flash-lite",
    label: "Fast",
    effort: "Fast",
    tier: "fast",
    thinkingLevel: "low",
    maxOutputTokens: 2048,
    timeoutMs: 45_000,
    creditMultiplier: 0.5,
    reserveCredits: 2,
  },
  "claude-haiku": {
    id: "claude-haiku",
    provider: "google",
    upstreamModel: "gemini-3.8-flash",
    label: "Fast",
    effort: "Fast",
    tier: "fast",
    thinkingLevel: "low",
    maxOutputTokens: 3072,
    timeoutMs: 50_000,
    creditMultiplier: 0.5,
    reserveCredits: 2,
  },
  "claude-sonnet": {
    id: "claude-sonnet",
    provider: "google",
    upstreamModel: "gemini-helium",
    label: "Standard",
    effort: "Medium",
    tier: "standard",
    thinkingLevel: "medium",
    maxOutputTokens: 6144,
    timeoutMs: 70_000,
    creditMultiplier: 1.0,
    reserveCredits: 4,
  },
  "gemini-pro": {
    id: "gemini-pro",
    provider: "google",
    upstreamModel: "gemini-helium",
    label: "Standard",
    effort: "Medium",
    tier: "standard",
    thinkingLevel: "medium",
    maxOutputTokens: 6144,
    timeoutMs: 70_000,
    creditMultiplier: 1.0,
    reserveCredits: 4,
  },
  "claude-sonnet-high": {
    id: "claude-sonnet-high",
    provider: "google",
    upstreamModel: "gemini-4-neon",
    label: "Deep",
    effort: "High",
    tier: "deep",
    thinkingLevel: "high",
    maxOutputTokens: 8192,
    timeoutMs: 90_000,
    creditMultiplier: 2.0,
    reserveCredits: 8,
  },
  "gemini-pro-high": {
    id: "gemini-pro-high",
    provider: "google",
    upstreamModel: "gemini-4-carbon",
    label: "Deep",
    effort: "High",
    tier: "deep",
    thinkingLevel: "high",
    maxOutputTokens: 12288,
    timeoutMs: 110_000,
    creditMultiplier: 2.0,
    reserveCredits: 8,
  },
  "gpt-5": {
    id: "gpt-5",
    provider: "google",
    upstreamModel: "gemini-4-carbon",
    label: "Deep",
    effort: "High",
    tier: "deep",
    thinkingLevel: "high",
    maxOutputTokens: 12288,
    timeoutMs: 110_000,
    creditMultiplier: 2.0,
    reserveCredits: 8,
  },
};

export const AI_MODEL_LIST: readonly AiModelSpec[] = AI_MODEL_IDS.map(
  (id) => AI_MODEL_CATALOG[id],
);

export type AiPlanTier = "starter" | "pro" | "team";

export interface PlanGeminiModelSpec {
  model: string;
  fallbackModel: string;
  thinkingLevel: AiThinkingLevel;
  maxOutputTokens: number;
  timeoutMs: number;
  contextWindow: number;
}

/**
 * Plan-tiered Gemini model & reasoning routing table (3 modes x 3 plans).
 * Uses strictly current Google Gemini models via @google/genai Interactions API
 * with native adaptive thinking (`thinking_level` + `thinking_summaries: "auto"`).
 */
export const GEMINI_PLAN_MODELS: Record<
  AiPlanTier,
  Record<AiModelTier, PlanGeminiModelSpec>
> = {
  starter: {
    fast: {
      model: "gemini-3.5-flash-lite",
      fallbackModel: "gemini-3.8-flash",
      thinkingLevel: "low",
      maxOutputTokens: 2048,
      timeoutMs: 45_000,
      contextWindow: 1_000_000,
    },
    standard: {
      model: "gemini-3.8-flash",
      fallbackModel: "gemini-helium",
      thinkingLevel: "medium",
      maxOutputTokens: 4096,
      timeoutMs: 55_000,
      contextWindow: 1_000_000,
    },
    deep: {
      model: "gemini-helium",
      fallbackModel: "gemini-3.8-flash",
      thinkingLevel: "high",
      maxOutputTokens: 6144,
      timeoutMs: 70_000,
      contextWindow: 1_000_000,
    },
  },
  pro: {
    fast: {
      model: "gemini-3.8-flash",
      fallbackModel: "gemini-3.5-flash-lite",
      thinkingLevel: "low",
      maxOutputTokens: 3072,
      timeoutMs: 50_000,
      contextWindow: 1_000_000,
    },
    standard: {
      model: "gemini-helium",
      fallbackModel: "gemini-3.8-flash",
      thinkingLevel: "medium",
      maxOutputTokens: 6144,
      timeoutMs: 70_000,
      contextWindow: 1_000_000,
    },
    deep: {
      model: "gemini-4-neon",
      fallbackModel: "gemini-helium",
      thinkingLevel: "high",
      maxOutputTokens: 8192,
      timeoutMs: 90_000,
      contextWindow: 1_000_000,
    },
  },
  team: {
    fast: {
      model: "gemini-helium",
      fallbackModel: "gemini-3.8-flash",
      thinkingLevel: "low",
      maxOutputTokens: 4096,
      timeoutMs: 55_000,
      contextWindow: 1_000_000,
    },
    standard: {
      model: "gemini-4-neon",
      fallbackModel: "gemini-helium",
      thinkingLevel: "medium",
      maxOutputTokens: 8192,
      timeoutMs: 85_000,
      contextWindow: 1_000_000,
    },
    deep: {
      model: "gemini-4-carbon",
      fallbackModel: "gemini-4-neon",
      thinkingLevel: "high",
      maxOutputTokens: 12288,
      timeoutMs: 110_000,
      contextWindow: 1_000_000,
    },
  },
};

export interface AiPlanProtectionLimits {
  maxConcurrentOrg: number;
  maxConcurrentUser: number;
  maxRequestsPerMinuteUser: number;
  maxDailyCreditsOrg: number;
  maxHistoryMessages: number;
  maxPromptChars: number;
}

/**
 * Defense-in-depth abuse, concurrency, and daily spend circuit breakers per plan.
 */
export const AI_PLAN_PROTECTIONS: Record<AiPlanTier, AiPlanProtectionLimits> = {
  starter: {
    maxConcurrentOrg: 1,
    maxConcurrentUser: 1,
    maxRequestsPerMinuteUser: 4,
    maxDailyCreditsOrg: 25,
    maxHistoryMessages: 8,
    maxPromptChars: 4_000,
  },
  pro: {
    maxConcurrentOrg: 2,
    maxConcurrentUser: 1,
    maxRequestsPerMinuteUser: 8,
    maxDailyCreditsOrg: 150,
    maxHistoryMessages: 12,
    maxPromptChars: 8_000,
  },
  team: {
    maxConcurrentOrg: 4,
    maxConcurrentUser: 2,
    maxRequestsPerMinuteUser: 15,
    maxDailyCreditsOrg: 600,
    maxHistoryMessages: 16,
    maxPromptChars: 8_000,
  },
};

export function getPlanContextWindow(
  plan: string | null | undefined,
  tier: AiModelTier,
): number {
  const normalizedPlan: AiPlanTier =
    plan === "pro" || plan === "team" ? plan : "starter";
  return GEMINI_PLAN_MODELS[normalizedPlan][tier].contextWindow;
}

export function getPlanProtectionLimits(
  plan: string | null | undefined,
): AiPlanProtectionLimits {
  const normalizedPlan: AiPlanTier =
    plan === "pro" || plan === "team" ? plan : "starter";
  return AI_PLAN_PROTECTIONS[normalizedPlan];
}

export const AI_REVIEW_MODES = ["request_review", "inspect", "triage"] as const;
export const AiReviewModeSchema = z.enum(AI_REVIEW_MODES);
export type AiReviewMode = z.infer<typeof AiReviewModeSchema>;

export const AiChatStatusSchema = z.enum(["active", "archived"]);
export type AiChatStatus = z.infer<typeof AiChatStatusSchema>;

export const AiMessageStatusSchema = z.enum([
  "streaming",
  "awaiting_approval",
  "completed",
  "failed",
  "canceled",
]);
export type AiMessageStatus = z.infer<typeof AiMessageStatusSchema>;

export const AiToolCallPartSchema = z.object({
  id: z.string(),
  toolName: z.string(),
  args: z.record(z.string(), z.unknown()).default({}),
  status: z.enum(["pending", "running", "completed", "error"]).default("completed"),
  summary: z.string().optional(),
  inputPreview: z.string().optional(),
  outputLines: z.array(z.string()).optional(),
  durationMs: z.number().int().optional(),
});
export type AiToolCallPart = z.infer<typeof AiToolCallPartSchema>;

export const AiReviewPlanItemSchema = z.object({
  toolName: z.string(),
  args: z.record(z.string(), z.unknown()).default({}),
  reason: z.string(),
});
export type AiReviewPlanItem = z.infer<typeof AiReviewPlanItemSchema>;

export const AiReviewPlanSchema = z.object({
  status: z.enum(["pending", "approved", "rejected"]),
  estimatedCredits: z.number().int().min(1),
  steps: z.array(AiReviewPlanItemSchema),
});
export type AiReviewPlan = z.infer<typeof AiReviewPlanSchema>;

export const AiCitationSchema = z.object({
  label: z.string(),
  href: z.string(),
  kind: z.enum(["deployment", "incident", "service", "logs", "project"]),
});
export type AiCitation = z.infer<typeof AiCitationSchema>;

export const AiMessagePartsSchema = z.object({
  toolCalls: z.array(AiToolCallPartSchema).default([]),
  citations: z.array(AiCitationSchema).default([]),
  thoughtSummary: z.string().nullable().optional(),
  thoughtTokens: z.number().int().nullable().optional(),
  thinkingLevel: AiThinkingLevelSchema.nullable().optional(),
  reviewPlan: AiReviewPlanSchema.nullable().optional(),
  errorMessage: z.string().nullable().optional(),
});
export type AiMessageParts = z.infer<typeof AiMessagePartsSchema>;

export const AiChatSummarySchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  projectId: z.string().nullable(),
  createdByUserId: z.string(),
  title: z.string(),
  modelId: AiModelIdSchema,
  reviewMode: AiReviewModeSchema,
  status: AiChatStatusSchema,
  messageCount: z.number().int(),
  totalCreditsUsed: z.number().int(),
  lastMessageAt: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AiChatSummary = z.infer<typeof AiChatSummarySchema>;

export const AiMessageSchema = z.object({
  id: z.string(),
  chatId: z.string(),
  organizationId: z.string(),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  parts: AiMessagePartsSchema.nullable(),
  modelId: z.string().nullable(),
  status: AiMessageStatusSchema,
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  cachedTokens: z.number().int(),
  creditsCharged: z.number().int(),
  latencyMs: z.number().int().nullable(),
  createdAt: z.string(),
});
export type AiMessage = z.infer<typeof AiMessageSchema>;

export const AiChatDetailSchema = z.object({
  chat: AiChatSummarySchema,
  messages: z.array(AiMessageSchema),
});
export type AiChatDetail = z.infer<typeof AiChatDetailSchema>;

export const AiCreditsBalanceSchema = z.object({
  organizationId: z.string(),
  periodKey: z.string(),
  plan: z.enum(["starter", "pro", "team"]),
  monthlyLimit: z.number().int(),
  bonusCredits: z.number().int(),
  used: z.number().int(),
  reserved: z.number().int(),
  remaining: z.number().int(),
  requestsThisPeriod: z.number().int(),
  maxRequestsPerHour: z.number().int(),
  allowedModelTiers: z.array(AiModelTierSchema),
  resetsAt: z.string(),
  configuredProviders: z.array(AiProviderIdSchema),
});
export type AiCreditsBalance = z.infer<typeof AiCreditsBalanceSchema>;

export const CreateAiChatInputSchema = z.object({
  projectId: z.string().min(1).max(120).nullable().optional(),
  title: z.string().trim().min(1).max(120).optional(),
  modelId: AiModelIdSchema.default("claude-sonnet"),
  reviewMode: AiReviewModeSchema.default("inspect"),
});
export type CreateAiChatInput = z.infer<typeof CreateAiChatInputSchema>;

export const UpdateAiChatInputSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  projectId: z.string().min(1).max(120).nullable().optional(),
  modelId: AiModelIdSchema.optional(),
  reviewMode: AiReviewModeSchema.optional(),
  status: AiChatStatusSchema.optional(),
});
export type UpdateAiChatInput = z.infer<typeof UpdateAiChatInputSchema>;

export const SendAiMessageInputSchema = z.object({
  content: z.string().trim().min(1).max(8_000),
  modelId: AiModelIdSchema.optional(),
  reviewMode: AiReviewModeSchema.optional(),
  projectId: z.string().min(1).max(120).nullable().optional(),
});
export type SendAiMessageInput = z.infer<typeof SendAiMessageInputSchema>;

export const ApproveAiPlanInputSchema = z.object({
  messageId: z.string().min(1).max(120),
  decision: z.enum(["approve", "reject"]).default("approve"),
});
export type ApproveAiPlanInput = z.infer<typeof ApproveAiPlanInputSchema>;
