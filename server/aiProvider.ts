/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";

export type AIProviderName = "gemini" | "anthropic";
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
  useSearch?: boolean;
  responseSchema?: any;
  temperature?: number;
}

export interface UnifiedGenerateResult {
  text: string;
  provider: AIProviderName;
  model: string;
  sources: GroundingSource[];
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
 * Supports both GEMINI_API_KEY and ANTHROPIC_API_KEY configured simultaneously,
 * plus safely detects an sk-ant-... key if pasted into GEMINI_API_KEY.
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

export function getProviderAvailability(): { gemini: boolean; anthropic: boolean } {
  const { geminiKey, anthropicKey } = resolveProviderKeys();
  return {
    gemini: Boolean(geminiKey),
    anthropic: Boolean(anthropicKey),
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

async function generateWithAnthropic(
  apiKey: string,
  params: UnifiedGenerateParams
): Promise<UnifiedGenerateResult> {
  const client = getAnthropicClient(apiKey);
  const modelsToTry =
    params.taskType === "title"
      ? ["claude-haiku-5-5", "claude-haiku-4-5", "claude-3-5-haiku-20241022"]
      : ["claude-sonnet-5-5", "claude-sonnet-4-5", "claude-3-5-sonnet-20241022"];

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
      console.info(`[Nexa Core Server] Querying Anthropic model ${model}...`);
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

      let response: Anthropic.Message;
      if (params.useSearch) {
        try {
          response = await client.messages.create({
            ...basePayload,
            tools: [
              {
                type: "web_search_20250305",
                name: "web_search",
                max_uses: 5,
              },
            ],
          } as any);
        } catch (searchErr: any) {
          if (isAnthropicWebSearchUnsupportedError(searchErr)) {
            console.info(
              `[Nexa Core Server] Anthropic web_search unavailable on ${model}; falling back to standard reasoning + URL context.`
            );
            response = await client.messages.create(basePayload);
          } else {
            throw searchErr;
          }
        }
      } else {
        response = await client.messages.create(basePayload);
      }

      const { text, sources } = extractAnthropicResponse(response);
      return {
        text,
        provider: "anthropic",
        model,
        sources,
      };
    } catch (err: any) {
      lastError = err;
      const errMsg = String(err?.message || err);
      console.info(
        `[Nexa Core Server Support] Anthropic model ${model} failed: ${errMsg.substring(0, 150)}`
      );
      if (isAuthError(err)) {
        throw err;
      }
    }
  }

  throw lastError || new Error("Failed to generate content with Anthropic Claude models.");
}

export class DualProviderError extends Error {
  geminiError?: string;
  anthropicError?: string;

