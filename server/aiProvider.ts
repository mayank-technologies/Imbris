/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  orchestrateArenaCouncil,
  orchestrateGenerate,
  orchestrateStream,
  OrchestrationError,
} from "./aiOrchestrator.js";
import { parseProviderPreference, resolveProviderKeys } from "./providerConfig.js";
import { getProviderStatusSnapshot } from "./providerRegistry.js";
import { isSearchGroundingAvailable } from "./providers/gemini/geminiProvider.js";
import { extractJsonFromText, sanitizeProviderErrorMessage } from "./providers/shared.js";
import type {
  AIProviderName,
  AIProviderPreference,
  ArenaModelResponse,
  ArenaResult,
  GroundingSource,
  UnifiedContent,
  UnifiedGenerateParams,
  UnifiedGenerateResult,
  UnifiedPart,
  UnifiedUsageMetrics,
} from "./providers/types.js";

export type {
  AIProviderName,
  AIProviderPreference,
  ArenaModelResponse,
  ArenaResult,
  GroundingSource,
  UnifiedPart,
  UnifiedContent,
  UnifiedUsageMetrics,
  UnifiedGenerateParams,
  UnifiedGenerateResult,
};

export {
  resolveProviderKeys,
  isSearchGroundingAvailable,
  extractJsonFromText,
  sanitizeProviderErrorMessage,
};

export const DualProviderError = OrchestrationError;

export function normalizeProviderPreference(val: unknown): AIProviderPreference {
  return parseProviderPreference(val).preference;
}

export function getProviderAvailability() {
  return getProviderStatusSnapshot();
}

export async function generateUnifiedContent(
  params: UnifiedGenerateParams
): Promise<UnifiedGenerateResult> {
  return orchestrateGenerate(params);
}

export async function generateUnifiedStream(
  params: UnifiedGenerateParams,
  onDelta: (chunkText: string) => void,
  onMeta?: (meta: { provider: AIProviderName; model: string; routingReason: string }) => void
): Promise<UnifiedGenerateResult> {
  return orchestrateStream(params, {
    onMeta,
    onDelta,
  });
}

export async function generateArenaConsensus(
  params: UnifiedGenerateParams
): Promise<{
  arenaResult: ArenaResult;
  primaryResult: UnifiedGenerateResult;
}> {
  return orchestrateArenaCouncil(params);
}

