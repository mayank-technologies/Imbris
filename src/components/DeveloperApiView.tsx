/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  KeyRound,
  Play,
  BookOpen,
  Plus,
  Copy,
  Check,
  Trash2,
  Square,
  ArrowLeft,
  AlertTriangle,
  Terminal,
  RefreshCw,
  LogIn,
} from "lucide-react";
import { DeveloperApiKeySummary, DeveloperApiModelInfo, UserProfile } from "../types";
import { getAuthHeaders, safeFetchJson } from "../utils/safeFetch";
import { copyToClipboard } from "../utils/storage";

interface DeveloperApiViewProps {
  user: UserProfile;
  onOpenAuth: () => void;
  onBackToChat: () => void;
}

type PortalTab = "keys" | "playground" | "docs";
type SnippetLang = "curl" | "node" | "python" | "fetch";

const FALLBACK_MODELS: DeveloperApiModelInfo[] = [
  {
    id: "imbris-auto",
    object: "model",
    created: 1735689600,
    owned_by: "imbris",
    engine: "auto",
    title: "Imbris Auto-Router",
    description:
      "Automatically analyzes each prompt and routes across Core, Reasoning, Vision, and Language engines.",
    capabilities: { streaming: true, vision: true, reasoning: true, smartModes: true },
  },
  {
    id: "imbris-core",
    object: "model",
    created: 1735689600,
    owned_by: "imbris",
    engine: "core",
    title: "Imbris Core",
    description:
      "Low-latency general-purpose conversational engine optimized for everyday assistant tasks and Q&A.",
    capabilities: { streaming: true, vision: true, reasoning: false, smartModes: true },
  },
  {
    id: "imbris-reasoning",
    object: "model",
    created: 1735689600,
    owned_by: "imbris",
    engine: "reasoning",
    title: "Imbris Reasoning",
    description:
      "Deep analytical engine built for software engineering, mathematics, debugging, and complex trade-offs.",
    capabilities: { streaming: true, vision: false, reasoning: true, smartModes: true },
  },
  {
    id: "imbris-vision",
    object: "model",
    created: 1735689600,
    owned_by: "imbris",
    engine: "vision",
    title: "Imbris Vision",
    description:
      "Multimodal visual understanding engine for screenshots, diagrams, OCR, and UI inspection.",
    capabilities: { streaming: true, vision: true, reasoning: false, smartModes: true },
  },
  {
    id: "imbris-language",
    object: "model",
    created: 1735689600,
    owned_by: "imbris",
    engine: "language",
    title: "Imbris Language",
    description:
      "Editorial writing and multilingual engine for crisp summaries, localization, and structured prose.",
    capabilities: { streaming: true, vision: false, reasoning: false, smartModes: true },
  },
];

