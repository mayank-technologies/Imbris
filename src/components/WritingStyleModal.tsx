/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AlertCircle, Check, Feather, Plus, Trash2, X } from "lucide-react";
import { CustomWritingStyle, WritingStylePresetId } from "../types";
import {
  MAX_CUSTOM_STYLES,
  WRITING_STYLE_PRESETS,
} from "../utils/writingStylesStorage";

interface WritingStyleModalProps {
  isOpen: boolean;
  onClose: () => void;
  activePreset: WritingStylePresetId;
  activeCustomStyleId?: string;
  customStyles: CustomWritingStyle[];
  onSelectPreset: (preset: WritingStylePresetId, customId?: string) => void;
  onSaveCustomStyles: (next: CustomWritingStyle[]) => void;
}

export function WritingStyleModal({
  isOpen,
  onClose,
  activePreset,
  activeCustomStyleId,
  customStyles,
  onSelectPreset,
  onSaveCustomStyles,
}: WritingStyleModalProps) {
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [sample, setSample] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanSample = sample.trim();
    if (!cleanName) {
      setError("Give your style a short name.");
      return;
    }
    if (cleanSample.length < 25) {
      setError("Paste at least 1–2 sentences so Imbris can match your tone.");
      return;
    }
    if (customStyles.length >= MAX_CUSTOM_STYLES) {
      setError(`Limit reached (${MAX_CUSTOM_STYLES} custom styles).`);
      return;
    }

    const created: CustomWritingStyle = {
      id: `style-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName.slice(0, 48),
      sample: cleanSample.slice(0, 1200),
      updatedAt: new Date().toISOString(),
    };
    const next = [created, ...customStyles];
    onSaveCustomStyles(next);
    onSelectPreset("custom", created.id);
    setName("");
    setSample("");
    setError(null);
    setShowCreate(false);
  };

  const handleDelete = (id: string) => {
    const next = customStyles.filter((s) => s.id !== id);
    onSaveCustomStyles(next);
    if (activePreset === "custom" && activeCustomStyleId === id) {
      onSelectPreset("normal");
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          onClick={onClose}
          className="fixed inset-0 z-[155] flex items-center justify-center p-4 bg-slate-900/60 dark:bg-black/80 backdrop-blur-sm"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Writing Styles & Tone Cloning"
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ type: "spring", stiffness: 380, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[88vh] flex flex-col rounded-2xl bg-white dark:bg-[#262624] border border-slate-200 dark:border-[#3A3835] shadow-2xl overflow-hidden text-left"
          >
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-[#3A3835] shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-[#C96A3D]/12 text-[#C96A3D] flex items-center justify-center shrink-0">
                  <Feather className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Writing Styles & Tone Cloning
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-[#A8A49B]">
                    Choose a preset voice or paste a sample for Imbris to mirror your style.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Writing Styles"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-5">
              {/* Built-in Presets */}
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#A8A49B]">
                  Preset Styles
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {WRITING_STYLE_PRESETS.map((opt) => {
                    const active = activePreset === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          onSelectPreset(opt.id);
                          onClose();
                        }}
                        className={`flex items-start justify-between gap-2 p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                          active
                            ? "border-[#C96A3D] bg-[#C96A3D]/10"
                            : "border-slate-200 dark:border-[#3A3835] hover:border-[#C96A3D]/50"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white">
                            {opt.label}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-[#A8A49B] mt-0.5">
                            {opt.description}
                          </div>
                        </div>
                        {active && <Check className="w-4 h-4 text-[#C96A3D] shrink-0 mt-0.5" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Custom Cloned Styles */}
              <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-[#3A3835]">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#A8A49B]">
                    Custom Tone Clones ({customStyles.length}/{MAX_CUSTOM_STYLES})
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCreate((p) => !p);
                      setError(null);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#C96A3D] hover:underline cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{showCreate ? "Hide form" : "Clone my style"}</span>
                  </button>
                </div>

                {showCreate && (
                  <form
                    onSubmit={handleCreate}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#1A1918] border border-slate-200 dark:border-[#3A3835] space-y-2.5"
                  >
                    {error && (
                      <div className="flex items-center gap-2 text-xs text-rose-500">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{error}</span>
                      </div>
                    )}
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Style name (e.g. My LinkedIn Voice, Crisp Founder)"
                      maxLength={48}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#262624] text-slate-900 dark:text-white outline-none focus:border-[#C96A3D]"
                    />
                    <textarea
                      rows={4}
                      value={sample}
                      onChange={(e) => setSample(e.target.value)}
                      placeholder="Paste 1–2 short paragraphs written by you (emails, captions, explanations). Imbris will mirror your cadence and phrasing."
                      maxLength={1200}
                      className="w-full p-2.5 text-xs rounded-lg border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#262624] text-slate-900 dark:text-white outline-none focus:border-[#C96A3D] resize-y"
                    />
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        className="px-3.5 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55b31] text-white text-xs font-semibold cursor-pointer"
                      >
                        Save & Use Style
                      </button>
                    </div>
                  </form>
                )}

                {customStyles.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-[#A8A49B]">
                    No custom tone samples saved yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {customStyles.map((st) => {
                      const active =
                        activePreset === "custom" && activeCustomStyleId === st.id;
                      return (
                        <div
                          key={st.id}
                          className={`flex items-start justify-between gap-2 p-3 rounded-xl border transition-colors ${
                            active
                              ? "border-[#C96A3D] bg-[#C96A3D]/10"
                              : "border-slate-200 dark:border-[#3A3835]"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onSelectPreset("custom", st.id);
                              onClose();
                            }}
                            className="flex-1 min-w-0 text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                {st.name}
                              </span>
                              {active && <Check className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />}
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-[#A8A49B] line-clamp-2 mt-0.5">
                              {st.sample}
                            </p>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(st.id)}
                            aria-label={`Delete ${st.name}`}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
