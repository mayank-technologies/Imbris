/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { decideModelRoute, RouteCandidate } from "./modelRouter.js";
import { providerRegistry } from "./providerRegistry.js";
import {
  classifyErrorCategory,
  computeBackoffDelayMs,
  isAbortError,
  isAuthError,
  isBillingError,
  isPermanentBadRequestError,
  isTransientNetworkOrServerError,
  ProviderAdapterError,
  sanitizeProviderErrorMessage,
  sleep,
} from "./providers/shared.js";
import type {
  AIErrorCategory,
  AIProviderName,
  UnifiedGenerateParams,
  UnifiedGenerateResult,
} from "./providers/types.js";

export class OrchestrationError extends Error {
  statusCode: number;
  errorCategory: AIErrorCategory;
  providerErrors: Partial<Record<AIProviderName, string>>;
  geminiError?: string;
  anthropicError?: string;
  groqError?: string;
  openrouterError?: string;

  constructor(
    message: string,
    options?: {
      statusCode?: number;
      errorCategory?: AIErrorCategory;
      providerErrors?: Partial<Record<AIProviderName, string>>;
    }
  ) {
    super(message);
    this.name = "OrchestrationError";
    this.statusCode = options?.statusCode ?? 500;
    this.errorCategory = options?.errorCategory ?? "provider_error";
    this.providerErrors = options?.providerErrors || {};
    this.geminiError = this.providerErrors.gemini;
    this.anthropicError = this.providerErrors.anthropic;
    this.groqError = this.providerErrors.groq;
    this.openrouterError = this.providerErrors.openrouter;
  }
}

function isNonFallbackError(err: any, signal?: AbortSignal, hasEmittedDelta = false): boolean {
  if (hasEmittedDelta || err?.hasEmittedDelta || err?.__hasEmittedDelta) return true;
  if (isAbortError(err, signal)) return true;
  if (isPermanentBadRequestError(err)) return true;
  if (err instanceof ProviderAdapterError) {
    if (
      err.category === "cancelled" ||
      err.category === "validation" ||
      err.category === "capability_mismatch" ||
      err.category === "provider_disabled"
    ) {
      return true;
    }
  }
  return false;
}

function isSameProviderAuthFailure(
  err: any,
  current: RouteCandidate,
  next: RouteCandidate
): boolean {
  return current.provider === next.provider && (isAuthError(err) || isBillingError(err));
}

function logSafeUsageMetrics(result: UnifiedGenerateResult, params: UnifiedGenerateParams): void {
  providerRegistry.recordUsage({
    provider: result.provider,
    model: result.model,
    mode: params.mode || (params.taskType === "title" ? "title" : "general"),
    engineId: params.engineId || "core",
    inputTokens: result.usage?.inputTokens,
    outputTokens: result.usage?.outputTokens,
    totalTokens: result.usage?.totalTokens,
    durationMs: result.durationMs,
    fallbackUsed: result.fallbackUsed,
    timestamp: new Date().toISOString(),
  });

  console.info(
    `[Imbris Orchestrator] provider=${result.provider} model=${result.model} mode=${params.mode || "general"} engine=${params.engineId || "core"} fallback=${result.fallbackUsed} grounded=${result.grounded} durationMs=${result.durationMs} inTokens=${result.usage?.inputTokens ?? "n/a"} outTokens=${result.usage?.outputTokens ?? "n/a"}`
  );
}

function computeAttemptTimeoutMs(
  params: UnifiedGenerateParams,
  candidateIndex: number,
  totalCandidates: number,
  startedAt: number
): number | null {
  if (typeof params.timeoutMs === "number" && params.timeoutMs <= 15_000) {
    return params.timeoutMs;
  }

  const totalBudgetMs =
    params.taskType === "title"
      ? 18_000
      : typeof params.timeoutMs === "number"
        ? params.timeoutMs
        : params.mode === "research"
          ? 55_000
          : 52_000;

  const elapsedMs = Date.now() - startedAt;
  const remainingMs = totalBudgetMs - elapsedMs;
  if (candidateIndex > 0 && remainingMs < 2_500) {
    return null;
  }

  if (totalCandidates <= 1) {
    return Math.max(3_000, remainingMs);
  }

  if (candidateIndex === 0) {
    const primaryCap =
      params.taskType === "title"
        ? 8_000
        : params.mode === "research"
          ? 26_000
          : 20_000;
    return Math.min(primaryCap, Math.max(3_000, remainingMs));
  }

  const fallbackCap = params.taskType === "title" ? 8_000 : 18_000;
  return Math.min(fallbackCap, Math.max(2_500, remainingMs));
}

