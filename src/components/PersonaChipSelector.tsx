/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Plus, Sparkles, X } from "lucide-react";
import type { CustomPersonaItem, PersonaAccent } from "../types";

interface PersonaChipSelectorProps {
  personas: CustomPersonaItem[];
  activePersona: CustomPersonaItem | null;
  onSelect: (persona: CustomPersonaItem | null) => void;
  onManage: () => void;
  disabled?: boolean;
}

const ACCENT_DOT: Record<PersonaAccent, string> = {
  terracotta: "bg-[#C96A3D]",
  navy: "bg-[#2C4A7A]",
  forest: "bg-[#2F6B4F]",
  amber: "bg-[#B87D28]",
  slate: "bg-[#5B6470]",
};

export function PersonaChipSelector({
  personas,
  activePersona,
  onSelect,
  onManage,
  disabled = false,
}: PersonaChipSelectorProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (personas.length === 0 && !activePersona) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={onManage}
        className="inline-flex items-center gap-1 h-7 px-2 rounded-lg text-[11px] font-medium text-slate-500 dark:text-[#A8A49B] hover:text-[#C96A3D] hover:bg-slate-100/80 dark:hover:bg-[#302F2C]/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
        title="Create a Custom AI Persona (Gem / GPT)"
      >
        <Sparkles className="w-3 h-3 shrink-0" />
        <span className="hidden sm:inline">Persona</span>
      </button>
    );
  }

  return (
    <div ref={rootRef} className="relative inline-flex items-center shrink-0">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 h-7 px-2 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
          activePersona
            ? "border-[#C96A3D]/55 bg-[#C96A3D]/10 text-[#C96A3D]"
            : "border-transparent text-slate-500 dark:text-[#A8A49B] hover:text-[#1A1918] dark:hover:text-[#F4F1EA] hover:bg-slate-100/80 dark:hover:bg-[#302F2C]/60"
        }`}
        aria-expanded={open}
        title={activePersona ? `Active persona: ${activePersona.name}` : "Switch Custom Persona"}
      >
        {activePersona ? (
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              ACCENT_DOT[activePersona.accent] || ACCENT_DOT.terracotta
            }`}
          />
        ) : (
          <Sparkles className="w-3 h-3 shrink-0" />
        )}
        <span className="max-w-[110px] truncate">
          {activePersona ? activePersona.name : "Persona"}
        </span>
        <ChevronDown className="w-3 h-3 opacity-70 shrink-0" />
      </button>

      {open && (
        <div className="absolute bottom-9 left-0 z-50 w-60 rounded-xl border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] shadow-lg overflow-hidden">
          <div className="px-3 py-2 border-b border-[#E2DFD7] dark:border-[#3A3835] flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#A8A49B]">
              Custom Personas
            </span>
            {activePersona && (
              <button
                type="button"
                onClick={() => {
                  onSelect(null);
                  setOpen(false);
                }}
                className="inline-flex items-center gap-0.5 text-[10px] text-slate-500 hover:text-[#C96A3D] cursor-pointer"
              >
                <X className="w-2.5 h-2.5" />
                <span>Clear</span>
              </button>
            )}
          </div>
          <div className="max-h-56 overflow-y-auto divide-y divide-[#E2DFD7]/60 dark:divide-[#3A3835]/60">
            <button
              type="button"
              onClick={() => {
                onSelect(null);
                setOpen(false);
              }}
              className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs text-slate-700 dark:text-[#D9D5CC] hover:bg-slate-50 dark:hover:bg-[#302F2C] cursor-pointer"
            >
              <span>Default Imbris</span>
              {!activePersona && <Check className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />}
            </button>
            {personas.map((p) => {
              const selected = activePersona?.id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onSelect(p);
                    setOpen(false);
                  }}
                  className="w-full flex items-start justify-between gap-2 px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-[#302F2C] cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-[#1A1918] dark:text-[#F4F1EA]">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          ACCENT_DOT[p.accent] || ACCENT_DOT.terracotta
                        }`}
                      />
                      <span className="truncate">{p.name}</span>
                    </div>
                    {p.description && (
                      <div className="text-[10.5px] text-slate-500 dark:text-[#A8A49B] truncate pl-3.5">
                        {p.description}
                      </div>
                    )}
                  </div>
                  {selected && <Check className="w-3.5 h-3.5 text-[#C96A3D] shrink-0 mt-0.5" />}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onManage();
            }}
            className="w-full flex items-center gap-1.5 px-3 py-2 border-t border-[#E2DFD7] dark:border-[#3A3835] text-xs font-medium text-[#C96A3D] hover:bg-[#C96A3D]/5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create or manage personas</span>
          </button>
        </div>
      )}
    </div>
  );
}
