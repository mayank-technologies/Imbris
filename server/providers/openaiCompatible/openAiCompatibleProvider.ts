/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { getModelEntry } from "../../modelRegistry.js";
import {
  ensureDiscoveredBackupModels,
  getAlternateDiscoveredModels,
} from "../backupDiscovery.js";
import {
  isGroqFeatureEnabled,
  isOpenRouterFeatureEnabled,
  resolveProviderKeys,
  validateProviderKeyFormat,
} from "../../providerConfig.js";
import {
  classifyErrorCategory,
  createLinkedAbortController,
  describeSchemaForPrompt,
  isAbortError,
  ProviderAdapterError,
  raceWithAbort,
  sanitizeProviderErrorMessage,
} from "../shared.js";
import type {
  AIErrorCategory,
  AIProviderAdapter,
  ProviderHealthState,
  ProviderInvokeRequest,
  UnifiedGenerateResult,
  UnifiedUsageMetrics,
} from "../types.js";

type OpenAiCompatProviderName = "groq" | "openrouter";

interface OpenAiCompatConfig {
  displayName: string;
  endpointUrl: string;
  supportsImages: boolean;
  defaultMaxTokens: number;
}

const PROVIDER_CONFIGS: Record<OpenAiCompatProviderName, OpenAiCompatConfig> = {
  groq: {
    displayName: "Groq",
    endpointUrl: "https://api.groq.com/openai/v1/chat/completions",
    supportsImages: false,
    defaultMaxTokens: 4096,
  },
  openrouter: {
    displayName: "OpenRouter",
    endpointUrl: "https://openrouter.ai/api/v1/chat/completions",
    supportsImages: true,
    defaultMaxTokens: 4096,
  },
};

const SUPPORTED_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);

interface OpenAiMessage {
  role: "system" | "user" | "assistant";
  content: string | Array<Record<string, any>>;
}

function toOpenAiMessages(
  provider: OpenAiCompatProviderName,
  request: ProviderInvokeRequest
): OpenAiMessage[] {
  const cfg = PROVIDER_CONFIGS[provider];
  const messages: OpenAiMessage[] = [];

  let systemText = request.systemInstruction || "";
  if (request.useSearch) {
    systemText +=
      "\n\n[LIVE SEARCH NOTE: Google Gemini is currently busy and this turn is running on a free backup model without live web search. Answer honestly using provided link/file context and general knowledge; never fabricate live URLs or unverified real-time facts, and state clearly if live web verification could not be performed.]";
  }
  if (request.responseSchema) {
    systemText += describeSchemaForPrompt(request.responseSchema);
  }
  if (systemText.trim()) {
    messages.push({ role: "system", content: systemText.trim() });
  }

  for (const item of request.contents || []) {
    const role: "user" | "assistant" = item.role === "model" ? "assistant" : "user";
    const contentBlocks: Array<Record<string, any>> = [];

    for (const part of item.parts || []) {
      if (part.text && part.text.trim()) {
        contentBlocks.push({ type: "text", text: part.text });
      } else if (part.inlineData?.data && part.inlineData?.mimeType) {
        const mime = part.inlineData.mimeType.toLowerCase().trim();
        if (mime.startsWith("text/")) {
          try {
            const decoded = Buffer.from(part.inlineData.data, "base64").toString("utf8");
            if (decoded.trim()) {
              contentBlocks.push({ type: "text", text: decoded });
            }
          } catch {
            throw new ProviderAdapterError(
              provider,
              "validation",
              `Attachment with MIME type "${mime}" could not be decoded for ${cfg.displayName}.`
            );
          }
        } else if (SUPPORTED_IMAGE_MIMES.has(mime)) {
          if (!cfg.supportsImages) {
            throw new ProviderAdapterError(
              provider,
              "capability_mismatch",
              `${cfg.displayName} backup model "${request.model}" does not support image attachments.`
            );
          }
          contentBlocks.push({
            type: "image_url",
            image_url: {
              url: `data:${mime};base64,${part.inlineData.data}`,
            },
          });
        } else {
          throw new ProviderAdapterError(
            provider,
            "capability_mismatch",
            `${cfg.displayName} backup model does not support attachment format "${mime}".`
          );
        }
      }
    }

    if (contentBlocks.length === 0) {
      continue;
    }

    const prev = messages[messages.length - 1];
    if (prev && prev.role === role) {
      const prevBlocks = Array.isArray(prev.content)
        ? prev.content
        : [{ type: "text", text: prev.content }];
      prev.content = [...prevBlocks, ...contentBlocks];
    } else if (contentBlocks.every((b) => b.type === "text")) {
      messages.push({
        role,
        content: contentBlocks.map((b) => b.text).join("\n\n"),
      });
    } else {
      messages.push({ role, content: contentBlocks });
    }
  }

  // Ensure there is at least one non-system user message
  const nonSystemCount = messages.filter((m) => m.role !== "system").length;
  if (nonSystemCount === 0) {
    throw new ProviderAdapterError(
      provider,
      "validation",
      `No valid user messages provided for ${cfg.displayName}.`
    );
  }

  return messages;
}

