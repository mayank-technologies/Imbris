/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  isAnthropicFeatureEnabled,
  isGeminiFeatureEnabled,
  isGeminiPaidModelsEnabled,
  isGroqFeatureEnabled,
  isOpenRouterFeatureEnabled,
} from "./providerConfig.js";
import type { AIProviderName, ModelRegistryEntry, ValidEngineId } from "./providers/types.js";

export const ACTIVE_GEMINI_MODELS = {
  primaryChat: "gemini-3.1-flash-lite",
  fallbackChat: "gemini-3.5-flash-lite",
  fastChat: "gemini-3.1-flash-lite",
  research: "gemini-3.1-flash-lite",
  titlePrimary: "gemini-3.1-flash-lite",
  titleFallback: "gemini-3.5-flash-lite",
  paidFrontier: "gemini-4-neon",
} as const;

export const FREE_BACKUP_MODELS = {
  groqChat: "llama-3.3-70b-versatile",
  groqFast: "llama-3.1-8b-instant",
  openrouterFree: "openrouter/free",
} as const;

/**
 * Official Anthropic Claude API model identifiers verified against official docs & @anthropic-ai/sdk@1.16.0.
 * Inactive unless ANTHROPIC_ENABLED=true and billing/credentials are verified.
 */
export const CLAUDE_MODEL_CATALOG = {
  primaryChat: "claude-sonnet-5-5",
  deepReasoning: "claude-opus-5-5",
  fastTitle: "claude-haiku-5-5",
  fallbackTitle: "claude-haiku-4-5",
} as const;

