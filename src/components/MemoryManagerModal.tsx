/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Brain,
  Check,
  Edit3,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { MemoryCategory, UserMemoryItem } from "../types";

interface MemoryManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  memories: UserMemoryItem[];
  onAddMemory: (content: string, category: MemoryCategory, source?: UserMemoryItem["source"]) => void;
  onUpdateMemory: (id: string, patch: Partial<UserMemoryItem>) => void;
  onDeleteMemory: (id: string) => void;
  legacyPersonalizationNotes?: string;
  onImportLegacyNotes?: () => void;
  autoMemoryEnabled?: boolean;
  onToggleAutoMemory?: (enabled: boolean) => void;
  onOrganizeNow?: () => Promise<void> | void;
  isOrganizing?: boolean;
}

const CATEGORY_OPTIONS: Array<{ id: MemoryCategory; label: string }> = [
  { id: "profile", label: "Profile" },
  { id: "stack", label: "Tech Stack" },
  { id: "preference", label: "Preference" },
  { id: "goals", label: "Goals" },
  { id: "rule", label: "Rule" },
];

const STARTER_MEMORIES: Array<{ content: string; category: MemoryCategory }> = [
  {
    content: "Prefer practical, concise answers with real TypeScript & React examples.",
    category: "stack",
  },
  {
    content: "Match my language naturally (Hinglish or English) without repetitive filler.",
    category: "preference",
  },
  {
    content: "Highlight edge cases, trade-offs, and next action steps cleanly.",
    category: "rule",
  },
];

