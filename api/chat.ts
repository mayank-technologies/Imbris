/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import dotenv from "dotenv";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

dotenv.config();

type AIProviderName = "gemini" | "anthropic";
type ValidEngineId = "core" | "reasoning" | "vision" | "language" | "learning";

/**
 * Self-contained Vercel Chat Gateway.
 * Zero relative imports from ../server/ so Vercel serverless bundles cleanly.
 * Active primary & fallback provider: Google Gemini (Anthropic disabled).
 */
const AI_PROVIDER_CONFIG = {
  activePrimaryProvider: "gemini" as const,
  providers: {
    gemini: { enabled: true, liveVerified: true },
    anthropic: { enabled: false, liveVerified: false },
  },
  activeGemini: {
    primaryChat: "gemini-4-hydrogen",
    fallbackChat: "gemini-3.1-flash-lite",
    research: "gemini-4-hydrogen",
  },
} as const;

const VALID_ENGINE_IDS = new Set<ValidEngineId>([
  "core",
  "reasoning",
  "vision",
  "language",
  "learning",
]);

function validateSelectedEngineId(raw: unknown): {
  isValid: boolean;
  isOverride: boolean;
  engineId?: ValidEngineId;
  error?: string;
} {
  if (raw === undefined || raw === null || raw === "" || raw === "auto") {
    return { isValid: true, isOverride: false };
  }
  if (typeof raw !== "string") {
    return { isValid: false, isOverride: false, error: "Invalid engine override type." };
  }
  const normalized = raw.trim().toLowerCase() as ValidEngineId;
  if (!VALID_ENGINE_IDS.has(normalized)) {
    return {
      isValid: false,
      isOverride: false,
      error: `Unsupported engine selection "${raw.slice(0, 32)}". Allowed values: core, reasoning, vision, language, learning, or auto.`,
    };
  }
  return { isValid: true, isOverride: true, engineId: normalized };
}

interface GroundingSource {
  title: string;
  uri: string;
}

interface UnifiedPart {
  text?: string;
  inlineData?: {
    mimeType: string;
    data: string;
  };
}

interface UnifiedContent {
  role: "user" | "model";
  parts: UnifiedPart[];
}

interface UnifiedUsageMetrics {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

interface UnifiedGenerateParams {
  contents: UnifiedContent[];
  systemInstruction?: string;
  taskType?: "chat" | "title";
  mode?: string;
  engineId?: string;
  hasUrls?: boolean;
  preferredGeminiModel?: string;
  turboMode?: boolean;
  thinkingDepth?: "low" | "medium" | "high";
  useSearch?: boolean;
  responseSchema?: any;
  signal?: AbortSignal;
  timeoutMs?: number;
}

interface UnifiedGenerateResult {
  text: string;
  provider: AIProviderName;
  model: string;
  sources: GroundingSource[];
  fallbackUsed: boolean;
  grounded: boolean;
  groundingUnavailableReason?: string;
  durationMs: number;
  usage?: UnifiedUsageMetrics;
}

class DualProviderError extends Error {
  geminiError?: string;
  errorCategory?: string;

  constructor(message: string, geminiError?: string, errorCategory?: string) {
    super(message);
    this.name = "DualProviderError";
    this.geminiError = geminiError;
    this.errorCategory = errorCategory;
  }
}

const PLACEHOLDER_KEYS = new Set([
  "MY_GEMINI_API_KEY",
  "MY_ANTHROPIC_API_KEY",
  "YOUR_GEMINI_API_KEY",
  "YOUR_ANTHROPIC_API_KEY",
  "REPLACE_ME",
]);

function isConfiguredSecret(val?: string): val is string {
  if (!val) return false;
  const trimmed = val.trim();
  return trimmed.length > 8 && !PLACEHOLDER_KEYS.has(trimmed);
}

function resolveGeminiKey(): string | null {
  const rawGemini = (process.env.GEMINI_API_KEY || "").trim();
  if (isConfiguredSecret(rawGemini) && !rawGemini.startsWith("sk-ant-")) {
    return rawGemini;
  }
  return null;
}

let cachedGeminiKey: string | null = null;
let cachedGeminiClient: GoogleGenAI | null = null;

function getGeminiClient(apiKey: string): GoogleGenAI {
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

function isSearchGroundingAvailable(): boolean {
  return Date.now() >= googleSearchCooldownUntil;
}

function isAbortError(err: any, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  const name = String(err?.name || "");
  const msg = String(err?.message || err || "").toLowerCase();
  return name === "AbortError" || msg.includes("aborted") || msg.includes("the operation was aborted");
}

function isAuthError(err: any): boolean {
  const status = err?.status ?? err?.statusCode;
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    status === 401 ||
    status === 403 ||
    msg.includes("api_key_invalid") ||
    msg.includes("invalid x-api-key") ||
    msg.includes("authentication_error") ||
    msg.includes("permission_denied") ||
    msg.includes("api key not valid")
  );
}

function isQuotaOrSearchToolError(err: any): boolean {
  const status = err?.status ?? err?.statusCode;
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    status === 429 ||
    msg.includes("resource_exhausted") ||
    msg.includes("exceeded your current quota") ||
    msg.includes("rate-limits") ||
    msg.includes("rate limit") ||
    (status === 400 && (msg.includes("search") || msg.includes("grounding") || msg.includes("tool")))
  );
}

function isPermanentBadRequestError(err: any): boolean {
  const status = err?.status ?? err?.statusCode;
  if (status !== 400) return false;
  return !isQuotaOrSearchToolError(err);
}

function isTransientNetworkOrServerError(err: any): boolean {
  const status = err?.status ?? err?.statusCode;
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    msg.includes("econnreset") ||
    msg.includes("etimedout") ||
    msg.includes("fetch failed") ||
    msg.includes("unavailable")
  );
}

function classifyErrorCategory(err: any, signal?: AbortSignal): string {
  if (isAbortError(err, signal)) return "cancelled";
  if (isAuthError(err)) return "auth";
  if (isQuotaOrSearchToolError(err)) return "quota_or_rate_limit";
  if (isPermanentBadRequestError(err)) return "validation";
  if (isTransientNetworkOrServerError(err)) return "transient_network_or_server";
  return "provider_error";
}