function extractMessageText(message: any): string {
  const content = message?.content;
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part?.text === "string" ? part.text : typeof part === "string" ? part : ""))
      .join("");
  }
  return "";
}

function extractUsageMetrics(rawUsage: any): UnifiedUsageMetrics | undefined {
  if (!rawUsage || typeof rawUsage !== "object") return undefined;
  const inputTokens =
    typeof rawUsage.prompt_tokens === "number" ? rawUsage.prompt_tokens : undefined;
  const outputTokens =
    typeof rawUsage.completion_tokens === "number" ? rawUsage.completion_tokens : undefined;
  const totalTokens =
    typeof rawUsage.total_tokens === "number"
      ? rawUsage.total_tokens
      : typeof inputTokens === "number" && typeof outputTokens === "number"
        ? inputTokens + outputTokens
        : undefined;

  if (inputTokens === undefined && outputTokens === undefined && totalTokens === undefined) {
    return undefined;
  }
  return { inputTokens, outputTokens, totalTokens };
}

function mapHttpStatusToCategory(status: number, bodyText: string): AIErrorCategory {
  const lower = bodyText.toLowerCase();
  if (status === 401 || status === 403 || lower.includes("invalid api key")) {
    return "auth";
  }
  if (
    status === 402 ||
    lower.includes("insufficient credits") ||
    lower.includes("credit balance")
  ) {
    return "billing";
  }
  if (
    status === 429 ||
    lower.includes("rate limit") ||
    lower.includes("rate_limit") ||
    lower.includes("too many requests") ||
    lower.includes("tokens per minute") ||
    lower.includes("requests per minute")
  ) {
    return "quota_or_rate_limit";
  }
  if (status === 408 || status === 504) {
    return "timeout";
  }
  if (status >= 500 && status <= 599) {
    return "transient_network_or_server";
  }
  if (status === 400) {
    return "validation";
  }
  return "provider_error";
}

export class OpenAiCompatibleProviderAdapter implements AIProviderAdapter {
  readonly name: OpenAiCompatProviderName;

  constructor(provider: OpenAiCompatProviderName) {
    this.name = provider;
  }

  private get cfg(): OpenAiCompatConfig {
    return PROVIDER_CONFIGS[this.name];
  }

  private resolveKey(): string | null {
    const keys = resolveProviderKeys();
    return this.name === "groq" ? keys.groqKey : keys.openrouterKey;
  }

  isEnabled(): boolean {
    return this.name === "groq" ? isGroqFeatureEnabled() : isOpenRouterFeatureEnabled();
  }

  isConfigured(): boolean {
    return Boolean(this.resolveKey());
  }

  hasValidConfig(): { valid: boolean; reason?: string } {
    return validateProviderKeyFormat(this.name, this.resolveKey());
  }

