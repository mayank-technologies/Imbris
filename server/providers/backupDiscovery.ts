/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { isGroqFeatureEnabled, isOpenRouterFeatureEnabled, resolveProviderKeys } from "../providerConfig.js";

export interface DiscoveredBackupModels {
  groqChat: string[];
  groqFast: string[];
  openrouterFree: string[];
  groqDiscoveredAt: number;
  openrouterDiscoveredAt: number;
}

const DISCOVERY_TTL_MS = 15 * 60 * 1000;
const DISCOVERY_TIMEOUT_MS = 5000;

let cache: DiscoveredBackupModels = {
  groqChat: [],
  groqFast: [],
  openrouterFree: [],
  groqDiscoveredAt: 0,
  openrouterDiscoveredAt: 0,
};

let groqInFlight: Promise<void> | null = null;
let openrouterInFlight: Promise<void> | null = null;

const GROQ_EXCLUDED_PATTERN =
  /(whisper|tts|orpheus|guard|prompt-guard|embed|moderation|distil-whisper|playai|allam|safeguard|compound-beta)/i;

const OPENROUTER_EXCLUDED_PATTERN =
  /(embed|whisper|audio|tts|image|flux|sdxl|moderation|guard|rerank|vision-only|deepresearch|auto)/i;

function scoreGroqChatModel(id: string): number {
  const lower = id.toLowerCase();
  let score = 0;
  if (lower.includes("llama-3.3-70b")) score += 100;
  if (lower.includes("llama-4")) score += 98;
  if (lower.includes("gpt-oss-120b")) score += 96;
  if (lower.includes("qwen") && lower.includes("32b")) score += 90;
  if (lower.includes("kimi")) score += 88;
  if (lower.includes("gpt-oss-20b")) score += 85;
  if (lower.includes("deepseek")) score += 84;
  if (lower.includes("70b") || lower.includes("120b")) score += 30;
  if (lower.includes("32b") || lower.includes("27b") || lower.includes("20b")) score += 20;
  if (lower.includes("versatile")) score += 15;
  if (lower.includes("instruct")) score += 10;
  if (lower.includes("8b") || lower.includes("instant")) score += 5;
  if (lower.includes("preview")) score -= 8;
  return score;
}

function scoreGroqFastModel(id: string): number {
  const lower = id.toLowerCase();
  let score = 0;
  if (lower.includes("llama-3.1-8b-instant")) score += 100;
  if (lower.includes("8b") && lower.includes("instant")) score += 92;
  if (lower.includes("gpt-oss-20b")) score += 88;
  if (lower.includes("gemma") && lower.includes("9b")) score += 84;
  if (lower.includes("qwen") && (lower.includes("7b") || lower.includes("14b") || lower.includes("32b"))) score += 80;
  if (lower.includes("llama-4-scout")) score += 78;
  if (lower.includes("8b") || lower.includes("9b") || lower.includes("mini")) score += 25;
  if (lower.includes("instant")) score += 18;
  if (lower.includes("70b") || lower.includes("120b")) score -= 20;
  if (lower.includes("preview")) score -= 5;
  return score;
}

function scoreOpenRouterFreeModel(model: any): number {
  const id = String(model?.id || "");
  const lower = id.toLowerCase();
  if (!lower.endsWith(":free")) return -1000;
  if (lower.startsWith("~")) return -500;
  if (OPENROUTER_EXCLUDED_PATTERN.test(lower)) return -500;

  let score = 50;
  if (lower.includes("glm-")) score += 35;
  if (lower.includes("nemotron") && lower.includes("lightning")) score += 38;
  if (lower.includes("nemotron") && lower.includes("ultra")) score += 30;
  if (lower.includes("nemotron") && lower.includes("super")) score += 26;
  if (lower.includes("llama-3.3") || lower.includes("llama-4")) score += 34;
  if (lower.includes("qwen")) score += 32;
  if (lower.includes("deepseek")) score += 30;
  if (lower.includes("mistral") || lower.includes("gemma")) score += 22;
  if (lower.includes("flint")) score += 16;
  if (lower.includes("reasoning") || lower.includes("think")) score += 8;
  if (lower.includes("1.7b") || lower.includes("1b") || lower.includes("3b")) score -= 35;

  const ctx = Number(model?.context_length || 0);
  if (ctx >= 100_000) score += 15;
  else if (ctx >= 32_000) score += 8;

  return score;
}