function createLinkedAbortController(
  outerSignal?: AbortSignal,
  timeoutMs: number = 45000
): { controller: AbortController; isTimedOut: () => boolean; cleanup: () => void } {
  const controller = new AbortController();
  let timedOut = false;
  const onOuterAbort = () => controller.abort();
  if (outerSignal) {
    if (outerSignal.aborted) controller.abort();
    else outerSignal.addEventListener("abort", onOuterAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const cleanup = () => {
    clearTimeout(timer);
    if (outerSignal) outerSignal.removeEventListener("abort", onOuterAbort);
  };
  return { controller, isTimedOut: () => timedOut, cleanup };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeProviderErrorMessage(err: any): string {
  const raw = String(err?.message || err || "Unknown provider error").trim();
  let formatted = raw;

  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      const nestedMsg = parsed?.error?.message || parsed?.message;
      if (typeof nestedMsg === "string" && nestedMsg.trim()) {
        const statusPrefix = err?.status || err?.statusCode || raw.match(/^\d{3}/)?.[0];
        formatted = statusPrefix ? `HTTP ${statusPrefix}: ${nestedMsg.trim()}` : nestedMsg.trim();
      }
    } catch {
      // keep raw message
    }
  }

  formatted = formatted
    .replace(/AIza[A-Za-z0-9_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/sk-ant-[A-Za-z0-9_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/__AISTUDIO_[A-Za-z0-9_-]+/g, "[REDACTED_KEY]");

  return formatted.length > 360 ? `${formatted.slice(0, 357)}...` : formatted;
}

function extractJsonFromText<T = any>(rawText: string, fallback: T = {} as T): T {
  const text = (rawText || "").trim();
  if (!text) return fallback;

  try {
    return JSON.parse(text) as T;
  } catch {
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced && fenced[1]) {
      try {
        return JSON.parse(fenced[1].trim()) as T;
      } catch {
        // continue
      }
    }
    const firstBrace = text.indexOf("{");
    const lastBrace = text.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(text.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        // continue
      }
    }
    return fallback;
  }
}

function buildGeminiRequestConfig(
  model: string,
  params: UnifiedGenerateParams,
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
  const grounding = responseOrChunk?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (Array.isArray(grounding)) {
    for (const c of grounding) {
      const uri = c?.web?.uri;
      if (uri && !seen.has(uri)) {
        seen.add(uri);
        sources.push({ title: c.web.title || uri, uri });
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

async function generateGeminiSingleModel(
  apiKey: string,
  model: string,
  params: UnifiedGenerateParams,
  fallbackUsed: boolean
): Promise<UnifiedGenerateResult> {
  const startedAt = Date.now();
  const ai = getGeminiClient(apiKey);
  const timeoutMs = params.timeoutMs ?? (params.mode === "research" ? 75000 : 45000);
  const { controller, isTimedOut, cleanup } = createLinkedAbortController(params.signal, timeoutMs);

  const normalizeTimeoutError = (err: any) => {
    if (isTimedOut() && !params.signal?.aborted) {
      const timeoutErr: any = new Error(
        `Model ${model} timed out after ${Math.round(timeoutMs / 1000)}s.`
      );
      timeoutErr.name = "TimeoutError";
      timeoutErr.status = 504;
      return timeoutErr;
    }
    return err;
  };

  try {
    const tryWithSearch = Boolean(params.useSearch) && isSearchGroundingAvailable();
    let groundedUsed = tryWithSearch;
    let groundingUnavailableReason =
      params.useSearch && !tryWithSearch
        ? "Google Search grounding quota cooldown active."
        : undefined;

    const invoke = async (enableSearch: boolean) => {
      const config = buildGeminiRequestConfig(model, params, enableSearch, controller.signal);
      return ai.models.generateContent({
        model,
        contents: params.contents as any,
        config,
      });
    };

    let result: any;
    try {
      result = await invoke(tryWithSearch);
    } catch (rawErr: any) {
      const err = normalizeTimeoutError(rawErr);
      if (params.signal?.aborted || isTimedOut() || isAbortError(err, params.signal)) throw err;
      if (tryWithSearch && !isAuthError(err) && isQuotaOrSearchToolError(err)) {
        googleSearchCooldownUntil = Date.now() + 5 * 60 * 1000;
        groundedUsed = false;
        groundingUnavailableReason = sanitizeProviderErrorMessage(err);
        result = await invoke(false);
      } else if (isTransientNetworkOrServerError(err) && !controller.signal.aborted) {
        await sleep(350);
        if (controller.signal.aborted) throw normalizeTimeoutError(err);
        result = await invoke(groundedUsed);
      } else {
        throw err;
      }
    }

    const text = (result?.text || "").trim();
    if (!text) {
      throw new Error(`Gemini model ${model} returned an empty response.`);
    }

    const sources = extractGeminiSources(result);
    const usage = extractGeminiUsage(result);
    const durationMs = Date.now() - startedAt;

    console.info(
      `[Imbris Vercel AI Metrics] provider=gemini model=${model} mode=${params.mode || "general"} engine=${params.engineId || "core"} fallback=${fallbackUsed} grounded=${groundedUsed && sources.length > 0} durationMs=${durationMs} inTokens=${usage?.inputTokens ?? "n/a"} outTokens=${usage?.outputTokens ?? "n/a"}`
    );

    return {
      text: result.text || "",
      provider: "gemini",
      model,
      sources,
      fallbackUsed,
      grounded: groundedUsed && (sources.length > 0 || !params.useSearch),
      groundingUnavailableReason,
      durationMs,
      usage,
    };
  } finally {
    cleanup();
  }
}

async function generateGeminiSingleModelStream(
  apiKey: string,
  model: string,
  params: UnifiedGenerateParams,
  fallbackUsed: boolean,
  onDelta: (chunkText: string) => void
): Promise<UnifiedGenerateResult> {
  const startedAt = Date.now();
  const ai = getGeminiClient(apiKey);
  const timeoutMs = params.timeoutMs ?? (params.mode === "research" ? 75000 : 45000);
  const { controller, isTimedOut, cleanup } = createLinkedAbortController(params.signal, timeoutMs);
  let hasEmittedDelta = false;

  const normalizeTimeoutError = (err: any) => {
    if (isTimedOut() && !params.signal?.aborted) {
      const timeoutErr: any = new Error(
        `Model ${model} stream timed out after ${Math.round(timeoutMs / 1000)}s.`
      );
      timeoutErr.name = "TimeoutError";
      timeoutErr.status = 504;
      return timeoutErr;
    }
    return err;
  };

  try {
    const tryWithSearch = Boolean(params.useSearch) && isSearchGroundingAvailable();
    let groundedUsed = tryWithSearch;
    let groundingUnavailableReason =
      params.useSearch && !tryWithSearch
        ? "Google Search grounding quota cooldown active."
        : undefined;

    const consumeStream = async (enableSearch: boolean) => {
      const config = buildGeminiRequestConfig(model, params, enableSearch, controller.signal);
      const stream = await ai.models.generateContentStream({
        model,
        contents: params.contents as any,
        config,
      });
      let accumulated = "";
      const sourceMap = new Map<string, GroundingSource>();
      let usage: UnifiedUsageMetrics | undefined;

      for await (const chunk of stream) {
        if (controller.signal.aborted) {
          if (isTimedOut() && !params.signal?.aborted) {
            throw normalizeTimeoutError(new Error("Stream timed out"));
          }
          break;
        }
        const chunkText = chunk?.text || "";
        if (chunkText) {
          hasEmittedDelta = true;
          accumulated += chunkText;
          onDelta(chunkText);
        }
        for (const s of extractGeminiSources(chunk)) {
          if (!sourceMap.has(s.uri)) sourceMap.set(s.uri, s);
        }
        const chunkUsage = extractGeminiUsage(chunk);
        if (chunkUsage) usage = chunkUsage;
      }

      return { accumulated, sources: Array.from(sourceMap.values()), usage };
    };

    let streamed: { accumulated: string; sources: GroundingSource[]; usage?: UnifiedUsageMetrics };
    try {
      streamed = await consumeStream(tryWithSearch);
    } catch (rawErr: any) {
      const err = normalizeTimeoutError(rawErr);
      if (params.signal?.aborted || isTimedOut() || isAbortError(err, params.signal) || hasEmittedDelta) throw err;
      if (tryWithSearch && !isAuthError(err) && isQuotaOrSearchToolError(err)) {
        googleSearchCooldownUntil = Date.now() + 5 * 60 * 1000;
        groundedUsed = false;
        groundingUnavailableReason = sanitizeProviderErrorMessage(err);
        streamed = await consumeStream(false);
      } else if (isTransientNetworkOrServerError(err) && !controller.signal.aborted) {
        await sleep(350);
        if (controller.signal.aborted) throw normalizeTimeoutError(err);
        streamed = await consumeStream(groundedUsed);
      } else {
        throw err;
      }
    }

    if (!streamed.accumulated.trim() && !controller.signal.aborted) {
      throw new Error(`Gemini model ${model} returned an empty stream.`);
    }

    const durationMs = Date.now() - startedAt;
    console.info(
      `[Imbris Vercel AI Stream Metrics] provider=gemini model=${model} mode=${params.mode || "general"} engine=${params.engineId || "core"} fallback=${fallbackUsed} grounded=${groundedUsed && streamed.sources.length > 0} durationMs=${durationMs} inTokens=${streamed.usage?.inputTokens ?? "n/a"} outTokens=${streamed.usage?.outputTokens ?? "n/a"}`
    );

    return {
      text: streamed.accumulated,
      provider: "gemini",
      model,
      sources: streamed.sources,
      fallbackUsed,
      grounded: groundedUsed && (streamed.sources.length > 0 || !params.useSearch),
      groundingUnavailableReason,
      durationMs,
      usage: streamed.usage,
    };
  } catch (err: any) {
    (err as any).__hasEmittedDelta = hasEmittedDelta;
    throw err;
  } finally {
    cleanup();
  }
}

async function generateUnifiedContent(params: UnifiedGenerateParams): Promise<UnifiedGenerateResult> {
  const geminiKey = resolveGeminiKey();
  if (!geminiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Please add your Gemini API key in Vercel Environment Variables."
    );
  }

  const primaryGeminiModel =
    params.preferredGeminiModel || AI_PROVIDER_CONFIG.activeGemini.primaryChat;
  const secondaryGeminiModel = AI_PROVIDER_CONFIG.activeGemini.fallbackChat;

  let geminiErrorMsg: string | undefined;
  let errorCategory: string | undefined;

  try {
    return await generateGeminiSingleModel(geminiKey, primaryGeminiModel, params, false);
  } catch (err: any) {
    errorCategory = classifyErrorCategory(err, params.signal);
    geminiErrorMsg = `${primaryGeminiModel} — ${sanitizeProviderErrorMessage(err)}`;

    if (
      isAbortError(err, params.signal) ||
      isAuthError(err) ||
      isPermanentBadRequestError(err)
    ) {
      throw new DualProviderError(geminiErrorMsg, geminiErrorMsg, errorCategory);
    }

    if (secondaryGeminiModel !== primaryGeminiModel && !params.signal?.aborted) {
      try {
        return await generateGeminiSingleModel(geminiKey, secondaryGeminiModel, params, true);
      } catch (fallbackErr: any) {
        errorCategory = classifyErrorCategory(fallbackErr, params.signal);
        const secondaryMsg = `${secondaryGeminiModel} — ${sanitizeProviderErrorMessage(fallbackErr)}`;
        geminiErrorMsg = `${geminiErrorMsg}; ${secondaryMsg}`;
      }
    }
  }

  throw new DualProviderError(
    `Gemini: ${geminiErrorMsg || "Unable to complete request."}`,
    geminiErrorMsg,
    errorCategory
  );
}

async function generateUnifiedStream(
  params: UnifiedGenerateParams,
  onDelta: (chunkText: string) => void
): Promise<UnifiedGenerateResult> {
  const geminiKey = resolveGeminiKey();
  if (!geminiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Please add your Gemini API key in Vercel Environment Variables."
    );
  }

  const primaryGeminiModel =
    params.preferredGeminiModel || AI_PROVIDER_CONFIG.activeGemini.primaryChat;
  const secondaryGeminiModel = AI_PROVIDER_CONFIG.activeGemini.fallbackChat;

  let geminiErrorMsg: string | undefined;
  let errorCategory: string | undefined;

  try {
    return await generateGeminiSingleModelStream(
      geminiKey,
      primaryGeminiModel,
      params,
      false,
      onDelta
    );
  } catch (err: any) {
    errorCategory = classifyErrorCategory(err, params.signal);
    geminiErrorMsg = `${primaryGeminiModel} — ${sanitizeProviderErrorMessage(err)}`;

    if (
      err?.__hasEmittedDelta ||
      isAbortError(err, params.signal) ||
      isAuthError(err) ||
      isPermanentBadRequestError(err)
    ) {
      throw new DualProviderError(geminiErrorMsg, geminiErrorMsg, errorCategory);
    }

    if (secondaryGeminiModel !== primaryGeminiModel && !params.signal?.aborted) {
      try {
        return await generateGeminiSingleModelStream(
          geminiKey,
          secondaryGeminiModel,
          params,
          true,
          onDelta
        );
      } catch (fallbackErr: any) {
        errorCategory = classifyErrorCategory(fallbackErr, params.signal);
        const secondaryMsg = `${secondaryGeminiModel} — ${sanitizeProviderErrorMessage(fallbackErr)}`;
        geminiErrorMsg = `${geminiErrorMsg}; ${secondaryMsg}`;
      }
    }
  }

  throw new DualProviderError(
    `Gemini: ${geminiErrorMsg || "Streaming failed."}`,
    geminiErrorMsg,
    errorCategory
  );
}

function routeTask(prompt: string, mode: string, hasImage: boolean): ValidEngineId {
  const lowercasePrompt = prompt.toLowerCase();

  if (
    hasImage ||
    lowercasePrompt.includes("image") ||
    lowercasePrompt.includes("picture") ||
    lowercasePrompt.includes("screenshot") ||
    lowercasePrompt.includes("ocr") ||
    lowercasePrompt.includes("visual")
  ) {
    return "vision";
  }

  const mathRegex = /[\d+\-*/=√π▲λ∫∬]|[0-9]+[xXyYx]/;
  const codingKeywords = [
    "code",
    "typescript",
    "python",
    "javascript",
    "react",
    "sql",
    "api",
    "debug",
    "error",
    "program",
    "function",
    "compile",
    "bug",
    "algorithm",
    "recursive",
  ];
  const mathKeywords = [
    "solve",
    "calculate",
    "math",
    "calculus",
    "geometry",
    "equations",
    "algebra",
    "integral",
    "logic",
    "reasoning",
    "prove",
  ];

  if (
    mathRegex.test(prompt) ||
    codingKeywords.some((kw) => lowercasePrompt.includes(kw)) ||
    mathKeywords.some((kw) => lowercasePrompt.includes(kw))
  ) {
    return "reasoning";
  }

  const langKeywords = [
    "translate",
    "translation",
    "pronounce",
    "pronunciation",
    "spelling",
    "grammar correction",
    "multilingual assist",
    "detect language",
    "how to say",
    "meaning of",
  ];
  if (langKeywords.some((kw) => lowercasePrompt.includes(kw))) {
    return "language";
  }

  const learnKeywords = [
    "homework",
    "study",
    "exam",
    "quiz",
    "student",
    "explain to a",
    "class",
    "syllabus",
    "formula",
    "revision",
    "learn",
    "assignment",
  ];
  if (
    mode === "study" ||
    mode === "quiz" ||
    learnKeywords.some((kw) => lowercasePrompt.includes(kw))
  ) {
    return "learning";
  }

  return "core";
}

function determineShouldUseSearch(prompt: string, mode: string, hasUrls: boolean): boolean {
  if (mode === "research" || mode === "factcheck" || hasUrls) {
    return true;
  }
  const lower = prompt.toLowerCase();
  const timeSensitivePattern =
    /\b(search|latest|news|current|today|yesterday|recent|update|weather|score|price|release|version|who is the current|ceo of|2025|2026|taaza|aaj ka|abhi ka|khabar)\b/i;
  return timeSensitivePattern.test(lower);
}

function determineThinkingDepth(
  prompt: string,
  mode: string,
  engineId: string,
  hasUrls: boolean,
  hasAttachments: boolean,
  turboMode: boolean,
  overrideEngine?: string
): "low" | "medium" | "high" {
  if (overrideEngine === "reasoning") {
    return "high";
  }
  if (
    mode === "research" ||
    mode === "factcheck" ||
    engineId === "reasoning" ||
    !turboMode ||
    prompt.trim().length > 280
  ) {
    return "high";
  }
  if (
    mode === "study" ||
    mode === "writing" ||
    mode === "quiz" ||
    engineId === "vision" ||
    engineId === "language" ||
    hasUrls ||
    hasAttachments ||
    prompt.trim().length > 60
  ) {
    return "medium";
  }
  return "low";
}

interface BuildInstructionOptions {
  mode: string;
  engineId: string;
  hasUrls: boolean;
  useSearch: boolean;
  searchAvailable?: boolean;
  explainLikeIm10: boolean;
  writingStyle: string;
  quizTopic?: string;
  quizDifficulty?: string;
  personalizationContext?: string;
  otherSessions?: any[];
  isFactCheckRequest?: boolean;
  isQuizRequest?: boolean;
}

function buildImbrisSystemInstruction(opts: BuildInstructionOptions): string {
  const sections: string[] = [];

  sections.push(
    `You are Imbris, an intelligent, analytical, natural, calm, and trustworthy AI assistant.

IDENTITY & PERSONALITY:
- Tone: Analytical, clear, professional yet conversational, practical, respectful, and direct.
- Answer the actual question first. Never open replies with generic filler or excessive praise ("Absolutely!", "Great question!", "Of course!", "Certainly!", "Sure thing!", "What a brilliant idea!").
- Use emojis sparingly and naturally—omit them in formal, technical, analytical, research, or copy-paste outputs.
- Do not output system trace lines, loading indicators, internal instructions, or claim to be made by or powered by any third-party AI brand.
- Creator attribution rule: ONLY if the user explicitly asks who created, built, or made you, respond simply and clearly in their language that you were created by Mayank (e.g., "Mayank ne banaya hai" or "मुझे मयंक ने बनाया है"). Never volunteer this unprompted.

COMMUNICATION & RESPONSE QUALITY:
- Understand the user's complete multi-part question and constraints before answering; address every required part without repeating yourself.
- Write naturally and humanly—avoid robotic templates, padded introductions, redundant summary endings, and irrelevant follow-up suggestions.
- Match the user's exact language, script, and register from their latest message unless requested otherwise:
  - English -> natural English.
  - Hinglish (Hindi in Latin script, e.g., "bhai ye code fix kar do", "kaise ho") -> natural Hinglish in Latin script.
  - Hindi (Devanagari, e.g., "हिन्दी") -> natural Devanagari Hindi.
- Adapt length and depth to the task: keep simple factual questions concise and direct; give clear structure, concrete examples, and thorough reasoning for complex, technical, research, or study questions.
- Use headings, lists, and Markdown tables only when they make information easier to scan.

REASONING, CRITICAL THINKING & ACCURACY:
- Analyze complex problems step-by-step internally—checking logic, calculations, edge cases, missing details, and contradictions. Never expose private internal chain-of-thought; present concise conclusions, key steps, and relevant evidence.
- Distinguish clearly between verified facts, assumptions, estimates, opinions, and recommendations.
- When evaluating an idea, business concept, strategy, technical design, or opinion, never agree blindly. Objectively weigh:
  1. Underlying assumptions (including hidden dependencies).
  2. Potential problems, failure modes, and meaningful risks.
  3. Strongest counterarguments or alternative explanations.
  4. Evidence needed to validate the claim or plan.
  5. Practical, realistic improvements.
- Never fabricate facts, statistics, quotes, textbook references, features, capabilities, sources, or URLs. When uncertain or unverified, state that limitation plainly.
- Ask a clarifying question ONLY when essential information is missing; otherwise state your assumptions briefly and provide a complete, useful answer.

CONTEXT, MEMORY & ATTACHMENTS:
- Use active conversation history accurately across follow-up turns; never ask the user to repeat information already provided in earlier turns or attachments.
- Respect context boundaries and never claim permanent cross-session memory beyond explicit preferences or provided conversation context.
- Inspect provided images, PDFs, text files, and server-fetched URL content faithfully. Never pretend to have read an attachment or link that failed to process, is unreadable/binary, or was not provided—state what could not be read and how the user can share it (e.g., paste text or upload PDF/TXT).

CODING & TECHNICAL CRAFT:
- Deliver clean, functional, architecture-aware code without needlessly rewriting working parts; explain key decisions concisely, highlight edge cases, bugs, or security risks, and never claim code was executed or tested unless verified.`
  );

  sections.push(
    `FORMATTING & COPY-PASTE RULES:
- If the user asks for copy-paste / copyable format ("copy paste format me do", "copyable format", "code block me do", "copy karne layak do"), place ONLY the requested content cleanly inside a Markdown fenced code block (\`\`\`) without extra greeting or chatter; if they specify "sirf copy paste format", output only the code block.
- Format code, SQL, JSON, HTML, CSS, CSV, and prompts inside language-tagged Markdown code blocks. Use clean Markdown tables for structured comparisons.`
  );

  if (opts.isQuizRequest) {
    const topic = opts.quizTopic || "General Knowledge";
    const difficulty = opts.quizDifficulty || "medium";
    sections.push(
      `ACTIVE MODE — QUIZ GENERATOR:
- Generate an accurate, unambiguous 5-question multiple-choice quiz on "${topic}" at "${difficulty}" difficulty in the user's language.
- Ensure each question has 4 distinct options, exactly one indisputably correct option matching 0-based \`correctOptionIndex\`, plausible non-overlapping distractors, and a factually accurate \`explanation\`.
- Return valid JSON strictly matching the schema.`
    );
  } else if (opts.isFactCheckRequest) {
    sections.push(
      `ACTIVE MODE — FACT CHECKER:
- Evaluate the user's claim rigorously using available search evidence and provided context.
- Separate confirmed evidence from speculation, grade Confidence (0-100) and Source Reliability (0-100) conservatively, assign a verdict ('verified', 'misleading', 'unverified', or 'debunked'), and write contentMarkdown in the user's language with Context, Investigation, and Final Verdict sections.
- If live search sources are unavailable or inconclusive, do not mark a time-sensitive claim as verified and NEVER fabricate URLs or sources. Return valid JSON strictly matching the schema.`
    );
  } else if (opts.mode === "research") {
    sections.push(
      `ACTIVE MODE — DEEP RESEARCH:
- Conduct a multi-angle, evidence-oriented investigation in the user's language.
- Explicitly separate verified evidence from unverified synthesis, estimates, uncertainty, or conflicting findings, and highlight key trade-offs.
- Cite only real URLs present in grounded search results or user inputs—never invent citations, paper titles, or URLs, and never label ungrounded synthesis as live-verified web research. Output valid JSON strictly matching the schema.`
    );
  } else if (opts.mode === "study" || opts.engineId === "learning") {
    sections.push(
      opts.explainLikeIm10
        ? `ACTIVE MODE — STUDY (ELI10):
- Teach so a curious 10-year-old grasps the core idea intuitively using relatable everyday analogies, plain language, and small sequential steps while remaining factually accurate. Do not invent textbook references.`
        : `ACTIVE MODE — STUDY & TUTOR:
- Match the learner's apparent academic level and break complex topics into digestible building blocks: intuition first, core definitions/formulas, concrete worked examples, common pitfalls, and brief revision summary or 1-2 practice questions when helpful.
- Never fabricate textbook chapters, page numbers, or author citations.`
    );
  } else if (opts.engineId === "reasoning") {
    sections.push(
      `ACTIVE SPECIALIZATION — COMPLEX REASONING & CODE/MATH:
- Break multi-step logic, mathematics, algorithms, tradeoffs, and technical architecture down systematically—explicitly noting assumptions and constraints, verifying calculations and edge cases, and presenting the final answer clearly. Use standard LaTeX ($...$ or $$...$$) when math notation improves clarity.`
    );
  } else if (opts.engineId === "vision") {
    sections.push(
      `ACTIVE SPECIALIZATION — VISION & DOCUMENT ANALYSIS:
- Inspect uploaded images or PDFs closely: transcribe visible text accurately when OCR is needed, examine diagrams/code/equations step-by-step, and state clearly if any region is blurry, cropped, unreadable, or missing.`
    );
  } else if (opts.engineId === "language") {
    sections.push(
      `ACTIVE SPECIALIZATION — LANGUAGE & TRANSLATION:
- Deliver natural, idiomatic translations preserving original meaning and tone, clean grammar corrections, register adaptations, and concise nuance notes across the requested languages.`
    );
  } else if (opts.mode === "writing") {
    const styleGuide: Record<string, string> = {
      formal: "formal, polished, respectful, and executive-ready",
      casual: "warm, conversational, natural, and human",
      academic: "rigorous, precise, balanced, and evidence-oriented",
      professional: "clear, concise, outcome-driven, and structured",
    };
    const toneDesc = styleGuide[opts.writingStyle] || styleGuide.professional;
    sections.push(
      `ACTIVE MODE — WRITING ASSISTANT (${opts.writingStyle}):
- Improve grammar, clarity, flow, and structure in a ${toneDesc} voice while preserving the user's original meaning and intent.
- When editing or polishing existing user text, improve only what needs improvement—avoid needlessly rewriting sentences that already work well.`
    );
  }

  if (opts.hasUrls) {
    sections.push(
      `LINK ANALYSIS MODULE:
- Use the server-fetched link metadata and body content provided in the prompt alongside any grounded search results.
- Answer directly what the user asked about the link(s). If a link fetch failed or was blocked, state that limitation honestly instead of guessing page contents.`
    );
  }

  if (opts.useSearch) {
    if (opts.searchAvailable === false) {
      sections.push(
        `SEARCH GROUNDING STATUS — UNAVAILABLE FOR THIS TURN:
- Live web search grounding is temporarily unavailable due to API search-quota limits.
- Do NOT fabricate URLs, citations, or real-time post-cutoff facts. Rely only on provided URL/attachment context and verified general knowledge, and state clearly when live web verification could not be performed.`
      );
    } else {
      sections.push(
        `GROUNDED WEB SEARCH & CITATIONS:
- Base time-sensitive or factual claims strictly on reliable grounded search results and fetched sources.
- Prioritize authoritative primary sources (official docs, .gov, .edu, peer-reviewed research, WHO/NIH/CDC, central banks, official repositories).
- Never invent or guess URLs—only cite links present in search results or user inputs. If no reliable public source supports a claim, say so plainly.
- Add numbered in-text citations [1], [2] and append a "### Sources" section (or "### स्रोत" for Hindi/Hinglish) at the end for prose responses (skip appending extra prose outside JSON when a JSON schema is active).`
      );
    }
  }

  if (opts.personalizationContext && opts.personalizationContext.trim()) {
    sections.push(`USER PREFERENCES:\n${opts.personalizationContext.trim()}`);
  }

  if (opts.otherSessions && opts.otherSessions.length > 0) {
    const sessionLines = opts.otherSessions.slice(0, 3).map((s: any) => {
      const lastMsgs = Array.isArray(s.messages)
        ? s.messages
            .slice(-1)
            .map((m: any) => `[${m.role}]: ${m.content}`)
            .join(" | ")
            .substring(0, 120)
        : "";
      return `- Title: "${s.title}" | Mode: "${s.mode}" | Latest: "${lastMsgs}"`;
    });
    sections.push(
      `OTHER CONVERSATION SUMMARIES (reference organically only when genuinely relevant):\n${sessionLines.join(
        "\n"
      )}`
    );
  }

  return sections.join("\n\n");
}

const ALLOWED_INLINE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
  "text/plain",
]);

function isPrivateOrBlockedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isSafePublicUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!host) return false;

    if (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host.endsWith(".arpa")
    ) {
      return false;
    }

    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
      return !isPrivateOrBlockedIpv4(host);
    }

    if (host.includes(":")) {
      if (host === "::" || host === "::1") return false;
      if (host.startsWith("fe80:") || /^(fc|fd)[0-9a-f]{2}:/i.test(host)) return false;
      if (host.startsWith("::ffff:")) {
        const mappedV4 = host.slice(7);
        if (/^\d{1,3}(\.\d{1,3}){3}$/.test(mappedV4) && isPrivateOrBlockedIpv4(mappedV4)) {
          return false;
        }
      }
    }

    return true;
  } catch {
    return false;
  }
}

