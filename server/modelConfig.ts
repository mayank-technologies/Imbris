/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type AIProviderName = "gemini" | "anthropic";
export type ValidEngineId = "core" | "reasoning" | "vision" | "language" | "learning";

export interface ModelCapabilities {
  text: boolean;
  imageInput: boolean;
  pdfInput: boolean;
  thinking: boolean;
  structuredOutput: boolean;
  toolCalling: boolean;
  searchGrounding: boolean;
  streaming: boolean;
}

export interface ModelRegistryEntry {
  id: string;
  provider: AIProviderName;
  enabled: boolean;
  verified: boolean;
  role: string;
  capabilities: ModelCapabilities;
  notes?: string;
}

/**
 * Centralized AI Provider & Model Registry.
 *
 * CURRENT ACTIVE MODE: Gemini-First (Anthropic disabled until billing & live verification are complete).
 * Do not enable Anthropic here until live credentials, model IDs, thinking, and streaming are verified.
 */
export const AI_PROVIDER_CONFIG = {
  activePrimaryProvider: "gemini" as const,
  providers: {
    gemini: {
      enabled: true,
      liveVerified: true,
    },
    anthropic: {
      // Disabled per active project decision (billing not activated).
      // Prepared for future Claude-first activation once live API checks pass.
      enabled: false,
      liveVerified: false,
    },
  },
  activeGemini: {
    primaryChat: "gemini-4-hydrogen",
    fallbackChat: "gemini-3.1-flash-lite",
    research: "gemini-4-hydrogen",
    titlePrimary: "gemini-3.1-flash-lite",
    titleFallback: "gemini-4-hydrogen",
  },
  futureAnthropic: {
    // Unverified against live account while billing is inactive; never invoked while providers.anthropic.enabled === false
    primaryChat: "claude-sonnet-5-5",
    fallbackChat: [] as string[],
    titleModels: ["claude-haiku-5-5", "claude-haiku-4-5"],
  },
  models: {
    "gemini-4-hydrogen": {
      id: "gemini-4-hydrogen",
      provider: "gemini",
      enabled: true,
      verified: true,
      role: "Primary chat, reasoning, study, writing, multimodal, and research",
      capabilities: {
        text: true,
        imageInput: true,
        pdfInput: true,
        thinking: true, // ThinkingLevel.LOW | MEDIUM | HIGH (not MINIMAL)
        structuredOutput: true,
        toolCalling: true,
        searchGrounding: true, // Note: subject to account/free-tier search quota (HTTP 429 handled gracefully)
        streaming: true,
      },
    },
    "gemini-3.1-flash-lite": {
      id: "gemini-3.1-flash-lite",
      provider: "gemini",
      enabled: true,
      verified: true,
      role: "Primary title generation and fast chat fallback",
      capabilities: {
        text: true,
        imageInput: true,
        pdfInput: true,
        thinking: true, // Supports ThinkingLevel.MINIMAL | LOW | MEDIUM | HIGH
        structuredOutput: true,
        toolCalling: true,
        searchGrounding: true, // Subject to account quota
        streaming: true,
      },
    },
    "claude-sonnet-5-5": {
      id: "claude-sonnet-5-5",
      provider: "anthropic",
      enabled: false,
      verified: false,
      role: "Future Claude-first primary chat/reasoning/study/writing (inactive)",
      capabilities: {
        text: false,
        imageInput: false,
        pdfInput: false,
        thinking: false,
        structuredOutput: false,
        toolCalling: false,
        searchGrounding: false,
        streaming: false,
      },
      notes: "Capabilities marked false until live Anthropic verification succeeds with active billing.",
    },
    "claude-haiku-5-5": {
      id: "claude-haiku-5-5",
      provider: "anthropic",
      enabled: false,
      verified: false,
      role: "Future Claude-first primary title generation (inactive)",
      capabilities: {
        text: false,
        imageInput: false,
        pdfInput: false,
        thinking: false,
        structuredOutput: false,
        toolCalling: false,
        searchGrounding: false,
        streaming: false,
      },
    },
    "claude-haiku-4-5": {
      id: "claude-haiku-4-5",
      provider: "anthropic",
      enabled: false,
      verified: false,
      role: "Future Claude title backup (inactive)",
      capabilities: {
        text: false,
        imageInput: false,
        pdfInput: false,
        thinking: false,
        structuredOutput: false,
        toolCalling: false,
        searchGrounding: false,
        streaming: false,
      },
    },
  } satisfies Record<string, ModelRegistryEntry>,
} as const;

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

/**
 * Strictly validates client-submitted selectedEngineId against the server allowlist.
 * Never allows arbitrary model IDs or unknown strings from the frontend.
 */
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
