/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { BookOpen, Code2, FileText, LineChart, Plus, Sparkles } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { SlashPromptItem } from "../types";

interface SlashCommandPaletteProps {
  isOpen: boolean;
  query: string;
  items: SlashPromptItem[];
  activeIndex: number;
  onHoverIndex: (index: number) => void;
  onSelect: (item: SlashPromptItem) => void;
  onOpenLibrary: () => void;
}

function getCategoryIcon(category: SlashPromptItem["category"]) {
  switch (category) {
    case "coding":
      return <Code2 className="w-3.5 h-3.5 text-sky-500" />;
    case "writing":
      return <FileText className="w-3.5 h-3.5 text-emerald-500" />;
    case "study":
      return <BookOpen className="w-3.5 h-3.5 text-amber-500" />;
    case "analysis":
      return <LineChart className="w-3.5 h-3.5 text-violet-500" />;
    default:
      return <Sparkles className="w-3.5 h-3.5 text-[#C96A3D]" />;
  }
}

export function SlashCommandPalette({
  isOpen,
  query,
  items,
  activeIndex,
  onHoverIndex,
  onSelect,
  onOpenLibrary,
}: SlashCommandPaletteProps) {
  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          role="listbox"
          aria-label="Slash commands"
          initial={{ opacity: 0, y: 6, scale: 0.99 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 4, scale: 0.99 }}
          transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
          className="absolute left-0 right-0 bottom-full mb-2 z-40 rounded-2xl bg-white dark:bg-[#11192e] border border-slate-200 dark:border-white/[0.1] shadow-xl overflow-hidden"
        >
          <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-slate-200/80 dark:border-white/[0.07] bg-slate-50/80 dark:bg-[#0e1628]">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {query ? `Commands matching "/${query}"` : "Slash Commands & Prompt Library"}
            </span>
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                onOpenLibrary();
              }}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C96A3D] hover:underline cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3 h-3" />
              <span>Manage Prompts</span>
            </button>
          </div>

          <div className="max-h-60 overflow-y-auto py-1 divide-y divide-slate-100 dark:divide-white/[0.04]">
            {items.length === 0 ? (
              <div className="px-4 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                No commands match <span className="font-mono">/{query}</span>.{" "}
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onOpenLibrary();
                  }}
                  className="text-[#C96A3D] font-semibold hover:underline cursor-pointer"
                >
                  Create custom prompt
                </button>
              </div>
            ) : (
              items.map((item, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    onMouseEnter={() => onHoverIndex(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onSelect(item);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-2 text-left transition-colors cursor-pointer ${
                      isActive
                        ? "bg-[#C96A3D]/10 dark:bg-[#C96A3D]/15"
                        : "hover:bg-slate-50 dark:hover:bg-white/[0.04]"
                    }`}
                  >
                    <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-[#0e1628] border border-slate-200/70 dark:border-white/[0.06] flex items-center justify-center shrink-0">
                      {getCategoryIcon(item.category)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-xs font-semibold text-[#C96A3D] shrink-0">
                          /{item.command}
                        </span>
                        <span className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                          {item.title}
                        </span>
                        {!item.isBuiltIn && (
                          <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                            · Custom
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {item.description}
                      </p>
                    </div>
                    <span className="hidden sm:inline text-[10px] font-mono text-slate-400 shrink-0">
                      ↵
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
