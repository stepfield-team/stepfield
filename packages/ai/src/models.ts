import {
  AI_MODEL_CATALOG,
  GEMINI_PLAN_MODELS,
  type AiModelId,
  type AiModelSpec,
  type AiModelTier,
  type AiPlanTier,
  type AiProviderId,
} from "@stepfield/contracts/ai";

export interface AiProviderConfig {
  geminiApiKey?: string;
  geminiModelFast?: string;
  geminiModelStandard?: string;
  geminiModelDeep?: string;
  geminiModelStarterFast?: string;
  geminiModelStarterStandard?: string;
  geminiModelStarterDeep?: string;
  geminiModelProFast?: string;
  geminiModelProStandard?: string;
  geminiModelProDeep?: string;
  geminiModelTeamFast?: string;
  geminiModelTeamStandard?: string;
  geminiModelTeamDeep?: string;
  globalDailyRequestCap?: number;
  globalDailyTokenCap?: number;
}

export function getConfiguredProviders(config: AiProviderConfig): AiProviderId[] {
  const out: AiProviderId[] = [];
  if (config.geminiApiKey?.trim()) out.push("google");
  return out;
}

export function isModelAllowedForPlan(
  modelId: AiModelId,
  allowedTiers: readonly AiModelTier[],
): boolean {
  const spec = AI_MODEL_CATALOG[modelId];
  return allowedTiers.includes(spec.tier);
}

export function hasProviderKey(
  provider: AiProviderId,
  config: AiProviderConfig,
): boolean {
  return provider === "google" && Boolean(config.geminiApiKey?.trim());
}

function getPlanOverride(
  plan: AiPlanTier,
  tier: AiModelTier,
  config: AiProviderConfig,
): string | undefined {
  if (plan === "starter") {
    if (tier === "fast") return config.geminiModelStarterFast;
    if (tier === "standard") return config.geminiModelStarterStandard;
    return config.geminiModelStarterDeep;
  }
  if (plan === "pro") {
    if (tier === "fast") return config.geminiModelProFast;
    if (tier === "standard") return config.geminiModelProStandard;
    return config.geminiModelProDeep;
  }
  if (tier === "fast") return config.geminiModelTeamFast;
  if (tier === "standard") return config.geminiModelTeamStandard;
  return config.geminiModelTeamDeep;
}

export function resolveGeminiModelSlug(
  tier: AiModelTier,
  config: AiProviderConfig,
  plan: AiPlanTier = "starter",
): string {
  const planSpecific = getPlanOverride(plan, tier, config)?.trim();
  if (planSpecific) return planSpecific;

  if (tier === "fast" && config.geminiModelFast?.trim()) {
    return config.geminiModelFast.trim();
  }
  if (tier === "standard" && config.geminiModelStandard?.trim()) {
    return config.geminiModelStandard.trim();
  }
  if (tier === "deep" && config.geminiModelDeep?.trim()) {
    return config.geminiModelDeep.trim();
  }

  return GEMINI_PLAN_MODELS[plan][tier].model;
}

/**
 * Resolves the active Gemini model spec for execution:
 * - Enforces plan tier eligibility.
 * - Routes `(plan, tier)` to its dedicated current Gemini model with native
 *   `thinkingLevel`, `maxOutputTokens`, `timeoutMs`, and same-tier fallback.
 * - Returns `executable: null` only when `GEMINI_API_KEY` is unconfigured.
 */
export function resolveExecutableModel(
  requestedModelId: AiModelId,
  allowedTiers: readonly AiModelTier[],
  config: AiProviderConfig,
  plan: AiPlanTier = "starter",
): {
  requested: AiModelSpec;
  executable: AiModelSpec | null;
  fallbackModel?: string;
} {
  const requested = AI_MODEL_CATALOG[requestedModelId];
  if (!allowedTiers.includes(requested.tier)) {
    throw new Error(`${requested.label} mode requires a Pro or Team plan.`);
  }

  const planSlot = GEMINI_PLAN_MODELS[plan][requested.tier];
  const resolvedSpec: AiModelSpec = {
    ...requested,
    provider: "google",
    upstreamModel: resolveGeminiModelSlug(requested.tier, config, plan),
    thinkingLevel: planSlot.thinkingLevel,
    maxOutputTokens: planSlot.maxOutputTokens,
    timeoutMs: planSlot.timeoutMs,
  };

  if (!config.geminiApiKey?.trim()) {
    return { requested: resolvedSpec, executable: null };
  }

  const fallbackModel =
    planSlot.fallbackModel !== resolvedSpec.upstreamModel
      ? planSlot.fallbackModel
      : undefined;

  return {
    requested: resolvedSpec,
    executable: resolvedSpec,
    fallbackModel,
  };
}
