/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  ACTIVE_GEMINI_MODELS,
  CLAUDE_MODEL_CATALOG,
  FREE_BACKUP_MODELS,
  getModelsForProvider,
  getRegisteredModels,
  markModelVerified,
} from "./modelRegistry.js";
import { getActivePrimaryProvider, isAnthropicFeatureEnabled } from "./providerConfig.js";
import { AnthropicProviderAdapter } from "./providers/anthropic/anthropicProvider.js";
import { GeminiProviderAdapter } from "./providers/gemini/geminiProvider.js";
import { OpenAiCompatibleProviderAdapter } from "./providers/openaiCompatible/openAiCompatibleProvider.js";
import type {
  AIErrorCategory,
  AIProviderAdapter,
  AIProviderName,
  ProviderHealthState,
  ProviderStatusInfo,
  UsageAccountingRecord,
} from "./providers/types.js";

interface RuntimeHealthTrack {
  liveVerified: boolean;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastFailureCategory: AIErrorCategory | null;
  cooldownUntil: number;
}

const MAX_USAGE_HISTORY = 200;

class ProviderRegistryManager {
  private adapters = new Map<AIProviderName, AIProviderAdapter>();
  private health = new Map<AIProviderName, RuntimeHealthTrack>();
  private modelCooldowns = new Map<string, { category: AIErrorCategory; until: number }>();
  private usageHistory: UsageAccountingRecord[] = [];
  private usageTotals = new Map<
    string,
    {
      provider: AIProviderName;
      model: string;
      requests: number;
      fallbacks: number;
      inputTokens: number;
      outputTokens: number;
      totalDurationMs: number;
    }
  >();

  constructor() {
    this.registerAdapter(new GeminiProviderAdapter());
    this.registerAdapter(new AnthropicProviderAdapter());
    this.registerAdapter(new OpenAiCompatibleProviderAdapter("groq"));
    this.registerAdapter(new OpenAiCompatibleProviderAdapter("openrouter"));
    this.health.set("gemini", {
      liveVerified: true,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastFailureCategory: null,
      cooldownUntil: 0,
    });
    this.health.set("anthropic", {
      liveVerified: false,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastFailureCategory: null,
      cooldownUntil: 0,
    });
    this.health.set("groq", {
      liveVerified: true,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastFailureCategory: null,
      cooldownUntil: 0,
    });
    this.health.set("openrouter", {
      liveVerified: true,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastFailureCategory: null,
      cooldownUntil: 0,
    });
  }

  registerAdapter(adapter: AIProviderAdapter): void {
    this.adapters.set(adapter.name, adapter);
  }

  getAdapter(name: AIProviderName): AIProviderAdapter | undefined {
    return this.adapters.get(name);
  }

  recordSuccess(provider: AIProviderName, model: string): void {
    const track = this.health.get(provider);
    if (track) {
      track.liveVerified = true;
      track.lastSuccessAt = new Date().toISOString();
      track.cooldownUntil = 0;
    }
    this.modelCooldowns.delete(model);
    markModelVerified(model, true);
  }

  recordFailure(provider: AIProviderName, category: AIErrorCategory, model?: string): void {
    if (category === "cancelled" || category === "validation" || category === "capability_mismatch") {
      return;
    }
    const track = this.health.get(provider);
    if (!track) return;
    track.lastFailureAt = new Date().toISOString();
    track.lastFailureCategory = category;

    if (category === "billing" || category === "auth") {
      track.cooldownUntil = Date.now() + 5 * 60 * 1000;
      if (provider === "anthropic") {
        track.liveVerified = false;
      }
    } else if (category === "quota_or_rate_limit") {
      if (model) {
        this.modelCooldowns.set(model, {
          category,
          until: Date.now() + 60 * 1000,
        });
      } else {
        track.cooldownUntil = Date.now() + 30 * 1000;
      }
    } else if (category === "transient_network_or_server" || category === "timeout") {
      if (model) {
        this.modelCooldowns.set(model, {
          category,
          until: Date.now() + 60 * 1000,
        });
      } else {
        track.cooldownUntil = Date.now() + 10 * 1000;
      }
    }
  }

