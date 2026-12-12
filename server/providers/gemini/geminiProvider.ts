/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import {
  isGeminiFeatureEnabled,
  resolveProviderKeys,
  validateProviderKeyFormat,
} from "../../providerConfig.js";
import {
  classifyErrorCategory,
  createLinkedAbortController,
  isAbortError,
  isAuthError,
  isQuotaOrSearchToolError,
  ProviderAdapterError,
  raceWithAbort,
  sanitizeProviderErrorMessage,
} from "../shared.js";
import type {
  AIProviderAdapter,
  GroundingSource,
  ProviderInvokeRequest,
  ProviderHealthState,
  UnifiedGenerateResult,
  UnifiedUsageMetrics,
} from "../types.js";

let cachedGeminiKey: string | null = null;
let cachedGeminiClient: GoogleGenAI | null = null;
let customGeminiFactory: ((apiKey: string) => GoogleGenAI) | null = null;

export function setGeminiClientFactory(factory: ((apiKey: string) => GoogleGenAI) | null): void {
  customGeminiFactory = factory;
  cachedGeminiClient = null;
  cachedGeminiKey = null;
}

function getGeminiClient(apiKey: string): GoogleGenAI {
  if (customGeminiFactory) {
    return customGeminiFactory(apiKey);
  }
  if (!cachedGeminiClient || cachedGeminiKey !== apiKey) {
    cachedGeminiKey = apiKey;
    cachedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return cachedGeminiClient;
}

let googleSearchCooldownUntil = 0;

export function isSearchGroundingAvailable(): boolean {
  return Date.now() >= googleSearchCooldownUntil;
}

export function resetSearchGroundingCooldown(): void {
  googleSearchCooldownUntil = 0;
}

function buildGeminiRequestConfig(
  model: string,
  params: ProviderInvokeRequest,
  enableSearch: boolean,
  abortSignal?: AbortSignal
): any {
  const config: any = {};
  let systemInstruction = params.systemInstruction || "";

  if (params.useSearch && !enableSearch && !params.hasUrls) {
    systemInstruction +=
      "\n\n[LIVE SEARCH NOTE: Real-time web search grounding is temporarily unavailable on the active quota. Rely strictly on provided link/file context and verified general knowledge; never fabricate URLs, citations, or real-time facts, and state clearly if live web verification could not be performed.]";
  }

  if (systemInstruction) {
    config.systemInstruction = systemInstruction;
  }
  if (enableSearch) {
    config.tools = [{ googleSearch: {} }];
  }
  if (params.responseSchema) {
    config.responseMimeType = "application/json";
    config.responseSchema = params.responseSchema;
  }
  if (abortSignal) {
    config.abortSignal = abortSignal;
  }

  if (model.includes("gemini-4")) {
    const depth =
      params.thinkingDepth || (params.turboMode === false ? "high" : "medium");
    if (depth === "high") {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.HIGH };
    } else if (depth === "low") {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    } else {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.MEDIUM };
    }
  } else if (model.includes("gemini-3")) {
    if (params.taskType === "title" || params.thinkingDepth === "low") {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
    }
  }

  return config;
}