const BASE_MODEL_REGISTRY: Record<string, Omit<ModelRegistryEntry, "enabled">> = {
  "gemini-4-hydrogen": {
    id: "gemini-4-hydrogen",
    provider: "gemini",
    displayName: "Gemini 4 Hydrogen",
    verified: true,
    contextWindow: 1_000_000,
    maxOutputTokens: 65_536,
    role: "Primary chat, reasoning, study, writing, coding, multimodal, and grounded research",
    tiers: ["balanced", "deep"],
    capabilities: {
      text: true,
      imageInput: true,
      pdfInput: true,
      thinking: true,
      adaptiveThinking: false,
      structuredOutput: true,
      toolCalling: true,
      searchGrounding: true,
      streaming: true,
    },
  },
  "gemini-4-neon": {
    id: "gemini-4-neon",
    provider: "gemini",
    displayName: "Gemini 4 Neon (Frontier)",
    verified: false,
    contextWindow: 1_000_000,
    maxOutputTokens: 65_536,
    role: "Flagship frontier model for hard coding, complex architecture, math, and deep nuance (requires paid Gemini key)",
    tiers: ["deep"],
    capabilities: {
      text: true,
      imageInput: true,
      pdfInput: true,
      thinking: true,
      adaptiveThinking: false,
      structuredOutput: true,
      toolCalling: true,
      searchGrounding: true,
      streaming: true,
    },
    notes: "Enabled automatically only when GEMINI_ALLOW_PAID_MODELS=true.",
  },
  "gemini-3.5-flash-lite": {
    id: "gemini-3.5-flash-lite",
    provider: "gemini",
    displayName: "Gemini 3.5 Flash Lite",
    verified: true,
    contextWindow: 1_000_000,
    maxOutputTokens: 65_536,
    role: "Resilient backup model for chat, reasoning, study, writing, coding, multimodal, and research",
    tiers: ["fast", "balanced", "deep"],
    capabilities: {
      text: true,
      imageInput: true,
      pdfInput: true,
      thinking: true,
      adaptiveThinking: false,
      structuredOutput: true,
      toolCalling: true,
      searchGrounding: true,
      streaming: true,
    },
  },
  "gemini-3.1-flash-lite": {
    id: "gemini-3.1-flash-lite",
    provider: "gemini",
    displayName: "Gemini 3.1 Flash Lite",
    verified: true,
    contextWindow: 1_000_000,
    maxOutputTokens: 65_536,
    role: "Primary fast, resilient chat, coding, website building, title generation, and research",
    tiers: ["fast", "balanced", "deep"],
    capabilities: {
      text: true,
      imageInput: true,
      pdfInput: true,
      thinking: true,
      adaptiveThinking: false,
      structuredOutput: true,
      toolCalling: true,
      searchGrounding: true,
      streaming: true,
    },
  },
  "claude-sonnet-5-5": {
    id: "claude-sonnet-5-5",
    provider: "anthropic",
    displayName: "Claude Sonnet 5.5",
    verified: false, // Becomes verified dynamically at runtime only after live health/request confirmation
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    role: "Primary Claude general chat, coding, writing, study, and multimodal analysis",
    tiers: ["balanced", "deep"],
    capabilities: {
      text: true,
      imageInput: true,
      pdfInput: true,
      thinking: true,
      adaptiveThinking: true,
      structuredOutput: true,
      toolCalling: true,
      searchGrounding: false, // Imbris Deep Research stays on verified Gemini Google Search grounding
      streaming: true,
    },
    notes: "Official Anthropic Messages API model (1M context, 128K output, adaptive thinking). Disabled unless ANTHROPIC_ENABLED=true.",
  },
  "claude-opus-5-5": {
    id: "claude-opus-5-5",
    provider: "anthropic",
    displayName: "Claude Opus 5.5",
    verified: false,
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    role: "Flagship Claude model for deep reasoning, complex architecture, and agentic coding",
    tiers: ["deep"],
    capabilities: {
      text: true,
      imageInput: true,
      pdfInput: true,
      thinking: true,
      adaptiveThinking: true,
      structuredOutput: true,
      toolCalling: true,
      searchGrounding: false,
      streaming: true,
    },
    notes: "Official Anthropic Messages API flagship model. Disabled unless ANTHROPIC_ENABLED=true.",
  },
  "claude-haiku-5-5": {
    id: "claude-haiku-5-5",
    provider: "anthropic",
    displayName: "Claude Haiku 5.5",
    verified: false,
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    role: "Fast Claude model for titles, concise replies, and classification",
    tiers: ["fast"],
    capabilities: {
      text: true,
      imageInput: true,
      pdfInput: true,
      thinking: true,
      adaptiveThinking: true,
      structuredOutput: true,
      toolCalling: true,
      searchGrounding: false,
      streaming: true,
    },
    notes: "Official Anthropic Messages API low-latency model. Disabled unless ANTHROPIC_ENABLED=true.",
  },
  "claude-haiku-4-5": {
    id: "claude-haiku-4-5",
    provider: "anthropic",
    displayName: "Claude Haiku 4.5",
    verified: false,
    contextWindow: 200_000,
    maxOutputTokens: 64_000,
    role: "Secondary Claude title/fast backup model",
    tiers: ["fast"],
    capabilities: {
      text: true,
      imageInput: true,
      pdfInput: true,
      thinking: false,
      adaptiveThinking: false,
      structuredOutput: true,
      toolCalling: true,
      searchGrounding: false,
      streaming: true,
    },
  },
  "llama-3.3-70b-versatile": {
    id: "llama-3.3-70b-versatile",
    provider: "groq",
    displayName: "Llama 3.3 70B (Groq Free)",
    verified: true,
    contextWindow: 131_072,
    maxOutputTokens: 32_768,
    role: "Free ultra-fast Groq text, reasoning, coding, and JSON fallback",
    tiers: ["balanced", "deep"],
    capabilities: {
      text: true,
      imageInput: false,
      pdfInput: false,
      thinking: false,
      adaptiveThinking: false,
      structuredOutput: true,
      toolCalling: true,
      searchGrounding: false,
      streaming: true,
    },
    notes: "Free auto-fallback model on Groq when Google Gemini is busy or unavailable.",
  },
  "llama-3.1-8b-instant": {
    id: "llama-3.1-8b-instant",
    provider: "groq",
    displayName: "Llama 3.1 8B Instant (Groq Free)",
    verified: true,
    contextWindow: 131_072,
    maxOutputTokens: 8_192,
    role: "Ultra-low latency Groq fallback for chat titles and concise replies",
    tiers: ["fast"],
    capabilities: {
      text: true,
      imageInput: false,
      pdfInput: false,
      thinking: false,
      adaptiveThinking: false,
      structuredOutput: true,
      toolCalling: true,
      searchGrounding: false,
      streaming: true,
    },
    notes: "Free fast fallback model on Groq.",
  },
  "openrouter/free": {
    id: "openrouter/free",
    provider: "openrouter",
    displayName: "OpenRouter Free Auto-Router",
    verified: true,
    contextWindow: 128_000,
    maxOutputTokens: 8_192,
    role: "Free zero-cost OpenRouter meta-router backup for text, JSON, and image queries",
    tiers: ["fast", "balanced", "deep"],
    capabilities: {
      text: true,
      imageInput: true,
      pdfInput: false,
      thinking: false,
      adaptiveThinking: false,
      structuredOutput: true,
      toolCalling: false,
      searchGrounding: false,
      streaming: true,
    },
    notes: "Automatically routes to an available zero-cost free OpenRouter model as secondary backup.",
  },
};

