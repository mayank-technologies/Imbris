/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AIProviderName, AIProviderPreference } from "./providers/types.js";

const PLACEHOLDER_KEYS = new Set([
  "MY_GEMINI_API_KEY",
  "MY_ANTHROPIC_API_KEY",
  "YOUR_GEMINI_API_KEY",
  "YOUR_ANTHROPIC_API_KEY",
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

export function isCrossProviderFallbackAllowed(): boolean {
  const raw = (process.env.AI_ALLOW_CROSS_PROVIDER_FALLBACK || "false").trim().toLowerCase();
  return raw === "true";
}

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
  if (normalized === "auto" || normalized === "gemini" || normalized === "anthropic") {
    return { valid: true, preference: normalized };
  }
  return {
    valid: false,
    preference: "auto",
    error: `Unsupported AI provider "${raw.slice(0, 32)}". Allowed values: auto, gemini, anthropic.`,
  };
}
