/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from "react";
import { ArrowRight, Check, FastForward, SlidersHorizontal } from "lucide-react";
import {
  formatConfirmedBriefMessage,
  type BuildBriefData,
} from "../utils/buildBriefParser";

interface BuildBriefCardProps {
  brief: BuildBriefData;
  isActive: boolean;
  onSubmit: (formattedPrompt: string) => void;
}

export const BuildBriefCard: React.FC<BuildBriefCardProps> = ({
  brief,
  isActive,
  onSubmit,
}) => {
  const [selections, setSelections] = useState<Record<string, string[]>>(() => {
    const init: Record<string, string[]> = {};
    for (const q of brief.questions) {
      init[q.id] = Array.isArray(q.defaultIds) ? [...q.defaultIds] : [];
    }
    return init;
  });
  const [notes, setNotes] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const toggleOption = (qId: string, optId: string, multi?: boolean) => {
    if (!isActive || submitted) return;
    setSelections((prev) => {
      const current = prev[qId] || [];
      if (multi) {
        if (current.includes(optId)) {
          return { ...prev, [qId]: current.filter((id) => id !== optId) };
        }
        return { ...prev, [qId]: [...current, optId] };
      }
      return { ...prev, [qId]: [optId] };
    });
  };

  const handleBuild = (useDefaults: boolean) => {
    if (!isActive || submitted) return;
    setSubmitted(true);
    const msg = formatConfirmedBriefMessage(brief, selections, notes, useDefaults);
    onSubmit(msg);
  };

  if (submitted || !isActive) {
    const chosenSummary = brief.questions
      .map((q) => {
        const ids = selections[q.id] || q.defaultIds;
        return q.options
          .filter((o) => ids.includes(o.id))
          .map((o) => o.label)
          .join(", ");
      })
      .filter(Boolean)
      .join(" · ");

    return (
      <div className="mt-3 rounded-xl border border-slate-200/80 dark:border-[#3A3835]/80 bg-[#F7F4EE]/70 dark:bg-[#1E1D1B]/80 px-3.5 py-2.5 flex items-center gap-2.5 text-[12px] text-slate-600 dark:text-[#B8B3A8]">
        <Check className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />
        <span className="truncate">{chosenSummary}</span>
      </div>
    );
  }

  return (
    <div className="mt-3.5 rounded-2xl border border-[#DFD8CA] dark:border-[#3A3835] bg-[#FAF8F4] dark:bg-[#1E1D1B] overflow-hidden text-left">
      <div className="px-4 py-3 border-b border-[#E8E2D6] dark:border-[#32302D] flex items-center gap-2.5">
        <span className="w-7 h-7 rounded-lg bg-[#C96A3D]/12 text-[#C96A3D] flex items-center justify-center shrink-0">
          <SlidersHorizontal className="w-3.5 h-3.5" />
        </span>
        <div className="min-w-0">
          <div className="text-[13.5px] font-semibold text-[#1E1D1B] dark:text-[#F0EDE6] leading-snug">
            {brief.title}
          </div>
          <div className="text-[11.5px] text-slate-500 dark:text-[#A39E93] leading-snug">
            {brief.subtitle}
          </div>
        </div>
      </div>

      <div className="px-4 py-3.5 space-y-4">
        {brief.questions.map((q) => {
          const picked = selections[q.id] || [];
          return (
            <div key={q.id} className="space-y-2">
              <div className="text-[12px] font-semibold text-[#3C3934] dark:text-[#D5D0C6]">
                {q.label}
              </div>
              <div className="flex flex-wrap gap-2">
                {q.options.map((opt) => {
                  const selected = picked.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => toggleOption(q.id, opt.id, q.multi)}
                      className={`min-h-[36px] px-3 py-1.5 rounded-lg border text-[12.5px] font-medium transition-colors cursor-pointer flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-[#C96A3D] ${
                        selected
                          ? "border-[#C96A3D] bg-[#C96A3D]/12 text-[#9E461F] dark:text-[#F1A37C] dark:bg-[#C96A3D]/20"
                          : "border-[#DDD6C8] dark:border-[#3A3835] bg-white dark:bg-[#262523] text-[#3C3934] dark:text-[#C8C3B8] hover:border-[#C96A3D]/60"
                      }`}
                    >
                      {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}

        <div className="space-y-1.5 pt-1">
          <label
            htmlFor={`brief-note-${brief.id}`}
            className="block text-[12px] font-semibold text-[#3C3934] dark:text-[#D5D0C6]"
          >
            {brief.notesLabel}
          </label>
          <input
            id={`brief-note-${brief.id}`}
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={brief.brandPlaceholder}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleBuild(false);
              }
            }}
            className="w-full rounded-lg border border-[#DDD6C8] dark:border-[#3A3835] bg-white dark:bg-[#171614] px-3 py-2 text-[13px] text-[#1E1D1B] dark:text-[#F0EDE6] placeholder:text-slate-400 dark:placeholder:text-[#6E6A62] focus:outline-none focus:border-[#C96A3D]"
          />
        </div>
      </div>

      <div className="px-4 py-3 border-t border-[#E8E2D6] dark:border-[#32302D] bg-[#F3EFE7]/60 dark:bg-[#191816] flex flex-wrap items-center justify-between gap-2.5">
        <button
          type="button"
          onClick={() => handleBuild(true)}
          className="min-h-[38px] px-3.5 py-2 rounded-lg text-[12.5px] font-medium text-slate-600 dark:text-[#B5B0A4] hover:text-[#1E1D1B] dark:hover:text-[#F0EDE6] hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer flex items-center gap-1.5"
        >
          <FastForward className="w-3.5 h-3.5" />
          <span>{brief.skipButtonLabel}</span>
        </button>

        <button
          type="button"
          onClick={() => handleBuild(false)}
          className="min-h-[38px] px-4 py-2 rounded-lg bg-[#C96A3D] hover:bg-[#B85B30] text-white text-[13px] font-semibold transition-colors cursor-pointer flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C96A3D]"
        >
          <span>{brief.buildButtonLabel}</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
