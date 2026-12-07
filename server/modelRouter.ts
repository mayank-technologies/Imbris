/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  computeRequiredCapabilities,
  findUnsupportedCapabilities,
  supportsRequiredCapabilities,
} from "./modelCapabilities.js";
import {
  ACTIVE_GEMINI_MODELS,
  CLAUDE_MODEL_CATALOG,
  getModelEntry,
  validateRequestedModelId,
} from "./modelRegistry.js";
import {
  isAnthropicFeatureEnabled,
  isCrossProviderFallbackAllowed,
  parseProviderPreference,
} from "./providerConfig.js";
import { providerRegistry } from "./providerRegistry.js";
import type {
  AIProviderName,
  AIProviderPreference,
  ModelRegistryEntry,
  RequiredCapabilities,
  UnifiedGenerateParams,
} from "./providers/types.js";

export interface RouteCandidate {
  provider: AIProviderName;
  model: string;
  tier: "primary" | "fallback";
}

export interface RoutingDecision {
  ok: boolean;
  statusCode?: number;
  error?: string;
  errorCategory?: "validation" | "provider_disabled" | "capability_mismatch";
  requestedProvider: AIProviderPreference;
  primary: RouteCandidate | null;
  fallbacks: RouteCandidate[];
  skippedCooledPrimary?: { provider: AIProviderName; model: string; reason: string };
  requiredCapabilities: RequiredCapabilities;
  reason: string;
}

function classifyComplexity(params: UnifiedGenerateParams): "simple" | "standard" | "complex" {
  const mode = (params.mode || "general").toLowerCase();
  const engine = (params.engineId || "core").toLowerCase();

  if (params.taskType === "title") {
    return "simple";
  }
  if (
    mode === "research" ||
    mode === "factcheck" ||
    engine === "reasoning" ||
    params.thinkingDepth === "high"
  ) {
    return "complex";
  }

  const lastMsg = params.contents[params.contents.length - 1];
  const promptText =
    lastMsg?.parts?.map((p) => p.text || "").join(" ").trim() || "";
  const hasAttachments = params.contents.some((c) =>
    c.parts?.some((p) => Boolean(p.inlineData))
  );

  if (
    !hasAttachments &&
    mode === "general" &&
    promptText.length > 0 &&
    promptText.length <= 90 &&
    !params.useSearch &&
    !params.hasUrls
  ) {
    return "simple";
  }

  return "standard";
}

function chooseModelForProvider(
  provider: AIProviderName,
  params: UnifiedGenerateParams,
  required: RequiredCapabilities
): { primary: string; secondary: string | null } {
  const complexity = classifyComplexity(params);

  if (provider === "gemini") {
    if (params.preferredGeminiModel && getModelEntry(params.preferredGeminiModel)) {
      const primary = params.preferredGeminiModel;
      const secondary =
        primary === ACTIVE_GEMINI_MODELS.titlePrimary
          ? ACTIVE_GEMINI_MODELS.titleFallback
          : ACTIVE_GEMINI_MODELS.fallbackChat;
      return { primary, secondary };
    }

    if (params.taskType === "title") {
      return {
        primary: ACTIVE_GEMINI_MODELS.titlePrimary,
        secondary: ACTIVE_GEMINI_MODELS.titleFallback,
      };
    }

    if (params.mode === "research") {
      return {
        primary: ACTIVE_GEMINI_MODELS.research,
        secondary: ACTIVE_GEMINI_MODELS.fallbackChat,
      };
    }

    if (
      complexity === "simple" &&
      supportsRequiredCapabilities(getModelEntry(ACTIVE_GEMINI_MODELS.fallbackChat)!, required)
    ) {
      return {
        primary: ACTIVE_GEMINI_MODELS.fallbackChat,
        secondary: ACTIVE_GEMINI_MODELS.primaryChat,
      };
    }

    return {
      primary: ACTIVE_GEMINI_MODELS.primaryChat,
      secondary: ACTIVE_GEMINI_MODELS.fallbackChat,
    };
  }

  // Anthropic Claude model selection (only reachable when ANTHROPIC_ENABLED === true)
  if (params.taskType === "title") {
    return {
      primary: CLAUDE_MODEL_CATALOG.fastTitle,
      secondary: CLAUDE_MODEL_CATALOG.fallbackTitle,
    };
  }

  if (complexity === "complex" && (params.engineId === "reasoning" || params.thinkingDepth === "high")) {
    return {
      primary: CLAUDE_MODEL_CATALOG.deepReasoning,
      secondary: CLAUDE_MODEL_CATALOG.primaryChat,
    };
  }

  if (complexity === "simple") {
    return {
      primary: CLAUDE_MODEL_CATALOG.fastTitle,
      secondary: CLAUDE_MODEL_CATALOG.primaryChat,
    };
  }

  return {
    primary: CLAUDE_MODEL_CATALOG.primaryChat,
    secondary: CLAUDE_MODEL_CATALOG.fastTitle,
  };
}