async function invokeCandidateWithRetry(
  candidate: RouteCandidate,
  params: UnifiedGenerateParams,
  fallbackUsed: boolean,
  attemptTimeoutMs: number,
  onDelta?: (chunkText: string) => void
): Promise<UnifiedGenerateResult> {
  const adapter = providerRegistry.getAdapter(candidate.provider);
  if (!adapter || !adapter.isEnabled()) {
    throw new ProviderAdapterError(
      candidate.provider,
      "provider_disabled",
      `Provider ${candidate.provider} is disabled.`,
      { statusCode: 400 }
    );
  }

  const maxTransientRetries = 1;
  let lastError: any;

  for (let attempt = 0; attempt <= maxTransientRetries; attempt++) {
    if (params.signal?.aborted) {
      throw new ProviderAdapterError(candidate.provider, "cancelled", "Request cancelled by user.", {
        statusCode: 499,
      });
    }

    try {
      const request = {
        model: candidate.model,
        contents: params.contents,
        systemInstruction: params.systemInstruction,
        taskType: params.taskType,
        mode: params.mode,
        engineId: params.engineId,
        hasUrls: params.hasUrls,
        turboMode: params.turboMode,
        thinkingDepth: params.thinkingDepth,
        useSearch: params.useSearch,
        responseSchema: params.responseSchema,
        temperature: params.temperature,
        maxOutputTokens: params.maxOutputTokens,
        signal: params.signal,
        timeoutMs: attemptTimeoutMs,
        fallbackUsed,
      };

      const res = onDelta
        ? await adapter.generateStream(request, onDelta)
        : await adapter.generate(request);

      providerRegistry.recordSuccess(candidate.provider, candidate.model);
      return res;
    } catch (err: any) {
      lastError = err;
      const category = classifyErrorCategory(err, params.signal);

      if (isAbortError(err, params.signal) || err?.hasEmittedDelta) {
        throw err;
      }

      // Do NOT retry the same timed-out model; fail over immediately to the next fallback candidate
      const retryable =
        category !== "timeout" &&
        isTransientNetworkOrServerError(err) &&
        attempt < maxTransientRetries;
      if (retryable && !params.signal?.aborted) {
        await sleep(computeBackoffDelayMs(attempt, 300));
        continue;
      }

      providerRegistry.recordFailure(candidate.provider, category, candidate.model);
      throw err;
    }
  }

  throw lastError;
}

export async function orchestrateGenerate(
  params: UnifiedGenerateParams
): Promise<UnifiedGenerateResult> {
  const route = decideModelRoute(params);
  if (!route.ok || !route.primary) {
    throw new OrchestrationError(route.error || "Unable to route AI request.", {
      statusCode: route.statusCode || 400,
      errorCategory: route.errorCategory || "validation",
    });
  }

  const candidates: RouteCandidate[] = [route.primary, ...route.fallbacks];
  const providerErrors: Partial<Record<AIProviderName, string>> = {};
  let lastCategory: AIErrorCategory = "provider_error";
  let primaryFailedReason: { provider: AIProviderName; model: string; reason: string } | undefined;
  const startedAt = Date.now();

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const isFallback = i > 0;
    const attemptTimeoutMs = computeAttemptTimeoutMs(params, i, candidates.length, startedAt);
    if (attemptTimeoutMs === null) {
      break;
    }

    try {
      const result = await invokeCandidateWithRetry(
        candidate,
        params,
        isFallback,
        attemptTimeoutMs
      );
      if (isFallback && primaryFailedReason) {
        result.fallbackFrom = primaryFailedReason;
      } else if (!isFallback && route.skippedCooledPrimary) {
        result.fallbackUsed = true;
        result.fallbackFrom = route.skippedCooledPrimary;
      }
      logSafeUsageMetrics(result, params);
      return result;
    } catch (err: any) {
      lastCategory = classifyErrorCategory(err, params.signal);
      const cleanMsg = `${candidate.model} — ${sanitizeProviderErrorMessage(err)}`;
      providerErrors[candidate.provider] = providerErrors[candidate.provider]
        ? `${providerErrors[candidate.provider]}; ${cleanMsg}`
        : cleanMsg;

      if (!primaryFailedReason) {
        primaryFailedReason = {
          provider: candidate.provider,
          model: candidate.model,
          reason: lastCategory,
        };
      }

      if (isNonFallbackError(err, params.signal)) {
        throw new OrchestrationError(cleanMsg, {
          statusCode: err?.statusCode || 400,
          errorCategory: lastCategory,
          providerErrors,
        });
      }

      // Skip remaining candidates from the SAME provider if auth or billing failed on this key
      while (
        i + 1 < candidates.length &&
        isSameProviderAuthFailure(err, candidate, candidates[i + 1])
      ) {
        i++;
      }
    }
  }

  const summaryMsg =
    Object.entries(providerErrors)
      .map(([p, msg]) => `${p}: ${msg}`)
      .join(" | ") || "Unable to complete AI request.";

  throw new OrchestrationError(summaryMsg, {
    statusCode: 502,
    errorCategory: lastCategory,
    providerErrors,
  });
}

