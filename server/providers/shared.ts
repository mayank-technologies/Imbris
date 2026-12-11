/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AIErrorCategory, AIProviderName } from "./types.js";

export class ProviderAdapterError extends Error {
  provider: AIProviderName;
  category: AIErrorCategory;
  statusCode?: number;
  hasEmittedDelta?: boolean;

  constructor(
    provider: AIProviderName,
    category: AIErrorCategory,
    message: string,
    options?: { statusCode?: number; hasEmittedDelta?: boolean }
  ) {
    super(message);
    this.name = "ProviderAdapterError";
    this.provider = provider;
    this.category = category;
    this.statusCode = options?.statusCode;
    this.hasEmittedDelta = options?.hasEmittedDelta;
  }
}

export function isAbortError(err: any, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (err instanceof ProviderAdapterError && err.category === "cancelled") return true;
  const name = String(err?.name || "");
  const msg = String(err?.message || err || "").toLowerCase();
  return name === "AbortError" || msg.includes("aborted") || msg.includes("the operation was aborted");
}

export function isAuthError(err: any): boolean {
  if (err instanceof ProviderAdapterError && err.category === "auth") return true;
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

export function isBillingError(err: any): boolean {
  if (err instanceof ProviderAdapterError && err.category === "billing") return true;
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    msg.includes("credit balance") ||
    msg.includes("plans & billing") ||
    msg.includes("insufficient credits") ||
    msg.includes("upgrade or purchase credits")
  );
}

export function isQuotaOrSearchToolError(err: any): boolean {
  if (err instanceof ProviderAdapterError && err.category === "quota_or_rate_limit") return true;
  const status = err?.status ?? err?.statusCode;
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    status === 429 ||
    msg.includes("resource_exhausted") ||
    msg.includes("exceeded your current quota") ||
    msg.includes("rate-limits") ||
    msg.includes("rate limit") ||
    msg.includes("rate_limit_error") ||
    msg.includes("overloaded_error") ||
    (status === 400 && (msg.includes("search") || msg.includes("grounding") || msg.includes("tool")))
  );
}

export function isPermanentBadRequestError(err: any): boolean {
  if (
    err instanceof ProviderAdapterError &&
    (err.category === "validation" ||
      err.category === "capability_mismatch" ||
      err.category === "provider_disabled")
  ) {
    return true;
  }
  const status = err?.status ?? err?.statusCode;
  if (status !== 400) return false;
  return !isQuotaOrSearchToolError(err) && !isBillingError(err);
}

export function isTransientNetworkOrServerError(err: any): boolean {
  if (
    err instanceof ProviderAdapterError &&
    (err.category === "transient_network_or_server" || err.category === "timeout")
  ) {
    return true;
  }
  const status = err?.status ?? err?.statusCode;
  const name = String(err?.name || "");
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    name === "TimeoutError" ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    status === 529 ||
    msg.includes("econnreset") ||
    msg.includes("etimedout") ||
    msg.includes("fetch failed") ||
    msg.includes("unavailable") ||
    msg.includes("timed out")
  );
}

export function classifyErrorCategory(err: any, signal?: AbortSignal): AIErrorCategory {
  if (err instanceof ProviderAdapterError) return err.category;
  if (isAbortError(err, signal)) return "cancelled";
  if (isBillingError(err)) return "billing";
  if (isAuthError(err)) return "auth";
  if (isQuotaOrSearchToolError(err)) return "quota_or_rate_limit";
  if (isPermanentBadRequestError(err)) return "validation";
  if (String(err?.name || "") === "TimeoutError" || String(err?.status) === "504") {
    return "timeout";
  }
  if (isTransientNetworkOrServerError(err)) return "transient_network_or_server";
  return "provider_error";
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
    .replace(/gsk_[A-Za-z0-9_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/sk-or-v1-[A-Za-z0-9_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED_TOKEN]")
    .replace(/__AISTUDIO_[A-Za-z0-9_-]+/g, "[REDACTED_KEY]");

  return formatted.length > 360 ? `${formatted.slice(0, 357)}...` : formatted;
}

export function createLinkedAbortController(
  outerSignal?: AbortSignal,
  timeoutMs: number = 45000
): {
  controller: AbortController;
  isTimedOut: () => boolean;
  resetTimeout: (nextTimeoutMs?: number) => void;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;
  let cleanedUp = false;
  const onOuterAbort = () => controller.abort();

  if (outerSignal) {
    if (outerSignal.aborted) {
      controller.abort();
    } else {
      outerSignal.addEventListener("abort", onOuterAbort, { once: true });
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const armTimer = (ms: number) => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (cleanedUp || controller.signal.aborted) return;
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, Math.max(100, ms));
  };

  armTimer(timeoutMs);

  const resetTimeout = (nextTimeoutMs?: number) => {
    armTimer(nextTimeoutMs ?? timeoutMs);
  };

  const cleanup = () => {
    cleanedUp = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (outerSignal) {
      outerSignal.removeEventListener("abort", onOuterAbort);
    }
  };

  return { controller, isTimedOut: () => timedOut, resetTimeout, cleanup };
}

export async function raceWithAbort<T>(
  promiseOrValue: Promise<T> | T,
  signal: AbortSignal
): Promise<T> {
  if (signal.aborted) {
    const err: any = new Error("Aborted");
    err.name = "AbortError";
    throw err;
  }

  const wrapped = Promise.resolve(promiseOrValue);
  wrapped.catch(() => {});

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      const err: any = new Error("Aborted");
      err.name = "AbortError";
      reject(err);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    wrapped.then(
      (val) => {
        signal.removeEventListener("abort", onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      }
    );
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function computeBackoffDelayMs(attempt: number, baseMs: number = 300): number {
  const exp = baseMs * Math.pow(2, Math.max(0, attempt));
  const jitter = Math.floor(Math.random() * Math.max(50, Math.round(exp * 0.35)));
  return Math.min(3500, exp + jitter);
}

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

export function describeSchemaForPrompt(schema: any): string {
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
