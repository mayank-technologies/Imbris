/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import Anthropic from "@anthropic-ai/sdk";
import { getModelEntry } from "../../modelRegistry.js";
import {
  isAnthropicFeatureEnabled,
  resolveProviderKeys,
  validateProviderKeyFormat,
} from "../../providerConfig.js";
import {
  classifyErrorCategory,
  createLinkedAbortController,
  describeSchemaForPrompt,
  isAbortError,
  ProviderAdapterError,
  sanitizeProviderErrorMessage,
} from "../shared.js";
import type {
  AIProviderAdapter,
  GroundingSource,
  ProviderInvokeRequest,
  ProviderHealthState,
  UnifiedContent,
  UnifiedGenerateResult,
  UnifiedUsageMetrics,
} from "../types.js";

let cachedAnthropicKey: string | null = null;
let cachedAnthropicClient: Anthropic | null = null;
let customAnthropicFactory: ((apiKey: string) => any) | null = null;

/**
 * Allows dependency-injected mocked Anthropic clients during test suites
 * without initiating live API calls or consuming Anthropic billing credits.
 */
export function setAnthropicClientFactory(factory: ((apiKey: string) => any) | null): void {
  customAnthropicFactory = factory;
  cachedAnthropicClient = null;
  cachedAnthropicKey = null;
}

function getAnthropicClient(apiKey: string): Anthropic {
  if (customAnthropicFactory) {
    return customAnthropicFactory(apiKey);
  }
  if (!cachedAnthropicClient || cachedAnthropicKey !== apiKey) {
    cachedAnthropicKey = apiKey;
    cachedAnthropicClient = new Anthropic({ apiKey });
  }
  return cachedAnthropicClient;
}

const SUPPORTED_ANTHROPIC_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);

/**
 * Safely converts unified conversation history into Anthropic Messages API parameters.
 * Rejects unsupported attachment MIME types with a clear capability error rather than silently fabricating data.
 */
export function toAnthropicMessages(contents: UnifiedContent[]): Anthropic.MessageParam[] {
  const rawMessages: Anthropic.MessageParam[] = [];

  for (const item of contents) {
    const role: "user" | "assistant" = item.role === "model" ? "assistant" : "user";
    const blocks: Anthropic.ContentBlockParam[] = [];

    for (const part of item.parts || []) {
      if (part.text && part.text.trim()) {
        blocks.push({ type: "text", text: part.text });
      } else if (part.inlineData?.data && part.inlineData?.mimeType) {
        const mime = part.inlineData.mimeType.toLowerCase().trim();
        if (SUPPORTED_ANTHROPIC_IMAGE_MIMES.has(mime)) {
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
          } as Anthropic.ContentBlockParam);
        } else if (mime.startsWith("text/")) {
          try {
            const decoded = Buffer.from(part.inlineData.data, "base64").toString("utf8");
            if (decoded.trim()) {
              blocks.push({ type: "text", text: decoded });
            }
          } catch {
            throw new ProviderAdapterError(
              "anthropic",
              "validation",
              `Attachment with MIME type "${mime}" could not be decoded for Anthropic Claude.`
            );
          }
        } else {
          throw new ProviderAdapterError(
            "anthropic",
            "capability_mismatch",
            `Anthropic Claude does not support attachment format "${mime}". Supported attachments: PNG, JPEG, WEBP, GIF, PDF, or plain text.`
          );
        }
      }
    }

    if (blocks.length === 0) {
      continue;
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

  while (rawMessages.length > 0 && rawMessages[0].role !== "user") {
    rawMessages.shift();
  }

  if (rawMessages.length === 0) {
    throw new ProviderAdapterError(
      "anthropic",
      "validation",
      "No valid user messages provided for Anthropic Claude."
    );
  }

  return rawMessages;
}

/**
 * Extracts ONLY visible response text and grounded sources, strictly omitting internal thinking blocks.
 */