function extractGeminiSources(responseOrChunk: any): GroundingSource[] {
  const sources: GroundingSource[] = [];
  const seen = new Set<string>();
  const candidates = Array.isArray(responseOrChunk?.candidates)
    ? responseOrChunk.candidates
    : [];

  const pushSource = (uri?: string, title?: string) => {
    const cleanUri = typeof uri === "string" ? uri.trim() : "";
    if (!cleanUri || !/^https?:\/\//i.test(cleanUri) || seen.has(cleanUri)) return;
    seen.add(cleanUri);
    sources.push({
      title: (typeof title === "string" && title.trim()) || cleanUri,
      uri: cleanUri,
    });
  };

  for (const candidate of candidates) {
    const grounding = candidate?.groundingMetadata?.groundingChunks;
    if (Array.isArray(grounding)) {
      for (const c of grounding) {
        if (c?.web?.uri) {
          pushSource(c.web.uri, c.web.title);
        } else if (c?.retrievedContext?.uri) {
          pushSource(c.retrievedContext.uri, c.retrievedContext.title);
        }
      }
    }

    const urlMeta = candidate?.urlContextMetadata?.urlMetadata;
    if (Array.isArray(urlMeta)) {
      for (const item of urlMeta) {
        if (item?.retrievedUrl) {
          pushSource(item.retrievedUrl, item.retrievedUrl);
        }
      }
    }
  }

  return sources;
}

function extractGeminiUsage(responseOrChunk: any): UnifiedUsageMetrics | undefined {
  const meta = responseOrChunk?.usageMetadata;
  if (!meta) return undefined;
  return {
    inputTokens: typeof meta.promptTokenCount === "number" ? meta.promptTokenCount : undefined,
    outputTokens: typeof meta.candidatesTokenCount === "number" ? meta.candidatesTokenCount : undefined,
    totalTokens: typeof meta.totalTokenCount === "number" ? meta.totalTokenCount : undefined,
  };
}

export class GeminiProviderAdapter implements AIProviderAdapter {
  readonly name = "gemini" as const;

  isEnabled(): boolean {
    return isGeminiFeatureEnabled();
  }

  isConfigured(): boolean {
    return Boolean(resolveProviderKeys().geminiKey);
  }

  hasValidConfig(): { valid: boolean; reason?: string } {
    return validateProviderKeyFormat("gemini", resolveProviderKeys().geminiKey);
  }

  private getRequiredApiKey(): string {
    if (!this.isEnabled()) {
      throw new ProviderAdapterError(
        "gemini",
        "provider_disabled",
        "Gemini provider is disabled by server configuration."
      );
    }
    const { geminiKey } = resolveProviderKeys();
    const check = validateProviderKeyFormat("gemini", geminiKey);
    if (!geminiKey || !check.valid) {
      throw new ProviderAdapterError(
        "gemini",
        "auth",
        check.reason || "GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets or .env.",
        { statusCode: 401 }
      );
    }
    return geminiKey;
  }

  async generate(request: ProviderInvokeRequest): Promise<UnifiedGenerateResult> {
    const apiKey = this.getRequiredApiKey();
    const startedAt = Date.now();
    const ai = getGeminiClient(apiKey);
    const timeoutMs = request.timeoutMs ?? (request.mode === "research" ? 75000 : 45000);
    const { controller, isTimedOut, cleanup } = createLinkedAbortController(
      request.signal,
      timeoutMs
    );

    const normalizeError = (rawErr: any, hasEmittedDelta = false): ProviderAdapterError => {
      if (isTimedOut() && !request.signal?.aborted) {
        return new ProviderAdapterError(
          "gemini",
          "timeout",
          `Model ${request.model} timed out after ${Math.round(timeoutMs / 1000)}s.`,
          { statusCode: 504, hasEmittedDelta }
        );
      }
      if (isAbortError(rawErr, request.signal)) {
        return new ProviderAdapterError("gemini", "cancelled", "Request cancelled by user.", {
          statusCode: 499,
          hasEmittedDelta,
        });
      }
      if (rawErr instanceof ProviderAdapterError) return rawErr;
      const category = classifyErrorCategory(rawErr, request.signal);
      return new ProviderAdapterError("gemini", category, sanitizeProviderErrorMessage(rawErr), {
        statusCode: rawErr?.status ?? rawErr?.statusCode,
        hasEmittedDelta,
      });
    };

    try {
      const tryWithSearch = Boolean(request.useSearch) && isSearchGroundingAvailable();
      let groundedUsed = tryWithSearch;
      let groundingUnavailableReason =
        request.useSearch && !tryWithSearch
          ? "Google Search grounding quota cooldown active."
          : undefined;

      const invoke = async (enableSearch: boolean) => {
        const config = buildGeminiRequestConfig(
          request.model,
          request,
          enableSearch,
          controller.signal
        );
        return raceWithAbort(
          ai.models.generateContent({
            model: request.model,
            contents: request.contents as any,
            config,
          }),
          controller.signal
        );
      };

      let result: any;
      try {
        result = await invoke(tryWithSearch);
      } catch (rawErr: any) {
        if (
          tryWithSearch &&
          !request.signal?.aborted &&
          !isTimedOut() &&
          !isAuthError(rawErr) &&
          isQuotaOrSearchToolError(rawErr)
        ) {
          googleSearchCooldownUntil = Date.now() + 5 * 60 * 1000;
          groundedUsed = false;
          groundingUnavailableReason = sanitizeProviderErrorMessage(rawErr);
          result = await invoke(false);
        } else {
          throw normalizeError(rawErr);
        }
      }

      const text = (result?.text || "").trim();
      if (!text) {
        throw new ProviderAdapterError(
          "gemini",
          "provider_error",
          `Gemini model ${request.model} returned an empty response.`
        );
      }

      const sources = extractGeminiSources(result);
      const usage = extractGeminiUsage(result);
      const durationMs = Date.now() - startedAt;

      return {
        text: result.text || "",
        provider: "gemini",
        model: request.model,
        sources,
        fallbackUsed: Boolean(request.fallbackUsed),
        grounded: groundedUsed && (sources.length > 0 || !request.useSearch),
        groundingUnavailableReason,
        durationMs,
        usage,
      };
    } catch (err: any) {
      throw normalizeError(err);
    } finally {
      cleanup();
    }
  }

  async generateStream(
    request: ProviderInvokeRequest,
    onDelta: (chunkText: string) => void
  ): Promise<UnifiedGenerateResult> {
    const apiKey = this.getRequiredApiKey();
    const startedAt = Date.now();
    const ai = getGeminiClient(apiKey);
    const timeoutMs = request.timeoutMs ?? (request.mode === "research" ? 75000 : 45000);
    const { controller, isTimedOut, resetTimeout, cleanup } = createLinkedAbortController(
      request.signal,
      timeoutMs
    );

    let hasEmittedDelta = false;

    const normalizeError = (rawErr: any): ProviderAdapterError => {
      if (isTimedOut() && !request.signal?.aborted) {
        return new ProviderAdapterError(
          "gemini",
          "timeout",
          `Model ${request.model} stream timed out after ${Math.round(timeoutMs / 1000)}s.`,
          { statusCode: 504, hasEmittedDelta }
        );
      }
      if (isAbortError(rawErr, request.signal)) {
        return new ProviderAdapterError("gemini", "cancelled", "Request cancelled by user.", {
          statusCode: 499,
          hasEmittedDelta,
        });
      }
      if (rawErr instanceof ProviderAdapterError) {
        rawErr.hasEmittedDelta = rawErr.hasEmittedDelta || hasEmittedDelta;
        return rawErr;
      }
      const category = classifyErrorCategory(rawErr, request.signal);
      return new ProviderAdapterError("gemini", category, sanitizeProviderErrorMessage(rawErr), {
        statusCode: rawErr?.status ?? rawErr?.statusCode,
        hasEmittedDelta,
      });
    };

    try {
      const tryWithSearch = Boolean(request.useSearch) && isSearchGroundingAvailable();
      let groundedUsed = tryWithSearch;
      let groundingUnavailableReason =
        request.useSearch && !tryWithSearch
          ? "Google Search grounding quota cooldown active."
          : undefined;

      const consumeStream = async (enableSearch: boolean) => {
        const config = buildGeminiRequestConfig(
          request.model,
          request,
          enableSearch,
          controller.signal
        );
        const stream = await raceWithAbort(
          ai.models.generateContentStream({
            model: request.model,
            contents: request.contents as any,
            config,
          }),
          controller.signal
        );

        let accumulated = "";
        const sourceMap = new Map<string, GroundingSource>();
        let usage: UnifiedUsageMetrics | undefined;
        const iterator = (stream as AsyncIterable<any>)[Symbol.asyncIterator]();

        try {
          while (true) {
            const nextStep = await raceWithAbort(iterator.next(), controller.signal);
            if (nextStep.done) break;
            const chunk = nextStep.value;

            const chunkText = chunk?.text || "";
            if (chunkText) {
              hasEmittedDelta = true;
              resetTimeout(Math.max(timeoutMs, 35_000));
              accumulated += chunkText;
              onDelta(chunkText);
            }

            for (const s of extractGeminiSources(chunk)) {
              if (!sourceMap.has(s.uri)) {
                sourceMap.set(s.uri, s);
              }
            }
            const chunkUsage = extractGeminiUsage(chunk);
            if (chunkUsage) {
              usage = chunkUsage;
            }
          }
        } finally {
          if (controller.signal.aborted) {
            iterator.return?.().catch(() => {});
          }
        }

        return {
          accumulated,
          sources: Array.from(sourceMap.values()),
          usage,
        };
      };

      let streamed: {
        accumulated: string;
        sources: GroundingSource[];
        usage?: UnifiedUsageMetrics;
      };

      try {
        streamed = await consumeStream(tryWithSearch);
      } catch (rawErr: any) {
        if (
          !hasEmittedDelta &&
          !request.signal?.aborted &&
          !isTimedOut() &&
          tryWithSearch &&
          !isAuthError(rawErr) &&
          isQuotaOrSearchToolError(rawErr)
        ) {
          googleSearchCooldownUntil = Date.now() + 5 * 60 * 1000;
          groundedUsed = false;
          groundingUnavailableReason = sanitizeProviderErrorMessage(rawErr);
          streamed = await consumeStream(false);
        } else {
          throw normalizeError(rawErr);
        }
      }

      if (!streamed.accumulated.trim() && !controller.signal.aborted) {
        throw new ProviderAdapterError(
          "gemini",
          "provider_error",
          `Gemini model ${request.model} returned an empty stream.`
        );
      }

      return {
        text: streamed.accumulated,
        provider: "gemini",
        model: request.model,
        sources: streamed.sources,
        fallbackUsed: Boolean(request.fallbackUsed),
        grounded: groundedUsed && (streamed.sources.length > 0 || !request.useSearch),
        groundingUnavailableReason,
        durationMs: Date.now() - startedAt,
        usage: streamed.usage,
      };
    } catch (err: any) {
      throw normalizeError(err);
    } finally {
      cleanup();
    }
  }

  async healthCheck(modelId: string, signal?: AbortSignal): Promise<{
    ok: boolean;
    status: ProviderHealthState;
    model: string;
    durationMs: number;
    errorCategory?: any;
    message?: string;
  }> {
    const started = Date.now();
    if (!this.isEnabled()) {
      return {
        ok: false,
        status: "disabled",
        model: modelId,
        durationMs: 0,
        errorCategory: "provider_disabled",
        message: "Gemini provider is disabled.",
      };
    }
    if (!this.isConfigured()) {
      return {
        ok: false,
        status: "not_configured",
        model: modelId,
        durationMs: 0,
        errorCategory: "auth",
        message: "GEMINI_API_KEY is not configured.",
      };
    }
    const cfgCheck = this.hasValidConfig();
    if (!cfgCheck.valid) {
      return {
        ok: false,
        status: "config_invalid",
        model: modelId,
        durationMs: 0,
        errorCategory: "auth",
        message: cfgCheck.reason,
      };
    }

    try {
      await this.generate({
        model: modelId,
        contents: [{ role: "user", parts: [{ text: "Reply with ok." }] }],
        taskType: "title",
        thinkingDepth: "low",
        timeoutMs: 10000,
        signal,
      });
      return {
        ok: true,
        status: "available",
        model: modelId,
        durationMs: Date.now() - started,
      };
    } catch (err: any) {
      const cat = classifyErrorCategory(err, signal);
      return {
        ok: false,
        status: cat === "auth" ? "config_invalid" : "temporarily_unavailable",
        model: modelId,
        durationMs: Date.now() - started,
        errorCategory: cat,
        message: sanitizeProviderErrorMessage(err),
      };
    }
  }
}