const runtimeVerifiedModels = new Set<string>([
  "gemini-3.5-flash-lite",
  "gemini-4-hydrogen",
  "gemini-3.1-flash-lite",
  "llama-3.3-70b-versatile",
  "llama-3.1-8b-instant",
  "openrouter/free",
]);

export function markModelVerified(modelId: string, verified: boolean): void {
  if (verified) {
    runtimeVerifiedModels.add(modelId);
  } else if (BASE_MODEL_REGISTRY[modelId]?.provider === "anthropic") {
    runtimeVerifiedModels.delete(modelId);
  }
}

export function isProviderEnabledInRegistry(provider: AIProviderName): boolean {
  if (provider === "gemini") return isGeminiFeatureEnabled();
  if (provider === "anthropic") return isAnthropicFeatureEnabled();
  if (provider === "groq") return isGroqFeatureEnabled();
  if (provider === "openrouter") return isOpenRouterFeatureEnabled();
  return false;
}

export function getRegisteredModels(): Record<string, ModelRegistryEntry> {
  const out: Record<string, ModelRegistryEntry> = {};
  for (const [id, entry] of Object.entries(BASE_MODEL_REGISTRY)) {
    const enabled =
      id === "gemini-4-neon"
        ? isGeminiFeatureEnabled() && isGeminiPaidModelsEnabled()
        : isProviderEnabledInRegistry(entry.provider);
    out[id] = {
      ...entry,
      enabled,
      verified: entry.verified || runtimeVerifiedModels.has(id),
    };
  }
  return out;
}

export function getModelEntry(modelId: string): ModelRegistryEntry | null {
  const base = BASE_MODEL_REGISTRY[modelId];
  if (!base) return null;
  const enabled =
    modelId === "gemini-4-neon"
      ? isGeminiFeatureEnabled() && isGeminiPaidModelsEnabled()
      : isProviderEnabledInRegistry(base.provider);
  return {
    ...base,
    enabled,
    verified: base.verified || runtimeVerifiedModels.has(modelId),
  };
}

export function getModelsForProvider(provider: AIProviderName): ModelRegistryEntry[] {
  return Object.values(getRegisteredModels()).filter((m) => m.provider === provider);
}

export function validateRequestedModelId(
  rawModel: unknown,
  providerPreference?: AIProviderName | "auto"
): {
  valid: boolean;
  isOverride: boolean;
  model?: ModelRegistryEntry;
  error?: string;
} {
  if (rawModel === undefined || rawModel === null || rawModel === "") {
    return { valid: true, isOverride: false };
  }
  if (typeof rawModel !== "string") {
    return { valid: false, isOverride: false, error: "Invalid model parameter type." };
  }
  const normalized = rawModel.trim();
  const entry = getModelEntry(normalized);
  if (!entry) {
    return {
      valid: false,
      isOverride: false,
      error: `Unsupported or unrecognized model ID "${normalized.slice(0, 64)}".`,
    };
  }
  if (
    providerPreference &&
    providerPreference !== "auto" &&
    entry.provider !== providerPreference
  ) {
    return {
      valid: false,
      isOverride: false,
      error: `Model "${entry.id}" belongs to provider "${entry.provider}", not "${providerPreference}".`,
    };
  }
  return { valid: true, isOverride: true, model: entry };
}

export const VALID_ENGINE_IDS = new Set<ValidEngineId>([
  "core",
  "reasoning",
  "vision",
  "language",
  "learning",
]);

export interface EngineResolution {
  isValid: boolean;
  isOverride: boolean;
  engineId?: ValidEngineId;
  error?: string;
}

export function validateSelectedEngineId(raw: unknown): EngineResolution {
  if (raw === undefined || raw === null || raw === "" || raw === "auto") {
    return { isValid: true, isOverride: false };
  }
  if (typeof raw !== "string") {
    return {
      isValid: false,
      isOverride: false,
      error: "Invalid engine override type.",
    };
  }
  const normalized = raw.trim().toLowerCase() as ValidEngineId;
  if (!VALID_ENGINE_IDS.has(normalized)) {
    return {
      isValid: false,
      isOverride: false,
      error: `Unsupported engine selection "${raw.slice(0, 32)}". Allowed values: core, reasoning, vision, language, learning, or auto.`,
    };
  }
  return {
    isValid: true,
    isOverride: true,
    engineId: normalized,
  };
}