export function DeveloperApiView({
  user,
  onOpenAuth,
  onBackToChat,
}: DeveloperApiViewProps) {
  const [activeTab, setActiveTab] = useState<PortalTab>("keys");
  const [keys, setKeys] = useState<DeveloperApiKeySummary[]>([]);
  const [models, setModels] = useState<DeveloperApiModelInfo[]>(FALLBACK_MODELS);
  const [isLoadingKeys, setIsLoadingKeys] = useState(false);
  const [keysError, setKeysError] = useState<string | null>(null);

  const [newKeyName, setNewKeyName] = useState("");
  const [isCreatingKey, setIsCreatingKey] = useState(false);
  const [revealedRawKey, setRevealedRawKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  // Playground state (kept purely in React memory)
  const [pgModel, setPgModel] = useState<DeveloperApiModelInfo["id"]>("imbris-auto");
  const [pgMode, setPgMode] = useState<"general" | "research" | "study" | "factcheck" | "writing">("general");
  const [pgStream, setPgStream] = useState(true);
  const [pgAutoTldr, setPgAutoTldr] = useState(false);
  const [pgCompareTable, setPgCompareTable] = useState(false);
  const [pgVisualAnswer, setPgVisualAnswer] = useState(false);
  const [pgSystemPrompt, setPgSystemPrompt] = useState("");
  const [pgUserPrompt, setPgUserPrompt] = useState(
    "Compare REST vs GraphQL for a mobile app backend in a clean table."
  );
  const [pgApiKeyInput, setPgApiKeyInput] = useState("");
  const [pgAuthMode, setPgAuthMode] = useState<"session" | "apikey">("session");
  const [pgRunning, setPgRunning] = useState(false);
  const [pgResponseText, setPgResponseText] = useState("");
  const [pgRawJson, setPgRawJson] = useState("");
  const [pgViewFormat, setPgViewFormat] = useState<"rendered" | "json">("rendered");
  const [pgMeta, setPgMeta] = useState<{
    status?: number;
    durationMs?: number;
    engineRouted?: string;
    totalTokens?: number;
    error?: string;
  } | null>(null);
  const pgAbortRef = useRef<AbortController | null>(null);

  // Docs state
  const [docLang, setDocLang] = useState<SnippetLang>("curl");

  const apiBaseUrl = useMemo(() => {
    if (typeof window !== "undefined" && window.location?.origin) {
      return `${window.location.origin}/v1`;
    }
    return "https://your-imbris-app.example.com/v1";
  }, []);

  const markCopied = useCallback((id: string, text: string) => {
    copyToClipboard(text);
    setCopiedId(id);
    setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 1800);
  }, []);

  const loadKeys = useCallback(async () => {
    if (user.isGuest) {
      setKeys([]);
      setKeysError(null);
      return;
    }
    setIsLoadingKeys(true);
    setKeysError(null);
    const res = await safeFetchJson<{
      success: boolean;
      keys?: DeveloperApiKeySummary[];
      models?: DeveloperApiModelInfo[];
      error?: string;
    }>("/api/dev-keys");

    setIsLoadingKeys(false);
    if (!res.ok || !res.data?.success) {
      setKeysError(res.error || res.data?.error || "Unable to load developer keys.");
      return;
    }
    setKeys(Array.isArray(res.data.keys) ? res.data.keys : []);
    if (Array.isArray(res.data.models) && res.data.models.length > 0) {
      setModels(res.data.models);
    }
  }, [user.isGuest]);

  useEffect(() => {
    loadKeys();
  }, [loadKeys]);

  useEffect(() => {
    if (!confirmRevokeId) return;
    const t = setTimeout(() => setConfirmRevokeId(null), 3200);
    return () => clearTimeout(t);
  }, [confirmRevokeId]);

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (user.isGuest) {
      onOpenAuth();
      return;
    }
    const cleanName = newKeyName.trim();
    if (cleanName.length < 2) {
      setKeysError("Please enter a descriptive key name (at least 2 characters).");
      return;
    }

    setIsCreatingKey(true);
    setKeysError(null);
    const res = await safeFetchJson<{
      success: boolean;
      key?: DeveloperApiKeySummary;
      rawKey?: string;
      error?: string;
    }>("/api/dev-keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: cleanName }),
    });
    setIsCreatingKey(false);

    if (!res.ok || !res.data?.success || !res.data.key) {
      setKeysError(res.error || res.data?.error || "Failed to create API key.");
      return;
    }

    setKeys((prev) => [res.data!.key!, ...prev]);
    setNewKeyName("");
    if (res.data.rawKey) {
      setRevealedRawKey(res.data.rawKey);
      setPgApiKeyInput(res.data.rawKey);
      setPgAuthMode("apikey");
    }
  };

  const handleRevokeKey = async (keyId: string) => {
    if (confirmRevokeId !== keyId) {
      setConfirmRevokeId(keyId);
      return;
    }
    setConfirmRevokeId(null);
    setRevokingId(keyId);
    setKeysError(null);

    const res = await safeFetchJson<{
      success: boolean;
      key?: DeveloperApiKeySummary;
      error?: string;
    }>(`/api/dev-keys/${encodeURIComponent(keyId)}`, {
      method: "DELETE",
    });

    setRevokingId(null);
    if (!res.ok || !res.data?.success) {
      setKeysError(res.error || res.data?.error || "Failed to revoke API key.");
      return;
    }
    setKeys((prev) =>
      prev.map((k) => (k.id === keyId ? { ...k, status: "revoked" } : k))
    );
  };

  const handleRunPlayground = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pgRunning) return;
    if (!pgUserPrompt.trim()) return;

    if (pgAuthMode === "session" && user.isGuest) {
      onOpenAuth();
      return;
    }
    if (pgAuthMode === "apikey" && !pgApiKeyInput.trim()) {
      setPgMeta({ error: "Enter an active imb_live_... API key or switch to Session Auth." });
      return;
    }

    const controller = new AbortController();
    pgAbortRef.current = controller;
    setPgRunning(true);
    setPgResponseText("");
    setPgRawJson("");
    setPgMeta(null);

    const startedAt = performance.now();
    const messagesPayload: Array<{ role: "system" | "user"; content: string }> = [];
    if (pgSystemPrompt.trim()) {
      messagesPayload.push({ role: "system", content: pgSystemPrompt.trim() });
    }
    messagesPayload.push({ role: "user", content: pgUserPrompt.trim() });

    const requestBody = {
      model: pgModel,
      messages: messagesPayload,
      stream: pgStream,
      imbris_mode: pgMode,
      smart_options: {
        auto_tldr: pgAutoTldr,
        compare_table: pgCompareTable,
        visual_answer: pgVisualAnswer,
      },
    };

    try {
      const endpoint = pgAuthMode === "apikey" ? "/v1/chat/completions" : "/api/dev-playground/chat";
      const headers =
        pgAuthMode === "apikey"
          ? new Headers({
              "Content-Type": "application/json",
              Authorization: `Bearer ${pgApiKeyInput.trim()}`,
            })
          : await getAuthHeaders({ "Content-Type": "application/json" });

      const resp = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

      const contentType = (resp.headers.get("content-type") || "").toLowerCase();
      if (!resp.ok || !contentType.includes("text/event-stream")) {
        const text = await resp.text();
        let parsed: any = null;
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = { raw: text };
        }
        const elapsed = Math.round(performance.now() - startedAt);
        setPgRawJson(JSON.stringify(parsed, null, 2));

        if (!resp.ok) {
          setPgMeta({
            status: resp.status,
            durationMs: elapsed,
            error: parsed?.error?.message || parsed?.error || `HTTP ${resp.status}`,
          });
        } else {
          setPgResponseText(parsed?.choices?.[0]?.message?.content || "");
          setPgMeta({
            status: resp.status,
            durationMs: elapsed,
            engineRouted: parsed?.imbris_meta?.engine_routed,
            totalTokens: parsed?.usage?.total_tokens,
          });
        }
        if (pgAuthMode === "apikey") {
          loadKeys();
        }
        return;
      }

      // Read OpenAI SSE stream
      const reader = resp.body?.getReader();
      if (!reader) {
        throw new Error("Readable stream not available in this browser.");
      }

      const decoder = new TextDecoder();
      let buffer = "";
      let accumulated = "";
      const collectedChunks: any[] = [];
      let finalEngine: string | undefined;
      let finalTokens: number | undefined;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith("data:")) continue;
          const payloadStr = line.slice(5).trim();
          if (payloadStr === "[DONE]") continue;
          try {
            const chunk = JSON.parse(payloadStr);
            collectedChunks.push(chunk);
            if (chunk?.error?.message) {
              setPgMeta({
                status: 502,
                durationMs: Math.round(performance.now() - startedAt),
                error: chunk.error.message,
              });
            }
            const deltaText = chunk?.choices?.[0]?.delta?.content;
            if (typeof deltaText === "string" && deltaText.length > 0) {
              accumulated += deltaText;
              setPgResponseText(accumulated);
            }
            if (chunk?.imbris_meta?.engine_routed) {
              finalEngine = chunk.imbris_meta.engine_routed;
            }
            if (typeof chunk?.usage?.total_tokens === "number") {
              finalTokens = chunk.usage.total_tokens;
            }
          } catch {
            // Skip partial line
          }
        }
      }

      const elapsed = Math.round(performance.now() - startedAt);
      setPgRawJson(JSON.stringify(collectedChunks.slice(-3), null, 2));
      setPgMeta((prev) => ({
        status: prev?.error ? prev.status : 200,
        durationMs: elapsed,
        engineRouted: finalEngine,
        totalTokens: finalTokens,
        error: prev?.error,
      }));
      if (pgAuthMode === "apikey") {
        loadKeys();
      }
    } catch (err: any) {
      if (err?.name === "AbortError") {
        setPgMeta({
          durationMs: Math.round(performance.now() - startedAt),
          error: "Request cancelled.",
        });
      } else {
        setPgMeta({
          durationMs: Math.round(performance.now() - startedAt),
          error: err?.message || "Network error calling Imbris API.",
        });
      }
    } finally {
      setPgRunning(false);
      pgAbortRef.current = null;
    }
  };

  const sampleKeyToken = revealedRawKey || "imb_live_YOUR_API_KEY";

  const codeSnippets: Record<SnippetLang, string> = useMemo(
    () => ({
      curl: `curl -X POST "${apiBaseUrl}/chat/completions" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${sampleKeyToken}" \\
  -d '{
    "model": "imbris-auto",
    "messages": [
      { "role": "user", "content": "Compare PostgreSQL vs MongoDB for analytics" }
    ],
    "smart_options": {
      "auto_tldr": true,
      "compare_table": true
    },
    "stream": false
  }'`,
      node: `import OpenAI from "openai";

const imbris = new OpenAI({
  baseURL: "${apiBaseUrl}",
  apiKey: process.env.IMBRIS_API_KEY,
});

const completion = await imbris.chat.completions.create({
  model: "imbris-auto",
  messages: [
    { role: "system", content: "You are a concise architecture advisor." },
    { role: "user", content: "Design a resilient webhook processor." },
  ],
  stream: false,
});

console.log(completion.choices[0].message.content);`,
      python: `from openai import OpenAI
import os

client = OpenAI(
    base_url="${apiBaseUrl}",
    api_key=os.environ["IMBRIS_API_KEY"],
)

stream = client.chat.completions.create(
    model="imbris-reasoning",
    messages=[{"role": "user", "content": "Explain binary indexed trees with an example."}],
    stream=True,
)

for chunk in stream:
    delta = chunk.choices[0].delta.content
    if delta:
        print(delta, end="", flush=True)`,
      fetch: `const response = await fetch("${apiBaseUrl}/chat/completions", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Authorization": "Bearer " + IMBRIS_API_KEY,
  },
  body: JSON.stringify({
    model: "imbris-core",
    messages: [{ role: "user", content: "Give me a 3-step launch checklist." }],
    imbris_mode: "general",
    smart_options: { auto_tldr: true },
    stream: false,
  }),
});

const data = await response.json();
console.log(data.choices[0].message.content);`,
    }),
    [apiBaseUrl, sampleKeyToken]
  );

  const activeKeyCount = keys.filter((k) => k.status === "active").length;
  const totalApiCalls = keys.reduce((sum, k) => sum + (k.requestCount || 0), 0);

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Top Console Header */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onBackToChat}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-[#C96A3D] hover:text-[#C96A3D] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Chat</span>
              </button>
              <span className="text-xs text-slate-400" aria-hidden="true">/</span>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                {apiBaseUrl}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white pt-1">
              Imbris Developer API
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              OpenAI-compatible REST &amp; SSE streaming gateway powered by Imbris Auto-Routing and Smart Modes.
            </p>
          </div>

          <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
            <div>
              <span className="font-semibold text-slate-900 dark:text-white">{activeKeyCount}</span>{" "}
              active keys
            </div>
            <span aria-hidden="true">·</span>
            <div>
              <span className="font-semibold text-slate-900 dark:text-white">{totalApiCalls}</span>{" "}
              API requests
            </div>
            <span aria-hidden="true">·</span>
            <div>
              <span className="font-semibold text-slate-900 dark:text-white">{models.length}</span>{" "}
              engines
            </div>
          </div>
        </div>

        {/* Segmented Navigation Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Developer API sections"
            className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
          >
            {(
              [
                { id: "keys", label: "API Keys", icon: <KeyRound className="w-3.5 h-3.5" /> },
                { id: "playground", label: "Live Playground", icon: <Play className="w-3.5 h-3.5" /> },
                { id: "docs", label: "Docs & Models", icon: <BookOpen className="w-3.5 h-3.5" /> },
              ] as Array<{ id: PortalTab; label: string; icon: React.ReactNode }>
            ).map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    selected
                      ? "bg-white dark:bg-[#11192e] text-[#C96A3D] shadow-xs"
                      : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 max-w-full">
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate max-w-[260px] sm:max-w-xs">
              {apiBaseUrl}/chat/completions
            </span>
            <button
              type="button"
              onClick={() => markCopied("base-endpoint", `${apiBaseUrl}/chat/completions`)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:border-[#C96A3D] hover:text-[#C96A3D] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {copiedId === "base-endpoint" ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy URL</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* TAB 1: API KEYS */}
        {activeTab === "keys" && (
          <div className="space-y-5">
            {user.isGuest ? (
              <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Sign in to issue Imbris API keys
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Developer keys are tied to your Imbris account and stored as one-way cryptographic hashes on the server.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#C96A3D] hover:bg-[#b55a30] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <LogIn className="w-4 h-4" />
                  <span>Sign in to Continue</span>
                </button>
              </div>
            ) : (
              <>
                {/* Create Key Form */}
                <form
                  onSubmit={handleCreateKey}
                  className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e] flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
                >
                  <input
                    type="text"
                    value={newKeyName}
                    onChange={(e) => setNewKeyName(e.target.value)}
                    placeholder="Key label (e.g. Production Backend, Portfolio Bot)"
                    maxLength={60}
                    className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 outline-none focus:border-[#C96A3D]"
                  />
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="submit"
                      disabled={isCreatingKey || newKeyName.trim().length < 2}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#C96A3D] hover:bg-[#b55a30] disabled:opacity-45 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" />
                      <span>{isCreatingKey ? "Creating..." : "Create Secret Key"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={loadKeys}
                      disabled={isLoadingKeys}
                      className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-[#C96A3D] hover:border-[#C96A3D]/50 transition-colors cursor-pointer"
                      title="Refresh API keys"
                      aria-label="Refresh API keys"
                    >
                      <RefreshCw className={`w-4 h-4 ${isLoadingKeys ? "animate-spin" : ""}`} />
                    </button>
                  </div>
                </form>

                {/* One-Time Key Reveal Card */}
                {revealedRawKey && (
                  <div className="p-4 rounded-2xl border border-emerald-500/40 bg-emerald-500/8 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300">
                        Save your new secret key now — it will not be shown again
                      </span>
                      <button
                        type="button"
                        onClick={() => setRevealedRawKey(null)}
                        className="text-[11px] font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      <code className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-emerald-500/30 text-xs font-mono text-slate-900 dark:text-emerald-200 break-all select-all">
                        {revealedRawKey}
                      </code>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => markCopied("revealed-key", revealedRawKey)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                        >
                          {copiedId === "revealed-key" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedId === "revealed-key" ? "Copied" : "Copy Key"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPgApiKeyInput(revealedRawKey);
                            setPgAuthMode("apikey");
                            setActiveTab("playground");
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-600/40 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600/10 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>Test in Playground</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {keysError && (
                  <div className="p-3.5 rounded-xl border border-rose-500/40 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{keysError}</span>
                  </div>
                )}

                {/* Keys Table */}
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e] overflow-hidden">
                  {isLoadingKeys && keys.length === 0 ? (
                    <div className="p-6 space-y-3">
                      <div className="h-9 rounded-lg bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
                      <div className="h-9 rounded-lg bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
                    </div>
                  ) : keys.length === 0 ? (
                    <div className="p-8 text-center space-y-2">
                      <KeyRound className="w-6 h-6 mx-auto text-slate-400" />
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        No developer API keys yet
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                        Create an <span className="font-mono">imb_live_...</span> key above to call Imbris from external Node.js, Python, or cURL clients.
                      </p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/40">
                            <th className="py-2.5 px-4">Name</th>
                            <th className="py-2.5 px-4">Secret Key</th>
                            <th className="py-2.5 px-4 text-right">Requests</th>
                            <th className="py-2.5 px-4 text-right">Limit</th>
                            <th className="py-2.5 px-4">Last Used</th>
                            <th className="py-2.5 px-4">Status</th>
                            <th className="py-2.5 px-4 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                          {keys.map((item) => {
                            const isActive = item.status === "active";
                            const isConfirming = confirmRevokeId === item.id;
                            return (
                              <tr key={item.id} className="h-11 hover:bg-slate-50/60 dark:hover:bg-slate-900/30">
                                <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                                  {item.name}
                                </td>
                                <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                  {item.keyPrefix}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                                  {item.requestCount}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                  {item.rateLimitRpm} rpm
                                </td>
                                <td className="py-2.5 px-4 text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                                  {item.lastUsedAt
                                    ? new Date(item.lastUsedAt).toLocaleString()
                                    : "Never"}
                                </td>
                                <td className="py-2.5 px-4 whitespace-nowrap">
                                  <span
                                    className={`text-[11px] font-semibold ${
                                      isActive
                                        ? "text-emerald-600 dark:text-emerald-400"
                                        : "text-slate-400 line-through"
                                    }`}
                                  >
                                    {isActive ? "Active" : "Revoked"}
                                  </span>
                                </td>
                                <td className="py-2.5 px-4 text-right whitespace-nowrap">
                                  {isActive ? (
                                    <button
                                      type="button"
                                      disabled={revokingId === item.id}
                                      onClick={() => handleRevokeKey(item.id)}
                                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                                        isConfirming
                                          ? "bg-rose-600 text-white"
                                          : "text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                                      }`}
                                    >
                                      <Trash2 className="w-3 h-3" />
                                      <span>{isConfirming ? "Confirm Revoke?" : "Revoke"}</span>
                                    </button>
                                  ) : (
                                    <span className="text-[11px] text-slate-400">—</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 2: LIVE PLAYGROUND */}
        {activeTab === "playground" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Request Builder */}
            <form
              onSubmit={handleRunPlayground}
              className="lg:col-span-5 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e] flex flex-col gap-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-[#C96A3D]" />
                  <span>Request Builder</span>
                </h2>
                <span className="text-[11px] font-mono text-slate-400">POST /v1/chat/completions</span>
              </div>

              {/* Auth Source Toggle */}
              <div className="space-y-2">
                <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setPgAuthMode("session")}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                      pgAuthMode === "session"
                        ? "bg-white dark:bg-[#1a243d] text-[#C96A3D] shadow-xs"
                        : "text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    Session Auth
                  </button>
                  <button
                    type="button"
                    onClick={() => setPgAuthMode("apikey")}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                      pgAuthMode === "apikey"
                        ? "bg-white dark:bg-[#1a243d] text-[#C96A3D] shadow-xs"
                        : "text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    Bearer API Key
                  </button>
                </div>

                {pgAuthMode === "apikey" && (
                  <input
                    type="password"
                    value={pgApiKeyInput}
                    onChange={(e) => setPgApiKeyInput(e.target.value)}
                    placeholder="Paste imb_live_... key to call /v1 directly"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-xs font-mono text-slate-900 dark:text-white placeholder:text-slate-400 outline-none focus:border-[#C96A3D]"
                  />
                )}
              </div>

              {/* Model & Mode */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-slate-600 dark:text-slate-300">Model</span>
                  <select
                    value={pgModel}
                    onChange={(e) => setPgModel(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-white outline-none focus:border-[#C96A3D]"
                  >
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.id}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-slate-600 dark:text-slate-300">Imbris Mode</span>
                  <select
                    value={pgMode}
                    onChange={(e) => setPgMode(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white outline-none focus:border-[#C96A3D]"
                  >
                    <option value="general">general</option>
                    <option value="research">research</option>
                    <option value="study">study</option>
                    <option value="factcheck">factcheck</option>
                    <option value="writing">writing</option>
                  </select>
                </label>
              </div>

              {/* Smart Options & Stream Toggle */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-700 dark:text-slate-300">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pgStream}
                    onChange={(e) => setPgStream(e.target.checked)}
                    className="accent-[#C96A3D] cursor-pointer"
                  />
                  <span>Stream SSE</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pgAutoTldr}
                    onChange={(e) => setPgAutoTldr(e.target.checked)}
                    className="accent-[#C96A3D] cursor-pointer"
                  />
                  <span>Auto TL;DR</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pgCompareTable}
                    onChange={(e) => setPgCompareTable(e.target.checked)}
                    className="accent-[#C96A3D] cursor-pointer"
                  />
                  <span>Compare Table</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pgVisualAnswer}
                    onChange={(e) => setPgVisualAnswer(e.target.checked)}
                    className="accent-[#C96A3D] cursor-pointer"
                  />
                  <span>Visual Answer</span>
                </label>
              </div>

              <label className="space-y-1 text-xs">
                <span className="font-semibold text-slate-600 dark:text-slate-300">
                  System Message (optional)
                </span>
                <input
                  type="text"
                  value={pgSystemPrompt}
                  onChange={(e) => setPgSystemPrompt(e.target.value)}
                  placeholder="e.g. Respond in concise bullet points"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 outline-none focus:border-[#C96A3D]"
                />
              </label>

              <label className="space-y-1 text-xs flex-1 flex flex-col">
                <span className="font-semibold text-slate-600 dark:text-slate-300">User Prompt</span>
                <textarea
                  rows={5}
                  value={pgUserPrompt}
                  onChange={(e) => setPgUserPrompt(e.target.value)}
                  placeholder="Enter a prompt to test /v1/chat/completions..."
                  className="w-full flex-1 min-h-[110px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 outline-none focus:border-[#C96A3D] resize-y"
                />
              </label>

              <div className="flex items-center justify-end gap-2 pt-1">
                {pgRunning ? (
                  <button
                    type="button"
                    onClick={() => pgAbortRef.current?.abort()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!pgUserPrompt.trim()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#C96A3D] hover:bg-[#b55a30] disabled:opacity-45 text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Send API Request</span>
                  </button>
                )}
              </div>
            </form>

            {/* Live Response Inspector */}
            <div className="lg:col-span-7 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e] flex flex-col gap-3 min-h-[380px]">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800/80">
                <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setPgViewFormat("rendered")}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                      pgViewFormat === "rendered"
                        ? "bg-white dark:bg-[#1a243d] text-[#C96A3D] shadow-xs"
                        : "text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    Response Text
                  </button>
                  <button
                    type="button"
                    onClick={() => setPgViewFormat("json")}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                      pgViewFormat === "json"
                        ? "bg-white dark:bg-[#1a243d] text-[#C96A3D] shadow-xs"
                        : "text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    Raw JSON / SSE
                  </button>
                </div>

                {pgMeta && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {typeof pgMeta.status === "number" && (
                      <span
                        className={`font-semibold ${
                          pgMeta.status >= 200 && pgMeta.status < 300
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                        }`}
                      >
                        HTTP {pgMeta.status}
                      </span>
                    )}
                    {typeof pgMeta.durationMs === "number" && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{pgMeta.durationMs}ms</span>
                      </>
                    )}
                    {pgMeta.engineRouted && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>engine: {pgMeta.engineRouted}</span>
                      </>
                    )}
                    {typeof pgMeta.totalTokens === "number" && pgMeta.totalTokens > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{pgMeta.totalTokens} tokens</span>
                      </>
                    )}
                  </div>
                )}
              </div>

              {pgMeta?.error && (
                <div className="p-3 rounded-xl border border-rose-500/40 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300">
                  {pgMeta.error}
                </div>
              )}

              <div className="flex-1 min-h-0 overflow-y-auto rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800/80 p-3.5 text-xs leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap font-mono">
                {pgViewFormat === "rendered" ? (
                  pgResponseText ? (
                    pgResponseText
                  ) : pgRunning ? (
                    "Streaming response from Imbris..."
                  ) : (
                    "Click Send API Request to test OpenAI-compatible completions live."
                  )
                ) : pgRawJson ? (
                  pgRawJson
                ) : (
                  "// OpenAI JSON or SSE frame payload will appear here after completion."
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: DOCS & MODELS */}
        {activeTab === "docs" && (
          <div className="space-y-6">
            {/* Quick Start Code Snippets */}
            <div className="p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Quickstart SDK &amp; REST Examples
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Drop-in compatible with the official OpenAI Node.js and Python SDKs.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    {(
                      [
                        { id: "curl", label: "cURL" },
                        { id: "node", label: "Node.js" },
                        { id: "python", label: "Python" },
                        { id: "fetch", label: "Fetch" },
                      ] as Array<{ id: SnippetLang; label: string }>
                    ).map((lang) => (
                      <button
                        key={lang.id}
                        type="button"
                        onClick={() => setDocLang(lang.id)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                          docLang === lang.id
                            ? "bg-white dark:bg-[#1a243d] text-[#C96A3D] shadow-xs"
                            : "text-slate-600 dark:text-slate-400"
                        }`}
                      >
                        {lang.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => markCopied(`doc-${docLang}`, codeSnippets[docLang])}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:border-[#C96A3D] hover:text-[#C96A3D] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {copiedId === `doc-${docLang}` ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedId === `doc-${docLang}` ? "Copied" : "Copy"}</span>
                  </button>
                </div>
              </div>

              <pre className="p-4 rounded-xl bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto leading-relaxed border border-slate-800">
                <code>{codeSnippets[docLang]}</code>
              </pre>
            </div>

            {/* Model Catalog */}
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Available Imbris API Models
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {models.map((m) => (
                  <div
                    key={m.id}
                    className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e] flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <code className="text-xs font-mono font-bold text-[#C96A3D]">
                          {m.id}
                        </code>
                        <span className="text-[11px] text-slate-400">
                          {m.engine}
                        </span>
                      </div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        {m.title}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                        {m.description}
                      </p>
                    </div>
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2 flex-wrap">
                      <span>SSE Streaming</span>
                      {m.capabilities.vision && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Vision</span>
                        </>
                      )}
                      {m.capabilities.reasoning && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Deep Reasoning</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>Smart Modes</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
