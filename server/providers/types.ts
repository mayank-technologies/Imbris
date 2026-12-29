/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type AIProviderName = "gemini" | "anthropic" | "groq" | "openrouter";
export type AIProviderPreference = "auto" | AIProviderName;
export type ValidEngineId = "core" | "reasoning" | "vision" | "language" | "learning";

export type ProviderHealthState =
  | "disabled"
  | "not_configured"
  | "config_invalid"
  | "available"
  | "temporarily_unavailable"
  | "not_verified";

export type AIErrorCategory =
  | "cancelled"
  | "auth"
  | "billing"
  | "quota_or_rate_limit"
  | "validation"
  | "capability_mismatch"
  | "provider_disabled"
  | "transient_network_or_server"
  | "timeout"
  | "provider_error";

export interface ModelCapabilities {
  text: boolean;
  imageInput: boolean;
  pdfInput: boolean;
  thinking: boolean;
  adaptiveThinking?: boolean;
  structuredOutput: boolean;
  toolCalling: boolean;
  searchGrounding: boolean;
  streaming: boolean;
}

export interface ModelRegistryEntry {
  id: string;
  provider: AIProviderName;
  displayName: string;
  enabled: boolean;
  verified: boolean;
  contextWindow: number;
  maxOutputTokens: number;
  role: string;
  tiers: Array<"fast" | "balanced" | "deep">;
  capabilities: ModelCapabilities;
  notes?: string;
}

export interface RequiredCapabilities {
  text: boolean;
  imageInput: boolean;
  pdfInput: boolean;
  thinking: boolean;
  structuredOutput: boolean;
  toolCalling: boolean;
  searchGrounding: boolean;
  streaming: boolean;
}

export interface GroundingSource {
  title: string;
  uri: string;
  snippet?: string;
  kind?: "website" | "video";
  siteName?: string;
  publisher?: string;
  thumbnailUrl?: string;
  sourceOrigin?: "web_grounding" | "curated_resource";
}

export interface GroundingSupportSpan {
  segmentText: string;
  startIndex?: number;
  endIndex?: number;
  sourceIndices: number[];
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
  hasImage?: boolean;
  hasPdf?: boolean;
  requestedProvider?: AIProviderPreference;
  requestedModel?: string;
  allowFallback?: boolean;
  preferredGeminiModel?: string;
  turboMode?: boolean;
  thinkingDepth?: "low" | "medium" | "high";
  useSearch?: boolean;
  responseSchema?: any;
  temperature?: number;
  maxOutputTokens?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface UnifiedGenerateResult {
  text: string;
  provider: AIProviderName;
  model: string;
  sources: GroundingSource[];
  groundingSupports?: GroundingSupportSpan[];
  fallbackUsed: boolean;
  fallbackFrom?: { provider: AIProviderName; model: string; reason: string };
  grounded: boolean;
  groundingUnavailableReason?: string;
  durationMs: number;
  usage?: UnifiedUsageMetrics;
}

export interface ProviderInvokeRequest {
  model: string;
  contents: UnifiedContent[];
  systemInstruction?: string;
  taskType?: "chat" | "title";
  mode?: string;
  engineId?: string;
  hasUrls?: boolean;
  turboMode?: boolean;
  thinkingDepth?: "low" | "medium" | "high";
  useSearch?: boolean;
  responseSchema?: any;
  temperature?: number;
  maxOutputTokens?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  fallbackUsed?: boolean;
}

export interface AIProviderAdapter {
  readonly name: AIProviderName;
  isEnabled(): boolean;
  isConfigured(): boolean;
  hasValidConfig(): { valid: boolean; reason?: string };
  generate(request: ProviderInvokeRequest): Promise<UnifiedGenerateResult>;
  generateStream(
    request: ProviderInvokeRequest,
    onDelta: (chunkText: string) => void
  ): Promise<UnifiedGenerateResult>;
  healthCheck?(modelId: string, signal?: AbortSignal): Promise<{
    ok: boolean;
    status: ProviderHealthState;
    model: string;
    durationMs: number;
    errorCategory?: AIErrorCategory;
    message?: string;
  }>;
}

export interface ProviderStatusInfo {
  provider: AIProviderName;
  enabled: boolean;
  configured: boolean;
  configValid: boolean;
  status: ProviderHealthState;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastFailureCategory: AIErrorCategory | null;
  availableModels: string[];
}

export interface UsageAccountingRecord {
  provider: AIProviderName;
  model: string;
  mode: string;
  engineId: string;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  durationMs: number;
  fallbackUsed: boolean;
  timestamp: string;
}

export interface ArenaModelResponse {
  provider: AIProviderName;
  model: string;
  displayName: string;
  status: "success" | "failed" | "skipped";
  text?: string;
  durationMs: number;
  grounded?: boolean;
  usage?: UnifiedUsageMetrics;
  error?: string;
}

export interface ArenaResult {
  consensusMarkdown: string;
  agreementScore: number | null;
  consensusSummary: string;
  agreements: string[];
  differences: string[];
  synthesizerProvider: AIProviderName;
  synthesizerModel: string;
  totalDurationMs: number;
  succeededCount: number;
  attemptedCount: number;
  responses: ArenaModelResponse[];
}