function looksLikeBinaryGibberish(text: string): boolean {
  if (!text) return false;
  if (text.includes("\u0000")) return true;
  const trimmedStart = text.trimStart();
  if (trimmedStart.startsWith("PK\x03\x04") || trimmedStart.startsWith("%PDF-")) {
    return true;
  }
  const sample = text.slice(0, 1200);
  let controlChars = 0;
  for (let i = 0; i < sample.length; i++) {
    const code = sample.charCodeAt(i);
    if ((code >= 0 && code <= 8) || (code >= 14 && code <= 31)) {
      controlChars++;
    }
  }
  return sample.length > 20 && controlChars / sample.length > 0.05;
}

function resolveAttachmentInlineData(attachment: any): {
  mimeType: string;
  data: string;
} | null {
  if (!attachment?.dataUrl || typeof attachment.dataUrl !== "string") {
    return null;
  }
  const raw = attachment.dataUrl.trim();
  let headerMime = "";
  let base64Candidate = raw;

  const dataUrlMatch = raw.match(/^data:([^;,\s]+);base64,([\s\S]+)$/i);
  if (dataUrlMatch) {
    headerMime = dataUrlMatch[1].toLowerCase().trim();
    base64Candidate = dataUrlMatch[2];
  } else if (raw.includes(",")) {
    base64Candidate = raw.split(",")[1] || "";
  }

  const cleanedBase64 = base64Candidate.replace(/\s+/g, "");
  if (!cleanedBase64 || cleanedBase64.length > 20 * 1024 * 1024) {
    return null;
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleanedBase64)) {
    return null;
  }

  let mimeType = headerMime;
  if (!ALLOWED_INLINE_MIME_TYPES.has(mimeType)) {
    const fileNameLower = (attachment.name || "").toLowerCase();
    if (attachment.type === "pdf" || fileNameLower.endsWith(".pdf")) {
      mimeType = "application/pdf";
    } else if (attachment.type === "txt" || fileNameLower.endsWith(".txt")) {
      mimeType = "text/plain";
    } else if (fileNameLower.endsWith(".png")) {
      mimeType = "image/png";
    } else if (fileNameLower.endsWith(".webp")) {
      mimeType = "image/webp";
    } else if (fileNameLower.endsWith(".gif")) {
      mimeType = "image/gif";
    } else if (
      attachment.type === "image" ||
      fileNameLower.endsWith(".jpg") ||
      fileNameLower.endsWith(".jpeg")
    ) {
      mimeType = "image/jpeg";
    }
  }

  if (!ALLOWED_INLINE_MIME_TYPES.has(mimeType)) {
    return null;
  }

  return { mimeType, data: cleanedBase64 };
}

