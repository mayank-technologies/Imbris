/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AIProviderName, AIProviderPreference } from "./providers/types.js";

const PLACEHOLDER_KEYS = new Set([
  "MY_GEMINI_API_KEY",
  "MY_ANTHROPIC_API_KEY",
  "MY_GROQ_API_KEY",
  "MY_OPENROUTER_API_KEY",
  "YOUR_GEMINI_API_KEY",
  "YOUR_ANTHROPIC_API_KEY",
  "YOUR_GROQ_API_KEY",
  "YOUR_OPENROUTER_API_KEY",
  "REPLACE_ME",
  "CHANGE_ME",
]);

export function isConfiguredSecret(val?: string | null): val is string {
  if (!val || typeof val !== "string") return false;
  const trimmed = val.trim();
  return trimmed.length > 8 && !PLACEHOLDER_KEYS.has(trimmed);
}

/**
 * Explicit runtime gate for Anthropic Claude.
 * Strictly FALSE by default. Never activates paid Claude billing merely because ANTHROPIC_API_KEY is set.
 * Requires explicit server-side ANTHROPIC_ENABLED=true.
 */
export function isAnthropicFeatureEnabled(): boolean {
  const raw = (process.env.ANTHROPIC_ENABLED || "").trim().toLowerCase();
  return raw === "true";
}

export function isGeminiFeatureEnabled(): boolean {
  const raw = (process.env.GEMINI_ENABLED || "true").trim().toLowerCase();
  return raw !== "false";
}

/**
 * Explicit runtime gate for paid Gemini frontier models (e.g., gemini-4-neon).
 * Strictly FALSE by default so free-tier keys never silently hit 429 quota errors.
 */
export function isGeminiPaidModelsEnabled(): boolean {
  const raw = (process.env.GEMINI_ALLOW_PAID_MODELS || "").trim().toLowerCase();
  return raw === "true";
}

/**
 * Free backup providers (Groq & OpenRouter) are enabled by default when their keys exist,
 * and can be explicitly disabled via GROQ_ENABLED=false or OPENROUTER_ENABLED=false.
 */
export function isGroqFeatureEnabled(): boolean {
  const raw = (process.env.GROQ_ENABLED || "true").trim().toLowerCase();
  return raw !== "false";
}

export function isOpenRouterFeatureEnabled(): boolean {
  const raw = (process.env.OPENROUTER_ENABLED || "true").trim().toLowerCase();
  return raw !== "false";
}

export function isCrossProviderFallbackAllowed(): boolean {
  const raw = (process.env.AI_ALLOW_CROSS_PROVIDER_FALLBACK || "false").trim().toLowerCase();
  return raw === "true";
}

export function resolveProviderKeys(): {
  geminiKey: string | null;
  anthropicKey: string | null;
  groqKey: string | null;
  openrouterKey: string | null;
} {
  const rawGemini = (process.env.GEMINI_API_KEY || "").trim();
  const rawAnthropic = (process.env.ANTHROPIC_API_KEY || "").trim();
  const rawGroq = (process.env.GROQ_API_KEY || "").trim();
  const rawOpenRouter = (process.env.OPENROUTER_API_KEY || "").trim();

  let geminiKey: string | null = null;
  let anthropicKey: string | null = isConfiguredSecret(rawAnthropic) ? rawAnthropic : null;
  const groqKey: string | null = isConfiguredSecret(rawGroq) ? rawGroq : null;
  const openrouterKey: string | null = isConfiguredSecret(rawOpenRouter) ? rawOpenRouter : null;

  if (isConfiguredSecret(rawGemini)) {
    if (rawGemini.startsWith("sk-ant-")) {
      if (!anthropicKey) {
        anthropicKey = rawGemini;
      }
    } else {
      geminiKey = rawGemini;
    }
  }

  return { geminiKey, anthropicKey, groqKey, openrouterKey };
}

export function validateProviderKeyFormat(
  provider: AIProviderName,
  key: string | null
): { valid: boolean; reason?: string } {
  if (!key) {
    return { valid: false, reason: `${provider} API key is not configured.` };
  }
  if (provider === "anthropic") {
    if (!key.startsWith("sk-ant-") || key.length < 24) {
      return {
        valid: false,
        reason: "Anthropic API key format is invalid (expected sk-ant-... prefix).",
      };
    }
    return { valid: true };
  }
  if (provider === "groq") {
    if (key.startsWith("sk-ant-") || key.startsWith("AIza") || key.startsWith("sk-or-")) {
      return { valid: false, reason: "Groq API key appears misconfigured." };
    }
    if (key.length < 16) {
      return { valid: false, reason: "Groq API key format is invalid." };
    }
    return { valid: true };
  }
  if (provider === "openrouter") {
    if (key.startsWith("sk-ant-") || key.startsWith("AIza") || key.startsWith("gsk_")) {
      return { valid: false, reason: "OpenRouter API key appears misconfigured." };
    }
    if (key.length < 16) {
      return { valid: false, reason: "OpenRouter API key format is invalid." };
    }
    return { valid: true };
  }
  if (key.startsWith("sk-ant-")) {
    return { valid: false, reason: "Gemini API key appears misconfigured." };
  }
  if (key.length < 16) {
    return { valid: false, reason: "Gemini API key format is invalid." };
  }
  return { valid: true };
}

export function getActivePrimaryProvider(): AIProviderName {
  return "gemini";
}

export function parseProviderPreference(raw: unknown): {
  valid: boolean;
  preference: AIProviderPreference;
  error?: string;
} {
  if (raw === undefined || raw === null || raw === "") {
    return { valid: true, preference: "auto" };
  }
  if (typeof raw !== "string") {
    return { valid: false, preference: "auto", error: "Invalid provider parameter type." };
  }
  const normalized = raw.trim().toLowerCase();
  if (
    normalized === "auto" ||
    normalized === "gemini" ||
    normalized === "anthropic" ||
    normalized === "groq" ||
    normalized === "openrouter"
  ) {
    return { valid: true, preference: normalized };
  }
  return {
    valid: false,
    preference: "auto",
    error: `Unsupported AI provider "${raw.slice(0, 32)}". Allowed values: auto, gemini, anthropic, groq, openrouter.`,
  };
}
