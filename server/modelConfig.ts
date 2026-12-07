/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { isAnthropicFeatureEnabled, isGeminiFeatureEnabled } from "./providerConfig.js";
import {
  ACTIVE_GEMINI_MODELS,
  CLAUDE_MODEL_CATALOG,
  getRegisteredModels,
  VALID_ENGINE_IDS,
  validateSelectedEngineId,
  type EngineResolution,
} from "./modelRegistry.js";
import type {
  AIProviderName,
  ModelCapabilities,
  ModelRegistryEntry,
  ValidEngineId,
} from "./providers/types.js";

export type { AIProviderName, ValidEngineId, ModelCapabilities, ModelRegistryEntry, EngineResolution };
export { VALID_ENGINE_IDS, validateSelectedEngineId };

/**
 * Backward-compatible wrapper around the centralized multi-provider registry.
 */
export const AI_PROVIDER_CONFIG = {
  activePrimaryProvider: "gemini" as const,
  get providers() {
    return {
      gemini: {
        enabled: isGeminiFeatureEnabled(),
        liveVerified: true,
      },
      anthropic: {
        enabled: isAnthropicFeatureEnabled(),
        liveVerified: false,
      },
    };
  },
  activeGemini: ACTIVE_GEMINI_MODELS,
  futureAnthropic: {
    primaryChat: CLAUDE_MODEL_CATALOG.primaryChat,
    deepReasoning: CLAUDE_MODEL_CATALOG.deepReasoning,
    fallbackChat: [CLAUDE_MODEL_CATALOG.fastTitle] as string[],
    titleModels: [CLAUDE_MODEL_CATALOG.fastTitle, CLAUDE_MODEL_CATALOG.fallbackTitle],
  },
  get models() {
    return getRegisteredModels();
  },
};