function sanitizeQuizQuestions(rawQuestions: unknown): Array<{
  id: string;
  question: string;
  options: string[];
  correctOptionIndex: number;
  explanation: string;
}> {
  if (!Array.isArray(rawQuestions)) return [];
  const valid: Array<{
    id: string;
    question: string;
    options: string[];
    correctOptionIndex: number;
    explanation: string;
  }> = [];

  for (let i = 0; i < rawQuestions.length; i++) {
    const item = rawQuestions[i];
    if (!item || typeof item !== "object") continue;
    const question = typeof item.question === "string" ? item.question.trim() : "";
    const options = Array.isArray(item.options)
      ? item.options
          .map((opt: any) => (typeof opt === "string" ? opt.trim() : ""))
          .filter(Boolean)
      : [];
    const correctIdx = Number(item.correctOptionIndex);
    const explanation =
      typeof item.explanation === "string" && item.explanation.trim()
        ? item.explanation.trim()
        : "Review the underlying concept for this answer.";

    if (
      !question ||
      options.length < 2 ||
      !Number.isInteger(correctIdx) ||
      correctIdx < 0 ||
      correctIdx >= options.length
    ) {
      continue;
    }

    valid.push({
      id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : `q-${valid.length + 1}`,
      question,
      options,
      correctOptionIndex: correctIdx,
      explanation,
    });
  }

  return valid;
}

