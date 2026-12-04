/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import dotenv from "dotenv";
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

dotenv.config();

type AIProviderName = "gemini" | "anthropic";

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

interface UnifiedGenerateParams {
  contents: UnifiedContent[];
  systemInstruction?: string;
  taskType?: "chat" | "title";
  mode?: string;
  engineId?: string;
  hasUrls?: boolean;
  preferredGeminiModel?: string;
  turboMode?: boolean;
  useSearch?: boolean;
  responseSchema?: any;
  temperature?: number;
}

interface UnifiedGenerateResult {
  text: string;
  provider: AIProviderName;
  model: string;
  sources: GroundingSource[];
}

class DualProviderError extends Error {
  geminiError?: string;
  anthropicError?: string;

  constructor(message: string, geminiError?: string, anthropicError?: string) {
    super(message);
    this.name = "DualProviderError";
    this.geminiError = geminiError;
    this.anthropicError = anthropicError;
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

function resolveProviderKeys(): {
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
      if (isAuthError(err)) {
        throw err;
      }
    }
  }

  throw lastError || new Error("Failed to generate content with Anthropic Claude models.");
}

async function generateGeminiSingleModel(
  apiKey: string,
  model: string,
  params: UnifiedGenerateParams
): Promise<UnifiedGenerateResult> {
  const ai = getGeminiClient(apiKey);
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

async function generateUnifiedContent(
  params: UnifiedGenerateParams
): Promise<UnifiedGenerateResult> {
  const { geminiKey, anthropicKey } = resolveProviderKeys();

  if (!geminiKey && !anthropicKey) {
    throw new Error(
      "Neither GEMINI_API_KEY nor ANTHROPIC_API_KEY is configured. Please add your API key(s) in Vercel Environment Variables."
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

  if (geminiKey) {
    try {
      return await generateGeminiSingleModel(geminiKey, primaryGeminiModel, params);
    } catch (err: any) {
      geminiAuthFailed = isAuthError(err);
      geminiErrorMsg = `${primaryGeminiModel} — ${sanitizeProviderErrorMessage(err)}`;
    }
  }

  if (anthropicKey) {
    try {
      return await generateWithAnthropic(anthropicKey, params);
    } catch (err: any) {
      anthropicErrorMsg = sanitizeProviderErrorMessage(err);
    }
  }

  if (geminiKey && !geminiAuthFailed && secondaryGeminiModel !== primaryGeminiModel) {
    try {
      return await generateGeminiSingleModel(geminiKey, secondaryGeminiModel, params);
    } catch (err: any) {
      const secondaryMsg = `${secondaryGeminiModel} — ${sanitizeProviderErrorMessage(err)}`;
      geminiErrorMsg = geminiErrorMsg ? `${geminiErrorMsg}; ${secondaryMsg}` : secondaryMsg;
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

function routeTask(
  prompt: string,
  mode: string,
  hasImage: boolean
): "core" | "reasoning" | "vision" | "language" | "learning" {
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
          if (apiRes.ok) {
            repoData = await apiRes.json();
          }
        } catch {
          // ignore GitHub API error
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
            if (readmeResMaster.ok) {
              readmeText = await readmeResMaster.text();
            }
          }
        } catch {
          // ignore README fetch error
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
    } = body || {};

    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: "No messages provided" });
    }

    const activeMessage = messages[messages.length - 1];
    const userPrompt = activeMessage.content || "";
    const attachment = activeMessage.attachment;
    const hasImage = !!(attachment && attachment.type === "image");

    const urlRegex = /(https?:\/\/[^\s]+)/g;
    const detectedUrls = Array.from(new Set(userPrompt.match(urlRegex) || [])) as string[];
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

    const engineId = routeTask(userPrompt, mode, hasImage);

    let systemInstruction =
      "You are Imbris Core - an intelligent, helpful, highly premium, trustworthy AI chatbot designed with ultimate professional craftsmanship. You express answers in beautiful markdown with rich structure. Do not output any loading bars, neon effects or system-internal trace lines. IMPORTANT: ONLY if the user explicitly asks about who created you, built you, made you, or who your founder is, should you respond simply and clearly that you were created by Mayank (or in appropriate dialect/language like 'मुझे मयंक ने बनाया है' or 'Mayank ne banaya hai'). NEVER volunteer this information or mention your creator unless directly and explicitly asked about it first. CRITICAL: Always respond/reply to the user in the EXACT same language, dialect, or conversational slang that the user used to write their message (e.g., if the user asks in Hindi, Hinglish, Haryanvi, Spanish, etc., you MUST reply in that exact same tongue and tone).";

    if (hasUrls) {
      systemInstruction +=
        "\n\nUNIVERSAL LINK ANALYZER SYSTEM MODULE:\n" +
        "You have been activated as the Imbris Universal Link Analyzer. For every link provided by the user, perform a comprehensive, intelligent, high-fidelity analysis. Do NOT use lazy placeholders. " +
        "Provide the following structured sections (use emojis, headings, bullet points, and tables beautifully):\n" +
        "1. 🌐 LINK OVERVIEW: Title, URL, Content Type, Domain Reputation.\n" +
        "2. 📝 EXECUTIVE SUMMARY: A concise summary of the page/content.\n" +
        "3. 🔍 DETAILED BREAKDOWN: In-depth, comprehensive explanation of the content.\n" +
        "4. 💡 KEY POINTS & IMPORTANT FACTS: Extraction of key facts, tables, headings, and crucial data.\n" +
        "5. ⚖️ PROS & CONS: Balanced evaluation (when applicable).\n" +
        "6. 🛠️ TECHNICAL ANALYSIS (if applicable): For GitHub, identify programming languages, frameworks, and project structure. For code files, analyze logic.\n" +
        "7. 🛡️ SECURITY & TRUST ASSESSMENT: Check for phishing, scams, suspicious domains, fake websites, or login walls. Analyze the domain/URL safety.\n" +
        "8. 🚀 SEO & METADATA ANALYSIS: For websites, analyze SEO tags, performance hints, and indexability.\n" +
        "9. 🔮 AI-GENERATED RECOMMENDATIONS & FINAL CONCLUSION: Actionable ideas, logical next steps, and wrap-up.\n" +
        "\n" +
        "If multiple links are provided, you MUST compare them together side-by-side using a clean Markdown table with headers, highlighting their main differences, purposes, and ratings.\n" +
        "Answer any follow-up questions about these links with high accuracy using the preserved context.";
    }

    if (personalizationContext) {
      systemInstruction += `\nRemember this user persona/instructions: ${personalizationContext}`;
    }

    if (otherSessions && otherSessions.length > 0) {
      let pastChatsSummary = "\n\nCRITICAL CONTEXT - USER'S OTHER PAST CHAT SESSIONS:\n";
      pastChatsSummary +=
        "You have visibility of user's other past sessions. Gently mention relative connections organically.\n";
      otherSessions.slice(0, 3).forEach((s: any) => {
        const lastMsgs = Array.isArray(s.messages)
          ? s.messages
              .slice(-1)
              .map((m: any) => `[${m.role}]: ${m.content}`)
              .join(" | ")
              .substring(0, 80)
          : "";
        pastChatsSummary += `- Session ID: "${s.id}" | Title: "${s.title}" | Mode: "${s.mode}" | Preview: "${lastMsgs}"\n`;
      });
      systemInstruction += pastChatsSummary;
    }

    const useSearch =
      mode === "research" ||
      mode === "factcheck" ||
      hasUrls ||
      userPrompt.toLowerCase().includes("search") ||
      userPrompt.toLowerCase().includes("live") ||
      userPrompt.toLowerCase().includes("news") ||
      userPrompt.toLowerCase().includes("current");

    if (useSearch) {
      systemInstruction +=
        "\n\n🌐 CITED ANSWERS & GROUNDED WEB SEARCH MODULE:\n" +
        "When answering, you must strictly base your responses on factual, reliable search results. You must adhere to the following directives:\n" +
        "1. PRIORITIZE HIGH-TRUST SOURCES:\n" +
        "   - Prioritize official documentation over personal blogs.\n" +
        "   - Prioritize government (.gov), university (.edu), academic research papers, and official corporate websites.\n" +
        "   - For programming, prioritize official documentations, GitHub repos, MDN, Microsoft Learn, Python Docs, React Docs, and other standard SDK guides.\n" +
        "   - For medical topics, prioritize official institutions like WHO, NIH, NHS, CDC, and established medical organization sites.\n" +
        "   - For finance topics, prioritize government treasuries, official central banks, and established financial regulatory bodies.\n" +
        "   - For legal topics, prioritize official legislative portals and government judiciaries.\n" +
        "2. NO FABRICATION:\n" +
        "   - Never generate fake, guessed, or fabricated sources or URLs. Only cite links that are directly returned in the search results or provided in user inputs.\n" +
        "   - If no reliable public source or information exists for this query in the search results, explicitly state: 'No reliable public source was found for this information.'\n" +
        "3. IN-TEXT CITATIONS:\n" +
        "   - Support your claims by adding clear numbered in-text citations like [1], [2], etc., corresponding to the reliable source indexes.\n" +
        "4. END-OF-TEXT SOURCES SECTION:\n" +
        "   - At the absolute end of your response text, append a clearly titled section: '### Sources' (or in the language used, e.g. '### स्रोत' for Hindi / Hinglish).\n" +
        "   - List each cited source using its index number, Website Name, Article/Page Title, Clickable URL, Publisher (if available), and Publication date (if available) as detailed below:\n" +
        "     Example:\n" +
        "     1. OpenAI – GPT Documentation  \n" +
        "        https://platform.openai.com/docs  \n" +
        "        Publisher: OpenAI | Date: 2024\n" +
        "     *(Make sure they are fully populated using authentic metadata. If any field like publisher or date is unavailable, omit that specific field rather than guessing)*.";
    }

    const contents: any[] = [];

    messages.forEach((msg: any) => {
      const role = msg.role === "assistant" ? "model" : "user";
      const textContent = (msg.content || "").trim();

      if (role === "user" && msg.attachment && msg.attachment.dataUrl) {
        const splitData = msg.attachment.dataUrl.split(",");
        const base64Data = splitData[1] || splitData[0];

        let mimeType = "image/jpeg";
        const fileNameLower = (msg.attachment.name || "").toLowerCase();
        if (msg.attachment.type === "pdf" || fileNameLower.endsWith(".pdf")) {
          mimeType = "application/pdf";
        } else if (msg.attachment.type === "txt" || fileNameLower.endsWith(".txt")) {
          mimeType = "text/plain";
        } else if (msg.attachment.type === "image" || fileNameLower.endsWith(".png")) {
          mimeType = "image/png";
        } else if (fileNameLower.endsWith(".webp")) {
          mimeType = "image/webp";
        } else if (fileNameLower.endsWith(".gif")) {
          mimeType = "image/gif";
        }

        const parts: any[] = [{ inlineData: { mimeType, data: base64Data } }];

        if (textContent) {
          parts.push({ text: textContent });
        } else {
          parts.push({
            text: mimeType.startsWith("image/") ? "Analyze this image." : "Analyze this document.",
          });
        }

        contents.push({ role, parts });
      } else if (role === "user" && msg.attachment && msg.attachment.textPreview) {
        contents.push({
          role: "user",
          parts: [
            {
              text: `[Document Attachment "${msg.attachment.name}":\n${msg.attachment.textPreview}]\n\n${
                textContent || "Please analyze or summarize this document context."
              }`,
            },
          ],
        });
      } else {
        if (textContent) {
          contents.push({ role, parts: [{ text: textContent }] });
        } else {
          contents.push({ role, parts: [{ text: "..." }] });
        }
      }
    });

    if (hasUrls && contents.length > 0) {
      const lastContent = contents[contents.length - 1];
      if (lastContent.role === "user") {
        if (linkAnalyzerContext) {
          lastContent.parts.push({ text: linkAnalyzerContext });
        }
        if (pdfParts.length > 0) {
          lastContent.parts.push(...pdfParts);
        }
      }
    }

    const preferredGeminiModel =
      mode === "research" || mode === "factcheck" || mode === "quiz" || hasUrls
        ? "gemini-4-hydrogen"
        : "gemini-3.1-flash-lite";

    if (
      mode === "quiz" ||
      userPrompt.toLowerCase().includes("generate quiz") ||
      userPrompt.toLowerCase().includes("mcq")
    ) {
      const topic = quizTopic || userPrompt || "General Knowledge";
      systemInstruction = `You are the Imbris Learning Engine’s MCQ & Quiz Generator. Generate a high quality 5-question multiple choice quiz about "${topic}" on difficulty level "${quizDifficulty}". Always provide exact explanations for the correct answer. You must output exactly matching the JSON schema.`;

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
                options: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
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
      });

      const parsedQuiz = extractJsonFromText<any>(result.text, {});
      const quizData = {
        topic: parsedQuiz.topic || topic,
        difficulty: parsedQuiz.difficulty || quizDifficulty,
        questions: Array.isArray(parsedQuiz.questions) ? parsedQuiz.questions : [],
      };
      return res.status(200).json({
        content: `I've successfully generated a custom quiz on **${quizData.topic}** (${quizData.difficulty} level) for you! Use the interface to answer and test your knowledge.`,
        engineId: "learning",
        providerUsed: result.provider,
        modelUsed: result.model,
        quiz: quizData,
      });
    }

    if (
      mode === "factcheck" ||
      userPrompt.toLowerCase().includes("fact check") ||
      userPrompt.toLowerCase().includes("verify")
    ) {
      systemInstruction =
        "You are the Imbris Fact Check Engine, a highly meticulous information validator. Investigate the claim provided in the prompt. Grade it with Confidence, Reliability, and give a clear Verdict ('verified', 'misleading', 'unverified', or 'debunked'). Search the web to check validity. Do not generate fake URLs.";

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          contentMarkdown: {
            type: Type.STRING,
            description:
              "Detailed structural markdown report with sections: Context, Investigation, and Final verdict",
          },
          confidenceScore: {
            type: Type.INTEGER,
            description: "Percentage reflecting exact certainty of verdict 0-100",
          },
          reliabilityScore: {
            type: Type.INTEGER,
            description: "Percentage reflecting source credibility 0-100",
          },
          verdict: {
            type: Type.STRING,
            description: "'verified' | 'misleading' | 'unverified' | 'debunked'",
          },
          explanation: {
            type: Type.STRING,
            description: "One sentence executive explanation of the check",
          },
          sourcesChecked: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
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
      });

      const parsedFact = extractJsonFromText<any>(result.text, {});
      const sourcesChecked: string[] = Array.isArray(parsedFact.sourcesChecked)
        ? parsedFact.sourcesChecked
        : [];
      const sources: GroundingSource[] = result.sources || [];

      return res.status(200).json({
        content: parsedFact.contentMarkdown || result.text,
        engineId: "core",
        providerUsed: result.provider,
        modelUsed: result.model,
        sources:
          sources.length > 0
            ? sources
            : sourcesChecked.map((s: string) => ({ title: s, uri: "#" })),
        factCheck: {
          confidenceScore:
            typeof parsedFact.confidenceScore === "number" ? parsedFact.confidenceScore : 70,
          reliabilityScore:
            typeof parsedFact.reliabilityScore === "number" ? parsedFact.reliabilityScore : 70,
          verdict: parsedFact.verdict || "unverified",
          explanation: parsedFact.explanation || "Verification completed.",
          sourcesChecked,
        },
      });
    }

    if (mode === "research") {
      systemInstruction = `You are Imbris's premium Deep Research Engine. Conduct an exhaustive exploration on the user query. Do multi-source exploration, analyze historical insights, present structural findings. Search the web for current live references. Output EXACTLY structured JSON according to the schema provided. Organize each section cleanly without skipping parts.`;

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          executiveSummary: { type: Type.STRING, description: "Brief high level TL;DR summary" },
          detailedFindings: {
            type: Type.STRING,
            description: "Extensive deep dive report with formatting and bullet points",
          },
          keyInsights: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: "3 to 5 core takeaway insights from the topic",
          },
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
      });

      const parsedReport = extractJsonFromText<any>(result.text, {});
      const executiveSummary = parsedReport.executiveSummary || "Research summary generated.";
      const detailedFindings = parsedReport.detailedFindings || result.text;
      const keyInsights = Array.isArray(parsedReport.keyInsights) ? parsedReport.keyInsights : [];
      const sources: GroundingSource[] = result.sources || [];

      return res.status(200).json({
        content: `### Executive Summary\n${executiveSummary}\n\n### Detailed Findings\n${detailedFindings}`,
        engineId: "core",
        providerUsed: result.provider,
        modelUsed: result.model,
        sources,
        researchReport: {
          executiveSummary,
          detailedFindings,
          keyInsights,
          references: sources,
        },
      });
    }

    if (mode === "study" || engineId === "learning") {
      systemInstruction =
        "You are Imbris Learning Engine - an educational assistant. Answer in highly structural blocks.";
      if (explainLikeIm10) {
        systemInstruction +=
          " EXTREMELY IMPORTANT: Explain this topic under the strict constraint of 'Explain Like I'm 10' (ELI10). Use highly intuitive daily analogical references, simplified terms, and a nurturing tone suitable for a 10 year old kid.";
      } else {
        systemInstruction +=
          " Provide rich study guides, outline key formulas, write explanatory notes, and offer exam preparation recommendations.";
      }
    } else if (engineId === "reasoning") {
      systemInstruction =
        "You are the Imbris Reasoning Engine. Break down calculations, logic schemas, code optimizations, and math proofs recursively. Always provide detailed step-by-step reasoning sequences. Wrap equations in standard LaTeX expressions or clear math block dividers.";
    } else if (engineId === "vision") {
      systemInstruction =
        "You are the Imbris Vision Engine. Thoroughly analyze the image uploaded by the user. Perform exact mathematical/chemical diagram reasoning, run screenshot OCR extraction if text exists, tell details of homework pages, and write structural breakdown comments.";
    } else if (engineId === "language") {
      systemInstruction =
        "You are the Imbris Language Engine. Perfect grammar, offer fluent translations, correct phrasing, give vocabulary synonyms, and assist multilingual interaction across standard Indian regional or International languages.";
    } else if (mode === "writing") {
      systemInstruction = `You are Imbris's premium Creative Writing Assistant. Draft content precisely matched with the selected theme: "${writingStyle}". Ensure high cohesion, clean rhythm, outstanding paragraphs, and beautiful grammar. Style matches:
- 'formal': professional, corporate-ready, polite and meticulous.
- 'casual': conversational, lively, high empathy, human-focused.
- 'academic': rigorous, high validation, detailed context, passive-neutral.
- 'professional': outcome-driven, key-point bullets, highly actionable.`;
    }

    if (systemInstruction) {
      systemInstruction +=
        "\n\nRESPONSE FORMATTING DIRECTIVES:\n" +
        "1. Agar user bole 'copy paste format me do', 'copyable format', 'code block me do', 'copy karne layak do', ya similar phrases, to response hamesha Markdown code block (```) ke andar hi do, bina kisi extra greeting ya explanations ke (ONLY the requested content should be inside the code block so the user can copy with one click).\n" +
        "2. Agar user specifically bole 'sirf copy paste format', to extra explanations, introductory text, or concluding text bilkul mat do. Bilkul clean code block me content do.\n" +
        "3. Bullet lists, numbered lists, headings, bold, italic, or blockquotes ke liye proper clean Markdown standards follow karo.\n" +
        "4. Kisi bhi block of code, SQL queries, HTML, CSS, JSON, CSV, or prompts ko hamesha code blocks (```language ... ```) me render karo with proper syntax highlighting.\n" +
        "5. Agar user table maange, to standard cleanly formatted and aligned Markdown tables ka use karo, dynamic column layouts use karo aur line-breaks break mat karo.\n" +
        "6. Plain text use tabhi karo jab user explicitly plain text maange.";

      systemInstruction +=
        "\nAlways use suitable and warm emojis throughout your response (unless copying format or code block format is requested) to make it look highly expressive, welcoming, interactive, and beautifully designed. Place relevant emojis at key moments, headers, lists, and inside paragraphs where appropriate.";
      systemInstruction +=
        "\nCRITICAL LANGUAGE DIRECTIVE: Always detect and respond in the EXACT language, dialect, or conversational slang that the user has used in their last message. If the user writes in English, reply in English. If the user writes in Hinglish (Hindi written in Latin script, e.g. 'imbris ab bhi hindi mai...', 'kaise ho', 'kya chalra hai', 'theek h'), you MUST write your entire response inside standard Hinglish (Latin alphabets) with similar colloquial slang. If they use pure Devnagari Hindi (हिन्दी), reply in pure Devnagari Hindi. Never auto-translate or respond in a different language/script combination than what the user used. Keep consistency with the user's chosen script and tongue.";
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
    });

    return res.status(200).json({
      content: result.text || "",
      engineId,
      providerUsed: result.provider,
      modelUsed: result.model,
      sources: result.sources.length > 0 ? result.sources : undefined,
    });
  } catch (err: any) {
    console.info("[Nexa Vercel Gateway Warning] AI Gateway Exception:", err?.message || err);
    const reasonLines: string[] = [];
    if (err?.geminiError) {
      reasonLines.push(`- **Gemini Error:** ${err.geminiError}`);
    }
    if (err?.anthropicError) {
      reasonLines.push(`- **Anthropic Backup Error:** ${err.anthropicError}`);
    }
    const reasonDetails =
      reasonLines.length > 0
        ? reasonLines.join("\n")
        : `**Reason:** ${sanitizeProviderErrorMessage(err)}`;

    return res.status(200).json({
      content: `### 🔴 System Alert\n\nImbris's secure core could not complete the request because the active AI provider(s) returned an error:\n\n${reasonDetails}\n\n*Please verify your **GEMINI_API_KEY** quota/validity and **ANTHROPIC_API_KEY** billing credits in your Vercel Environment Variables or Settings > Secrets.*`,
      engineId: "core",
    });
  }
}