  isModelInCooldown(model: string): boolean {
    const entry = this.modelCooldowns.get(model);
    if (!entry) return false;
    if (Date.now() >= entry.until) {
      this.modelCooldowns.delete(model);
      return false;
    }
    return true;
  }

  getModelCooldownCategory(model: string): AIErrorCategory | null {
    const entry = this.modelCooldowns.get(model);
    if (!entry) return null;
    if (Date.now() >= entry.until) {
      this.modelCooldowns.delete(model);
      return null;
    }
    return entry.category;
  }

  recordUsage(record: UsageAccountingRecord): void {
    this.usageHistory.push(record);
    if (this.usageHistory.length > MAX_USAGE_HISTORY) {
      this.usageHistory.shift();
    }

    const key = `${record.provider}:${record.model}`;
    const existing = this.usageTotals.get(key) || {
      provider: record.provider,
      model: record.model,
      requests: 0,
      fallbacks: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalDurationMs: 0,
    };

    existing.requests += 1;
    if (record.fallbackUsed) existing.fallbacks += 1;
    if (typeof record.inputTokens === "number") existing.inputTokens += record.inputTokens;
    if (typeof record.outputTokens === "number") existing.outputTokens += record.outputTokens;
    existing.totalDurationMs += record.durationMs;

    this.usageTotals.set(key, existing);
  }

  getUsageReport(): {
    recent: UsageAccountingRecord[];
    byModel: Array<{
      provider: AIProviderName;
      model: string;
      requests: number;
      fallbacks: number;
      inputTokens: number;
      outputTokens: number;
      avgDurationMs: number;
    }>;
  } {
    const byModel = Array.from(this.usageTotals.values()).map((row) => ({
      provider: row.provider,
      model: row.model,
      requests: row.requests,
      fallbacks: row.fallbacks,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      avgDurationMs: row.requests > 0 ? Math.round(row.totalDurationMs / row.requests) : 0,
    }));
    return {
      recent: [...this.usageHistory].slice(-50),
      byModel,
    };
  }

  getProviderStatus(provider: AIProviderName): ProviderStatusInfo {
    const adapter = this.adapters.get(provider);
    const track = this.health.get(provider);
    const models = getModelsForProvider(provider);

    if (!adapter || !adapter.isEnabled()) {
      return {
        provider,
        enabled: false,
        configured: Boolean(adapter?.isConfigured()),
        configValid: false,
        status: "disabled",
        lastSuccessAt: track?.lastSuccessAt ?? null,
        lastFailureAt: track?.lastFailureAt ?? null,
        lastFailureCategory: track?.lastFailureCategory ?? null,
        availableModels: [],
      };
    }

    if (!adapter.isConfigured()) {
      return {
        provider,
        enabled: true,
        configured: false,
        configValid: false,
        status: "not_configured",
        lastSuccessAt: track?.lastSuccessAt ?? null,
        lastFailureAt: track?.lastFailureAt ?? null,
        lastFailureCategory: track?.lastFailureCategory ?? null,
        availableModels: [],
      };
    }

    const cfgCheck = adapter.hasValidConfig();
    if (!cfgCheck.valid) {
      return {
        provider,
        enabled: true,
        configured: true,
        configValid: false,
        status: "config_invalid",
        lastSuccessAt: track?.lastSuccessAt ?? null,
        lastFailureAt: track?.lastFailureAt ?? null,
        lastFailureCategory: track?.lastFailureCategory ?? null,
        availableModels: [],
      };
    }

    let status: ProviderHealthState = "available";
    if (track && Date.now() < track.cooldownUntil) {
      status = "temporarily_unavailable";
    } else if (provider === "anthropic" && !track?.liveVerified) {
      status = "not_verified";
    }

    return {
      provider,
      enabled: true,
      configured: true,
      configValid: true,
      status,
      lastSuccessAt: track?.lastSuccessAt ?? null,
      lastFailureAt: track?.lastFailureAt ?? null,
      lastFailureCategory: track?.lastFailureCategory ?? null,
      availableModels: models.filter((m) => m.enabled).map((m) => m.id),
    };
  }

