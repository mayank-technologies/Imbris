import { supabase } from "./supabaseClient";
import type {
  MessageImageGeneration,
  MessageVideoGeneration,
  ReelProject,
  StudyPack,
} from "../types";

export async function getSupabaseBearerToken(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token || null;
  } catch {
    return null;
  }
}

export function getOrCreateWorkspaceKey(): string {
  if (typeof window === "undefined") return "server_workspace_key_00";
  const storageKey = "imbris_workspace_owner_key_v1";
  try {
    let key = window.localStorage.getItem(storageKey);
    if (key && /^[a-zA-Z0-9_-]{16,128}$/.test(key)) return key;
    const bytes = new Uint8Array(18);
    window.crypto.getRandomValues(bytes);
    key = `imbris_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
    window.localStorage.setItem(storageKey, key);
    return key;
  } catch {
    return "imbris_session_default_key";
  }
}

export async function getAuthHeaders(extra?: HeadersInit): Promise<Headers> {
  const headers = new Headers(extra || {});
  if (!headers.has("Authorization")) {
    const token = await getSupabaseBearerToken();
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
  }
  if (!headers.has("X-Imbris-Workspace-Key")) {
    headers.set("X-Imbris-Workspace-Key", getOrCreateWorkspaceKey());
  }
  return headers;
}

export function isTransientFetchNetworkError(err: unknown): boolean {
  if (!err) return false;
  const msg = String((err as any)?.message || err || "").toLowerCase();
  const name = String((err as any)?.name || "");
  if (name === "AbortError" || msg.includes("aborted")) return false;
  return (
    name === "TypeError" ||
    msg.includes("failed to fetch") ||
    msg.includes("load failed") ||
    msg.includes("networkerror") ||
    msg.includes("network connection interrupted") ||
    msg.includes("network request failed")
  );
}

function waitAbortable(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (signal?.aborted) {
    const abortErr: any = new Error("Aborted");
    abortErr.name = "AbortError";
    return Promise.reject(abortErr);
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const abortErr: any = new Error("Aborted");
      abortErr.name = "AbortError";
      reject(abortErr);
    };
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

export async function fetchWithTransientRetry(
  input: RequestInfo | URL,
  init?: RequestInit,
  options?: { retries?: number; retryDelayMs?: number }
): Promise<Response> {
  const maxRetries = Math.max(0, options?.retries ?? 1);
  const retryDelayMs = Math.max(100, options?.retryDelayMs ?? 450);

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (init?.signal?.aborted) {
      const abortErr: any = new Error("Aborted");
      abortErr.name = "AbortError";
      throw abortErr;
    }
    try {
      return await fetch(input, init);
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries && isTransientFetchNetworkError(err) && !init?.signal?.aborted) {
        await waitAbortable(retryDelayMs * (attempt + 1), init?.signal);
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

export async function safeFetchJson<T = any>(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  try {
    const urlStr = typeof input === "string" ? input : input.toString();
    const isSameOriginApi =
      urlStr.startsWith("/api/") ||
      (typeof window !== "undefined" && urlStr.startsWith(`${window.location.origin}/api/`));

    const headers = isSameOriginApi
      ? await getAuthHeaders(init?.headers)
      : new Headers(init?.headers || {});

    const modifiedInit = {
      ...init,
      headers,
    };

    const res = await fetch(input, modifiedInit);
    const contentType = res.headers.get("content-type") || "";

    if (contentType.includes("application/json")) {
      const data = await res.json();
      return { ok: res.ok, status: res.status, data };
    } else {
      const text = await res.text();
      const cleanSnippet = text.replace(/<[^>]*>?/gm, "").replace(/\s+/g, " ").trim().substring(0, 100);
      const cleanError = res.ok
        ? "Received non-JSON response from server."
        : `Server error (${res.status}): ${cleanSnippet || res.statusText}`;
      return {
        ok: false,
        status: res.status,
        data: null,
        error: cleanError,
      };
    }
  } catch (err: any) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: err.message || "Network request failed.",
    };
  }
}

export async function safeParseJsonResponse<T = any>(response: Response): Promise<T> {
  const rawText = await response.text();
  if (!rawText || !rawText.trim()) {
    throw new Error(`Server returned an empty response (HTTP ${response.status}).`);
  }
  try {
    const parsed = JSON.parse(rawText) as T & { error?: string; content?: string };
    if (!response.ok && !parsed?.content && parsed?.error) {
      throw new Error(`HTTP ${response.status}: ${parsed.error}`);
    }
    return parsed;
  } catch (err: any) {
    if (err?.message?.startsWith(`HTTP ${response.status}:`)) {
      throw err;
    }
    const cleanSnippet = rawText
      .replace(/<[^>]*>?/gm, "")
      .replace(/\s+/g, " ")
      .trim()
      .substring(0, 160);
    throw new Error(
      `Server returned a non-JSON response (HTTP ${response.status}): ${cleanSnippet || response.statusText || "Unknown server error"}`
    );
  }
}

export interface ProviderStatusSnapshot {
  gemini: boolean;
  anthropic: boolean;
  groq?: boolean;
  openrouter?: boolean;
  anthropicConfigured?: boolean;
  anthropicEnabled?: boolean;
  activePrimaryProvider?: "gemini" | "anthropic" | "groq" | "openrouter";
  activeModels?: Record<string, string>;
  providers?: {
    gemini?: {
      status?: string;
      enabled?: boolean;
      configured?: boolean;
      configValid?: boolean;
    };
    anthropic?: {
      status?: string;
      enabled?: boolean;
      configured?: boolean;
      configValid?: boolean;
    };
    groq?: {
      status?: string;
      enabled?: boolean;
      configured?: boolean;
      configValid?: boolean;
    };
    openrouter?: {
      status?: string;
      enabled?: boolean;
      configured?: boolean;
      configValid?: boolean;
    };
  };
}

export interface ChatResponsePayload {
  content?: string;
  engineId?: string;
  providerUsed?: "gemini" | "anthropic" | "groq" | "openrouter";
  modelUsed?: string;
  fallbackUsed?: boolean;
  fallbackFrom?: {
    provider: "gemini" | "anthropic" | "groq" | "openrouter";
    model: string;
    reason: string;
  };
  durationMs?: number;
  grounded?: boolean;
  groundingUnavailableReason?: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
  routingTierUsed?: "fast" | "balanced" | "deep";
  sources?: any[];
  followUpQuestions?: string[];
  factCheck?: any;
  researchReport?: any;
  quiz?: any;
  videoGeneration?: MessageVideoGeneration;
  imageGeneration?: MessageImageGeneration;
  studyPack?: StudyPack;
  reelProject?: ReelProject;
  agentRun?: import("../types").AgentRun;
  pdfDocument?: import("../types").PdfDocument;
  isError?: boolean;
  errorCategory?: string;
  error?: string;
}

export async function consumeChatResponse(
  response: Response,
  callbacks?: {
    onMeta?: (meta: Partial<ChatResponsePayload>) => void;
    onDelta?: (deltaText: string, accumulatedText: string) => void;
    onProgress?: (progress: {
      stage?: string;
      message?: string;
      queuePosition?: number;
      waitSeconds?: number;
      engine?: string;
      agentRun?: import("../types").AgentRun;
    }) => void;
  }
): Promise<{ streamed: boolean; data: ChatResponsePayload }> {
  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  if (!contentType.includes("text/event-stream") || !response.body) {
    const data = await safeParseJsonResponse<ChatResponsePayload>(response);
    return { streamed: false, data };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let accumulatedText = "";
  let finalPayload: ChatResponsePayload | null = null;
  let metaPayload: Partial<ChatResponsePayload> = {};

  const processFrame = (rawFrame: string) => {
    const frame = rawFrame.trim();
    if (!frame) return;
    let eventType = "message";
    const dataLines: string[] = [];

    for (const line of frame.split("\n")) {
      if (line.startsWith("event:")) {
        eventType = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (dataLines.length === 0) return;
    const rawData = dataLines.join("\n");
    let parsed: any;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return;
    }

    if (eventType === "meta") {
      metaPayload = { ...metaPayload, ...parsed };
      callbacks?.onMeta?.(parsed);
    } else if (eventType === "progress") {
      callbacks?.onProgress?.(parsed);
    } else if (eventType === "delta") {
      const delta = typeof parsed?.text === "string" ? parsed.text : "";
      if (delta) {
        accumulatedText += delta;
        callbacks?.onDelta?.(delta, accumulatedText);
      }
    } else if (eventType === "done" || eventType === "error") {
      finalPayload = parsed;
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (value) {
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let boundaryIdx = buffer.indexOf("\n\n");
      while (boundaryIdx !== -1) {
        const frame = buffer.slice(0, boundaryIdx);
        buffer = buffer.slice(boundaryIdx + 2);
        processFrame(frame);
        boundaryIdx = buffer.indexOf("\n\n");
      }
    }
    if (done) {
      buffer += decoder.decode().replace(/\r\n/g, "\n");
      if (buffer.trim()) {
        for (const remaining of buffer.split("\n\n")) {
          processFrame(remaining);
        }
      }
      break;
    }
  }

  return {
    streamed: true,
    data: finalPayload || {
      ...metaPayload,
      content: accumulatedText,
    },
  };
}

function redactClientErrorText(raw: string): string {
  return raw
    .replace(/AIza[A-Za-z0-9_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/sk-ant-[A-Za-z0-9_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/gsk_[A-Za-z0-9_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/sk-or-v1-[A-Za-z0-9_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED_TOKEN]")
    .replace(/__AISTUDIO_[A-Za-z0-9_-]+/g, "[REDACTED_KEY]");
}

export function formatChatErrorMarkdown(err: unknown): string {
  const rawMsg =
    typeof err === "string"
      ? err
      : err && typeof err === "object" && "message" in err
        ? String((err as any).message || "")
        : "";
  const safeMsg = redactClientErrorText(rawMsg.trim()) || "Unknown error state";

  if (/^HTTP\s+429\b/i.test(safeMsg)) {
    return `### ⏳ Rate Limit Reached\n\nToo many requests were sent in a short window. Please wait a moment and try again.\n\n*Details:* ${safeMsg}`;
  }
  if (/^HTTP\s+4\d\d\b/i.test(safeMsg)) {
    return `### ⚠️ Request Error\n\nImbris could not process this request.\n\n*Details:* ${safeMsg}`;
  }
  if (
    /^HTTP\s+5\d\d\b/i.test(safeMsg) ||
    /non-JSON response \(HTTP\s+\d+/i.test(safeMsg) ||
    /empty response \(HTTP\s+\d+/i.test(safeMsg) ||
    /Empty response received from Imbris core/i.test(safeMsg)
  ) {
    return `### 🔴 Server Error\n\nImbris's backend gateway returned an unexpected server error while processing this request.\n\n*Details:* ${safeMsg}`;
  }

  if (
    /failed to fetch|load failed|networkerror|network connection interrupted|network request failed/i.test(safeMsg)
  ) {
    return `### 🔴 Connection Error\n\nUnable to reach Imbris right now—your connection dropped or the server was briefly restarting. Please send your message again.`;
  }

  return `### 🔴 Connection Error\n\nImbris's secure core experienced an operational connectivity interruption.\n\n*Details:* ${safeMsg}`;
}

