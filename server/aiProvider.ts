/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { AI_PROVIDER_CONFIG, AIProviderName } from "./modelConfig";

export type { AIProviderName };
export type AIProviderPreference = "auto" | AIProviderName;

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface UnifiedPart {
  text?: string;
  inlineData?: {
    mimeType: string;
    data: string;
  };
}

export interface UnifiedContent {
  role: "user" | "model";
  parts: UnifiedPart[];
}

export interface UnifiedUsageMetrics {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface UnifiedGenerateParams {
  contents: UnifiedContent[];
  systemInstruction?: string;
  taskType?: "chat" | "title";
  mode?: string;
  engineId?: string;
  hasUrls?: boolean;
  requestedProvider?: AIProviderPreference;
  preferredGeminiModel?: string;
  turboMode?: boolean;
  thinkingDepth?: "low" | "medium" | "high";
  useSearch?: boolean;
  responseSchema?: any;
  temperature?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface UnifiedGenerateResult {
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

export function normalizeProviderPreference(val: unknown): AIProviderPreference {
  if (val === "gemini" || val === "anthropic" || val === "auto") {
    return val;
  }
  return "auto";
}

/**
 * Resolves available provider API keys independently from environment secrets.
 */
export function resolveProviderKeys(): {
  geminiKey: string | null;
  anthropicKey: string | null;
} {
  const rawGemini = (process.env.GEMINI_API_KEY || "").trim();
  const rawAnthropic = (process.env.ANTHROPIC_API_KEY || "").trim();

  let geminiKey: string | null = null;
  let anthropicKey: string | null = isConfiguredSecret(rawAnthropic) ? rawAnthropic : null;

  if (isConfiguredSecret(rawGemini)) {
    if (rawGemini.startsWith("sk-ant-")) {
      if (!anthropicKey) {
        anthropicKey = rawGemini;
      }
    } else {
      geminiKey = rawGemini;
    }
  }

  return { geminiKey, anthropicKey };
}

export function getProviderAvailability(): {
  gemini: boolean;
  anthropic: boolean;
  anthropicConfigured: boolean;
  anthropicEnabled: boolean;
  activePrimaryProvider: AIProviderName;
  activeModels: typeof AI_PROVIDER_CONFIG.activeGemini;
} {
  const { geminiKey, anthropicKey } = resolveProviderKeys();
  const anthropicEnabled = AI_PROVIDER_CONFIG.providers.anthropic.enabled;
  return {
    gemini: Boolean(geminiKey) && AI_PROVIDER_CONFIG.providers.gemini.enabled,
    anthropic: anthropicEnabled && Boolean(anthropicKey),
    anthropicConfigured: Boolean(anthropicKey),
    anthropicEnabled,
    activePrimaryProvider: AI_PROVIDER_CONFIG.activePrimaryProvider,
    activeModels: AI_PROVIDER_CONFIG.activeGemini,
  };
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

let cachedAnthropicKey: string | null = null;
let cachedAnthropicClient: Anthropic | null = null;

function getAnthropicClient(apiKey: string): Anthropic {
  if (!cachedAnthropicClient || cachedAnthropicKey !== apiKey) {
    cachedAnthropicKey = apiKey;
    cachedAnthropicClient = new Anthropic({ apiKey });
  }
  return cachedAnthropicClient;
}

let googleSearchCooldownUntil = 0;

export function isSearchGroundingAvailable(): boolean {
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

function isPermanentBadRequestError(err: any): boolean {
  const status = err?.status ?? err?.statusCode;
  if (status !== 400) return false;
  return !isQuotaOrSearchToolError(err);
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

function isAnthropicBillingOrAuthError(err: any): boolean {
  if (isAuthError(err)) return true;
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    msg.includes("credit balance") ||
    msg.includes("plans & billing") ||
    msg.includes("billing") ||
    msg.includes("insufficient") ||
    msg.includes("upgrade or purchase credits")
  );
}

function isAnthropicWebSearchUnsupportedError(err: any): boolean {
  const status = err?.status ?? err?.statusCode;
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    status === 400 &&
    (msg.includes("web_search") ||
      msg.includes("tool") ||
      msg.includes("not supported") ||
      msg.includes("not enabled") ||
      msg.includes("beta"))
  );
}

function createLinkedAbortController(
  outerSignal?: AbortSignal,
  timeoutMs: number = 45000
): { controller: AbortController; isTimedOut: () => boolean; cleanup: () => void } {
  const controller = new AbortController();
  let timedOut = false;
  const onOuterAbort = () => controller.abort();

  if (outerSignal) {
    if (outerSignal.aborted) {
      controller.abort();
    } else {
      outerSignal.addEventListener("abort", onOuterAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const cleanup = () => {
    clearTimeout(timer);
    if (outerSignal) {
      outerSignal.removeEventListener("abort", onOuterAbort);
    }
  };

  return { controller, isTimedOut: () => timedOut, cleanup };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Extracts a JSON object cleanly from raw model text (handles markdown code fences or surrounding prose).
 */
export function extractJsonFromText<T = any>(rawText: string, fallback: T = {} as T): T {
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

function describeSchemaForPrompt(schema: any): string {
  if (!schema) return "";
  try {
    return (
      "\n\nCRITICAL JSON OUTPUT REQUIREMENT:\n" +
      "You MUST respond with ONLY a valid raw JSON object (no markdown fences, no commentary before or after) matching this exact JSON schema:\n" +
      JSON.stringify(schema, null, 2)
    );
  } catch {
    return "\n\nCRITICAL JSON OUTPUT REQUIREMENT: Respond with ONLY a valid raw JSON object matching the requested fields.";
  }
}

function toAnthropicMessages(contents: UnifiedContent[]): Anthropic.MessageParam[] {
  const rawMessages: Anthropic.MessageParam[] = [];
  const supportedImageTypes = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

  for (const item of contents) {
    const role: "user" | "assistant" = item.role === "model" ? "assistant" : "user";
    const blocks: Anthropic.ContentBlockParam[] = [];

    for (const part of item.parts || []) {
      if (part.text && part.text.trim()) {
        blocks.push({ type: "text", text: part.text });
      } else if (part.inlineData?.data && part.inlineData?.mimeType) {
        const mime = part.inlineData.mimeType.toLowerCase();
        if (supportedImageTypes.has(mime)) {
          blocks.push({
            type: "image",
            source: {
              type: "base64",
              media_type: mime as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
              data: part.inlineData.data,
            },
          });
        } else if (mime === "application/pdf") {
          blocks.push({
            type: "document",
            source: {
              type: "base64",
              media_type: "application/pdf",
              data: part.inlineData.data,
            },
          } as any);
        } else if (mime.startsWith("text/")) {
          try {
            const decoded = Buffer.from(part.inlineData.data, "base64").toString("utf8");
            if (decoded.trim()) {
              blocks.push({ type: "text", text: decoded });
            }
          } catch {
            // ignore undecodable text payload
          }
        }
      }
    }

    if (blocks.length === 0) {
      blocks.push({ type: "text", text: "..." });
    }

    const prev = rawMessages[rawMessages.length - 1];
    if (prev && prev.role === role) {
      const prevBlocks = Array.isArray(prev.content)
        ? prev.content
        : [{ type: "text" as const, text: String(prev.content) }];
      prev.content = [...prevBlocks, ...blocks];
    } else {
      rawMessages.push({ role, content: blocks });
    }
  }

  if (rawMessages.length > 0 && rawMessages[0].role !== "user") {
    rawMessages.unshift({
      role: "user",
      content: [{ type: "text", text: "Continue the conversation." }],
    });
  }

  return rawMessages;
}

function extractAnthropicResponse(response: Anthropic.Message): {
  text: string;
  sources: GroundingSource[];
} {
  const textParts: string[] = [];
  const sourceMap = new Map<string, GroundingSource>();

  const addSource = (url?: string, title?: string) => {
    if (!url || typeof url !== "string" || !url.startsWith("http")) return;
    if (!sourceMap.has(url)) {
      sourceMap.set(url, {
        title: (title && title.trim()) || url,
        uri: url,
      });
    }
  };

  for (const block of response.content as any[]) {
    if (block?.type === "text" && typeof block.text === "string") {
      textParts.push(block.text);
      if (Array.isArray(block.citations)) {
        for (const citation of block.citations) {
          if (citation?.url) {
            addSource(citation.url, citation.title);
          }
        }
      }
    } else if (block?.type === "web_search_tool_result" && Array.isArray(block.content)) {
      for (const item of block.content) {
        if (item?.type === "web_search_result" && item?.url) {
          addSource(item.url, item.title);
        }
      }
    }
  }

  return {
    text: textParts.join("").trim(),
    sources: Array.from(sourceMap.values()),
  };
}

/**
 * Future Anthropic provider adapter (kept inactive while AI_PROVIDER_CONFIG.providers.anthropic.enabled === false).
 */
async function generateWithAnthropic(
  apiKey: string,
  params: UnifiedGenerateParams
): Promise<UnifiedGenerateResult> {
  if (!AI_PROVIDER_CONFIG.providers.anthropic.enabled) {
    throw new Error("Anthropic provider is disabled by server configuration.");
  }

  const startedAt = Date.now();
  const client = getAnthropicClient(apiKey);
  const modelsToTry =
    params.taskType === "title"
      ? AI_PROVIDER_CONFIG.futureAnthropic.titleModels
      : [
          AI_PROVIDER_CONFIG.futureAnthropic.primaryChat,
          ...AI_PROVIDER_CONFIG.futureAnthropic.fallbackChat,
        ];

  const messages = toAnthropicMessages(params.contents);
  let systemText = params.systemInstruction || "";
  if (params.responseSchema) {
    systemText += describeSchemaForPrompt(params.responseSchema);
  }

  const maxTokens =
    params.taskType === "title" ? 64 : params.mode === "research" ? 8192 : 4096;

  let lastError: any = null;

  for (const model of modelsToTry) {
    try {
      const basePayload: any = {
        model,
        max_tokens: maxTokens,
        messages,
      };
      if (systemText.trim()) {
        basePayload.system = systemText;
      }
      if (typeof params.temperature === "number") {
        basePayload.temperature = Math.min(1, Math.max(0, params.temperature));
      }

      const requestOptions = params.signal ? { signal: params.signal } : undefined;
      let response: Anthropic.Message;
      if (params.useSearch) {
        try {
          response = await client.messages.create(
            {
              ...basePayload,
              tools: [
                {
                  type: "web_search_20250305",
                  name: "web_search",
                  max_uses: 5,
                },
              ],
            } as any,
            requestOptions
          );
        } catch (searchErr: any) {
          if (isAnthropicWebSearchUnsupportedError(searchErr)) {
            response = await client.messages.create(basePayload, requestOptions);
          } else {
            throw searchErr;
          }
        }
      } else {
        response = await client.messages.create(basePayload, requestOptions);
      }

      const { text, sources } = extractAnthropicResponse(response);
      return {
        text,
        provider: "anthropic",
        model,
        sources,
        fallbackUsed: false,
        grounded: Boolean(params.useSearch) && sources.length > 0,
        durationMs: Date.now() - startedAt,
        usage: {
          inputTokens: response.usage?.input_tokens,
          outputTokens: response.usage?.output_tokens,
        },
      };
    } catch (err: any) {
      lastError = err;
      if (isAbortError(err, params.signal) || isAnthropicBillingOrAuthError(err)) {
        throw err;
      }
    }
  }

  throw lastError || new Error("Failed to generate content with Anthropic Claude models.");
}

export class DualProviderError extends Error {
  geminiError?: string;
  anthropicError?: string;
  errorCategory?: string;

  constructor(
    message: string,
    geminiError?: string,
    anthropicError?: string,
    errorCategory?: string
  ) {
    super(message);
    this.name = "DualProviderError";
    this.geminiError = geminiError;
    this.anthropicError = anthropicError;
    this.errorCategory = errorCategory;
  }
}

export function sanitizeProviderErrorMessage(err: any): string {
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
      // keep raw message if JSON parsing fails
    }
  }

  formatted = formatted
    .replace(/AIza[A-Za-z0-9_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/sk-ant-[A-Za-z0-9_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/__AISTUDIO_[A-Za-z0-9_-]+/g, "[REDACTED_KEY]");

  return formatted.length > 360 ? `${formatted.slice(0, 357)}...` : formatted;
}

function classifyErrorCategory(err: any, signal?: AbortSignal): string {
  if (isAbortError(err, signal)) return "cancelled";
  if (isAuthError(err)) return "auth";
  if (isQuotaOrSearchToolError(err)) return "quota_or_rate_limit";
  if (isPermanentBadRequestError(err)) return "validation";
  if (isTransientNetworkOrServerError(err)) return "transient_network_or_server";
  return "provider_error";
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
      if (params.signal?.aborted) {
        throw err;
      }
      if (isTimedOut()) {
        throw err;
      }
      if (isAbortError(err, params.signal)) {
        throw err;
      }
      if (tryWithSearch && !isAuthError(err) && isQuotaOrSearchToolError(err)) {
        googleSearchCooldownUntil = Date.now() + 5 * 60 * 1000;
        groundedUsed = false;
        groundingUnavailableReason = sanitizeProviderErrorMessage(err);
        result = await invoke(false);
      } else if (isTransientNetworkOrServerError(err) && !controller.signal.aborted) {
        await sleep(350);
        if (controller.signal.aborted) {
          throw normalizeTimeoutError(err);
        }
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
      `[Imbris AI Metrics] provider=gemini model=${model} mode=${params.mode || "general"} engine=${params.engineId || "core"} fallback=${fallbackUsed} grounded=${groundedUsed && sources.length > 0} durationMs=${durationMs} inTokens=${usage?.inputTokens ?? "n/a"} outTokens=${usage?.outputTokens ?? "n/a"}`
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

  let hasEmittedDelta = false;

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
          if (!sourceMap.has(s.uri)) {
            sourceMap.set(s.uri, s);
          }
        }
        const chunkUsage = extractGeminiUsage(chunk);
        if (chunkUsage) {
          usage = chunkUsage;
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
      const err = normalizeTimeoutError(rawErr);
      if (params.signal?.aborted || isTimedOut() || isAbortError(err, params.signal) || hasEmittedDelta) {
        throw err;
      }
      if (tryWithSearch && !isAuthError(err) && isQuotaOrSearchToolError(err)) {
        googleSearchCooldownUntil = Date.now() + 5 * 60 * 1000;
        groundedUsed = false;
        groundingUnavailableReason = sanitizeProviderErrorMessage(err);
        streamed = await consumeStream(false);
      } else if (isTransientNetworkOrServerError(err) && !controller.signal.aborted) {
        await sleep(350);
        if (controller.signal.aborted) {
          throw normalizeTimeoutError(err);
        }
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
      `[Imbris AI Stream Metrics] provider=gemini model=${model} mode=${params.mode || "general"} engine=${params.engineId || "core"} fallback=${fallbackUsed} grounded=${groundedUsed && streamed.sources.length > 0} durationMs=${durationMs} inTokens=${streamed.usage?.inputTokens ?? "n/a"} outTokens=${streamed.usage?.outputTokens ?? "n/a"}`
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

function getGeminiModelOrder(params: UnifiedGenerateParams): {
  primaryGeminiModel: string;
  secondaryGeminiModel: string;
} {
  const primaryGeminiModel =
    params.preferredGeminiModel ||
    (params.taskType === "title"
      ? AI_PROVIDER_CONFIG.activeGemini.titlePrimary
      : AI_PROVIDER_CONFIG.activeGemini.primaryChat);

  const secondaryGeminiModel =
    primaryGeminiModel === AI_PROVIDER_CONFIG.activeGemini.titlePrimary
      ? AI_PROVIDER_CONFIG.activeGemini.titleFallback
      : AI_PROVIDER_CONFIG.activeGemini.fallbackChat;

  return { primaryGeminiModel, secondaryGeminiModel };
}

/**
 * Generates AI output under the active Gemini-first configuration (with Anthropic disabled).
 * Controlled fallback: gemini-4-hydrogen -> gemini-3.1-flash-lite on eligible transient/quota/unavailable errors only.
 */
export async function generateUnifiedContent(
  params: UnifiedGenerateParams
): Promise<UnifiedGenerateResult> {
  const { geminiKey, anthropicKey } = resolveProviderKeys();
  const anthropicEnabled = AI_PROVIDER_CONFIG.providers.anthropic.enabled;

  if (!geminiKey && (!anthropicEnabled || !anthropicKey)) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets or .env."
    );
  }

  const { primaryGeminiModel, secondaryGeminiModel } = getGeminiModelOrder(params);

  let geminiErrorMsg: string | undefined;
  let errorCategory: string | undefined;

  if (geminiKey) {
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
        throw new DualProviderError(geminiErrorMsg, geminiErrorMsg, undefined, errorCategory);
      }

      if (secondaryGeminiModel !== primaryGeminiModel && !params.signal?.aborted) {
        try {
          return await generateGeminiSingleModel(geminiKey, secondaryGeminiModel, params, true);
        } catch (fallbackErr: any) {
          const fallbackCategory = classifyErrorCategory(fallbackErr, params.signal);
          const secondaryMsg = `${secondaryGeminiModel} — ${sanitizeProviderErrorMessage(fallbackErr)}`;
          geminiErrorMsg = `${geminiErrorMsg}; ${secondaryMsg}`;
          errorCategory = fallbackCategory;
        }
      }
    }
  }

  // Anthropic remains strictly disabled until explicitly activated after live verification
  if (anthropicEnabled && anthropicKey && !params.signal?.aborted) {
    return await generateWithAnthropic(anthropicKey, params);
  }

  throw new DualProviderError(
    `Gemini: ${geminiErrorMsg || "Unable to complete request."}`,
    geminiErrorMsg,
    undefined,
    errorCategory
  );
}

/**
 * Streams AI output via Gemini generateContentStream with controlled fallback
 * (falls back to secondary Gemini model only if zero tokens have been emitted yet).
 */
export async function generateUnifiedStream(
  params: UnifiedGenerateParams,
  onDelta: (chunkText: string) => void
): Promise<UnifiedGenerateResult> {
  const { geminiKey } = resolveProviderKeys();
  if (!geminiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets or .env."
    );
  }

  const { primaryGeminiModel, secondaryGeminiModel } = getGeminiModelOrder(params);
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
      throw new DualProviderError(geminiErrorMsg, geminiErrorMsg, undefined, errorCategory);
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
    undefined,
    errorCategory
  );
}
