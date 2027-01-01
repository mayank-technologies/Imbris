/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Type } from "@google/genai";
import { computeRequiredCapabilities, supportsRequiredCapabilities } from "./modelCapabilities.js";
import {
  ACTIVE_GEMINI_MODELS,
  CLAUDE_MODEL_CATALOG,
  FREE_BACKUP_MODELS,
  getModelEntry,
} from "./modelRegistry.js";
import { decideModelRoute, RouteCandidate } from "./modelRouter.js";
import { refreshBackupModelsInBackground } from "./providers/backupDiscovery.js";
import { providerRegistry } from "./providerRegistry.js";
import {
  classifyErrorCategory,
  computeBackoffDelayMs,
  extractJsonFromText,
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
  ArenaModelResponse,
  ArenaResult,
  GroundingSource,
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

  const isHeavyBuild =
    params.mode === "builder" ||
    params.thinkingDepth === "high" ||
    Boolean(params.systemInstruction?.includes("SANDBOX & RUNTIME CONTRACT"));
  const totalBudgetMs =
    params.taskType === "title"
      ? 18_000
      : typeof params.timeoutMs === "number"
        ? params.timeoutMs
        : params.mode === "research"
          ? 60_000
          : isHeavyBuild
            ? 72_000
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
          ? 30_000
          : isHeavyBuild
            ? 45_000
            : 22_000;
    return Math.min(primaryCap, Math.max(3_000, remainingMs));
  }

  const fallbackCap =
    params.taskType === "title" ? 8_000 : isHeavyBuild ? 26_000 : 18_000;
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
  refreshBackupModelsInBackground();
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
  refreshBackupModelsInBackground();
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

function getArenaCandidateModelId(provider: AIProviderName): string {
  if (provider === "gemini") {
    if (
      providerRegistry.isModelInCooldown(ACTIVE_GEMINI_MODELS.primaryChat) &&
      !providerRegistry.isModelInCooldown(ACTIVE_GEMINI_MODELS.fallbackChat)
    ) {
      return ACTIVE_GEMINI_MODELS.fallbackChat;
    }
    return ACTIVE_GEMINI_MODELS.primaryChat;
  }
  if (provider === "groq") {
    return FREE_BACKUP_MODELS.groqChat;
  }
  if (provider === "openrouter") {
    return FREE_BACKUP_MODELS.openrouterFree;
  }
  return CLAUDE_MODEL_CATALOG.primaryChat;
}

function extractLatestUserPromptText(params: UnifiedGenerateParams): string {
  for (let i = params.contents.length - 1; i >= 0; i--) {
    const entry = params.contents[i];
    if (entry.role === "user") {
      const text = (entry.parts || [])
        .map((p) => p.text || "")
        .filter(Boolean)
        .join("\n")
        .trim();
      if (text) return text;
    }
  }
  return "Answer the user's request accurately.";
}