export function MemoryManagerModal({
  isOpen,
  onClose,
  memories,
  onAddMemory,
  onUpdateMemory,
  onDeleteMemory,
  legacyPersonalizationNotes,
  onImportLegacyNotes,
  autoMemoryEnabled = true,
  onToggleAutoMemory,
  onOrganizeNow,
  isOrganizing = false,
}: MemoryManagerModalProps) {
  const [newContent, setNewContent] = useState("");
  const [newCategory, setNewCategory] = useState<MemoryCategory>("preference");
  const [filterCategory, setFilterCategory] = useState<"all" | MemoryCategory>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [editCategory, setEditCategory] = useState<MemoryCategory>("rule");
  const quickAddInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    const focusTimer = window.setTimeout(() => {
      quickAddInputRef.current?.focus();
    }, 60);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.clearTimeout(focusTimer);
    };
  }, [isOpen, onClose]);

  const activeCount = useMemo(
    () => memories.filter((m) => m.enabled).length,
    [memories]
  );

  const filteredMemories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return memories.filter((m) => {
      if (filterCategory !== "all" && m.category !== filterCategory) return false;
      if (q && !m.content.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [memories, filterCategory, searchQuery]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newContent.trim();
    if (!trimmed) return;
    onAddMemory(trimmed, newCategory, "manual");
    setNewContent("");
  };

  const startEdit = (item: UserMemoryItem) => {
    setEditingId(item.id);
    setEditDraft(item.content);
    setEditCategory(item.category);
  };

  const saveEdit = (id: string) => {
    const trimmed = editDraft.trim();
    if (!trimmed) return;
    onUpdateMemory(id, {
      content: trimmed,
      category: editCategory,
      updatedAt: new Date().toISOString(),
    });
    setEditingId(null);
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/55 backdrop-blur-xs"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            onClick={(e) => e.stopPropagation()}
            id="imbris-memory-modal"
            className="w-full max-w-2xl max-h-[86vh] flex flex-col bg-white dark:bg-[#262624] border border-slate-200 dark:border-[#3A3835] rounded-2xl shadow-2xl overflow-hidden text-left"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-[#3A3835] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg border border-slate-200 dark:border-[#4A4742]/80 bg-slate-50 dark:bg-[#1A1918] flex items-center justify-center shrink-0">
                  <Brain className="w-4 h-4 text-[#C96A3D]" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white leading-tight truncate">
                    Cross-Chat Memory
                  </h3>
                  <div className="text-[11px] text-slate-500 dark:text-[#A8A49B] tabular-nums mt-0.5">
                    {activeCount} active · {memories.length} total saved across all chats
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {onToggleAutoMemory && (
                  <label className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-[#A8A49B] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoMemoryEnabled}
                      onChange={(e) => onToggleAutoMemory(e.target.checked)}
                      className="accent-[#C96A3D] cursor-pointer"
                    />
                    Auto-organize
                  </label>
                )}
                {onOrganizeNow && (
                  <button
                    type="button"
                    onClick={() => onOrganizeNow()}
                    disabled={isOrganizing}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#3A3835] bg-slate-50 dark:bg-[#1A1918] hover:border-[#C96A3D] text-[11px] font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Sparkles className="w-3 h-3 text-[#C96A3D]" />
                    {isOrganizing ? "Organizing…" : "Organize Now"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close Cross-Chat Memory"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#302F2C] transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Quick Add Form */}
            <form
              onSubmit={handleAdd}
              className="px-5 py-3.5 border-b border-slate-200 dark:border-[#3A3835] bg-slate-50/60 dark:bg-[#1A1918]/60 space-y-2.5 shrink-0"
            >
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  ref={quickAddInputRef}
                  type="text"
                  value={newContent}
                  onChange={(e) => setNewContent(e.target.value)}
                  maxLength={320}
                  placeholder="e.g., I build full-stack TypeScript apps; keep answers direct with edge cases."
                  className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624] text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-[#C96A3D]"
                />
                <div className="flex items-center gap-2 shrink-0">
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
                    aria-label="Memory category"
                    className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624] text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:border-[#C96A3D] cursor-pointer"
                  >
                    {CATEGORY_OPTIONS.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    disabled={!newContent.trim()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#C96A3D] hover:bg-[#b55c31] disabled:opacity-40 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Save Memory</span>
                  </button>
                </div>
              </div>

              {/* Filter & Search Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-[#262624] border border-slate-200 dark:border-[#3A3835] overflow-x-auto no-scrollbar">
                  <button
                    type="button"
                    onClick={() => setFilterCategory("all")}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      filterCategory === "all"
                        ? "bg-white dark:bg-[#1a243d] text-[#C96A3D] font-semibold"
                        : "text-slate-600 dark:text-[#A8A49B] hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    All
                  </button>
                  {CATEGORY_OPTIONS.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setFilterCategory(cat.id)}
                      className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        filterCategory === cat.id
                          ? "bg-white dark:bg-[#1a243d] text-[#C96A3D] font-semibold"
                          : "text-slate-600 dark:text-[#A8A49B] hover:text-slate-900 dark:hover:text-white"
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-52">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter memories..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624] text-[11px] text-slate-800 dark:text-slate-200 placeholder-slate-400 focus:outline-none focus:border-[#C96A3D]"
                  />
                </div>
              </div>
            </form>

            {/* Body List */}
            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3 scrollbar-thin">
              {legacyPersonalizationNotes &&
                legacyPersonalizationNotes.trim().length > 0 &&
                onImportLegacyNotes && (
                  <div className="mb-3 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-[#3A3835] bg-slate-50/70 dark:bg-[#1A1918]/70 flex items-center justify-between gap-3">
                    <div className="text-[11px] text-slate-600 dark:text-slate-300 min-w-0 truncate">
                      Settings notes detected: <span className="font-medium">"{legacyPersonalizationNotes.trim()}"</span>
                    </div>
                    <button
                      type="button"
                      onClick={onImportLegacyNotes}
                      className="text-[11px] font-semibold text-[#C96A3D] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Import to Memory
                    </button>
                  </div>
                )}

              {memories.length === 0 ? (
                <div className="py-8 text-center space-y-4">
                  <div className="max-w-md mx-auto space-y-1">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      No saved memories yet
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-[#A8A49B] leading-relaxed">
                      Save your tech stack, tone preferences, or key facts once—Imbris applies active memories automatically in every chat, or click Remember on any answer.
                    </p>
                  </div>
                  <div className="flex flex-col gap-1.5 max-w-lg mx-auto text-left">
                    {STARTER_MEMORIES.map((tpl) => (
                      <button
                        key={tpl.content}
                        type="button"
                        onClick={() => onAddMemory(tpl.content, tpl.category, "manual")}
                        className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl border border-slate-200 dark:border-[#3A3835] hover:border-[#C96A3D]/50 text-[11px] text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                      >
                        <span className="truncate">{tpl.content}</span>
                        <span className="inline-flex items-center gap-1 text-[#C96A3D] font-semibold whitespace-nowrap shrink-0">
                          <Sparkles className="w-3 h-3" />
                          Add
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : filteredMemories.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 dark:text-[#A8A49B]">
                  No memories match your filter.
                </div>
              ) : (
                <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                  {filteredMemories.map((item) => {
                    const isEditing = editingId === item.id;
                    const catLabel =
                      CATEGORY_OPTIONS.find((c) => c.id === item.category)?.label || "Rule";

                    return (
                      <div key={item.id} className="py-3 flex items-start gap-3">
                        <input
                          type="checkbox"
                          checked={item.enabled}
                          onChange={(e) =>
                            onUpdateMemory(item.id, {
                              enabled: e.target.checked,
                              updatedAt: new Date().toISOString(),
                            })
                          }
                          aria-label={`Toggle memory ${item.content.slice(0, 24)}`}
                          className="mt-1 rounded border-slate-300 dark:border-[#4A4742] accent-[#C96A3D] cursor-pointer shrink-0"
                        />

                        <div className="flex-1 min-w-0">
                          {isEditing ? (
                            <div className="space-y-2">
                              <textarea
                                value={editDraft}
                                onChange={(e) => setEditDraft(e.target.value)}
                                rows={2}
                                maxLength={320}
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#1A1918] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#C96A3D]"
                              />
                              <div className="flex items-center justify-between gap-2">
                                <select
                                  value={editCategory}
                                  onChange={(e) =>
                                    setEditCategory(e.target.value as MemoryCategory)
                                  }
                                  className="px-2 py-1 rounded-lg border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#1A1918] text-[11px] text-slate-700 dark:text-slate-200"
                                >
                                  {CATEGORY_OPTIONS.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.label}
                                    </option>
                                  ))}
                                </select>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setEditingId(null)}
                                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#4A4742] text-[11px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => saveEdit(item.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#C96A3D] text-white text-[11px] font-semibold cursor-pointer"
                                  >
                                    <Check className="w-3 h-3" />
                                    Save
                                  </button>
                                </div>
                              </div>
                            </div>
                          ) : (
                            <>
                              <p
                                className={`text-xs leading-relaxed ${
                                  item.enabled
                                    ? "text-slate-800 dark:text-slate-100"
                                    : "text-slate-400 dark:text-slate-500 line-through"
                                }`}
                              >
                                {item.content}
                              </p>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-slate-500 dark:text-[#A8A49B] tabular-nums">
                                <span className="font-semibold text-[#C96A3D]/90">
                                  {catLabel}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>{item.enabled ? "Active" : "Paused"}</span>
                                {item.source === "chat" && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>Saved from chat</span>
                                  </>
                                )}
                                {item.source === "auto" && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>Auto-organized</span>
                                  </>
                                )}
                                {item.source === "merged" && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>Auto-merged</span>
                                  </>
                                )}
                                {item.status === "pending_review" && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onUpdateMemory(item.id, {
                                          status: "active",
                                          updatedAt: new Date().toISOString(),
                                        })
                                      }
                                      className="text-emerald-600 dark:text-emerald-400 font-medium hover:underline cursor-pointer"
                                    >
                                      Approve
                                    </button>
                                  </>
                                )}
                                {item.previousContent && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onUpdateMemory(item.id, {
                                          content: item.previousContent!,
                                          previousContent: undefined,
                                          source: "manual",
                                          status: "active",
                                          updatedAt: new Date().toISOString(),
                                        })
                                      }
                                      className="text-[#C96A3D] font-medium hover:underline cursor-pointer"
                                    >
                                      Undo merge
                                    </button>
                                  </>
                                )}
                              </div>
                            </>
                          )}
                        </div>

                        {!isEditing && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => startEdit(item)}
                              title="Edit memory"
                              aria-label="Edit memory"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-[#C96A3D] hover:bg-slate-100 dark:hover:bg-[#302F2C] transition-colors cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteMemory(item.id)}
                              title="Delete memory"
                              aria-label="Delete memory"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