function extractAnthropicResponse(response: any): {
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

  for (const block of response?.content || []) {
    if (block?.type === "text" && typeof block.text === "string") {
      textParts.push(block.text);
      if (Array.isArray(block.citations)) {
        for (const citation of block.citations) {
          if (citation?.url) addSource(citation.url, citation.title);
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

function buildAnthropicPayload(
  request: ProviderInvokeRequest,
  stream: boolean
): Record<string, any> {
  const modelEntry = getModelEntry(request.model);
  const messages = toAnthropicMessages(request.contents);

  let systemText = request.systemInstruction || "";
  if (request.responseSchema) {
    systemText += describeSchemaForPrompt(request.responseSchema);
  }

  const defaultMax =
    request.taskType === "title"
      ? 64
      : request.mode === "research"
        ? 8192
        : 4096;

  const maxTokens = Math.min(
    request.maxOutputTokens ?? defaultMax,
    modelEntry?.maxOutputTokens ?? 128_000
  );

  const payload: Record<string, any> = {
    model: request.model,
    max_tokens: maxTokens,
    messages,
  };

  if (stream) {
    payload.stream = true;
  }

  if (systemText.trim()) {
    payload.system = systemText.trim();
  }

  // Adaptive thinking & effort support for Claude 5.5 models when enabled
  if (modelEntry?.capabilities.adaptiveThinking && request.taskType !== "title") {
    const effort =
      request.thinkingDepth === "high"
        ? "high"
        : request.thinkingDepth === "low"
          ? "low"
          : "medium";
    payload.output_config = { effort };
  }

  if (typeof request.temperature === "number") {
    payload.temperature = Math.min(1, Math.max(0, request.temperature));
  }

  return payload;
}

export class AnthropicProviderAdapter implements AIProviderAdapter {
  readonly name = "anthropic" as const;

  isEnabled(): boolean {
    return isAnthropicFeatureEnabled();
  }

  isConfigured(): boolean {
    return Boolean(resolveProviderKeys().anthropicKey);
  }

  hasValidConfig(): { valid: boolean; reason?: string } {
    return validateProviderKeyFormat("anthropic", resolveProviderKeys().anthropicKey);
  }

  private getRequiredApiKey(): string {
    if (!this.isEnabled()) {
      throw new ProviderAdapterError(
        "anthropic",
        "provider_disabled",
        "Anthropic Claude is disabled on this server (ANTHROPIC_ENABLED=false).",
        { statusCode: 400 }
      );
    }
    const { anthropicKey } = resolveProviderKeys();
    const check = validateProviderKeyFormat("anthropic", anthropicKey);
    if (!anthropicKey || !check.valid) {
      throw new ProviderAdapterError(
        "anthropic",
        "auth",
        check.reason || "ANTHROPIC_API_KEY is missing or invalid.",
        { statusCode: 401 }
      );
    }
    return anthropicKey;
  }

  async generate(request: ProviderInvokeRequest): Promise<UnifiedGenerateResult> {
    const apiKey = this.getRequiredApiKey();
    const startedAt = Date.now();
    const client = getAnthropicClient(apiKey);
    const timeoutMs = request.timeoutMs ?? (request.mode === "research" ? 75000 : 45000);
    const { controller, isTimedOut, cleanup } = createLinkedAbortController(
      request.signal,
      timeoutMs
    );

    const normalizeError = (rawErr: any, hasEmittedDelta = false): ProviderAdapterError => {
      if (isTimedOut() && !request.signal?.aborted) {
        return new ProviderAdapterError(
          "anthropic",
          "timeout",
          `Claude model ${request.model} timed out after ${Math.round(timeoutMs / 1000)}s.`,
          { statusCode: 504, hasEmittedDelta }
        );
      }
      if (isAbortError(rawErr, request.signal)) {
        return new ProviderAdapterError("anthropic", "cancelled", "Request cancelled by user.", {
          statusCode: 499,
          hasEmittedDelta,
        });
      }
      if (rawErr instanceof ProviderAdapterError) return rawErr;
      const category = classifyErrorCategory(rawErr, request.signal);
      return new ProviderAdapterError(
        "anthropic",
        category,
        sanitizeProviderErrorMessage(rawErr),
        {
          statusCode: rawErr?.status ?? rawErr?.statusCode,
          hasEmittedDelta,
        }
      );
    };

    try {
      const payload = buildAnthropicPayload(request, false);
      const response = await client.messages.create(payload as any, {
        signal: controller.signal,
      });

      const { text, sources } = extractAnthropicResponse(response);
      if (!text) {
        throw new ProviderAdapterError(
          "anthropic",
          "provider_error",
          `Claude model ${request.model} returned an empty response.`
        );
      }

      const inputTokens =
        typeof response?.usage?.input_tokens === "number"
          ? response.usage.input_tokens
          : undefined;
      const outputTokens =
        typeof response?.usage?.output_tokens === "number"
          ? response.usage.output_tokens
          : undefined;

      const usage: UnifiedUsageMetrics | undefined =
        inputTokens !== undefined || outputTokens !== undefined
          ? {
              inputTokens,
              outputTokens,
              totalTokens:
                typeof inputTokens === "number" && typeof outputTokens === "number"
                  ? inputTokens + outputTokens
                  : undefined,
            }
          : undefined;

      return {
        text,
        provider: "anthropic",
        model: request.model,
        sources,
        fallbackUsed: Boolean(request.fallbackUsed),
        grounded: false, // Claude web research is not claimed unless dedicated web search tool ran
        durationMs: Date.now() - startedAt,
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
    const client = getAnthropicClient(apiKey);
    const timeoutMs = request.timeoutMs ?? (request.mode === "research" ? 75000 : 45000);
    const { controller, isTimedOut, cleanup } = createLinkedAbortController(
      request.signal,
      timeoutMs
    );

    let hasEmittedDelta = false;

    const normalizeError = (rawErr: any): ProviderAdapterError => {
      if (isTimedOut() && !request.signal?.aborted) {
        return new ProviderAdapterError(
          "anthropic",
          "timeout",
          `Claude model ${request.model} stream timed out after ${Math.round(timeoutMs / 1000)}s.`,
          { statusCode: 504, hasEmittedDelta }
        );
      }
      if (isAbortError(rawErr, request.signal)) {
        return new ProviderAdapterError("anthropic", "cancelled", "Request cancelled by user.", {
          statusCode: 499,
          hasEmittedDelta,
        });
      }
      if (rawErr instanceof ProviderAdapterError) {
        rawErr.hasEmittedDelta = rawErr.hasEmittedDelta || hasEmittedDelta;
        return rawErr;
      }
      const category = classifyErrorCategory(rawErr, request.signal);
      return new ProviderAdapterError(
        "anthropic",
        category,
        sanitizeProviderErrorMessage(rawErr),
        {
          statusCode: rawErr?.status ?? rawErr?.statusCode,
          hasEmittedDelta,
        }
      );
    };

    try {
      const payload = buildAnthropicPayload(request, true);
      const stream: AsyncIterable<any> = (await client.messages.create(payload as any, {
        signal: controller.signal,
      })) as any;

      let accumulated = "";
      let inputTokens: number | undefined;
      let outputTokens: number | undefined;

      for await (const event of stream) {
        if (controller.signal.aborted) {
          if (isTimedOut() && !request.signal?.aborted) {
            throw new ProviderAdapterError(
              "anthropic",
              "timeout",
              `Claude model ${request.model} stream timed out.`,
              { statusCode: 504, hasEmittedDelta }
            );
          }
          break;
        }

        if (event?.type === "message_start" && event?.message?.usage) {
          if (typeof event.message.usage.input_tokens === "number") {
            inputTokens = event.message.usage.input_tokens;
          }
          if (typeof event.message.usage.output_tokens === "number") {
            outputTokens = event.message.usage.output_tokens;
          }
        } else if (
          event?.type === "content_block_delta" &&
          event?.delta?.type === "text_delta" &&
          typeof event.delta.text === "string"
        ) {
          const chunkText = event.delta.text;
          if (chunkText) {
            hasEmittedDelta = true;
            accumulated += chunkText;
            onDelta(chunkText);
          }
        } else if (event?.type === "message_delta" && event?.usage) {
          if (typeof event.usage.output_tokens === "number") {
            outputTokens = event.usage.output_tokens;
          }
        }
      }

      if (!accumulated.trim() && !controller.signal.aborted) {
        throw new ProviderAdapterError(
          "anthropic",
          "provider_error",
          `Claude model ${request.model} returned an empty stream.`
        );
      }

      const usage: UnifiedUsageMetrics | undefined =
        inputTokens !== undefined || outputTokens !== undefined
          ? {
              inputTokens,
              outputTokens,
              totalTokens:
                typeof inputTokens === "number" && typeof outputTokens === "number"
                  ? inputTokens + outputTokens
                  : undefined,
            }
          : undefined;

      return {
        text: accumulated,
        provider: "anthropic",
        model: request.model,
        sources: [],
        fallbackUsed: Boolean(request.fallbackUsed),
        grounded: false,
        durationMs: Date.now() - startedAt,
        usage,
      };
    } catch (err: any) {
      throw normalizeError(err);
    } finally {
      cleanup();
    }
  }

  /**
   * Controlled minimal live verification check.
   * Strictly refuses to run while ANTHROPIC_ENABLED !== "true".
   */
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
        message: "Anthropic is disabled (ANTHROPIC_ENABLED=false).",
      };
    }
    if (!this.isConfigured()) {
      return {
        ok: false,
        status: "not_configured",
        model: modelId,
        durationMs: 0,
        errorCategory: "auth",
        message: "ANTHROPIC_API_KEY is not configured.",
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
        maxOutputTokens: 16,
        timeoutMs: 12000,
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
      const status: ProviderHealthState =
        cat === "auth"
          ? "config_invalid"
          : cat === "billing"
            ? "temporarily_unavailable"
            : "temporarily_unavailable";
      return {
        ok: false,
        status,
        model: modelId,
        durationMs: Date.now() - started,
        errorCategory: cat,
        message: sanitizeProviderErrorMessage(err),
      };
    }
  }
}
