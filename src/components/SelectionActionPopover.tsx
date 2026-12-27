/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { CornerDownRight, Lightbulb, Minimize2, PenLine } from "lucide-react";

export type SelectionQuickAction = "explain" | "shorten" | "rewrite" | "followup";

interface SelectionActionPopoverProps {
  containerRef: React.RefObject<HTMLElement | null>;
  onAction: (action: SelectionQuickAction, selectedText: string, messageId: string) => void;
}

interface FloatingSelectionState {
  text: string;
  messageId: string;
  top: number;
  left: number;
}

export function SelectionActionPopover({
  containerRef,
  onAction,
}: SelectionActionPopoverProps) {
  const [floating, setFloating] = useState<FloatingSelectionState | null>(null);

  useEffect(() => {
    const clearIfInvalid = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        setFloating(null);
      }
    };

    const evaluateSelection = () => {
      const root = containerRef.current;
      if (!root) return;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
        setFloating(null);
        return;
      }

      const rawText = sel.toString().replace(/\s+/g, " ").trim();
      if (rawText.length < 4) {
        setFloating(null);
        return;
      }

      const range = sel.getRangeAt(0);
      const anchorEl =
        range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
          ? (range.commonAncestorContainer as HTMLElement)
          : range.commonAncestorContainer.parentElement;

      if (!anchorEl || !root.contains(anchorEl)) {
        setFloating(null);
        return;
      }

      // Only trigger inside assistant message prose blocks
      const assistantBlock = anchorEl.closest("[data-imbris-assistant-msg-id]") as HTMLElement | null;
      if (!assistantBlock) {
        setFloating(null);
        return;
      }

      const messageId = assistantBlock.getAttribute("data-imbris-assistant-msg-id") || "";
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setFloating(null);
        return;
      }

      const popoverHalfWidth = 178;
      const minLeft = popoverHalfWidth + 12;
      const maxLeft = Math.max(minLeft, window.innerWidth - popoverHalfWidth - 12);
      const clampedLeft = Math.min(maxLeft, Math.max(minLeft, rect.left + rect.width / 2));
      const preferAbove = rect.top > 72;
      const top = preferAbove ? rect.top - 48 : Math.min(window.innerHeight - 56, rect.bottom + 10);

      setFloating({
        text: rawText.slice(0, 800),
        messageId,
        top,
        left: clampedLeft,
      });
    };

    const onMouseUp = () => {
      setTimeout(evaluateSelection, 10);
    };
    const onTouchEnd = () => {
      setTimeout(evaluateSelection, 40);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFloating(null);
        return;
      }
      if (e.shiftKey) {
        setTimeout(evaluateSelection, 10);
      }
    };
    const onScroll = () => setFloating(null);

    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("touchend", onTouchEnd);
    document.addEventListener("keyup", onKeyUp);
    document.addEventListener("selectionchange", clearIfInvalid);
    window.addEventListener("scroll", onScroll, true);

    return () => {
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("touchend", onTouchEnd);
      document.removeEventListener("keyup", onKeyUp);
      document.removeEventListener("selectionchange", clearIfInvalid);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [containerRef]);

  const trigger = (action: SelectionQuickAction) => {
    if (!floating) return;
    const { text, messageId } = floating;
    setFloating(null);
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // Ignore selection clearing errors
    }
    onAction(action, text, messageId);
  };

  return (
    <AnimatePresence>
      {floating && (
        <motion.div
          role="toolbar"
          aria-label="Actions for selected text"
          initial={{ opacity: 0, y: 4, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 3, scale: 0.96 }}
          transition={{ duration: 0.13, ease: [0.22, 1, 0.36, 1] }}
          style={{
            position: "fixed",
            top: floating.top,
            left: floating.left,
            transform: "translateX(-50%)",
          }}
          className="z-[120] inline-flex items-center gap-0.5 p-1 rounded-xl bg-slate-900/95 dark:bg-[#1a243d]/95 text-white border border-white/15 shadow-2xl backdrop-blur-md whitespace-nowrap"
          onMouseDown={(e) => e.preventDefault()}
        >
          <button
            type="button"
            onClick={() => trigger("explain")}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium hover:bg-white/12 transition-colors cursor-pointer"
          >
            <Lightbulb className="w-3.5 h-3.5 text-amber-400" />
            <span>Explain</span>
          </button>
          <button
            type="button"
            onClick={() => trigger("shorten")}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium hover:bg-white/12 transition-colors cursor-pointer"
          >
            <Minimize2 className="w-3.5 h-3.5 text-sky-400" />
            <span>Shorten</span>
          </button>
          <button
            type="button"
            onClick={() => trigger("rewrite")}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium hover:bg-white/12 transition-colors cursor-pointer"
          >
            <PenLine className="w-3.5 h-3.5 text-emerald-400" />
            <span>Rewrite</span>
          </button>
          <span className="w-px h-4 bg-white/15 mx-0.5" aria-hidden="true" />
          <button
            type="button"
            onClick={() => trigger("followup")}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-semibold text-[#f3a683] hover:bg-[#C96A3D]/25 transition-colors cursor-pointer"
          >
            <CornerDownRight className="w-3.5 h-3.5" />
            <span>Ask follow-up</span>
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
