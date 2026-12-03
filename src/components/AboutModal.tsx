/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from "react";
import { X, Sparkles, Shield, Compass, GraduationCap, MessageSquare } from "lucide-react";
import { Logo } from "./Logo";

interface AboutModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenFeedback?: () => void;
}

export function AboutModal({ isOpen, onClose, onOpenFeedback }: AboutModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-slate-900/50 dark:bg-black/75 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="about-imbris-title"
    >
      <div
        className="relative w-full max-w-md bg-white dark:bg-[#11192e] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-7 shadow-2xl space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close About Imbris"
          className="absolute top-4 right-4 p-1.5 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex flex-col items-start gap-3 pr-6">
          <Logo size={38} showText={true} animate={false} />
          <div className="space-y-1">
            <h3
              id="about-imbris-title"
              className="text-base font-bold text-[#14213D] dark:text-white"
            >
              About Imbris Intelligence
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              A focused AI workspace designed for everyday reasoning, deep research, structured study, and collaborative productivity.
            </p>
          </div>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border-y border-slate-100 dark:border-slate-800/80">
          <div className="py-3 flex items-start gap-3">
            <Sparkles className="w-4 h-4 text-[#C96A3D] shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-semibold text-[#14213D] dark:text-slate-100">
                Multi-Mode Intelligence
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                General Chat, Deep Research, Study Mode, Fact Checker, Writing Assistant, and Interactive Quizzes.
              </p>
            </div>
          </div>

          <div className="py-3 flex items-start gap-3">
            <GraduationCap className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-semibold text-[#14213D] dark:text-slate-100">
                Voice, Files & Sync
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Synchronized conversations, pinned threads, archive, recycle bin recovery, and attachment workflows.
              </p>
            </div>
          </div>

          <div className="py-3 flex items-start gap-3">
            <Shield className="w-4 h-4 text-indigo-500 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-semibold text-[#14213D] dark:text-slate-100">
                Account & Privacy Controls
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Manage personalization context, history recording, and account details anytime from Settings.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500">
            <Compass className="w-3.5 h-3.5" />
            <span>Imbris Intelligence</span>
          </div>

          <div className="flex items-center gap-2">
            {onOpenFeedback && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenFeedback();
                }}
                className="flex items-center gap-1.5 py-2 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Send Feedback</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="py-2 px-4 rounded-xl bg-[#14213D] dark:bg-white text-white dark:text-[#14213D] hover:bg-[#C96A3D] dark:hover:bg-[#C96A3D] dark:hover:text-white text-xs font-bold transition-colors cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