  isProviderUsable(provider: AIProviderName): boolean {
    const st = this.getProviderStatus(provider);
    if (!st.enabled || !st.configured || !st.configValid) return false;
    if (st.status === "temporarily_unavailable") {
      // Allow Anthropic/Gemini retry once cooldown expires
      const track = this.health.get(provider);
      if (track && Date.now() < track.cooldownUntil && track.lastFailureCategory === "billing") {
        return false;
      }
    }
    return true;
  }

  async runControlledHealthCheck(
    provider: AIProviderName,
    signal?: AbortSignal
  ): Promise<{
    ok: boolean;
    provider: AIProviderName;
    status: ProviderHealthState;
    model: string;
    durationMs: number;
    errorCategory?: AIErrorCategory;
    message?: string;
  }> {
    const adapter = this.adapters.get(provider);
    const defaultModel =
      provider === "anthropic"
        ? CLAUDE_MODEL_CATALOG.fastTitle
        : provider === "groq"
          ? FREE_BACKUP_MODELS.groqFast
          : provider === "openrouter"
            ? FREE_BACKUP_MODELS.openrouterFree
            : ACTIVE_GEMINI_MODELS.titlePrimary;

    if (!adapter || !adapter.healthCheck) {
      return {
        ok: false,
        provider,
        status: "disabled",
        model: defaultModel,
        durationMs: 0,
        errorCategory: "provider_disabled",
        message: "Provider adapter unavailable.",
      };
    }

    const res = await adapter.healthCheck(defaultModel, signal);
    if (res.ok) {
      this.recordSuccess(provider, defaultModel);
    } else if (res.errorCategory) {
      this.recordFailure(provider, res.errorCategory, defaultModel);
    }

    return {
      provider,
      ...res,
    };
  }

  resetHealthForTests(): void {
    this.health.set("gemini", {
      liveVerified: true,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastFailureCategory: null,
      cooldownUntil: 0,
    });
    this.health.set("anthropic", {
      liveVerified: false,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastFailureCategory: null,
      cooldownUntil: 0,
    });
    this.health.set("groq", {
      liveVerified: true,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastFailureCategory: null,
      cooldownUntil: 0,
    });
    this.health.set("openrouter", {
      liveVerified: true,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastFailureCategory: null,
      cooldownUntil: 0,
    });
    this.modelCooldowns.clear();
    this.usageHistory = [];
    this.usageTotals.clear();
  }
}

export const providerRegistry = new ProviderRegistryManager();

/**
 * Returns non-sensitive provider & model availability for API clients & UI.
 * Never exposes keys, secrets, or raw upstream billing/auth payloads.
 */
export function getProviderStatusSnapshot() {
  const geminiStatus = providerRegistry.getProviderStatus("gemini");
  const anthropicStatus = providerRegistry.getProviderStatus("anthropic");
  const groqStatus = providerRegistry.getProviderStatus("groq");
  const openrouterStatus = providerRegistry.getProviderStatus("openrouter");
  const models = getRegisteredModels();

  const geminiOperational =
    geminiStatus.enabled && geminiStatus.configured && geminiStatus.configValid;
  const anthropicOperational =
    anthropicStatus.enabled &&
    anthropicStatus.configured &&
    anthropicStatus.configValid &&
    anthropicStatus.status === "available";
  const groqOperational =
    groqStatus.enabled && groqStatus.configured && groqStatus.configValid;
  const openrouterOperational =
    openrouterStatus.enabled && openrouterStatus.configured && openrouterStatus.configValid;

  return {
    gemini: geminiOperational,
    anthropic: anthropicOperational,
    groq: groqOperational,
    openrouter: openrouterOperational,
    anthropicConfigured: anthropicStatus.configured,
    anthropicEnabled: isAnthropicFeatureEnabled(),
    activePrimaryProvider: getActivePrimaryProvider(),
    activeModels: ACTIVE_GEMINI_MODELS,
    providers: {
      gemini: geminiStatus,
      anthropic: anthropicStatus,
      groq: groqStatus,
      openrouter: openrouterStatus,
    },
    models: Object.values(models).map((m) => ({
      id: m.id,
      provider: m.provider,
      displayName: m.displayName,
      enabled: m.enabled,
      verified: m.verified,
      contextWindow: m.contextWindow,
      maxOutputTokens: m.maxOutputTokens,
      role: m.role,
      capabilities: m.capabilities,
    })),
  };
}
