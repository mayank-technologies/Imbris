/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { Check, Loader2, Sparkles, Zap } from "lucide-react";
import { CompareOption } from "../types";

interface CompareCardsProps {
  options: CompareOption[];
  selectedIndex?: number;
  onChoose: (index: number) => void;
  renderMarkdown: (content: string) => React.ReactNode;
}

export function CompareCards({
  options,
  selectedIndex,
  onChoose,
  renderMarkdown,
}: CompareCardsProps) {
  return (
    <div className="space-y-2.5 my-2">
      <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
        <span>Side-by-Side Compare — pick the reply you want to keep</span>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {options.map((opt, idx) => {
          const isPicked = selectedIndex === idx;
          return (
            <div
              key={opt.id}
              className={`flex flex-col rounded-2xl border p-4 transition-colors ${
                isPicked
                  ? "border-[#C96A3D] bg-[#C96A3D]/[0.04] dark:bg-[#C96A3D]/[0.08]"
                  : "border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e]"
              }`}
            >
              <div className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-slate-100 dark:border-slate-800">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-white">
                  {opt.routingTier === "fast" ? (
                    <Zap className="w-3.5 h-3.5 text-sky-500" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-[#C96A3D]" />
                  )}
                  <span>{opt.label}</span>
                </div>
                {typeof opt.durationMs === "number" && !opt.isLoading && (
                  <span className="text-[10.5px] font-mono tabular-nums text-slate-400">
                    {(opt.durationMs / 1000).toFixed(1)}s
                  </span>
                )}
              </div>

              <div className="flex-1 min-h-[90px] text-xs leading-relaxed text-slate-700 dark:text-slate-200 overflow-x-auto">
                {opt.isLoading && !opt.content ? (
                  <div className="flex items-center gap-2 text-slate-400 py-6 justify-center">
                    <Loader2 className="w-4 h-4 animate-spin text-[#C96A3D]" />
                    <span>Generating...</span>
                  </div>
                ) : (
                  renderMarkdown(opt.content || "")
                )}
              </div>

              <div className="pt-3 mt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end">
                <button
                  type="button"
                  disabled={opt.isLoading || opt.isError}
                  onClick={() => onChoose(idx)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-45 ${
                    isPicked
                      ? "bg-[#C96A3D] text-white"
                      : "border border-slate-200 dark:border-slate-700 hover:border-[#C96A3D] text-slate-700 dark:text-slate-200 hover:text-[#C96A3D]"
                  }`}
                >
                  {isPicked && <Check className="w-3.5 h-3.5" />}
                  <span>{isPicked ? "Selected" : "Use this answer"}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