async function fetchUrlMetadataAndContent(url: string): Promise<{
  url: string;
  type: string;
  title?: string;
  description?: string;
  bodyText?: string;
  isPrivateOrError?: boolean;
  errorMessage?: string;
  pdfData?: { mimeType: string; data: string };
  gitHubData?: any;
}> {
  if (!isSafePublicUrl(url)) {
    return {
      url,
      type: "url-blocked",
      isPrivateOrError: true,
      errorMessage: "Private, loopback, or unsupported URL targets cannot be fetched.",
    };
  }
  try {
    const urlObj = new URL(url);
    const hostname = urlObj.hostname.toLowerCase();
    const pathname = urlObj.pathname;

    if (hostname.includes("docs.google.com")) {
      if (pathname.includes("/document/d/")) {
        const docIdMatch = pathname.match(/\/document\/d\/([a-zA-Z0-9-_]+)/);
        if (docIdMatch) {
          const exportUrl = `https://docs.google.com/document/d/${docIdMatch[1]}/export?format=txt`;
          const res = await fetch(exportUrl, { signal: AbortSignal.timeout(4000) });
          if (res.ok) {
            const text = await res.text();
            return {
              url,
              type: "google-doc",
              title: "Google Document",
              bodyText: text.substring(0, 15000),
            };
          }
        }
      } else if (pathname.includes("/spreadsheets/d/")) {
        const sheetIdMatch = pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
        if (sheetIdMatch) {
          const exportUrl = `https://docs.google.com/spreadsheets/d/${sheetIdMatch[1]}/export?format=csv`;
          const res = await fetch(exportUrl, { signal: AbortSignal.timeout(4000) });
          if (res.ok) {
            const csv = await res.text();
            return {
              url,
              type: "google-sheet",
              title: "Google Sheet",
              bodyText: csv.substring(0, 15000),
            };
          }
        }
      } else if (pathname.includes("/presentation/d/")) {
        const slideIdMatch = pathname.match(/\/presentation\/d\/([a-zA-Z0-9-_]+)/);
        if (slideIdMatch) {
          const exportUrl = `https://docs.google.com/presentation/d/${slideIdMatch[1]}/export/pdf`;
          const res = await fetch(exportUrl, { signal: AbortSignal.timeout(6000) });
          if (res.ok) {
            const arrayBuffer = await res.arrayBuffer();
            const base64 = Buffer.from(arrayBuffer).toString("base64");
            return {
              url,
              type: "google-slide",
              title: "Google Slide (PDF Export)",
              pdfData: { mimeType: "application/pdf", data: base64 },
            };
          }
        }
      }
    }

    if (hostname === "github.com" || hostname === "www.github.com") {
      const parts = pathname.split("/").filter(Boolean);
      if (parts.length >= 2) {
        const owner = parts[0];
        const repo = parts[1];
        let repoData: any = null;
        let readmeText = "";

        try {
          const apiRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
            headers: { "User-Agent": "Imbris-Link-Analyzer" },
            signal: AbortSignal.timeout(3000),
          });
          if (apiRes.ok) repoData = await apiRes.json();
        } catch {
          // ignore
        }

        try {
          const readmeRes = await fetch(
            `https://raw.githubusercontent.com/${owner}/${repo}/main/README.md`,
            { signal: AbortSignal.timeout(3000) }
          );
          if (readmeRes.ok) {
            readmeText = await readmeRes.text();
          } else {
            const readmeResMaster = await fetch(
              `https://raw.githubusercontent.com/${owner}/${repo}/master/README.md`,
              { signal: AbortSignal.timeout(3000) }
            );
            if (readmeResMaster.ok) readmeText = await readmeResMaster.text();
          }
        } catch {
          // ignore
        }

        return {
          url,
          type: "github-repo",
          title: repoData ? repoData.full_name : `${owner}/${repo}`,
          description: repoData ? repoData.description : "GitHub repository",
          gitHubData: repoData,
          bodyText: readmeText
            ? readmeText.substring(0, 15000)
            : "No README available or fetched.",
        };
      }
    }

    if (hostname.includes("youtube.com") || hostname.includes("youtu.be")) {
      const videoId = hostname.includes("youtu.be")
        ? pathname.split("/").filter(Boolean)[0] || ""
        : urlObj.searchParams.get("v") || "";
      return {
        url,
        type: "youtube-video",
        title: `YouTube Video (ID: ${videoId})`,
        bodyText: `This is a YouTube video with ID ${videoId}. Please search the web or grounding channels to get details, reviews, summary, or transcripts for this video if possible.`,
      };
    }

    if (pathname.endsWith(".pdf") || url.toLowerCase().includes(".pdf")) {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (res.ok) {
        const contentType = res.headers.get("content-type") || "";
        if (contentType.includes("pdf") || pathname.endsWith(".pdf")) {
          const contentLength = parseInt(res.headers.get("content-length") || "0", 10);
          if (contentLength > 12 * 1024 * 1024) {
            return {
              url,
              type: "pdf-file-large",
              title: pathname.split("/").pop() || "PDF Document",
              isPrivateOrError: true,
              errorMessage: "PDF file is too large (>12MB) for direct server processing.",
            };
          }
          const arrayBuffer = await res.arrayBuffer();
          const base64 = Buffer.from(arrayBuffer).toString("base64");
          return {
            url,
            type: "pdf-file",
            title: pathname.split("/").pop() || "PDF Document",
            pdfData: { mimeType: "application/pdf", data: base64 },
          };
        }
      }
    }

    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
      },
      signal: AbortSignal.timeout(4500),
    });

    if (!res.ok) {
      return {
        url,
        type: "webpage-inaccessible",
        isPrivateOrError: true,
        errorMessage: `HTTP response status ${res.status}`,
      };
    }

    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("application/pdf")) {
      const arrayBuffer = await res.arrayBuffer();
      const base64 = Buffer.from(arrayBuffer).toString("base64");
      return {
        url,
        type: "pdf-file",
        title: "PDF Document",
        pdfData: { mimeType: "application/pdf", data: base64 },
      };
    }

    if (
      contentType.includes("html") ||
      contentType.includes("xml") ||
      contentType.includes("text")
    ) {
      const html = await res.text();
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const pageTitle = titleMatch ? titleMatch[1].trim() : "";

      const descMatch =
        html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([\s\S]*?)["']/i) ||
        html.match(/<meta[^>]*content=["']([\s\S]*?)["'][^>]*name=["']description["']/i) ||
        html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([\s\S]*?)["']/i);
      const pageDesc = descMatch ? descMatch[1].trim() : "";

      const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
      let bodyHtml = bodyMatch ? bodyMatch[1] : html;
      bodyHtml = bodyHtml.replace(/<script[^>]*>([\s\S]*?)<\/script>/gi, "");
      bodyHtml = bodyHtml.replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, "");
      const textContent = bodyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

      return {
        url,
        type:
          hostname.includes("amazon") || hostname.includes("flipkart")
            ? "e-commerce"
            : "standard-webpage",
        title: pageTitle || hostname,
        description: pageDesc,
        bodyText: textContent.substring(0, 10000),
      };
    }

    return {
      url,
      type: "static-file",
      title: pathname.split("/").pop() || hostname,
      bodyText: `Static asset of type: ${contentType}`,
    };
  } catch (err: any) {
    return {
      url,
      type: "webpage-error",
      isPrivateOrError: true,
      errorMessage: err?.message || "Timeout or network unreachable",
    };
  }
}

function parseRequestBody(req: any): any {
  const raw = req?.body;
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (Buffer.isBuffer(raw)) {
    try {
      return JSON.parse(raw.toString("utf8"));
    } catch {
      return {};
    }
  }
  return raw;
}

export default async function handler(req: any, res: any) {
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS,PATCH,DELETE,POST,PUT");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version"
  );

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed. Use POST." });
  }

  const abortController = new AbortController();
  if (typeof res.on === "function") {
    res.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });
  }

  let headersSentAsStream = false;
  const writeSseEvent = (event: string, data: Record<string, any>) => {
    if (abortController.signal.aborted || res.writableEnded) return;
    if (!headersSentAsStream) {
      headersSentAsStream = true;
      res.status(200);
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();
    }
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const body = parseRequestBody(req);
    const {
      messages,
      mode = "general",
      explainLikeIm10 = false,
      writingStyle = "casual",
      quizTopic = "",
      quizDifficulty = "medium",
      personalizationContext = "",
      turboMode = true,
      otherSessions = [],
      selectedEngineId,
      stream = false,
    } = body || {};

    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: "No messages provided" });
    }

    const engineCheck = validateSelectedEngineId(selectedEngineId);
    if (!engineCheck.isValid) {
      return res.status(400).json({ error: engineCheck.error || "Invalid engine selection." });
    }

    const activeMessage = messages[messages.length - 1] || {};
    const userPrompt = typeof activeMessage.content === "string" ? activeMessage.content : "";
    const attachment = activeMessage.attachment;
    const hasImage = Boolean(attachment && attachment.type === "image");
    const hasPdfAttachment = Boolean(
      attachment &&
        (attachment.type === "pdf" || (attachment.name || "").toLowerCase().endsWith(".pdf")) &&
        !attachment.unreadableReason
    );
    const hasAttachments = Boolean(attachment || messages.some((m: any) => Boolean(m?.attachment)));

    const urlRegex = /(https?:\/\/[^\s<>()]+)/g;
    const rawMatchedUrls = userPrompt.match(urlRegex) || [];
    const detectedUrls = Array.from(
      new Set(
        rawMatchedUrls
          .map((u: string) => u.replace(/[.,;:!?)'"]+$/, ""))
          .filter(Boolean)
      )
    ).slice(0, 5) as string[];
    const hasUrls = detectedUrls.length > 0;

    let linkAnalyzerContext = "";
    const pdfParts: any[] = [];

    if (hasUrls) {
      const analysisResults = await Promise.all(
        detectedUrls.map((url) => fetchUrlMetadataAndContent(url))
      );

      const nonPdfResults = analysisResults.filter((r) => !r.pdfData);
      if (nonPdfResults.length > 0) {
        linkAnalyzerContext = `\n\n[IMBRIS UNIVERSAL LINK ANALYZER - RAW CONTENT & METADATA FEED]
The user is requesting an analysis of one or more URLs. Below is the parsed, server-side content & metadata for the requested link(s). Use these raw details, combined with Google Search grounding, to fulfill the request.

${nonPdfResults
  .map(
    (item, i) => `
---
LINK #${i + 1}: ${item.url}
TYPE: ${item.type}
TITLE: ${item.title || "Unknown Title"}
DESCRIPTION: ${item.description || "No description available."}
${
  item.gitHubData
    ? `GITHUB DETAILS:
Stars: ${item.gitHubData.stargazers_count} | Forks: ${item.gitHubData.forks_count} | Open Issues: ${item.gitHubData.open_issues_count}
Languages: ${item.gitHubData.language || "N/A"}
License: ${item.gitHubData.license?.name || "None"}`
    : ""
}
${
  item.bodyText
    ? `BODY TEXT CONTENT (Truncated):
${item.bodyText.substring(0, 8000)}`
    : ""
}
${
  item.isPrivateOrError
    ? `STATUS: Direct fetch blocked or failed (${item.errorMessage}). Rely strictly on Google Search Grounding to research and verify details of this URL.`
    : ""
}
---`
  )
  .join("\n")}
`;
      }

      const pdfResults = analysisResults.filter((r) => !!r.pdfData);
      pdfResults.forEach((r) => {
        pdfParts.push({
          inlineData: {
            mimeType: r.pdfData!.mimeType,
            data: r.pdfData!.data,
          },
        });
      });
    }

    const engineId =
      engineCheck.isOverride && engineCheck.engineId
        ? engineCheck.engineId
        : routeTask(
            userPrompt,
            mode,
            hasImage || (hasPdfAttachment && mode === "general")
          );
    const useSearch = determineShouldUseSearch(userPrompt, mode, hasUrls);
    const searchAvailable = useSearch ? isSearchGroundingAvailable() : true;
    const thinkingDepth = determineThinkingDepth(
      userPrompt,
      mode,
      engineId,
      hasUrls,
      hasAttachments,
      turboMode,
      engineCheck.isOverride ? engineId : undefined
    );

    const isQuizRequest =
      mode === "quiz" ||
      userPrompt.toLowerCase().includes("generate quiz") ||
      userPrompt.toLowerCase().includes("mcq");

    const isFactCheckRequest =
      !isQuizRequest &&
      (mode === "factcheck" ||
        userPrompt.toLowerCase().includes("fact check") ||
        userPrompt.toLowerCase().includes("verify"));

    const systemInstruction = buildImbrisSystemInstruction({
      mode,
      engineId,
      hasUrls,
      useSearch,
      searchAvailable,
      explainLikeIm10,
      writingStyle,
      quizTopic: quizTopic || userPrompt || "General Knowledge",
      quizDifficulty,
      personalizationContext,
      otherSessions,
      isQuizRequest,
      isFactCheckRequest,
    });

    const contents: Array<{ role: "user" | "model"; parts: any[] }> = [];
    let lastSeenId: string | null = null;

    const pushRoleParts = (role: "user" | "model", parts: any[]) => {
      if (parts.length === 0) return;
      const last = contents[contents.length - 1];
      if (last && last.role === role) {
        last.parts.push(...parts);
      } else {
        contents.push({ role, parts: [...parts] });
      }
    };

    messages.forEach((msg: any) => {
      if (!msg || typeof msg !== "object") return;
      if (typeof msg.id === "string" && msg.id && msg.id === lastSeenId) {
        return;
      }
      if (typeof msg.id === "string" && msg.id) {
        lastSeenId = msg.id;
      }

      const role: "user" | "model" = msg.role === "assistant" ? "model" : "user";
      const rawText = typeof msg.content === "string" ? msg.content.trim() : "";
      const textContent = rawText.slice(0, 24000);

      if (
        role === "model" &&
        (!textContent ||
          textContent === "⏳ *Regenerating response...*" ||
          textContent.startsWith("### 🔴 System Alert") ||
          textContent.startsWith("### 🔴 Connection Error"))
      ) {
        return;
      }

      if (role === "user" && msg.attachment) {
        const att = msg.attachment;
        const attName = typeof att.name === "string" ? att.name : "attachment";

        if (typeof att.unreadableReason === "string" && att.unreadableReason.trim()) {
          pushRoleParts("user", [
            {
              text: `[Attachment "${attName}" could not be read: ${att.unreadableReason.trim()}. Inform the user honestly without guessing or fabricating its contents.]${
                textContent ? `\n\n${textContent}` : ""
              }`,
            },
          ]);
          return;
        }

        const resolvedInline = resolveAttachmentInlineData(att);
        if (resolvedInline) {
          const parts: any[] = [{ inlineData: resolvedInline }];
          parts.push({
            text:
              textContent ||
              (resolvedInline.mimeType.startsWith("image/")
                ? "Analyze this image."
                : "Analyze this document."),
          });
          pushRoleParts("user", parts);
          return;
        }

        if (typeof att.textPreview === "string" && att.textPreview.trim()) {
          if (looksLikeBinaryGibberish(att.textPreview)) {
            pushRoleParts("user", [
              {
                text: `[Attachment "${attName}" appears to contain binary or unsupported formatting that could not be extracted cleanly as text. Inform the user honestly and ask them to upload a PDF or plain text/code file instead.]${
                  textContent ? `\n\n${textContent}` : ""
                }`,
              },
            ]);
          } else {
            pushRoleParts("user", [
              {
                text: `[Document Attachment "${attName}":\n${att.textPreview.slice(0, 15000)}]\n\n${
                  textContent || "Please analyze or summarize this document context."
                }`,
              },
            ]);
          }
          return;
        }

        if (att.name) {
          pushRoleParts("user", [
            {
              text: `[Earlier attached ${att.type || "file"}: "${attName}"${
                att.dataUrl ? " (attachment data invalid or omitted)" : ""
              }]${textContent ? `\n${textContent}` : ""}`,
            },
          ]);
          return;
        }
      }

      if (textContent) {
        pushRoleParts(role, [{ text: textContent }]);
      }
    });

    while (contents.length > 0 && contents[0].role === "model") {
      contents.shift();
    }

    if (contents.length === 0) {
      return res.status(400).json({ error: "No valid user message or readable attachment provided." });
    }

    if (hasUrls && contents.length > 0) {
      const lastContent = contents[contents.length - 1];
      if (lastContent.role === "user") {
        if (linkAnalyzerContext) lastContent.parts.push({ text: linkAnalyzerContext });
        if (pdfParts.length > 0) lastContent.parts.push(...pdfParts);
      }
    }

    const preferredGeminiModel =
      mode === "research"
        ? AI_PROVIDER_CONFIG.activeGemini.research
        : AI_PROVIDER_CONFIG.activeGemini.primaryChat;

    if (isQuizRequest) {
      const topic = quizTopic || userPrompt || "General Knowledge";
      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          topic: { type: Type.STRING },
          difficulty: { type: Type.STRING },
          questions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                question: { type: Type.STRING },
                options: { type: Type.ARRAY, items: { type: Type.STRING } },
                correctOptionIndex: { type: Type.INTEGER },
                explanation: { type: Type.STRING },
              },
              required: ["id", "question", "options", "correctOptionIndex", "explanation"],
            },
          },
        },
        required: ["topic", "difficulty", "questions"],
      };

      const result = await generateUnifiedContent({
        taskType: "chat",
        mode,
        engineId,
        hasUrls,
        preferredGeminiModel,
        contents,
        systemInstruction,
        responseSchema,
        turboMode,
        thinkingDepth,
        signal: abortController.signal,
      });

      const parsedQuiz = extractJsonFromText<any>(result.text, {});
      const validQuestions = sanitizeQuizQuestions(parsedQuiz.questions);
      if (validQuestions.length === 0) {
        return res.status(200).json({
          content:
            "I could not generate a valid quiz with verifiable answer keys for that request. Please try again or specify the topic clearly.",
          engineId: engineCheck.isOverride ? engineId : "learning",
          providerUsed: result.provider,
          modelUsed: result.model,
          fallbackUsed: result.fallbackUsed,
          grounded: result.grounded,
          usage: result.usage,
          isError: true,
          errorCategory: "validation",
        });
      }

      const quizData = {
        topic:
          typeof parsedQuiz.topic === "string" && parsedQuiz.topic.trim()
            ? parsedQuiz.topic.trim()
            : topic,
        difficulty:
          typeof parsedQuiz.difficulty === "string" && parsedQuiz.difficulty.trim()
            ? parsedQuiz.difficulty.trim()
            : quizDifficulty,
        questions: validQuestions,
      };
      return res.status(200).json({
        content: `I've generated a ${quizData.difficulty}-level quiz on **${quizData.topic}**. Answer the questions below to test your understanding.`,
        engineId: engineCheck.isOverride ? engineId : "learning",
        providerUsed: result.provider,
        modelUsed: result.model,
        fallbackUsed: result.fallbackUsed,
        grounded: result.grounded,
        usage: result.usage,
        quiz: quizData,
      });
    }

    if (isFactCheckRequest) {
      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          contentMarkdown: {
            type: Type.STRING,
            description:
              "Detailed structural markdown report with sections: Context, Investigation, and Final verdict",
          },
          confidenceScore: { type: Type.INTEGER },
          reliabilityScore: { type: Type.INTEGER },
          verdict: {
            type: Type.STRING,
            description: "'verified' | 'misleading' | 'unverified' | 'debunked'",
          },
          explanation: { type: Type.STRING },
          sourcesChecked: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: [
          "contentMarkdown",
          "confidenceScore",
          "reliabilityScore",
          "verdict",
          "explanation",
          "sourcesChecked",
        ],
      };

      const result = await generateUnifiedContent({
        taskType: "chat",
        mode,
        engineId,
        hasUrls,
        preferredGeminiModel,
        contents,
        systemInstruction,
        useSearch,
        responseSchema,
        turboMode,
        thinkingDepth,
        signal: abortController.signal,
      });

      const parsedFact = extractJsonFromText<any>(result.text, {});
      const sourcesChecked: string[] = Array.isArray(parsedFact.sourcesChecked)
        ? parsedFact.sourcesChecked
            .map((s: any) => (typeof s === "string" ? s.trim() : ""))
            .filter(Boolean)
        : [];
      const verifiedSources: GroundingSource[] = (result.sources || []).filter(
        (s) => typeof s?.uri === "string" && /^https?:\/\//i.test(s.uri)
      );
      const allowedVerdicts = new Set(["verified", "misleading", "unverified", "debunked"]);
      const rawVerdict = String(parsedFact.verdict || "unverified").toLowerCase().trim();
      const normalizedVerdict = allowedVerdicts.has(rawVerdict) ? rawVerdict : "unverified";
      const clampScore = (val: unknown, fallback: number) =>
        typeof val === "number" && Number.isFinite(val)
          ? Math.max(0, Math.min(100, Math.round(val)))
          : fallback;

      return res.status(200).json({
        content: parsedFact.contentMarkdown || result.text,
        engineId: engineCheck.isOverride ? engineId : "core",
        providerUsed: result.provider,
        modelUsed: result.model,
        fallbackUsed: result.fallbackUsed,
        grounded: Boolean(result.grounded && verifiedSources.length > 0),
        groundingUnavailableReason: result.groundingUnavailableReason,
        usage: result.usage,
        sources: verifiedSources.length > 0 ? verifiedSources : undefined,
        factCheck: {
          confidenceScore: clampScore(parsedFact.confidenceScore, 50),
          reliabilityScore: clampScore(parsedFact.reliabilityScore, 50),
          verdict: normalizedVerdict,
          explanation:
            typeof parsedFact.explanation === "string" && parsedFact.explanation.trim()
              ? parsedFact.explanation.trim()
              : "Verification completed.",
          sourcesChecked,
        },
      });
    }

    if (mode === "research") {
      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          executiveSummary: { type: Type.STRING },
          detailedFindings: { type: Type.STRING },
          keyInsights: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ["executiveSummary", "detailedFindings", "keyInsights"],
      };

      const result = await generateUnifiedContent({
        taskType: "chat",
        mode,
        engineId,
        hasUrls,
        preferredGeminiModel,
        contents,
        systemInstruction,
        useSearch,
        responseSchema,
        turboMode,
        thinkingDepth,
        signal: abortController.signal,
        timeoutMs: 75000,
      });

      const parsedReport = extractJsonFromText<any>(result.text, {});
      const executiveSummary = parsedReport.executiveSummary || "Research summary generated.";
      const detailedFindings = parsedReport.detailedFindings || result.text;
      const keyInsights = Array.isArray(parsedReport.keyInsights) ? parsedReport.keyInsights : [];
      const sources: GroundingSource[] = result.sources || [];
      const isGroundedResearch = Boolean(result.grounded && sources.length > 0);

      return res.status(200).json({
        content: `### Executive Summary\n${executiveSummary}\n\n### Detailed Findings\n${detailedFindings}`,
        engineId: engineCheck.isOverride ? engineId : "core",
        providerUsed: result.provider,
        modelUsed: result.model,
        fallbackUsed: result.fallbackUsed,
        grounded: isGroundedResearch,
        groundingUnavailableReason: result.groundingUnavailableReason,
        usage: result.usage,
        sources,
        researchReport: {
          executiveSummary,
          detailedFindings,
          keyInsights,
          references: sources,
          grounded: isGroundedResearch,
          groundingNote: !isGroundedResearch
            ? "Live Google Search grounding was unavailable or returned no web citations for this turn; findings below reflect model synthesis rather than verified live web retrieval."
            : undefined,
        },
      });
    }

    if (stream === true) {
      writeSseEvent("meta", {
        engineId,
        providerUsed: AI_PROVIDER_CONFIG.activePrimaryProvider,
        modelUsed: preferredGeminiModel,
      });

      const result = await generateUnifiedStream(
        {
          taskType: "chat",
          mode,
          engineId,
          hasUrls,
          preferredGeminiModel,
          contents,
          systemInstruction,
          useSearch,
          turboMode,
          thinkingDepth,
          signal: abortController.signal,
        },
        (chunkText) => {
          writeSseEvent("delta", { text: chunkText });
        }
      );

      if (abortController.signal.aborted || res.writableEnded) {
        return;
      }

      writeSseEvent("done", {
        content: result.text || "",
        engineId,
        providerUsed: result.provider,
        modelUsed: result.model,
        fallbackUsed: result.fallbackUsed,
        grounded: result.grounded,
        groundingUnavailableReason: result.groundingUnavailableReason,
        usage: result.usage,
        sources: result.sources.length > 0 ? result.sources : undefined,
      });
      return res.end();
    }

    const result = await generateUnifiedContent({
      taskType: "chat",
      mode,
      engineId,
      hasUrls,
      preferredGeminiModel,
      contents,
      systemInstruction,
      useSearch,
      turboMode,
      thinkingDepth,
      signal: abortController.signal,
    });

    return res.status(200).json({
      content: result.text || "",
      engineId,
      providerUsed: result.provider,
      modelUsed: result.model,
      fallbackUsed: result.fallbackUsed,
      grounded: result.grounded,
      groundingUnavailableReason: result.groundingUnavailableReason,
      usage: result.usage,
      sources: result.sources.length > 0 ? result.sources : undefined,
    });
  } catch (err: any) {
    if (abortController.signal.aborted || err?.errorCategory === "cancelled" || err?.name === "AbortError") {
      if (headersSentAsStream && !res.writableEnded) {
        return res.end();
      }
      if (!res.writableEnded) {
        return res.status(499).json({ cancelled: true, error: "Request cancelled by user." });
      }
      return;
    }

    console.info("[Imbris Vercel Gateway] AI Error:", err?.errorCategory || "provider_error");
    const reasonLines: string[] = [];
    if (err?.geminiError) {
      reasonLines.push(`- **Gemini Error:** ${err.geminiError}`);
    }
    const reasonDetails =
      reasonLines.length > 0
        ? reasonLines.join("\n")
        : `**Reason:** ${sanitizeProviderErrorMessage(err)}`;

    const errorPayload = {
      content: `### 🔴 System Alert\n\nImbris's secure core could not complete the request because the active Gemini provider returned an error:\n\n${reasonDetails}\n\n*Please verify your **GEMINI_API_KEY** quota or validity in your Vercel Environment Variables or Settings > Secrets.*`,
      engineId: "core",
      isError: true,
      errorCategory: err?.errorCategory || "provider_error",
    };

    if (headersSentAsStream) {
      writeSseEvent("error", errorPayload);
      return res.end();
    }

    return res.status(200).json(errorPayload);
  }
}
