/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from "react";
import { Brain, Check, ChevronDown, Gauge, Sparkles, Zap } from "lucide-react";
import type { RoutingProfile } from "../types";

interface ReasoningEffortSelectorProps {
  value: RoutingProfile;
  onChange: (next: RoutingProfile) => void;
  disabled?: boolean;
  compact?: boolean;
  openDirection?: "up" | "down";
}

const EFFORT_OPTIONS: Array<{
  id: RoutingProfile;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    id: "auto",
    label: "Auto",
    shortLabel: "Auto",
    description: "Adjusts depth automatically per prompt",
  },
  {
    id: "fast",
    label: "Instant",
    shortLabel: "Instant",
    description: "Fastest reply with minimal thinking",
  },
  {
    id: "balanced",
    label: "Balanced",
    shortLabel: "Balanced",
    description: "Everyday speed and reasoning quality",
  },
  {
    id: "deep",
    label: "Deep",
    shortLabel: "Deep",
    description: "Extended thinking for hard problems",
  },
];

function renderEffortIcon(id: RoutingProfile, className: string) {
  switch (id) {
    case "fast":
      return <Zap className={className} />;
    case "deep":
      return <Brain className={className} />;
    case "balanced":
      return <Gauge className={className} />;
    default:
      return <Sparkles className={className} />;
  }
}

export function ReasoningEffortSelector({
  value,
  onChange,
  disabled = false,
  compact = false,
  openDirection = "up",
}: ReasoningEffortSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  const activeOption = EFFORT_OPTIONS.find((opt) => opt.id === value) || EFFORT_OPTIONS[0];
  const isCustomEffort = value !== "auto";

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={`Reasoning effort: ${activeOption.label}`}
        title={`Reasoning effort: ${activeOption.label} — ${activeOption.description}`}
        onClick={() => setIsOpen((prev) => !prev)}
        className={`inline-flex items-center gap-1.5 h-9 rounded-full text-[12.5px] font-medium whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-[#C96A3D] ${
          compact ? "px-2.5" : "px-2.5 sm:px-3"
        } ${
          isCustomEffort
            ? "bg-[#C96A3D]/12 dark:bg-[#C96A3D]/18 text-[#C96A3D]"
            : "bg-transparent text-slate-500 dark:text-[#A8A49B] hover:bg-slate-100 dark:hover:bg-white/[0.06] hover:text-slate-800 dark:hover:text-slate-100"
        }`}
      >
        {renderEffortIcon(value, "w-3.5 h-3.5 shrink-0")}
        <span className={compact ? "hidden sm:inline" : ""}>{activeOption.shortLabel}</span>
        <ChevronDown
          className={`w-3 h-3 shrink-0 opacity-70 transition-transform duration-150 ${
            isOpen ? "rotate-180" : ""
          }`}
        />
      </button>

      {isOpen && (
        <div
          role="listbox"
          aria-label="Select reasoning effort"
          className={`absolute right-0 z-50 w-64 rounded-xl border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#262624] p-1.5 shadow-lg ${
            openDirection === "up" ? "bottom-full mb-2" : "top-full mt-2"
          }`}
        >
          <div className="px-2.5 pt-1 pb-1.5 text-[11px] font-medium text-slate-500 dark:text-[#A8A49B]">
            Reasoning effort
          </div>
          {EFFORT_OPTIONS.map((opt) => {
            const selected = opt.id === value;
            return (
              <button
                key={opt.id}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(opt.id);
                  setIsOpen(false);
                }}
                className={`w-full flex items-start justify-between gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors duration-150 cursor-pointer ${
                  selected
                    ? "bg-[#EFECE4] dark:bg-[#32302C] text-slate-900 dark:text-slate-100"
                    : "text-slate-700 dark:text-slate-200 hover:bg-[#F1EEE6] dark:hover:bg-[#302F2C]"
                }`}
              >
                <span className="flex items-start gap-2.5 min-w-0">
                  {renderEffortIcon(
                    opt.id,
                    `w-4 h-4 mt-0.5 shrink-0 ${
                      selected ? "text-[#C96A3D]" : "text-slate-400 dark:text-[#8E8A81]"
                    }`
                  )}
                  <span className="min-w-0">
                    <span
                      className={`block text-[12.5px] font-medium leading-tight ${
                        selected ? "text-[#C96A3D]" : ""
                      }`}
                    >
                      {opt.label}
                    </span>
                    <span className="block text-[11px] text-slate-500 dark:text-[#A8A49B] mt-0.5 leading-snug">
                      {opt.description}
                    </span>
                  </span>
                </span>
                {selected && <Check className="w-3.5 h-3.5 text-[#C96A3D] shrink-0 mt-0.5" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
