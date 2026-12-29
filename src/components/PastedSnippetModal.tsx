/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from "react";
import { Check, Copy, FileText, X } from "lucide-react";
import type { PastedSnippet } from "../types";
import { copyToClipboard } from "../utils/storage";

interface PastedSnippetModalProps {
  snippet: PastedSnippet | null;
  editable?: boolean;
  onSave?: (id: string, nextContent: string) => void;
  onClose: () => void;
}

export function PastedSnippetModal({
  snippet,
  editable = false,
  onSave,
  onClose,
}: PastedSnippetModalProps) {
  const [draft, setDraft] = useState(snippet?.content || "");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setDraft(snippet?.content || "");
  }, [snippet?.id, snippet?.content]);

  useEffect(() => {
    if (!snippet) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [snippet, onClose]);

  if (!snippet) return null;

  const currentLines = draft.split("\n").length;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="pasted-snippet-modal-title"
    >
      <div
        className="w-full max-w-2xl max-h-[82vh] flex flex-col rounded-2xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#262624] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200/80 dark:border-white/[0.08] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileText className="w-4 h-4 text-[#C96A3D] shrink-0" />
            <div className="min-w-0">
              <h3
                id="pasted-snippet-modal-title"
                className="text-sm font-semibold text-slate-900 dark:text-white truncate"
              >
                {snippet.title}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-[#A8A49B] tabular-nums">
                PASTED · {currentLines} lines · {draft.length} chars
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                copyToClipboard(draft);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1400);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#4A4742] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#C96A3D]/60 hover:text-[#C96A3D] transition-colors cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                  <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close pasted content viewer"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-hidden bg-slate-50 dark:bg-[#1A1918] p-3">
          {editable ? (
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              spellCheck={false}
              className="w-full h-full min-h-[260px] max-h-[56vh] resize-none rounded-xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#1A1918] p-3.5 font-mono text-xs leading-relaxed text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#C96A3D] overflow-auto"
              aria-label="Edit pasted snippet"
            />
          ) : (
            <pre className="w-full h-full min-h-[200px] max-h-[56vh] overflow-auto rounded-xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#1A1918] p-3.5 font-mono text-xs leading-relaxed text-slate-800 dark:text-slate-100 whitespace-pre-wrap break-words select-text">
              {snippet.content}
            </pre>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-slate-200/80 dark:border-white/[0.08] shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#4A4742] text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
          >
            Close
          </button>
          {editable && onSave && (
            <button
              type="button"
              onClick={() => {
                onSave(snippet.id, draft);
                onClose();
              }}
              className="px-4 py-1.5 rounded-lg bg-[#C96A3D] hover:brightness-110 text-white text-xs font-semibold cursor-pointer"
            >
              Save changes
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
