/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from "react";
import { GraduationCap, Loader2, RotateCcw, Trash2, X } from "lucide-react";
import type { StudyPack } from "../types";
import { safeFetchJson } from "../utils/safeFetch";
import { StudyCoachCard } from "./StudyCoachCard";

interface RagStudyPackPanelProps {
  docId: string;
  docTitle: string;
  initialPack: StudyPack | null;
  onPackSaved: (docId: string, pack: StudyPack | null) => void;
  onAskCoach?: (prompt: string) => void;
  onClose: () => void;
  onNotice?: (msg: string) => void;
}

export function RagStudyPackPanel({
  docId,
  docTitle,
  initialPack,
  onPackSaved,
  onAskCoach,
  onClose,
  onNotice,
}: RagStudyPackPanelProps) {
  const [pack, setPack] = useState<StudyPack | null>(initialPack);
  const [language, setLanguage] = useState<"english" | "hinglish">(
    initialPack?.language || "english"
  );
  const [difficulty, setDifficulty] = useState<"easy" | "medium" | "hard">(
    initialPack?.difficulty || "medium"
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setPack(initialPack);
  }, [initialPack, docId]);

  useEffect(() => {
    if (!isGenerating) {
      setElapsedSec(0);
      return;
    }
    const timer = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [isGenerating]);

  const handleGenerate = async () => {
    setIsGenerating(true);
    setErrorMsg(null);
    try {
      const res = await safeFetchJson<{
        ok: boolean;
        record?: { studyPack: StudyPack };
        error?: string;
      }>("/api/rag/study-pack", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docId, language, difficulty }),
      });

      if (!res.ok || !res.data?.record?.studyPack) {
        setErrorMsg(res.data?.error || res.error || "Could not build Study Pack.");
        return;
      }

      const nextPack = res.data.record.studyPack;
      setPack(nextPack);
      onPackSaved(docId, nextPack);
      onNotice?.(`Study Pack ready for "${docTitle}".`);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleUpdatePack = async (next: StudyPack) => {
    setPack(next);
    onPackSaved(docId, next);
    void safeFetchJson(`/api/rag/study-pack/${docId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ studyPack: next }),
    });
  };

  const handleDelete = async () => {
    await safeFetchJson(`/api/rag/study-pack/${docId}`, { method: "DELETE" });
    setPack(null);
    onPackSaved(docId, null);
    onNotice?.("Removed saved Study Pack.");
  };

  return (
    <div className="mt-3 rounded-xl border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1E1D1B] p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <GraduationCap className="w-4 h-4 text-[#C96A3D] shrink-0" />
          <span className="text-xs font-semibold text-[#1A1918] dark:text-[#F4F1EA] truncate">
            Study Pack · Flashcards, Quiz & Guide
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value as "english" | "hinglish")}
            disabled={isGenerating}
            className="text-[11px] px-2 py-1 rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] focus:outline-none focus:border-[#C96A3D]"
            aria-label="Study pack language"
          >
            <option value="english">English</option>
            <option value="hinglish">Hinglish</option>
          </select>

          <select
            value={difficulty}
            onChange={(e) =>
              setDifficulty(e.target.value as "easy" | "medium" | "hard")
            }
            disabled={isGenerating}
            className="text-[11px] px-2 py-1 rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] focus:outline-none focus:border-[#C96A3D]"
            aria-label="Study pack difficulty"
          >
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
          </select>

          {pack && !isGenerating && (
            <>
              <button
                type="button"
                onClick={handleGenerate}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] hover:border-[#C96A3D] hover:text-[#C96A3D] cursor-pointer"
                title="Regenerate Study Pack"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Refresh</span>
              </button>
              <button
                type="button"
                onClick={handleDelete}
                className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                title="Delete saved Study Pack"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-[#1A1918] dark:hover:text-white cursor-pointer"
            aria-label="Close Study Pack panel"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="text-xs text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 px-3 py-2 rounded-lg">
          {errorMsg}
        </div>
      )}

      {isGenerating ? (
        <div className="flex items-center justify-between gap-3 py-6 px-3 text-xs text-slate-600 dark:text-[#C5C0B6]">
          <div className="flex items-center gap-2.5">
            <Loader2 className="w-4 h-4 text-[#C96A3D] animate-spin shrink-0" />
            <span>Building flashcards, MCQ quiz, and revision guide from document…</span>
          </div>
          <span className="tabular-nums text-[11px] text-slate-400 shrink-0">
            {elapsedSec}s
          </span>
        </div>
      ) : !pack ? (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 border-t border-[#E2DFD7] dark:border-[#3A3835]">
          <p className="text-xs text-slate-500 dark:text-[#A8A49B]">
            Generate 8 flip flashcards, 5 cited MCQs, and a quick revision checklist grounded strictly in <span className="font-medium text-[#1A1918] dark:text-[#F4F1EA]">{docTitle}</span>.
          </p>
          <button
            type="button"
            onClick={handleGenerate}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            <GraduationCap className="w-3.5 h-3.5" />
            <span>Generate Study Pack</span>
          </button>
        </div>
      ) : (
        <div className="pt-1">
          <StudyCoachCard
            pack={pack}
            onUpdatePack={handleUpdatePack}
            onAskCoach={onAskCoach}
            onMistakeEvent={(evt) => {
              void safeFetchJson("/api/weak-spots/log", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  label: evt.tag,
                  docId,
                  docTitle,
                  source: evt.source,
                  question: evt.question,
                  answerHint: evt.answerHint,
                }),
              });
            }}
          />
        </div>
      )}
    </div>
  );
}
