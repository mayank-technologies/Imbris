/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  FileText,
  Loader2,
  Mic,
  MicOff,
  Trash2,
  Wand2,
} from "lucide-react";
import type { VoiceStudioCaptureItem } from "../types";
import { safeFetchJson } from "../utils/safeFetch";

interface VoiceStudioPanelProps {
  onSaveToDocs?: (title: string, markdown: string) => void;
  onNotice?: (msg: string) => void;
}

type OutputTab = "email" | "notes" | "actions";

function getSpeechRecognitionCtor(): any {
  const w = window as any;
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function captureToDocsMarkdown(c: VoiceStudioCaptureItem): string {
  const bullets = c.notes.bullets.map((b) => `- ${b}`).join("\n");
  const decisions =
    c.notes.decisions.length > 0
      ? `\n## Key Decisions\n${c.notes.decisions.map((d) => `- ${d}`).join("\n")}\n`
      : "";
  const actions =
    c.actionItems.length > 0
      ? `\n## Action Items\n${c.actionItems
          .map((a) => `- [${a.done ? "x" : " "}] ${a.text}`)
          .join("\n")}\n`
      : "";
  return `# ${c.notes.title}

${c.notes.summary}

## Key Points
${bullets}
${decisions}${actions}
---

## Email Draft
**Subject:** ${c.email.subject}

${c.email.body}
`;
}

export function VoiceStudioPanel({
  onSaveToDocs,
  onNotice,
}: VoiceStudioPanelProps) {
  const [rawText, setRawText] = useState("");
  const [language, setLanguage] = useState<"hi-IN" | "en-IN" | "en-US">("hi-IN");
  const [tone, setTone] = useState<"professional" | "friendly" | "direct">(
    "professional"
  );
  const [audience, setAudience] = useState("");

  const [isRecording, setIsRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [micNote, setMicNote] = useState<string | null>(null);
  const recognitionRef = useRef<any>(null);

  const [isTransforming, setIsTransforming] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [captures, setCaptures] = useState<VoiceStudioCaptureItem[]>([]);
  const [activeCapture, setActiveCapture] =
    useState<VoiceStudioCaptureItem | null>(null);
  const [outputTab, setOutputTab] = useState<OutputTab>("email");
  const [loadingList, setLoadingList] = useState(true);

  const speechSupported =
    typeof window !== "undefined" && Boolean(getSpeechRecognitionCtor());

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await safeFetchJson<{
          ok: boolean;
          captures?: VoiceStudioCaptureItem[];
        }>("/api/voice-studio/captures");
        if (!cancelled && res.ok && Array.isArray(res.data?.captures)) {
          setCaptures(res.data.captures);
          if (res.data.captures.length > 0) {
            setActiveCapture(res.data.captures[0]);
          }
        }
      } finally {
        if (!cancelled) setLoadingList(false);
      }
    })();
    return () => {
      cancelled = true;
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore cleanup error
      }
    };
  }, []);

  useEffect(() => {
    if (!isRecording) {
      setRecSeconds(0);
      return;
    }
    const timer = window.setInterval(() => setRecSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [isRecording]);

  const stopDictation = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore stop errors
    }
    recognitionRef.current = null;
    setIsRecording(false);
  };

  const toggleDictation = () => {
    if (isRecording) {
      stopDictation();
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setMicNote(
        "Live browser dictation is unavailable here. Paste your messy Hinglish/English note below instead."
      );
      return;
    }

    setMicNote(null);
    setErrorMsg(null);
    const rec = new Ctor();
    rec.lang = language;
    rec.continuous = true;
    rec.interimResults = false;

    rec.onresult = (event: any) => {
      let chunk = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) {
          chunk += `${event.results[i][0]?.transcript || ""} `;
        }
      }
      const trimmed = chunk.trim();
      if (trimmed) {
        setRawText((prev) => (prev.trim() ? `${prev.trim()} ${trimmed}` : trimmed));
      }
    };

    rec.onerror = (event: any) => {
      const code = event?.error || "error";
      if (code === "not-allowed" || code === "service-not-allowed") {
        setMicNote("Microphone permission denied. Allow mic access or paste text below.");
      } else if (code !== "aborted") {
        setMicNote("Dictation paused — you can keep typing or paste directly.");
      }
      setIsRecording(false);
      recognitionRef.current = null;
    };

    rec.onend = () => {
      setIsRecording(false);
      recognitionRef.current = null;
    };

    try {
      recognitionRef.current = rec;
      rec.start();
      setIsRecording(true);
    } catch {
      setMicNote("Could not start microphone. Paste your rough note below.");
      setIsRecording(false);
    }
  };

  const handleTransform = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isRecording) stopDictation();
    const cleaned = rawText.trim();
    if (cleaned.length < 15) {
      setErrorMsg("Dictate or paste at least a short sentence (15+ characters).");
      return;
    }
    setIsTransforming(true);
    setErrorMsg(null);
    try {
      const res = await safeFetchJson<{
        ok: boolean;
        capture?: VoiceStudioCaptureItem;
        error?: string;
      }>("/api/voice-studio/transform", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawText: cleaned,
          language,
          tone,
          audience: audience.trim(),
        }),
      });
      if (!res.ok || !res.data?.capture) {
        setErrorMsg(
          res.data?.error || res.error || "Could not transform thought."
        );
        return;
      }
      const created = res.data.capture;
      setCaptures((prev) => [created, ...prev]);
      setActiveCapture(created);
      setOutputTab("email");
      onNotice?.("Clean Email, Notes & Action Items ready.");
    } finally {
      setIsTransforming(false);
    }
  };

  const handleToggleAction = async (actionId: string) => {
    if (!activeCapture) return;
    const nextItems = activeCapture.actionItems.map((a) =>
      a.id === actionId ? { ...a, done: !a.done } : a
    );
    const updatedLocal = { ...activeCapture, actionItems: nextItems };
    setActiveCapture(updatedLocal);
    setCaptures((prev) =>
      prev.map((c) => (c.id === activeCapture.id ? updatedLocal : c))
    );
    void safeFetchJson(`/api/voice-studio/captures/${activeCapture.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actionItems: nextItems }),
    });
  };

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotice?.(`${label} copied.`);
    } catch {
      onNotice?.("Could not copy to clipboard.");
    }
  };

  const handleDelete = async (id: string) => {
    const res = await safeFetchJson(`/api/voice-studio/captures/${id}`, {
      method: "DELETE",
    });
    if (!res.ok) return;
    setCaptures((prev) => {
      const next = prev.filter((c) => c.id !== id);
      if (activeCapture?.id === id) setActiveCapture(next[0] || null);
      return next;
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-sm font-semibold text-[#1A1918] dark:text-[#F4F1EA]">
          Bilingual Voice Studio — Raw Thought → Clean Output
        </h3>
        <p className="text-xs text-slate-500 dark:text-[#A8A49B] mt-0.5 max-w-2xl">
          Speak or paste messy Hinglish thoughts and get a ready-to-send English email, clean structured notes, and checkable action items in one pass.
        </p>
      </div>

      {/* Capture Form */}
      <form
        onSubmit={handleTransform}
        className="border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] rounded-xl p-4 space-y-3.5"
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-slate-600 dark:text-[#C5C0B6]">
              Spoken / input language
            </span>
            <select
              value={language}
              onChange={(e) =>
                setLanguage(e.target.value as "hi-IN" | "en-IN" | "en-US")
              }
              disabled={isRecording}
              className="w-full px-2.5 py-2 text-xs rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] focus:outline-none focus:border-[#C96A3D]"
            >
              <option value="hi-IN">Hinglish / Hindi</option>
              <option value="en-IN">English (IN)</option>
              <option value="en-US">English (US)</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-slate-600 dark:text-[#C5C0B6]">
              Email tone
            </span>
            <select
              value={tone}
              onChange={(e) =>
                setTone(e.target.value as "professional" | "friendly" | "direct")
              }
              className="w-full px-2.5 py-2 text-xs rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] focus:outline-none focus:border-[#C96A3D]"
            >
              <option value="professional">Professional</option>
              <option value="friendly">Friendly</option>
              <option value="direct">Direct</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-slate-600 dark:text-[#C5C0B6]">
              Recipient (optional)
            </span>
            <input
              value={audience}
              onChange={(e) => setAudience(e.target.value)}
              maxLength={100}
              placeholder="e.g. Client, Manager, Professor"
              className="w-full px-3 py-2 text-xs rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] focus:outline-none focus:border-[#C96A3D]"
            />
          </label>
        </div>

        <textarea
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          rows={4}
          maxLength={6000}
          placeholder="e.g. Yaar client ko bolna hai ki design homepage ready hai, Friday tak final review de dein. Invoice bhi bhejna hai 25k ka aur Ravi se logo SVG lena hai kal morning..."
          className="w-full px-3 py-2.5 text-xs leading-relaxed rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] focus:outline-none focus:border-[#C96A3D] resize-y"
        />

        {micNote && (
          <div className="text-[11.5px] text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/25 px-3 py-2 rounded-lg">
            {micNote}
          </div>
        )}

        {errorMsg && (
          <div className="text-xs text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 px-3 py-2 rounded-lg">
            {errorMsg}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleDictation}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                isRecording
                  ? "border-red-600 bg-red-600 text-white"
                  : "border-[#E2DFD7] dark:border-[#3A3835] text-slate-700 dark:text-[#E5E2DA] hover:border-[#C96A3D] hover:text-[#C96A3D]"
              }`}
            >
              {isRecording ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                  <MicOff className="w-3.5 h-3.5" />
                  <span className="tabular-nums">
                    Stop ({Math.floor(recSeconds / 60)}:
                    {String(recSeconds % 60).padStart(2, "0")})
                  </span>
                </>
              ) : (
                <>
                  <Mic className="w-3.5 h-3.5" />
                  <span>{speechSupported ? "Start Dictation" : "Paste Mode"}</span>
                </>
              )}
            </button>
            <span className="text-[11px] text-slate-400 tabular-nums hidden sm:inline">
              {rawText.length} chars
            </span>
          </div>

          <button
            type="submit"
            disabled={isTransforming || rawText.trim().length < 15}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap cursor-pointer"
          >
            {isTransforming ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Wand2 className="w-3.5 h-3.5" />
            )}
            <span>{isTransforming ? "Transforming…" : "Transform Thought"}</span>
          </button>
        </div>
      </form>

      {/* Output Viewer */}
      {loadingList ? (
        <div className="py-6 text-xs text-slate-500 flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>Loading recent captures…</span>
        </div>
      ) : activeCapture ? (
        <div className="space-y-4 border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] rounded-xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2DFD7] dark:border-[#3A3835] pb-3">
            <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-[#1A1918] border border-[#E2DFD7] dark:border-[#3A3835]">
              {(
                [
                  { id: "email", label: "Email Draft" },
                  { id: "notes", label: "Clean Notes" },
                  {
                    id: "actions",
                    label: `Action Items (${activeCapture.actionItems.length})`,
                  },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setOutputTab(t.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer whitespace-nowrap transition-colors ${
                    outputTab === t.id
                      ? "bg-white dark:bg-[#262624] text-[#1A1918] dark:text-[#F4F1EA]"
                      : "text-slate-500 hover:text-[#1A1918] dark:hover:text-[#F4F1EA]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {onSaveToDocs && (
                <button
                  type="button"
                  onClick={() =>
                    onSaveToDocs(
                      activeCapture.notes.title,
                      captureToDocsMarkdown(activeCapture)
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] hover:border-[#C96A3D] hover:text-[#C96A3D] cursor-pointer whitespace-nowrap"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Save to Docs</span>
                </button>
              )}
            </div>
          </div>

          {outputTab === "email" && (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="text-xs font-semibold text-[#1A1918] dark:text-[#F4F1EA]">
                  Subject: {activeCapture.email.subject}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    handleCopy(
                      `Subject: ${activeCapture.email.subject}\n\n${activeCapture.email.body}`,
                      "Email"
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border border-[#E2DFD7] dark:border-[#3A3835] hover:border-[#C96A3D] hover:text-[#C96A3D] cursor-pointer shrink-0"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copy</span>
                </button>
              </div>
              <div className="text-xs leading-relaxed text-slate-700 dark:text-[#DFDBD2] whitespace-pre-wrap">
                {activeCapture.email.body}
              </div>
            </div>
          )}

          {outputTab === "notes" && (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="text-sm font-semibold text-[#1A1918] dark:text-[#F4F1EA]">
                    {activeCapture.notes.title}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-[#C5C0B6]">
                    {activeCapture.notes.summary}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    handleCopy(captureToDocsMarkdown(activeCapture), "Clean notes")
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border border-[#E2DFD7] dark:border-[#3A3835] hover:border-[#C96A3D] hover:text-[#C96A3D] cursor-pointer shrink-0"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copy</span>
                </button>
              </div>
              <ul className="space-y-1.5 text-xs text-slate-700 dark:text-[#DFDBD2]">
                {activeCapture.notes.bullets.map((b, i) => (
                  <li key={i}>· {b}</li>
                ))}
              </ul>
              {activeCapture.notes.decisions.length > 0 && (
                <div className="pt-2 border-t border-[#E2DFD7]/70 dark:border-[#3A3835]/70 space-y-1">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-[#A8A49B]">
                    Decisions & Deadlines
                  </div>
                  <ul className="space-y-1 text-xs text-slate-700 dark:text-[#DFDBD2]">
                    {activeCapture.notes.decisions.map((d, i) => (
                      <li key={i}>· {d}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {outputTab === "actions" && (
            <div className="space-y-2.5">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    handleCopy(
                      activeCapture.actionItems
                        .map((a) => `- [${a.done ? "x" : " "}] ${a.text}`)
                        .join("\n"),
                      "Action items"
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border border-[#E2DFD7] dark:border-[#3A3835] hover:border-[#C96A3D] hover:text-[#C96A3D] cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copy Markdown</span>
                </button>
              </div>
              <div className="divide-y divide-[#E2DFD7]/70 dark:divide-[#3A3835]/70">
                {activeCapture.actionItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleToggleAction(item.id)}
                    className="w-full flex items-center gap-2.5 py-2 text-left text-xs cursor-pointer hover:text-[#C96A3D]"
                  >
                    <span
                      className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                        item.done
                          ? "bg-[#C96A3D] border-[#C96A3D] text-white"
                          : "border-slate-300 dark:border-[#4D4A45]"
                      }`}
                    >
                      {item.done && <Check className="w-3 h-3" />}
                    </span>
                    <span
                      className={
                        item.done
                          ? "line-through text-slate-400"
                          : "text-slate-800 dark:text-[#E5E2DA]"
                      }
                    >
                      {item.text}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="py-6 text-xs text-slate-500 dark:text-[#A8A49B] border-t border-[#E2DFD7] dark:border-[#3A3835]">
          No captures yet. Hit Start Dictation or paste a rough Hinglish note above.
        </div>
      )}

      {/* Recent Captures */}
      {captures.length > 1 && (
        <div className="space-y-2 border-t border-[#E2DFD7] dark:border-[#3A3835] pt-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-[#A8A49B]">
            Recent captures ({captures.length})
          </div>
          <div className="divide-y divide-[#E2DFD7]/70 dark:divide-[#3A3835]/70">
            {captures.map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between gap-2 py-2"
              >
                <button
                  type="button"
                  onClick={() => setActiveCapture(c)}
                  className={`text-left min-w-0 cursor-pointer hover:text-[#C96A3D] ${
                    activeCapture?.id === c.id
                      ? "text-[#C96A3D] font-medium"
                      : "text-slate-700 dark:text-[#D9D5CC]"
                  }`}
                >
                  <div className="text-xs truncate">{c.notes.title}</div>
                  <div className="text-[10.5px] text-slate-400 tabular-nums">
                    {c.tone} · {c.actionItems.length} action items ·{" "}
                    {new Date(c.createdAt).toLocaleDateString()}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(c.id)}
                  className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                  title="Delete capture"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
