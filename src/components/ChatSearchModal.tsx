/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MessageSquare, Search, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { ChatSession } from "../types";

interface ChatSearchModalProps {
  isOpen: boolean;
  sessions: ChatSession[];
  activeSessionId: string;
  seedQuery?: { query: string; nonce: number } | null;
  onClose: () => void;
  onSelectSession: (id: string) => void;
  onRecordSearchQuery?: (query: string) => void;
}

interface SearchResultItem {
  session: ChatSession;
  matchesTitle: boolean;
  snippet: string | null;
}

function formatRelativeAge(dateStr: string): string {
  const ts = Date.parse(dateStr);
  if (Number.isNaN(ts)) return "";
  const diffMs = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "Now";
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  const weeks = Math.floor(days / 7);
  if (days < 30) return `${weeks}w`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo`;
  const years = Math.floor(days / 365);
  return `${years}y`;
}

function extractMessageSnippet(content: string, normalizedQuery: string): string {
  const cleaned = content.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  const idx = cleaned.toLowerCase().indexOf(normalizedQuery);
  if (idx === -1) return cleaned.slice(0, 90);
  const start = Math.max(0, idx - 28);
  const end = Math.min(cleaned.length, idx + normalizedQuery.length + 56);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < cleaned.length ? "…" : "";
  return `${prefix}${cleaned.slice(start, end)}${suffix}`;
}

function renderHighlightedText(text: string, query: string): React.ReactNode {
  const trimmed = query.trim();
  if (!trimmed) return text;
  const lowerText = text.toLowerCase();
  const lowerQuery = trimmed.toLowerCase();
  const matchIdx = lowerText.indexOf(lowerQuery);
  if (matchIdx === -1) return text;

  const before = text.slice(0, matchIdx);
  const matched = text.slice(matchIdx, matchIdx + trimmed.length);
  const after = text.slice(matchIdx + trimmed.length);

  return (
    <>
      {before}
      <span className="font-semibold text-slate-900 dark:text-white underline decoration-[#C96A3D]/70 underline-offset-2">
        {matched}
      </span>
      {after}
    </>
  );
}

export function ChatSearchModal({
  isOpen,
  sessions,
  activeSessionId,
  seedQuery,
  onClose,
  onSelectSession,
  onRecordSearchQuery,
}: ChatSearchModalProps) {
  const [query, setQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lastSeedNonceRef = useRef<number | null>(null);

  useEffect(() => {
    if (
      isOpen &&
      seedQuery &&
      seedQuery.nonce !== lastSeedNonceRef.current
    ) {
      lastSeedNonceRef.current = seedQuery.nonce;
      setQuery(seedQuery.query);
    }
  }, [seedQuery, isOpen]);

  useEffect(() => {
    if (!isOpen) {
      setQuery("");
      setHighlightedIndex(0);
      return;
    }

    const focusTimer = setTimeout(() => {
      inputRef.current?.focus();
    }, 30);

    return () => clearTimeout(focusTimer);
  }, [isOpen]);

  const results = useMemo<SearchResultItem[]>(() => {
    const activeChats = sessions
      .filter((s) => !(s as ChatSession & { isArchived?: boolean }).isArchived)
      .sort((a, b) => {
        const bTime = Date.parse(b.updatedAt) || 0;
        const aTime = Date.parse(a.updatedAt) || 0;
        return bTime - aTime;
      });

    const trimmed = query.trim().toLowerCase();
    if (!trimmed) {
      return activeChats.map((session) => ({
        session,
        matchesTitle: false,
        snippet: null,
      }));
    }

    const titleMatches: SearchResultItem[] = [];
    const contentOnlyMatches: SearchResultItem[] = [];

    for (const session of activeChats) {
      const matchesTitle = session.title.toLowerCase().includes(trimmed);
      const matchedMessage = session.messages.find((m) =>
        m.content.toLowerCase().includes(trimmed)
      );

      if (matchesTitle) {
        titleMatches.push({
          session,
          matchesTitle: true,
          snippet: matchedMessage ? extractMessageSnippet(matchedMessage.content, trimmed) : null,
        });
      } else if (matchedMessage) {
        contentOnlyMatches.push({
          session,
          matchesTitle: false,
          snippet: extractMessageSnippet(matchedMessage.content, trimmed),
        });
      }
    }

    return [...titleMatches, ...contentOnlyMatches];
  }, [sessions, query]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [query, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const activeRow = rowRefs.current[highlightedIndex];
    if (activeRow) {
      activeRow.scrollIntoView({ block: "nearest" });
    }
  }, [highlightedIndex, isOpen]);

  useEffect(() => {
    if (!isOpen) return;

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [isOpen, onClose]);

  const handleSelectResult = (session: ChatSession) => {
    const trimmed = query.trim();
    if (trimmed) {
      onRecordSearchQuery?.(trimmed);
    }
    onSelectSession(session.id);
    onClose();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (results.length > 0) {
        setHighlightedIndex((prev) => (prev + 1) % results.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (results.length > 0) {
        setHighlightedIndex((prev) => (prev - 1 + results.length) % results.length);
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = results[highlightedIndex];
      if (target) {
        handleSelectResult(target.session);
      }
    }
  };

  if (typeof document === "undefined") return null;

  const hasQuery = query.trim().length > 0;

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-[140] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Search chats"
        >
          {/* Dimmed Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15, ease: "easeOut" }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-900/45 dark:bg-black/70 backdrop-blur-xs"
          />

          {/* Centered Search Box */}
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.97 }}
            transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="relative z-10 w-full max-w-[640px] max-h-[min(74vh,560px)] flex flex-col rounded-3xl bg-white dark:bg-[#171c26] border border-slate-200/90 dark:border-slate-800/90 shadow-2xl overflow-hidden"
          >
            {/* Top Search Input Bar */}
            <div className="flex items-center gap-3 h-14 px-5 border-b border-slate-200/80 dark:border-slate-800/80 shrink-0">
              <Search className="w-4 h-4 text-slate-400 dark:text-slate-400 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder="Search chats"
                aria-label="Search chats"
                className="flex-1 min-w-0 bg-transparent text-[15px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none"
              />
              {hasQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    inputRef.current?.focus();
                  }}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close search"
                title="Close (Esc)"
                className="w-10 h-10 -mr-2 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Recents / Results List */}
            <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3">
              {results.length > 0 ? (
                <div>
                  <div className="px-3 pb-2 pt-0.5 flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {hasQuery ? `Results (${results.length})` : "Recents"}
                    </span>
                  </div>

                  <div className="space-y-0.5" role="listbox" aria-label="Chat results">
                    {results.map((item, idx) => {
                      const isHighlighted = idx === highlightedIndex;
                      const isActive = item.session.id === activeSessionId;
                      const relativeAge = formatRelativeAge(item.session.updatedAt);

                      return (
                        <button
                          key={item.session.id}
                          ref={(el) => {
                            rowRefs.current[idx] = el;
                          }}
                          type="button"
                          role="option"
                          aria-selected={isHighlighted}
                          onMouseEnter={() => setHighlightedIndex(idx)}
                          onClick={() => handleSelectResult(item.session)}
                          className={`w-full min-h-[44px] px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
                            isHighlighted
                              ? "bg-slate-100 dark:bg-white/[0.08]"
                              : "hover:bg-slate-100/80 dark:hover:bg-white/[0.05]"
                          }`}
                        >
                          <div className="flex items-start gap-3 min-w-0 flex-1">
                            <MessageSquare
                              className={`w-4 h-4 mt-0.5 shrink-0 ${
                                isActive
                                  ? "text-[#C96A3D]"
                                  : "text-slate-400 dark:text-slate-400"
                              }`}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-medium text-slate-800 dark:text-slate-100 truncate">
                                {hasQuery
                                  ? renderHighlightedText(item.session.title, query)
                                  : item.session.title}
                              </div>
                              {hasQuery && item.snippet && (
                                <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                  {renderHighlightedText(item.snippet, query)}
                                </div>
                              )}
                            </div>
                          </div>

                          {relativeAge && (
                            <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums whitespace-nowrap shrink-0">
                              {relativeAge}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="py-14 px-4 text-center flex flex-col items-center justify-center gap-2">
                  <Search className="w-5 h-5 text-slate-300 dark:text-slate-600" />
                  <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                    {hasQuery
                      ? `No chats matching "${query.trim()}"`
                      : "No recent chats yet"}
                  </p>
                  {hasQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuery("");
                        inputRef.current?.focus();
                      }}
                      className="mt-1 px-3 py-1.5 text-xs font-medium text-[#C96A3D] hover:bg-slate-100 dark:hover:bg-white/[0.06] rounded-lg transition-colors cursor-pointer"
                    >
                      Clear search
                    </button>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