async function fetchGroqLiveModels(): Promise<void> {
  if (!isGroqFeatureEnabled()) return;
  const { groqKey } = resolveProviderKeys();
  if (!groqKey) return;

  try {
    const res = await fetch("https://api.groq.com/openai/v1/models", {
      headers: { Authorization: `Bearer ${groqKey}` },
      signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
    });
    if (!res.ok) return;
    const data: any = await res.json();
    const rawList: any[] = Array.isArray(data?.data) ? data.data : [];
    const usable = rawList
      .filter((m) => m && typeof m.id === "string" && m.active !== false)
      .map((m) => String(m.id).trim())
      .filter((id) => id && !GROQ_EXCLUDED_PATTERN.test(id));

    if (usable.length > 0) {
      const chatRanked = [...usable].sort((a, b) => scoreGroqChatModel(b) - scoreGroqChatModel(a));
      const fastRanked = [...usable].sort((a, b) => scoreGroqFastModel(b) - scoreGroqFastModel(a));
      cache.groqChat = chatRanked.slice(0, 5);
      cache.groqFast = fastRanked.slice(0, 5);
      cache.groqDiscoveredAt = Date.now();
    }
  } catch {
    // Non-fatal: falls back to configured defaults
  }
}

async function fetchOpenRouterLiveModels(): Promise<void> {
  if (!isOpenRouterFeatureEnabled()) return;
  try {
    const res = await fetch("https://openrouter.ai/api/v1/models", {
      headers: { "User-Agent": "ImbrisAI/1.0" },
      signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
    });
    if (!res.ok) return;
    const data: any = await res.json();
    const rawList: any[] = Array.isArray(data?.data) ? data.data : [];
    const freeRanked = rawList
      .map((m) => ({ id: String(m?.id || "").trim(), score: scoreOpenRouterFreeModel(m) }))
      .filter((entry) => entry.id && entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.id);

    if (freeRanked.length > 0) {
      cache.openrouterFree = freeRanked.slice(0, 6);
      cache.openrouterDiscoveredAt = Date.now();
    }
  } catch {
    // Non-fatal: falls back to openrouter/free
  }
}

/**
 * Triggers a non-blocking background refresh of available Groq & OpenRouter free models
 * if cache is stale. Never leaks API keys or throws.
 */
export function refreshBackupModelsInBackground(): void {
  const now = Date.now();
  if (!groqInFlight && now - cache.groqDiscoveredAt > DISCOVERY_TTL_MS) {
    groqInFlight = fetchGroqLiveModels().finally(() => {
      groqInFlight = null;
    });
  }
  if (!openrouterInFlight && now - cache.openrouterDiscoveredAt > DISCOVERY_TTL_MS) {
    openrouterInFlight = fetchOpenRouterLiveModels().finally(() => {
      openrouterInFlight = null;
    });
  }
}

/**
 * Returns live discovered model candidates for a backup provider, triggering a fast refresh
 * when cache is empty (capped to wait briefly so first request benefits immediately).
 */
export async function ensureDiscoveredBackupModels(
  provider?: "groq" | "openrouter"
): Promise<DiscoveredBackupModels> {
  const now = Date.now();
  const waiters: Promise<void>[] = [];

  if ((!provider || provider === "groq") && now - cache.groqDiscoveredAt > DISCOVERY_TTL_MS) {
    if (!groqInFlight) {
      groqInFlight = fetchGroqLiveModels().finally(() => {
        groqInFlight = null;
      });
    }
    if (cache.groqChat.length === 0) waiters.push(groqInFlight);
  }

  if (
    (!provider || provider === "openrouter") &&
    now - cache.openrouterDiscoveredAt > DISCOVERY_TTL_MS
  ) {
    if (!openrouterInFlight) {
      openrouterInFlight = fetchOpenRouterLiveModels().finally(() => {
        openrouterInFlight = null;
      });
    }
    if (cache.openrouterFree.length === 0) waiters.push(openrouterInFlight);
  }

  if (waiters.length > 0) {
    await Promise.race([
      Promise.allSettled(waiters),
      new Promise<void>((resolve) => setTimeout(resolve, 2500)),
    ]);
  }

  return cache;
}

export function getDiscoveredBackupModelsSnapshot(): DiscoveredBackupModels {
  return {
    groqChat: [...cache.groqChat],
    groqFast: [...cache.groqFast],
    openrouterFree: [...cache.openrouterFree],
    groqDiscoveredAt: cache.groqDiscoveredAt,
    openrouterDiscoveredAt: cache.openrouterDiscoveredAt,
  };
}

export function getAlternateDiscoveredModels(
  provider: "groq" | "openrouter",
  failedModel: string
): string[] {
  const pool =
    provider === "groq"
      ? Array.from(new Set([...cache.groqChat, ...cache.groqFast]))
      : cache.openrouterFree;
  return pool.filter((id) => id && id !== failedModel).slice(0, 3);
}