function buildCapabilityFilteredCandidates(
  candidates: RouteCandidate[],
  required: RequiredCapabilities
): RouteCandidate[] {
  const valid: RouteCandidate[] = [];
  const seen = new Set<string>();

  for (const c of candidates) {
    const key = `${c.provider}:${c.model}`;
    if (seen.has(key)) continue;
    const entry = getModelEntry(c.model);
    if (!entry || !entry.enabled) continue;
    if (!providerRegistry.isProviderUsable(c.provider)) continue;
    if (!supportsRequiredCapabilities(entry, required)) continue;
    seen.add(key);
    valid.push(c);
  }

  return valid;
}

/**
 * Intelligent centralized model router.
 * Validates requested provider & model IDs, enforces disabled-provider safety,
 * checks required model capabilities, and produces bounded fallback candidates.
 */
export function decideModelRoute(params: UnifiedGenerateParams): RoutingDecision {
  const required = computeRequiredCapabilities(params);
  const providerCheck = parseProviderPreference(params.requestedProvider);
  if (!providerCheck.valid) {
    return {
      ok: false,
      statusCode: 400,
      error: providerCheck.error || "Invalid provider preference.",
      errorCategory: "validation",
      requestedProvider: "auto",
      primary: null,
      fallbacks: [],
      requiredCapabilities: required,
      reason: "invalid_provider_id",
    };
  }

  const pref = providerCheck.preference;
  const modelCheck = validateRequestedModelId(params.requestedModel, pref);
  if (!modelCheck.valid) {
    return {
      ok: false,
      statusCode: 400,
      error: modelCheck.error || "Invalid model ID.",
      errorCategory: "validation",
      requestedProvider: pref,
      primary: null,
      fallbacks: [],
      requiredCapabilities: required,
      reason: "invalid_model_id",
    };
  }

  const effectiveProvider: AIProviderPreference = modelCheck.model
    ? modelCheck.model.provider
    : pref;

  // Reject explicit disabled provider immediately (never silently route around disabled Claude)
  if (effectiveProvider === "anthropic" && !isAnthropicFeatureEnabled()) {
    return {
      ok: false,
      statusCode: 400,
      error:
        "Anthropic Claude is currently disabled on this server. Select Smart Router or Gemini instead.",
      errorCategory: "provider_disabled",
      requestedProvider: pref,
      primary: null,
      fallbacks: [],
      requiredCapabilities: required,
      reason: "anthropic_disabled",
    };
  }

  if (effectiveProvider !== "auto" && !providerRegistry.isProviderUsable(effectiveProvider)) {
    const status = providerRegistry.getProviderStatus(effectiveProvider);
    const statusMsg =
      status.status === "not_configured"
        ? `${effectiveProvider} API key is not configured on this server.`
        : status.status === "config_invalid"
          ? `${effectiveProvider} configuration is invalid.`
          : `${effectiveProvider} is temporarily unavailable.`;
    return {
      ok: false,
      statusCode: status.status === "temporarily_unavailable" ? 503 : 400,
      error: statusMsg,
      errorCategory: status.status === "disabled" ? "provider_disabled" : "validation",
      requestedProvider: pref,
      primary: null,
      fallbacks: [],
      requiredCapabilities: required,
      reason: `provider_${status.status}`,
    };
  }

  // Handle explicit model override capability check
  if (modelCheck.isOverride && modelCheck.model) {
    const entry: ModelRegistryEntry = modelCheck.model;
    const unsupported = findUnsupportedCapabilities(entry, required);
    if (unsupported.length > 0) {
      return {
        ok: false,
        statusCode: 400,
        error: `Model "${entry.id}" does not support required capabilities for this request (${unsupported.join(", ")}).`,
        errorCategory: "capability_mismatch",
        requestedProvider: pref,
        primary: null,
        fallbacks: [],
        requiredCapabilities: required,
        reason: "explicit_model_capability_mismatch",
      };
    }

    const allowCrossFallback =
      params.allowFallback === true || (pref === "auto" && isCrossProviderFallbackAllowed());
    const order = chooseModelForProvider(entry.provider, params, required);
    const sameProviderSecondary: RouteCandidate[] =
      order.secondary && order.secondary !== entry.id
        ? [{ provider: entry.provider, model: order.secondary, tier: "fallback" }]
        : [];
    const crossProviderFallback: RouteCandidate[] =
      allowCrossFallback && entry.provider === "anthropic" && providerRegistry.isProviderUsable("gemini")
        ? [
            {
              provider: "gemini",
              model: ACTIVE_GEMINI_MODELS.primaryChat,
              tier: "fallback",
            },
          ]
        : [];

    const validFallbacks = buildCapabilityFilteredCandidates(
      [...sameProviderSecondary, ...crossProviderFallback],
      required
    );

    return {
      ok: true,
      requestedProvider: pref,
      primary: { provider: entry.provider, model: entry.id, tier: "primary" },
      fallbacks: params.allowFallback === false ? [] : validFallbacks,
      requiredCapabilities: required,
      reason: `explicit_model:${entry.id}`,
    };
  }

  // Determine target provider order
  let primaryProvider: AIProviderName = "gemini";
  let reason = "smart_router_gemini_primary";

  if (pref === "gemini") {
    primaryProvider = "gemini";
    reason = "explicit_provider_gemini";
  } else if (pref === "anthropic") {
    primaryProvider = "anthropic";
    reason = "explicit_provider_anthropic";
  } else {
    // Smart Router ("auto")
    const anthropicUsable =
      isAnthropicFeatureEnabled() && providerRegistry.isProviderUsable("anthropic");
    const geminiUsable = providerRegistry.isProviderUsable("gemini");
    const complexity = classifyComplexity(params);

    if (params.mode === "research" || params.useSearch) {
      // Deep Research & Google Search Grounding require Gemini's verified search pipeline
      primaryProvider = geminiUsable ? "gemini" : "gemini";
      reason = "smart_router_research_gemini_grounding";
    } else if (!geminiUsable && anthropicUsable) {
      primaryProvider = "anthropic";
      reason = "smart_router_gemini_unavailable_anthropic";
    } else if (
      anthropicUsable &&
      providerRegistry.getProviderStatus("anthropic").status === "available" &&
      (complexity === "complex" || params.mode === "writing")
    ) {
      primaryProvider = "anthropic";
      reason = "smart_router_claude_reasoning_writing";
    } else {
      primaryProvider = "gemini";
      reason = "smart_router_gemini_primary";
    }
  }

  const primaryOrder = chooseModelForProvider(primaryProvider, params, required);
  const rawCandidates: RouteCandidate[] = [
    { provider: primaryProvider, model: primaryOrder.primary, tier: "primary" },
  ];

  const allowFallbackForRequest =
    params.allowFallback !== false && (pref === "auto" || params.allowFallback === true || primaryProvider === "gemini");

  if (allowFallbackForRequest && primaryOrder.secondary) {
    rawCandidates.push({
      provider: primaryProvider,
      model: primaryOrder.secondary,
      tier: "fallback",
    });
  }

  // Controlled cross-provider fallback only if target provider is explicitly enabled & fallback allowed
  const crossAllowed =
    params.allowFallback === true || (pref === "auto" && isCrossProviderFallbackAllowed());

  if (crossAllowed) {
    const otherProvider: AIProviderName = primaryProvider === "gemini" ? "anthropic" : "gemini";
    if (providerRegistry.isProviderUsable(otherProvider)) {
      const otherOrder = chooseModelForProvider(otherProvider, params, required);
      rawCandidates.push({
        provider: otherProvider,
        model: otherOrder.primary,
        tier: "fallback",
      });
    }
  }

  const filtered = buildCapabilityFilteredCandidates(rawCandidates, required);
  if (filtered.length === 0) {
    return {
      ok: false,
      statusCode: 400,
      error:
        "No enabled AI model satisfies all required capabilities for this request.",
      errorCategory: "capability_mismatch",
      requestedProvider: pref,
      primary: null,
      fallbacks: [],
      requiredCapabilities: required,
      reason: "no_capable_enabled_model",
    };
  }

  if (filtered.length > 1 && providerRegistry.isModelInCooldown(filtered[0].model)) {
    const healthyIdx = filtered.findIndex(
      (candidate, idx) => idx > 0 && !providerRegistry.isModelInCooldown(candidate.model)
    );
    if (healthyIdx > 0) {
      const cooled = filtered[0];
      const cooldownCategory =
        providerRegistry.getModelCooldownCategory(cooled.model) || "quota_or_rate_limit";
      const promoted: RouteCandidate = {
        ...filtered[healthyIdx],
        tier: "primary",
      };
      const remainingFallbacks = filtered.filter(
        (_c, idx) => idx !== 0 && idx !== healthyIdx
      );
      return {
        ok: true,
        requestedProvider: pref,
        primary: promoted,
        fallbacks: remainingFallbacks,
        skippedCooledPrimary: {
          provider: cooled.provider,
          model: cooled.model,
          reason: cooldownCategory,
        },
        requiredCapabilities: required,
        reason: `${reason}_cooldown_skip`,
      };
    }
  }

  const [primary, ...fallbacks] = filtered;
  return {
    ok: true,
    requestedProvider: pref,
    primary,
    fallbacks,
    requiredCapabilities: required,
    reason,
  };
}
