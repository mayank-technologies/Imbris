/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { BookmarkPlus, FolderKanban, Pin, Plus, X } from "lucide-react";
import { ProjectSpace } from "../types";

export interface SaveToSpaceRequest {
  title: string;
  content: string;
  type?: string;
}

interface SaveToSpaceModalProps {
  request: SaveToSpaceRequest | null;
  spaces: ProjectSpace[];
  activeSpaceId?: string;
  onClose: () => void;
  onConfirm: (spaceId: string, title: string, content: string, type: string, pinned: boolean) => void;
  onCreateNewSpace?: () => void;
}

export function SaveToSpaceModal({
  request,
  spaces,
  activeSpaceId,
  onClose,
  onConfirm,
  onCreateNewSpace,
}: SaveToSpaceModalProps) {
  const [selectedSpaceId, setSelectedSpaceId] = useState("");
  const [title, setTitle] = useState("");
  const [pinned, setPinned] = useState(true);

  useEffect(() => {
    if (!request) return;
    setTitle(request.title.slice(0, 100));
    setPinned(true);
    if (activeSpaceId && spaces.some((s) => s.id === activeSpaceId)) {
      setSelectedSpaceId(activeSpaceId);
    } else if (spaces.length > 0) {
      setSelectedSpaceId(spaces[0].id);
    } else {
      setSelectedSpaceId("");
    }
  }, [request, spaces, activeSpaceId]);

  useEffect(() => {
    if (!request) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [request, onClose]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!request || !selectedSpaceId || !title.trim()) return;
    onConfirm(selectedSpaceId, title.trim(), request.content, request.type || "note", pinned);
    onClose();
  };

  return (
    <AnimatePresence>
      {request && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          onClick={onClose}
          className="fixed inset-0 z-[160] flex items-center justify-center p-4 bg-slate-900/60 dark:bg-black/80 backdrop-blur-sm"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Save to Project Space"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#11192e] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <BookmarkPlus className="w-4 h-4 text-[#C96A3D] shrink-0" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                  Save to Project Space
                </h3>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="p-1 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {spaces.length === 0 ? (
              <div className="p-6 text-center space-y-3">
                <FolderKanban className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Create a Project Space first to keep pinned reference docs and instructions.
                </p>
                {onCreateNewSpace && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onCreateNewSpace();
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#C96A3D] hover:bg-[#b55b31] text-white text-xs font-semibold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Create Space</span>
                  </button>
                )}
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="p-4 space-y-3.5">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    Document Title
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    maxLength={100}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-[#0e1628] text-slate-900 dark:text-white outline-none focus:border-[#C96A3D]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    Target Space
                  </label>
                  <select
                    value={selectedSpaceId}
                    onChange={(e) => setSelectedSpaceId(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-[#0e1628] text-slate-900 dark:text-white outline-none focus:border-[#C96A3D]"
                  >
                    {spaces.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({(s.knowledgeDocs || []).length} docs)
                      </option>
                    ))}
                  </select>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={pinned}
                    onChange={(e) => setPinned(e.target.checked)}
                    className="rounded border-slate-300 text-[#C96A3D] focus:ring-[#C96A3D]"
                  />
                  <Pin className="w-3.5 h-3.5 text-[#C96A3D]" />
                  <span>Pin doc (always prioritized in Space context)</span>
                </label>

                <div className="rounded-xl bg-slate-50 dark:bg-[#0e1628] border border-slate-200 dark:border-slate-800 p-2.5 text-[11px] text-slate-500 dark:text-slate-400 max-h-24 overflow-y-auto whitespace-pre-wrap break-words">
                  {request.content.slice(0, 320)}
                  {request.content.length > 320 ? "…" : ""}
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-3.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-3.5 py-1.5 rounded-xl bg-[#C96A3D] hover:bg-[#b55b31] text-white text-xs font-semibold cursor-pointer"
                  >
                    Save to Space
                  </button>
                </div>
              </form>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
