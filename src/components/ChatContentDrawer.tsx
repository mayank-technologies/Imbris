/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  X,
  FileText,
  Image as ImageIcon,
  Film,
  Download,
  FileCode2,
  FolderOpen,
  BookmarkPlus,
} from "lucide-react";
import { ChatSession } from "../types";
import { getSignedUrl } from "../utils/storageService";

export type ContentFilter = "all" | "images" | "videos" | "docs";

interface ChatContentItem {
  id: string;
  name: string;
  type: string;
  category: "images" | "videos" | "docs";
  badge: string;
  size: string;
  previewUrl?: string;
  storagePath?: string;
  textPreview?: string;
  timestamp?: string;
}

interface ChatContentDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  session: ChatSession | null;
  onSaveToSpace?: (item: { title: string; content: string; type: string }) => void;
}

function isSafeMediaUrl(url?: string): boolean {
  if (!url) return false;
  return (
    url.startsWith("https://") ||
    url.startsWith("http://") ||
    url.startsWith("blob:") ||
    url.startsWith("data:image/") ||
    url.startsWith("data:video/")
  );
}

function categorizeAttachment(
  type: string,
  name: string
): { category: "images" | "videos" | "docs"; badge: string } {
  const t = (type || "").toLowerCase();
  const ext = (name.split(".").pop() || "").toLowerCase();

  if (t === "image" || ["jpg", "jpeg", "png", "webp", "gif"].includes(ext)) {
    return { category: "images", badge: ext ? ext.toUpperCase() : "IMG" };
  }
  if (t === "video" || ["mp4", "webm", "mov"].includes(ext)) {
    return { category: "videos", badge: "VIDEO" };
  }
  if (t === "pdf" || ext === "pdf") {
    return { category: "docs", badge: "PDF" };
  }
  if (t === "docx" || ext === "docx" || ext === "doc") {
    return { category: "docs", badge: "DOC" };
  }
  if (t === "ppt" || ext === "ppt" || ext === "pptx") {
    return { category: "docs", badge: "PPT" };
  }
  return { category: "docs", badge: ext ? ext.toUpperCase().slice(0, 4) : "FILE" };
}

export function extractChatContentItems(session: ChatSession | null): ChatContentItem[] {
  if (!session?.messages?.length) return [];
  const items: ChatContentItem[] = [];

  for (const msg of session.messages) {
    const att = msg.attachment;
    if (!att) continue;
    const { category, badge } = categorizeAttachment(att.type, att.name || "");
    const rawUrl = att.dataUrl || att.signedUrl || (att as any).previewUrl;
    items.push({
      id: `${msg.id}-${att.name || items.length}`,
      name: att.name || "Untitled file",
      type: att.type || "file",
      category,
      badge,
      size: att.size || "",
      previewUrl: isSafeMediaUrl(rawUrl) ? rawUrl : undefined,
      storagePath: att.storagePath,
      textPreview: att.textPreview,
      timestamp: msg.timestamp,
    });
  }

  // Show newest shared items first
  return items.reverse();
}