  constructor(message: string, geminiError?: string, anthropicError?: string) {
    super(message);
    this.name = "DualProviderError";
    this.geminiError = geminiError;
    this.anthropicError = anthropicError;
  }
}

function sanitizeProviderErrorMessage(err: any): string {
  const raw = String(err?.message || err || "Unknown provider error").trim();
  let formatted = raw;

  // Extract readable nested JSON API error messages (e.g., Anthropic 400 or Gemini REST JSON)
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

  // Never leak raw API keys or proxy placeholders in surfaced error strings
  formatted = formatted
    .replace(/AIza[A-Za-z0-9_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/sk-ant-[A-Za-z0-9_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/__AISTUDIO_[A-Za-z0-9_-]+/g, "[REDACTED_KEY]");

  return formatted.length > 360 ? `${formatted.slice(0, 357)}...` : formatted;
}

async function generateGeminiSingleModel(
  apiKey: string,
  model: string,
  params: UnifiedGenerateParams
): Promise<UnifiedGenerateResult> {
  const ai = getGeminiClient(apiKey);
  console.info(`[Nexa Core Server] Querying Gemini model ${model}...`);
  const config: any = {};

  if (params.systemInstruction) {
    config.systemInstruction = params.systemInstruction;
  }
  if (params.useSearch) {
    config.tools = [{ googleSearch: {} }];
  }
  if (params.responseSchema) {
    config.responseMimeType = "application/json";
    config.responseSchema = params.responseSchema;
  }

  if (model.includes("gemini-4")) {
    if (params.turboMode !== false) {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    }
  } else if (model.includes("gemini-3")) {
    if (params.turboMode !== false) {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
    }
  }

  const result = await ai.models.generateContent({
    model,
    contents: params.contents as any,
    config,
  });

  const text = (result.text || "").trim();
  if (!text) {
    throw new Error(`Gemini model ${model} returned an empty response.`);
  }

  const sources: GroundingSource[] = [];
  const grounding = result.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (grounding) {
    grounding.forEach((c: any) => {
      if (c.web?.uri) {
        sources.push({ title: c.web.title || c.web.uri, uri: c.web.uri });
      }
    });
  }

  return {
    text: result.text || "",
    provider: "gemini",
    model,
    sources,
  };
}

/**
 * Generates AI output via a 3-stage resilient cascade:
 * 1. Primary Gemini model
 * 2. Instant failover to Anthropic Claude on any Gemini error or empty response
 * 3. Secondary Gemini model fallback if Anthropic also fails (e.g., low credits) and Gemini was not an auth failure
 */
export async function generateUnifiedContent(
  params: UnifiedGenerateParams
): Promise<UnifiedGenerateResult> {
  const { geminiKey, anthropicKey } = resolveProviderKeys();

  if (!geminiKey && !anthropicKey) {
    throw new Error(
      "Neither GEMINI_API_KEY nor ANTHROPIC_API_KEY is configured. Please add your API key(s) in Settings > Secrets or .env."
    );
  }

  const primaryGeminiModel =
    params.preferredGeminiModel ||
    (params.taskType === "title" ? "gemini-3.1-flash-lite" : "gemini-4-hydrogen");
  const secondaryGeminiModel =
    primaryGeminiModel === "gemini-3.1-flash-lite" ? "gemini-4-hydrogen" : "gemini-3.1-flash-lite";

  let geminiErrorMsg: string | undefined;
  let anthropicErrorMsg: string | undefined;
  let geminiAuthFailed = false;

  // Stage 1: Primary Gemini model
  if (geminiKey) {
    try {
      return await generateGeminiSingleModel(geminiKey, primaryGeminiModel, params);
    } catch (err: any) {
      geminiAuthFailed = isAuthError(err);
      geminiErrorMsg = `${primaryGeminiModel} — ${sanitizeProviderErrorMessage(err)}`;
      console.info(
        `[Nexa Core Server] Gemini primary (${primaryGeminiModel}) failed: ${geminiErrorMsg}.${
          anthropicKey ? " Failing over immediately to Anthropic Claude..." : ""
        }`
      );
    }
  }

  // Stage 2: Instant failover to Anthropic Claude
  if (anthropicKey) {
    try {
      return await generateWithAnthropic(anthropicKey, params);
    } catch (err: any) {
      anthropicErrorMsg = sanitizeProviderErrorMessage(err);
      console.info(`[Nexa Core Server] Anthropic Claude failed: ${anthropicErrorMsg}`);
    }
  }

  // Stage 3: Secondary Gemini model rescue (when Anthropic failed/unavailable and Gemini key is not auth-rejected)
  if (geminiKey && !geminiAuthFailed && secondaryGeminiModel !== primaryGeminiModel) {
    try {
      console.info(
        `[Nexa Core Server] Trying secondary Gemini model (${secondaryGeminiModel}) as backup...`
      );
      return await generateGeminiSingleModel(geminiKey, secondaryGeminiModel, params);
    } catch (err: any) {
      const secondaryMsg = `${secondaryGeminiModel} — ${sanitizeProviderErrorMessage(err)}`;
      geminiErrorMsg = geminiErrorMsg ? `${geminiErrorMsg}; ${secondaryMsg}` : secondaryMsg;
      console.info(`[Nexa Core Server] Gemini secondary (${secondaryGeminiModel}) failed: ${secondaryMsg}`);
    }
  }

  const combinedParts: string[] = [];
  if (geminiErrorMsg) combinedParts.push(`Gemini: ${geminiErrorMsg}`);
  if (anthropicErrorMsg) combinedParts.push(`Anthropic: ${anthropicErrorMsg}`);

  throw new DualProviderError(
    combinedParts.join(" | ") || "All configured AI providers failed to respond.",
    geminiErrorMsg,
    anthropicErrorMsg
  );
}