export async function orchestrateStream(
  params: UnifiedGenerateParams,
  callbacks: {
    onMeta?: (meta: {
      provider: AIProviderName;
      model: string;
      routingReason: string;
    }) => void;
    onDelta: (chunkText: string) => void;
  }
): Promise<UnifiedGenerateResult> {
  const route = decideModelRoute(params);
  if (!route.ok || !route.primary) {
    throw new OrchestrationError(route.error || "Unable to route streaming request.", {
      statusCode: route.statusCode || 400,
      errorCategory: route.errorCategory || "validation",
    });
  }

  callbacks.onMeta?.({
    provider: route.primary.provider,
    model: route.primary.model,
    routingReason: route.reason,
  });

  const candidates: RouteCandidate[] = [route.primary, ...route.fallbacks];
  const providerErrors: Partial<Record<AIProviderName, string>> = {};
  let lastCategory: AIErrorCategory = "provider_error";
  let primaryFailedReason: { provider: AIProviderName; model: string; reason: string } | undefined;
  const startedAt = Date.now();

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const isFallback = i > 0;
    const attemptTimeoutMs = computeAttemptTimeoutMs(params, i, candidates.length, startedAt);
    if (attemptTimeoutMs === null) {
      break;
    }
    let emittedForAttempt = false;

    try {
      const result = await invokeCandidateWithRetry(
        candidate,
        params,
        isFallback,
        attemptTimeoutMs,
        (chunkText) => {
          emittedForAttempt = true;
          callbacks.onDelta(chunkText);
        }
      );
      if (isFallback && primaryFailedReason) {
        result.fallbackFrom = primaryFailedReason;
      } else if (!isFallback && route.skippedCooledPrimary) {
        result.fallbackUsed = true;
        result.fallbackFrom = route.skippedCooledPrimary;
      }
      logSafeUsageMetrics(result, params);
      return result;
    } catch (err: any) {
      lastCategory = classifyErrorCategory(err, params.signal);
      const cleanMsg = `${candidate.model} — ${sanitizeProviderErrorMessage(err)}`;
      providerErrors[candidate.provider] = providerErrors[candidate.provider]
        ? `${providerErrors[candidate.provider]}; ${cleanMsg}`
        : cleanMsg;

      if (!primaryFailedReason) {
        primaryFailedReason = {
          provider: candidate.provider,
          model: candidate.model,
          reason: lastCategory,
        };
      }

      if (isNonFallbackError(err, params.signal, emittedForAttempt || err?.hasEmittedDelta)) {
        throw new OrchestrationError(cleanMsg, {
          statusCode: err?.statusCode || (lastCategory === "cancelled" ? 499 : 400),
          errorCategory: lastCategory,
          providerErrors,
        });
      }

      while (
        i + 1 < candidates.length &&
        isSameProviderAuthFailure(err, candidate, candidates[i + 1])
      ) {
        i++;
      }
    }
  }

  const summaryMsg =
    Object.entries(providerErrors)
      .map(([p, msg]) => `${p}: ${msg}`)
      .join(" | ") || "Streaming failed.";

  throw new OrchestrationError(summaryMsg, {
    statusCode: 502,
    errorCategory: lastCategory,
    providerErrors,
  });
}