  private getRequiredApiKey(): string {
    if (!this.isEnabled()) {
      throw new ProviderAdapterError(
        this.name,
        "provider_disabled",
        `${this.cfg.displayName} backup provider is disabled on this server.`,
        { statusCode: 400 }
      );
    }
    const key = this.resolveKey();
    const check = validateProviderKeyFormat(this.name, key);
    if (!key || !check.valid) {
      throw new ProviderAdapterError(
        this.name,
        "auth",
        check.reason || `${this.name.toUpperCase()}_API_KEY is missing or invalid.`,
        { statusCode: 401 }
      );
    }
    return key;
  }

  private buildHeaders(apiKey: string): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    };
    if (this.name === "openrouter") {
      headers["HTTP-Referer"] = (process.env.APP_URL || "https://imbris.vercel.app").trim();
      headers["X-Title"] = "Imbris AI";
    }
    return headers;
  }

  private buildPayload(
    request: ProviderInvokeRequest,
    stream: boolean,
    includeJsonFormat: boolean
  ): Record<string, any> {
    const modelEntry = getModelEntry(request.model);
    const messages = toOpenAiMessages(this.name, request);

    const defaultMax =
      request.taskType === "title"
        ? 64
        : request.mode === "research"
          ? 6144
          : this.cfg.defaultMaxTokens;

    const maxTokens = Math.min(
      request.maxOutputTokens ?? defaultMax,
      modelEntry?.maxOutputTokens ?? 8192
    );

    const payload: Record<string, any> = {
      model: request.model,
      messages,
      max_tokens: maxTokens,
      stream,
    };

    if (includeJsonFormat && request.responseSchema) {
      payload.response_format = { type: "json_object" };
    }

    if (typeof request.temperature === "number") {
      payload.temperature = Math.min(2, Math.max(0, request.temperature));
    }

    return payload;
  }

  private async sendCompletionRequest(
    apiKey: string,
    request: ProviderInvokeRequest,
    stream: boolean,
    signal: AbortSignal
  ): Promise<Response> {
    await ensureDiscoveredBackupModels(this.name);
    const candidateModels = Array.from(
      new Set([request.model, ...getAlternateDiscoveredModels(this.name, request.model)])
    ).slice(0, 3);

    let lastStatus = 502;
    let lastErrorBody = "";

    for (let i = 0; i < candidateModels.length; i++) {
      const modelId = candidateModels[i];
      const attemptRequest = modelId === request.model ? request : { ...request, model: modelId };
      const useJsonFormatFirst = Boolean(attemptRequest.responseSchema) && this.name === "groq";
      const payload = this.buildPayload(attemptRequest, stream, useJsonFormatFirst);

      let response: Response;
      try {
        response = await fetch(this.cfg.endpointUrl, {
          method: "POST",
          headers: this.buildHeaders(apiKey),
          body: JSON.stringify(payload),
          signal,
        });
      } catch (fetchErr: any) {
        if (i + 1 < candidateModels.length && !signal.aborted) {
          continue;
        }
        throw fetchErr;
      }

      if (response.ok) {
        return response;
      }

      const errorBody = await response.text().catch(() => "");
      lastStatus = response.status;
      lastErrorBody = errorBody;

      // Some free models or strict JSON mode prompts reject response_format=json_object with 400; retry once without it
      if (
        response.status === 400 &&
        useJsonFormatFirst &&
        /response_format|json_object|json/i.test(errorBody)
      ) {
        const retryPayload = this.buildPayload(attemptRequest, stream, false);
        const retryResponse = await fetch(this.cfg.endpointUrl, {
          method: "POST",
          headers: this.buildHeaders(apiKey),
          body: JSON.stringify(retryPayload),
          signal,
        });
        if (retryResponse.ok) {
          return retryResponse;
        }
        lastStatus = retryResponse.status;
        lastErrorBody = await retryResponse.text().catch(() => "");
      }

      const modelUnavailable =
        response.status === 404 ||
        response.status === 400 ||
        response.status === 429 ||
        response.status >= 500 ||
        /does not exist|not found|do not have access|decommissioned|no longer supported|model/i.test(
          errorBody
        );

      if (modelUnavailable && i + 1 < candidateModels.length && !signal.aborted) {
        continue;
      }
      break;
    }

    const category = mapHttpStatusToCategory(lastStatus, lastErrorBody);
    throw new ProviderAdapterError(
      this.name,
      category,
      sanitizeProviderErrorMessage(lastErrorBody || `HTTP ${lastStatus} from ${this.cfg.displayName}`),
      { statusCode: lastStatus }
    );
  }

  private buildGroundingReason(request: ProviderInvokeRequest): string | undefined {
    if (!request.useSearch) return undefined;
    return `Switched to ${this.cfg.displayName} free backup because Google Gemini was unavailable; live web search citations are unavailable on backup models.`;
  }

  async generate(request: ProviderInvokeRequest): Promise<UnifiedGenerateResult> {
    const apiKey = this.getRequiredApiKey();
    const startedAt = Date.now();
    const timeoutMs = request.timeoutMs ?? (request.mode === "research" ? 65000 : 45000);
    const { controller, isTimedOut, cleanup } = createLinkedAbortController(
      request.signal,
      timeoutMs
    );

    const normalizeError = (rawErr: any, hasEmittedDelta = false): ProviderAdapterError => {
      if (isTimedOut() && !request.signal?.aborted) {
        return new ProviderAdapterError(
          this.name,
          "timeout",
          `${this.cfg.displayName} model ${request.model} timed out after ${Math.round(timeoutMs / 1000)}s.`,
          { statusCode: 504, hasEmittedDelta }
        );
      }
      if (isAbortError(rawErr, request.signal)) {
        return new ProviderAdapterError(this.name, "cancelled", "Request cancelled by user.", {
          statusCode: 499,
          hasEmittedDelta,
        });
      }
      if (rawErr instanceof ProviderAdapterError) return rawErr;
      const category = classifyErrorCategory(rawErr, request.signal);
      return new ProviderAdapterError(
        this.name,
        category,
        sanitizeProviderErrorMessage(rawErr),
        {
          statusCode: rawErr?.status ?? rawErr?.statusCode,
          hasEmittedDelta,
        }
      );
    };

    try {
      const response = await this.sendCompletionRequest(
        apiKey,
        request,
        false,
        controller.signal
      );
      const data = await response.json();
      const text = extractMessageText(data?.choices?.[0]?.message).trim();

      if (!text) {
        throw new ProviderAdapterError(
          this.name,
          "provider_error",
          `${this.cfg.displayName} model ${request.model} returned an empty response.`
        );
      }

      const usage = extractUsageMetrics(data?.usage);
      const actualModel =
        typeof data?.model === "string" && data.model.trim() ? data.model.trim() : request.model;

      return {
        text,
        provider: this.name,
        model: actualModel,
        sources: [],
        fallbackUsed: Boolean(request.fallbackUsed),
        grounded: false,
        groundingUnavailableReason: this.buildGroundingReason(request),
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
    const timeoutMs = request.timeoutMs ?? (request.mode === "research" ? 65000 : 45000);
    const { controller, isTimedOut, resetTimeout, cleanup } = createLinkedAbortController(
      request.signal,
      timeoutMs
    );

    let hasEmittedDelta = false;

    const normalizeError = (rawErr: any): ProviderAdapterError => {
      if (isTimedOut() && !request.signal?.aborted) {
        return new ProviderAdapterError(
          this.name,
          "timeout",
          `${this.cfg.displayName} model ${request.model} stream timed out after ${Math.round(timeoutMs / 1000)}s.`,
          { statusCode: 504, hasEmittedDelta }
        );
      }
      if (isAbortError(rawErr, request.signal)) {
        return new ProviderAdapterError(this.name, "cancelled", "Request cancelled by user.", {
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
        this.name,
        category,
        sanitizeProviderErrorMessage(rawErr),
        {
          statusCode: rawErr?.status ?? rawErr?.statusCode,
          hasEmittedDelta,
        }
      );
    };

    try {
      const response = await this.sendCompletionRequest(
        apiKey,
        request,
        true,
        controller.signal
      );

      if (!response.body) {
        throw new ProviderAdapterError(
          this.name,
          "provider_error",
          `${this.cfg.displayName} streaming response body was empty.`
        );
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";
      let accumulated = "";
      let usage: UnifiedUsageMetrics | undefined;
      let actualModel = request.model;

      const processLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line || line.startsWith(":")) return;
        if (!line.startsWith("data:")) return;
        const payloadStr = line.slice(5).trim();
        if (!payloadStr || payloadStr === "[DONE]") return;

        let parsed: any;
        try {
          parsed = JSON.parse(payloadStr);
        } catch {
          return;
        }

        if (parsed?.error) {
          throw new ProviderAdapterError(
            this.name,
            mapHttpStatusToCategory(
              Number(parsed.error?.code) || 502,
              String(parsed.error?.message || "Stream error")
            ),
            sanitizeProviderErrorMessage(parsed.error?.message || "Stream error"),
            { hasEmittedDelta }
          );
        }

        if (typeof parsed?.model === "string" && parsed.model.trim()) {
          actualModel = parsed.model.trim();
        }
        const chunkUsage = extractUsageMetrics(parsed?.usage || parsed?.x_groq?.usage);
        if (chunkUsage) {
          usage = chunkUsage;
        }

        const delta = parsed?.choices?.[0]?.delta?.content;
        if (typeof delta === "string" && delta.length > 0) {
          hasEmittedDelta = true;
          resetTimeout(Math.max(timeoutMs, 35_000));
          accumulated += delta;
          onDelta(delta);
        }
      };

      while (true) {
        if (controller.signal.aborted) {
          if (isTimedOut() && !request.signal?.aborted) {
            throw new ProviderAdapterError(
              this.name,
              "timeout",
              `${this.cfg.displayName} model ${request.model} stream timed out.`,
              { statusCode: 504, hasEmittedDelta }
            );
          }
          break;
        }

        const { done, value } = await raceWithAbort(reader.read(), controller.signal);
        if (value) {
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
          let newlineIdx = buffer.indexOf("\n");
          while (newlineIdx !== -1) {
            const line = buffer.slice(0, newlineIdx);
            buffer = buffer.slice(newlineIdx + 1);
            processLine(line);
            newlineIdx = buffer.indexOf("\n");
          }
        }

        if (done) {
          buffer += decoder.decode().replace(/\r\n/g, "\n");
          if (buffer.trim()) {
            for (const line of buffer.split("\n")) {
              processLine(line);
            }
          }
          break;
        }
      }

      if (!accumulated.trim() && !controller.signal.aborted) {
        throw new ProviderAdapterError(
          this.name,
          "provider_error",
          `${this.cfg.displayName} model ${request.model} returned an empty stream.`
        );
      }

      return {
        text: accumulated,
        provider: this.name,
        model: actualModel,
        sources: [],
        fallbackUsed: Boolean(request.fallbackUsed),
        grounded: false,
        groundingUnavailableReason: this.buildGroundingReason(request),
        durationMs: Date.now() - startedAt,
        usage,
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
    errorCategory?: AIErrorCategory;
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
        message: `${this.cfg.displayName} backup is disabled.`,
      };
    }
    if (!this.isConfigured()) {
      return {
        ok: false,
        status: "not_configured",
        model: modelId,
        durationMs: 0,
        errorCategory: "auth",
        message: `${this.name.toUpperCase()}_API_KEY is not configured.`,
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
      const res = await this.generate({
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
        model: res.model || modelId,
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