function deduplicateSources(sourcesList: GroundingSource[][]): GroundingSource[] {
  const seen = new Set<string>();
  const merged: GroundingSource[] = [];
  for (const list of sourcesList) {
    for (const src of list) {
      if (!src?.uri || !/^https?:\/\//i.test(src.uri)) continue;
      if (seen.has(src.uri)) continue;
      seen.add(src.uri);
      merged.push(src);
    }
  }
  return merged;
}

export async function orchestrateArenaCouncil(
  params: UnifiedGenerateParams
): Promise<{
  arenaResult: ArenaResult;
  primaryResult: UnifiedGenerateResult;
}> {
  if (params.signal?.aborted) {
    throw new OrchestrationError("Request cancelled by user.", {
      statusCode: 499,
      errorCategory: "cancelled",
    });
  }

  const totalStartedAt = Date.now();
  const required = computeRequiredCapabilities(params);
  const hardPayloadCaps = {
    text: true,
    imageInput: required.imageInput,
    pdfInput: required.pdfInput,
    structuredOutput: false,
    thinking: false,
    toolCalling: false,
    searchGrounding: false,
    streaming: false,
  };

  const providerPriority: AIProviderName[] = ["gemini", "groq", "openrouter", "anthropic"];
  const skippedResponses: ArenaModelResponse[] = [];
  const activeCandidates: Array<{ provider: AIProviderName; model: string; displayName: string }> = [];

  for (const provider of providerPriority) {
    if (!providerRegistry.isProviderUsable(provider)) continue;
    const modelId = getArenaCandidateModelId(provider);
    const entry = getModelEntry(modelId);
    if (!entry || !entry.enabled) continue;

    if (!supportsRequiredCapabilities(entry, hardPayloadCaps)) {
      const reason = required.pdfInput && !entry.capabilities.pdfInput
        ? "Skipped (PDF input not supported by this model)"
        : required.imageInput && !entry.capabilities.imageInput
          ? "Skipped (image input not supported by this model)"
          : "Skipped (input capability unsupported)";
      skippedResponses.push({
        provider,
        model: entry.id,
        displayName: entry.displayName,
        status: "skipped",
        durationMs: 0,
        error: reason,
      });
      continue;
    }

    activeCandidates.push({
      provider,
      model: entry.id,
      displayName: entry.displayName,
    });
  }

  if (activeCandidates.length === 0) {
    throw new OrchestrationError(
      "No enabled AI model satisfies the input requirements for AI Arena.",
      {
        statusCode: 400,
        errorCategory: "capability_mismatch",
      }
    );
  }

  const PANEL_TIMEOUT_MS = 22_000;
  const panelResults = await Promise.allSettled(
    activeCandidates.map(async (candidate): Promise<{
      arenaEntry: ArenaModelResponse;
      rawResult?: UnifiedGenerateResult;
    }> => {
      const adapter = providerRegistry.getAdapter(candidate.provider);
      const entryStartedAt = Date.now();
      if (!adapter || !adapter.isEnabled()) {
        return {
          arenaEntry: {
            provider: candidate.provider,
            model: candidate.model,
            displayName: candidate.displayName,
            status: "failed",
            durationMs: 0,
            error: "Provider is disabled.",
          },
        };
      }

      const modelEntry = getModelEntry(candidate.model);
      const allowModelSearch = Boolean(params.useSearch && modelEntry?.capabilities.searchGrounding);

      try {
        const res = await adapter.generate({
          model: candidate.model,
          contents: params.contents,
          systemInstruction: params.systemInstruction,
          taskType: "chat",
          mode: "arena",
          engineId: params.engineId,
          hasUrls: params.hasUrls,
          turboMode: params.turboMode,
          thinkingDepth: params.thinkingDepth === "high" ? "medium" : params.thinkingDepth,
          useSearch: allowModelSearch,
          temperature: params.temperature,
          maxOutputTokens: params.maxOutputTokens,
          signal: params.signal,
          timeoutMs: PANEL_TIMEOUT_MS,
          fallbackUsed: false,
        });

        providerRegistry.recordSuccess(candidate.provider, candidate.model);
        logSafeUsageMetrics(res, { ...params, mode: "arena" });

        return {
          arenaEntry: {
            provider: candidate.provider,
            model: res.model || candidate.model,
            displayName: candidate.displayName,
            status: "success",
            text: (res.text || "").trim(),
            durationMs: res.durationMs || Date.now() - entryStartedAt,
            grounded: res.grounded,
            usage: res.usage,
          },
          rawResult: res,
        };
      } catch (err: any) {
        const category = classifyErrorCategory(err, params.signal);
        if (!isAbortError(err, params.signal)) {
          providerRegistry.recordFailure(candidate.provider, category, candidate.model);
        }
        return {
          arenaEntry: {
            provider: candidate.provider,
            model: candidate.model,
            displayName: candidate.displayName,
            status: "failed",
            durationMs: Date.now() - entryStartedAt,
            error: sanitizeProviderErrorMessage(err),
          },
        };
      }
    })
  );

  if (params.signal?.aborted) {
    throw new OrchestrationError("Request cancelled by user.", {
      statusCode: 499,
      errorCategory: "cancelled",
    });
  }

  const executedEntries: ArenaModelResponse[] = [];
  const rawSuccessResults: Array<{
    displayName: string;
    result: UnifiedGenerateResult;
  }> = [];

  panelResults.forEach((settled, idx) => {
    const candidate = activeCandidates[idx];
    if (settled.status === "fulfilled") {
      const { arenaEntry, rawResult } = settled.value;
      if (arenaEntry.status === "success" && (!arenaEntry.text || !arenaEntry.text.trim())) {
        executedEntries.push({
          ...arenaEntry,
          status: "failed",
          text: undefined,
          error: "Model returned an empty response.",
        });
      } else {
        executedEntries.push(arenaEntry);
        if (arenaEntry.status === "success" && rawResult) {
          rawSuccessResults.push({ displayName: candidate.displayName, result: rawResult });
        }
      }
    } else {
      executedEntries.push({
        provider: candidate.provider,
        model: candidate.model,
        displayName: candidate.displayName,
        status: "failed",
        durationMs: 0,
        error: sanitizeProviderErrorMessage(settled.reason),
      });
    }
  });

  const allResponses = [...executedEntries, ...skippedResponses];
  const succeededEntries = executedEntries.filter((r) => r.status === "success" && r.text);

  if (succeededEntries.length === 0) {
    const providerErrors: Partial<Record<AIProviderName, string>> = {};
    for (const r of executedEntries) {
      if (r.error) {
        providerErrors[r.provider] = `${r.model} — ${r.error}`;
      }
    }
    const summaryMsg =
      Object.entries(providerErrors)
        .map(([p, msg]) => `${p}: ${msg}`)
        .join(" | ") || "All AI Arena models failed to respond.";
    throw new OrchestrationError(summaryMsg, {
      statusCode: 502,
      errorCategory: "provider_error",
      providerErrors,
    });
  }

  const mergedSources = deduplicateSources(rawSuccessResults.map((r) => r.result.sources || []));
  const totalUsage = rawSuccessResults.reduce(
    (acc, cur) => ({
      inputTokens: (acc.inputTokens || 0) + (cur.result.usage?.inputTokens || 0),
      outputTokens: (acc.outputTokens || 0) + (cur.result.usage?.outputTokens || 0),
      totalTokens: (acc.totalTokens || 0) + (cur.result.usage?.totalTokens || 0),
    }),
    { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
  );

  const primarySuccess = rawSuccessResults[0].result;

  // Single-model fallback: skip synthesis roundtrip and return cleanly
  if (succeededEntries.length === 1) {
    const sole = succeededEntries[0];
    const totalDurationMs = Date.now() - totalStartedAt;
    const partialNote =
      allResponses.length > 1
        ? `Only ${sole.displayName} responded on this turn; other panel models were unavailable or skipped for this input.`
        : `Single active model (${sole.displayName}) answered directly.`;

    const arenaResult: ArenaResult = {
      consensusMarkdown: sole.text || "",
      agreementScore: null,
      consensusSummary: partialNote,
      agreements: [],
      differences: [],
      synthesizerProvider: sole.provider,
      synthesizerModel: sole.model,
      totalDurationMs,
      succeededCount: 1,
      attemptedCount: activeCandidates.length,
      responses: allResponses,
    };

    return {
      arenaResult,
      primaryResult: {
        ...primarySuccess,
        text: arenaResult.consensusMarkdown,
        sources: mergedSources,
        durationMs: totalDurationMs,
        usage: totalUsage.totalTokens > 0 ? totalUsage : primarySuccess.usage,
      },
    };
  }

  // >= 2 models succeeded: run fast consensus synthesis
  const userQuestion = extractLatestUserPromptText(params).slice(0, 3000);
  const panelDigest = succeededEntries
    .map(
      (entry, index) =>
        `### Model ${index + 1}: ${entry.displayName} (${entry.provider} / ${entry.model})\n${(
          entry.text || ""
        ).slice(0, 6000)}`
    )
    .join("\n\n---\n\n");

  const synthesisPrompt = `You are Imbris Consensus Judge. Compare the independent draft responses below for the user's request and synthesize one superior, authoritative unified Imbris answer.

USER REQUEST:
${userQuestion}

INDEPENDENT DRAFTS:
${panelDigest}

INSTRUCTIONS:
1. Match the exact language and register of the user's request (English, Hinglish, Hindi, etc.).
2. Verify facts, logic, code, and completeness across all drafts. Keep accurate, high-signal details and discard hallucinations or weaker filler.
3. CRITICAL BRANDING RULE: Write consensusMarkdown directly as a single cohesive Imbris answer. Do NOT mention model names, third-party AI provider names (such as Gemini, Claude, ChatGPT, Llama, Groq, OpenRouter), or say that multiple models/drafts were compared.
4. Produce valid JSON matching the schema:
   - consensusMarkdown: Complete, well-structured Markdown answer combining the strongest insights cleanly.
   - agreementScore: Integer from 0 to 100 indicating how strongly the drafts agreed on core facts and conclusions.
   - consensusSummary: 1-2 crisp sentences summarizing alignment.
   - agreements: 2-4 concise bullet strings of key points agreed on.
   - differences: 0-3 concise bullet strings highlighting nuances (empty array if essentially unanimous).`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      consensusMarkdown: { type: Type.STRING },
      agreementScore: { type: Type.INTEGER },
      consensusSummary: { type: Type.STRING },
      agreements: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
      differences: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
    },
    required: ["consensusMarkdown", "agreementScore", "consensusSummary", "agreements", "differences"],
  };

  let synthProvider: AIProviderName = primarySuccess.provider;
  let synthModel: string = primarySuccess.model;
  let consensusMarkdown = "";
  let agreementScore: number | null = null;
  let consensusSummary = "";
  let agreements: string[] = [];
  let differences: string[] = [];

  try {
    const synthCandidates: Array<{ provider: AIProviderName; model: string }> = [];
    if (providerRegistry.isProviderUsable("gemini")) {
      synthCandidates.push(
        { provider: "gemini", model: ACTIVE_GEMINI_MODELS.fallbackChat },
        { provider: "gemini", model: ACTIVE_GEMINI_MODELS.primaryChat }
      );
    }
    for (const s of succeededEntries) {
      if (!synthCandidates.some((c) => c.provider === s.provider && c.model === s.model)) {
        synthCandidates.push({ provider: s.provider, model: s.model });
      }
    }

    let synthResult: UnifiedGenerateResult | null = null;
    for (const synthCand of synthCandidates.slice(0, 2)) {
      const synthAdapter = providerRegistry.getAdapter(synthCand.provider);
      if (!synthAdapter || !synthAdapter.isEnabled()) continue;
      const synthEntry = getModelEntry(synthCand.model);
      try {
        synthResult = await synthAdapter.generate({
          model: synthCand.model,
          contents: [{ role: "user", parts: [{ text: synthesisPrompt }] }],
          systemInstruction:
            "You are an objective multi-model synthesis judge. Return only valid JSON strictly matching the requested schema.",
          taskType: "chat",
          mode: "arena",
          responseSchema: synthEntry?.capabilities.structuredOutput ? responseSchema : undefined,
          temperature: 0.2,
          signal: params.signal,
          timeoutMs: 14_000,
        });
        synthProvider = synthResult.provider;
        synthModel = synthResult.model;
        logSafeUsageMetrics(synthResult, { ...params, mode: "arena" });
        break;
      } catch (err: any) {
        if (isAbortError(err, params.signal)) throw err;
      }
    }

    if (synthResult?.text) {
      const parsed = extractJsonFromText<any>(synthResult.text, {});
      if (typeof parsed.consensusMarkdown === "string" && parsed.consensusMarkdown.trim()) {
        consensusMarkdown = parsed.consensusMarkdown.trim();
        const rawScore = Number(parsed.agreementScore);
        agreementScore = Number.isFinite(rawScore)
          ? Math.max(0, Math.min(100, Math.round(rawScore)))
          : 82;
        consensusSummary =
          typeof parsed.consensusSummary === "string" && parsed.consensusSummary.trim()
            ? parsed.consensusSummary.trim()
            : `Synthesized from ${succeededEntries.length} independent models.`;
        agreements = Array.isArray(parsed.agreements)
          ? parsed.agreements.map((x: any) => String(x || "").trim()).filter(Boolean).slice(0, 5)
          : [];
        differences = Array.isArray(parsed.differences)
          ? parsed.differences.map((x: any) => String(x || "").trim()).filter(Boolean).slice(0, 4)
          : [];
      }
    }
  } catch (err: any) {
    if (isAbortError(err, params.signal)) {
      throw new OrchestrationError("Request cancelled by user.", {
        statusCode: 499,
        errorCategory: "cancelled",
      });
    }
  }

  // Graceful fallback if synthesis failed or returned unparseable output
  if (!consensusMarkdown) {
    consensusMarkdown = succeededEntries[0].text || "";
    agreementScore = null;
    consensusSummary = `Collected ${succeededEntries.length} independent model responses; displaying primary model output while individual responses are available in Compare Models.`;
    synthProvider = succeededEntries[0].provider;
    synthModel = succeededEntries[0].model;
  }

  const totalDurationMs = Date.now() - totalStartedAt;
  const arenaResult: ArenaResult = {
    consensusMarkdown,
    agreementScore,
    consensusSummary,
    agreements,
    differences,
    synthesizerProvider: synthProvider,
    synthesizerModel: synthModel,
    totalDurationMs,
    succeededCount: succeededEntries.length,
    attemptedCount: activeCandidates.length,
    responses: allResponses,
  };

  return {
    arenaResult,
    primaryResult: {
      ...primarySuccess,
      provider: synthProvider,
      model: synthModel,
      text: consensusMarkdown,
      sources: mergedSources,
      grounded: mergedSources.length > 0 || rawSuccessResults.some((r) => r.result.grounded),
      durationMs: totalDurationMs,
      usage: totalUsage.totalTokens > 0 ? totalUsage : primarySuccess.usage,
    },
  };
}