export function ChatContentDrawer({
  isOpen,
  onClose,
  session,
  onSaveToSpace,
}: ChatContentDrawerProps) {
  const [filter, setFilter] = useState<ContentFilter>("all");
  const [selectedItem, setSelectedItem] = useState<ChatContentItem | null>(null);
  const [resolvedUrls, setResolvedUrls] = useState<Record<string, string>>({});

  const allItems = useMemo(() => extractChatContentItems(session), [session]);

  const counts = useMemo(
    () => ({
      all: allItems.length,
      images: allItems.filter((i) => i.category === "images").length,
      videos: allItems.filter((i) => i.category === "videos").length,
      docs: allItems.filter((i) => i.category === "docs").length,
    }),
    [allItems]
  );

  const filteredItems = useMemo(
    () => (filter === "all" ? allItems : allItems.filter((i) => i.category === filter)),
    [allItems, filter]
  );

  // Resolve private signed URLs for items that only have a storagePath
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const missing = allItems.filter(
      (item) => !item.previewUrl && item.storagePath && !resolvedUrls[item.id]
    );
    if (!missing.length) return;

    (async () => {
      const updates: Record<string, string> = {};
      for (const item of missing) {
        if (!item.storagePath) continue;
        const url = await getSignedUrl("chat-attachments", item.storagePath, 3600);
        if (url && isSafeMediaUrl(url)) {
          updates[item.id] = url;
        }
      }
      if (!cancelled && Object.keys(updates).length > 0) {
        setResolvedUrls((prev) => ({ ...prev, ...updates }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isOpen, allItems, resolvedUrls]);

  // Close lightbox or drawer on Escape
  useEffect(() => {
    if (!isOpen && !selectedItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (selectedItem) {
          setSelectedItem(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, selectedItem, onClose]);

  const getUrl = (item: ChatContentItem) => item.previewUrl || resolvedUrls[item.id];

  const handleDownload = (item: ChatContentItem) => {
    const url = getUrl(item);
    if (url) {
      const a = document.createElement("a");
      a.href = url;
      a.download = item.name;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }
    if (item.textPreview) {
      const blob = new Blob([item.textPreview], { type: "text/plain;charset=utf-8" });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = item.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(blobUrl);
    }
  };

  const tabs: Array<{ id: ContentFilter; label: string; count: number }> = [
    { id: "all", label: "All", count: counts.all },
    { id: "images", label: "Images", count: counts.images },
    { id: "videos", label: "Videos", count: counts.videos },
    { id: "docs", label: "Docs", count: counts.docs },
  ];

  return (
    <>
      <AnimatePresence>
        {isOpen && (
          <>
            {/* Mobile backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={onClose}
              className="fixed inset-0 z-40 bg-slate-900/35 dark:bg-black/50 backdrop-blur-[1px] lg:hidden"
              aria-hidden="true"
            />

            <motion.aside
              id="imbris-content-drawer"
              aria-label="Chat content and shared files"
              initial={{ x: "100%", opacity: 0.8 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: "100%", opacity: 0.8 }}
              transition={{ type: "spring", stiffness: 380, damping: 36 }}
              className="fixed lg:relative right-0 top-0 bottom-0 z-50 lg:z-20 w-[min(92vw,340px)] lg:w-[320px] xl:w-[348px] shrink-0 flex flex-col h-full bg-white dark:bg-[#262624] border-l border-slate-200 dark:border-white/[0.08] shadow-2xl lg:shadow-none"
            >
              {/* Header */}
              <div className="flex items-center justify-between gap-2 h-14 px-4 border-b border-slate-200/80 dark:border-white/[0.07] shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <h3 className="text-[14px] font-semibold text-slate-900 dark:text-white tracking-tight truncate">
                    Content
                  </h3>
                  <span className="text-[11.5px] font-medium text-slate-500 dark:text-[#A8A49B] tabular-nums">
                    {counts.all}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close content panel"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-[#A8A49B] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Filter Tabs */}
              <div className="px-3 py-2.5 border-b border-slate-200/70 dark:border-white/[0.06] shrink-0">
                <div
                  className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#1A1918] border border-slate-200/60 dark:border-white/[0.06]"
                  role="tablist"
                  aria-label="Filter shared chat content"
                >
                  {tabs.map((tab) => {
                    const active = filter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setFilter(tab.id)}
                        className={`min-h-[30px] px-1.5 rounded-lg text-[11.5px] font-medium transition-colors cursor-pointer whitespace-nowrap truncate ${
                          active
                            ? "bg-white dark:bg-[#1a243d] text-slate-900 dark:text-white shadow-xs"
                            : "text-slate-500 dark:text-[#A8A49B] hover:text-slate-800 dark:hover:text-slate-200"
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2-Column Thumbnail Grid */}
              <div className="flex-1 min-h-0 overflow-y-auto p-3 scrollbar-thin">
                {filteredItems.length === 0 ? (
                  <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center px-6">
                    <div className="w-11 h-11 rounded-2xl bg-slate-100 dark:bg-white/[0.05] flex items-center justify-center mb-3 text-slate-400">
                      <FolderOpen className="w-5 h-5" />
                    </div>
                    <p className="text-[13px] font-semibold text-slate-800 dark:text-slate-200">
                      {allItems.length === 0
                        ? "No files in this chat"
                        : `No ${filter} yet`}
                    </p>
                    <p className="mt-1 text-[11.5px] text-slate-500 dark:text-[#A8A49B] leading-relaxed">
                      Images, videos, PDFs, and documents shared in this conversation will appear here.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2.5">
                    {filteredItems.map((item) => {
                      const url = getUrl(item);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setSelectedItem(item)}
                          className="group relative aspect-[4/3] rounded-xl overflow-hidden border border-slate-200/90 dark:border-white/[0.09] bg-slate-50 dark:bg-[#1A1918] hover:border-[#C96A3D]/60 transition-all cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
                          title={item.name}
                        >
                          {item.category === "images" && url ? (
                            <img
                              src={url}
                              alt={item.name}
                              loading="lazy"
                              className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                            />
                          ) : item.category === "videos" && url ? (
                            <video
                              src={url}
                              muted
                              playsInline
                              preload="metadata"
                              className="w-full h-full object-cover bg-slate-950"
                            />
                          ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center p-2.5 text-center bg-white dark:bg-[#161f33]">
                              {item.category === "images" ? (
                                <ImageIcon className="w-6 h-6 text-[#C96A3D] mb-1.5 opacity-80" />
                              ) : item.category === "videos" ? (
                                <Film className="w-6 h-6 text-[#C96A3D] mb-1.5 opacity-80" />
                              ) : item.badge === "PDF" ? (
                                <FileText className="w-6 h-6 text-rose-500 mb-1.5" />
                              ) : (
                                <FileCode2 className="w-6 h-6 text-slate-400 mb-1.5" />
                              )}
                              <span className="text-[10.5px] font-medium text-slate-700 dark:text-slate-200 line-clamp-2 leading-tight break-all">
                                {item.name}
                              </span>
                            </div>
                          )}

                          {/* Bottom-left type badge matching reference screenshot */}
                          <span className="pointer-events-none absolute left-1.5 bottom-1.5 px-1.5 py-0.5 rounded bg-slate-950/75 text-white text-[9.5px] font-semibold tracking-wider uppercase backdrop-blur-xs">
                            {item.badge}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* Preview Lightbox Modal */}
      <AnimatePresence>
        {selectedItem && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => setSelectedItem(null)}
            role="dialog"
            aria-modal="true"
            aria-label={selectedItem.name}
            className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 6 }}
              transition={{ duration: 0.18 }}
              onClick={(e) => e.stopPropagation()}
              className="relative w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl bg-white dark:bg-[#262624] border border-slate-200 dark:border-white/[0.1] shadow-2xl overflow-hidden"
            >
              <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-white/[0.08] shrink-0">
                <div className="min-w-0">
                  <p className="text-[13.5px] font-semibold text-slate-900 dark:text-white truncate">
                    {selectedItem.name}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-[#A8A49B]">
                    {selectedItem.badge}
                    {selectedItem.size ? ` · ${selectedItem.size}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {onSaveToSpace && selectedItem.textPreview && (
                    <button
                      type="button"
                      onClick={() => {
                        onSaveToSpace({
                          title: selectedItem.name,
                          content: selectedItem.textPreview || "",
                          type: selectedItem.type || "doc",
                        });
                        setSelectedItem(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#C96A3D]/40 bg-[#C96A3D]/10 hover:bg-[#C96A3D]/20 text-xs font-medium text-[#C96A3D] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <BookmarkPlus className="w-3.5 h-3.5" />
                      <span>Save to Space</span>
                    </button>
                  )}
                  {(getUrl(selectedItem) || selectedItem.textPreview) && (
                    <button
                      type="button"
                      onClick={() => handleDownload(selectedItem)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/[0.12] hover:bg-slate-100 dark:hover:bg-white/[0.06] text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedItem(null)}
                    aria-label="Close preview"
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-[#A8A49B] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-auto p-4 flex items-center justify-center bg-slate-50 dark:bg-[#1A1918]">
                {selectedItem.category === "images" && getUrl(selectedItem) ? (
                  <img
                    src={getUrl(selectedItem)}
                    alt={selectedItem.name}
                    className="max-h-[68vh] w-auto max-w-full rounded-xl object-contain"
                  />
                ) : selectedItem.category === "videos" && getUrl(selectedItem) ? (
                  <video
                    src={getUrl(selectedItem)}
                    controls
                    playsInline
                    className="max-h-[68vh] w-auto max-w-full rounded-xl bg-black"
                  />
                ) : selectedItem.textPreview ? (
                  <pre className="w-full max-h-[65vh] overflow-auto rounded-xl bg-white dark:bg-[#18181B] border border-slate-200 dark:border-white/[0.08] p-4 text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words">
                    {selectedItem.textPreview}
                  </pre>
                ) : (
                  <div className="py-10 text-center">
                    <FileText className="w-10 h-10 text-slate-400 mx-auto mb-3" />
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                      {selectedItem.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-[#A8A49B] mt-1">
                      Use Download to open this file locally.
                    </p>
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
