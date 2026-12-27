/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle,
  Check,
  Cloud,
  Pencil,
  Plus,
  Slash,
  Trash2,
  X,
} from "lucide-react";
import { SlashPromptItem } from "../types";
import {
  BUILT_IN_SLASH_PROMPTS,
  MAX_CUSTOM_PROMPTS,
  normalizeSlashCommand,
} from "../utils/promptLibraryStorage";

interface PromptLibraryModalProps {
  isOpen: boolean;
  onClose: () => void;
  customPrompts: SlashPromptItem[];
  isGuest: boolean;
  syncStatusText?: string | null;
  onSavePrompts: (next: SlashPromptItem[]) => void;
  onInsertPrompt?: (item: SlashPromptItem) => void;
}

const CATEGORY_OPTIONS: Array<{ id: SlashPromptItem["category"]; label: string }> = [
  { id: "custom", label: "Custom" },
  { id: "coding", label: "Coding" },
  { id: "writing", label: "Writing" },
  { id: "study", label: "Study" },
  { id: "analysis", label: "Analysis" },
];

export function PromptLibraryModal({
  isOpen,
  onClose,
  customPrompts,
  isGuest,
  syncStatusText,
  onSavePrompts,
  onInsertPrompt,
}: PromptLibraryModalProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [command, setCommand] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [template, setTemplate] = useState("");
  const [category, setCategory] = useState<SlashPromptItem["category"]>("custom");
  const [formError, setFormError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  const resetForm = () => {
    setEditingId(null);
    setCommand("");
    setTitle("");
    setDescription("");
    setTemplate("");
    setCategory("custom");
    setFormError(null);
    setShowForm(false);
  };

  const handleStartEdit = (item: SlashPromptItem) => {
    setEditingId(item.id);
    setCommand(item.command);
    setTitle(item.title);
    setDescription(item.description);
    setTemplate(item.template);
    setCategory(item.category);
    setFormError(null);
    setShowForm(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const slug = normalizeSlashCommand(command);
    const cleanTitle = title.trim();
    const cleanTemplate = template.trim();

    if (!slug) {
      setFormError("Command name is required (letters, numbers, hyphen).");
      return;
    }
    if (!cleanTitle) {
      setFormError("Please enter a short prompt title.");
      return;
    }
    if (!cleanTemplate) {
      setFormError("Prompt template cannot be empty.");
      return;
    }

    const duplicate = customPrompts.some(
      (p) => p.command === slug && p.id !== editingId
    );
    if (duplicate) {
      setFormError(`Command /${slug} already exists in your library.`);
      return;
    }

    if (!editingId && customPrompts.length >= MAX_CUSTOM_PROMPTS) {
      setFormError(`Limit reached (${MAX_CUSTOM_PROMPTS} custom prompts).`);
      return;
    }

    const nowIso = new Date().toISOString();
    const nextItem: SlashPromptItem = {
      id: editingId || `cp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      command: slug,
      title: cleanTitle.slice(0, 48),
      description: description.trim().slice(0, 90) || "Custom template",
      template: cleanTemplate.slice(0, 1200),
      category,
      isBuiltIn: false,
      updatedAt: nowIso,
    };

    const nextList = editingId
      ? customPrompts.map((p) => (p.id === editingId ? nextItem : p))
      : [nextItem, ...customPrompts];

    onSavePrompts(nextList);
    resetForm();
  };

  const handleDelete = (id: string) => {
    onSavePrompts(customPrompts.filter((p) => p.id !== id));
    if (editingId === id) resetForm();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-slate-900/60 dark:bg-black/80 backdrop-blur-sm"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="imbris-prompt-library-title"
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ type: "spring", stiffness: 380, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl max-h-[88vh] flex flex-col bg-white dark:bg-[#11192e] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden text-left"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-[#C96A3D]/12 text-[#C96A3D] flex items-center justify-center shrink-0">
                  <Slash className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2
                    id="imbris-prompt-library-title"
                    className="text-sm font-bold text-slate-900 dark:text-white truncate"
                  >
                    Prompt Library & Slash Commands
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 truncate">
                    <Cloud className="w-3 h-3 shrink-0" />
                    <span>
                      {syncStatusText ||
                        (isGuest
                          ? "Saved on this device · Sign in to sync across devices"
                          : "Synced across your account devices")}
                    </span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Prompt Library"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-5">
              {/* Top Action / Form */}
              {!showForm ? (
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Type <span className="font-mono text-[#C96A3D] font-semibold">/</span> in the message box to trigger any command below.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      resetForm();
                      setShowForm(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#C96A3D] hover:bg-[#b55b31] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New Prompt</span>
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={handleSave}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0e1628] space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      {editingId ? "Edit Custom Command" : "Create Custom Slash Command"}
                    </h3>
                    <button
                      type="button"
                      onClick={resetForm}
                      className="text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>

                  {formError && (
                    <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-500 text-xs">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{formError}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        Command
                      </label>
                      <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] px-2.5">
                        <span className="font-mono text-xs text-[#C96A3D] font-bold">/</span>
                        <input
                          type="text"
                          value={command}
                          onChange={(e) => setCommand(e.target.value)}
                          placeholder="pitch"
                          maxLength={24}
                          className="w-full py-2 pl-1 text-xs font-mono bg-transparent text-slate-900 dark:text-white outline-none"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        Title
                      </label>
                      <input
                        type="text"
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="Startup Pitch Critique"
                        maxLength={48}
                        className="w-full py-2 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white outline-none focus:border-[#C96A3D]"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        Category
                      </label>
                      <select
                        value={category}
                        onChange={(e) =>
                          setCategory(e.target.value as SlashPromptItem["category"])
                        }
                        className="w-full py-2 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white outline-none focus:border-[#C96A3D]"
                      >
                        {CATEGORY_OPTIONS.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      Short Description
                    </label>
                    <input
                      type="text"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Brutally honest investor critique & next steps"
                      maxLength={90}
                      className="w-full py-2 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white outline-none focus:border-[#C96A3D]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      Prompt Template
                    </label>
                    <textarea
                      rows={3}
                      value={template}
                      onChange={(e) => setTemplate(e.target.value)}
                      placeholder="Review this idea like a skeptical VC. List 3 fatal flaws, 2 strong hooks, and 1 test to run this week:\n\n"
                      maxLength={1200}
                      className="w-full p-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white outline-none focus:border-[#C96A3D] resize-y"
                    />
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55b31] text-white text-xs font-semibold cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{editingId ? "Update Prompt" : "Save Prompt"}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Custom Prompts */}
              <div className="space-y-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Your Custom Prompts ({customPrompts.length}/{MAX_CUSTOM_PROMPTS})
                </h3>
                {customPrompts.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 px-4 py-5 text-center text-xs text-slate-500 dark:text-slate-400">
                    No custom prompts yet. Save your favorite instructions here for one-key reuse.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                    {customPrompts.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-start justify-between gap-3 px-3.5 py-2.5 bg-white dark:bg-[#0e1628]/60"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-[#C96A3D]">
                              /{item.command}
                            </span>
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {item.title}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {item.description}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {onInsertPrompt && (
                            <button
                              type="button"
                              onClick={() => {
                                onInsertPrompt(item);
                                onClose();
                              }}
                              className="px-2 py-1 rounded-md text-[11px] font-medium text-[#C96A3D] hover:bg-[#C96A3D]/10 cursor-pointer"
                            >
                              Use
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleStartEdit(item)}
                            title="Edit prompt"
                            className="p-1.5 rounded-md text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(item.id)}
                            title="Delete prompt"
                            className="p-1.5 rounded-md text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Built-in Commands */}
              <div className="space-y-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Built-In Commands ({BUILT_IN_SLASH_PROMPTS.length})
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {BUILT_IN_SLASH_PROMPTS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        if (onInsertPrompt) {
                          onInsertPrompt(item);
                          onClose();
                        }
                      }}
                      className="text-left px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#0e1628]/50 hover:border-[#C96A3D]/60 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-[#C96A3D]">
                          /{item.command}
                        </span>
                        <span className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                          {item.title}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {item.description}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
