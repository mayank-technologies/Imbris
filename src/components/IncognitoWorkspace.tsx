/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowUp,
  FileText,
  Film,
  Ghost,
  Image as ImageIcon,
  Paperclip,
  Square,
  X,
} from "lucide-react";
import { Message, NexaEngineId, UserProfile } from "../types";
import { Logo } from "./Logo";
import { MessageList } from "./MessageList";
import {
  ChatResponsePayload,
  consumeChatResponse,
  fetchWithTransientRetry,
  formatChatErrorMarkdown,
  getAuthHeaders,
} from "../utils/safeFetch";
import { copyToClipboard } from "../utils/storage";
import {
  ALLOWED_VIDEO_EXTENSIONS,
  MAX_ATTACHMENT_SIZE_BYTES,
} from "../utils/storageService";

interface IncognitoAttachment {
  name: string;
  type: string;
  size: string;
  mimeType?: string;
  dataUrl?: string;
  previewUrl?: string;
  textPreview?: string;
  unreadableReason?: string;
}

interface IncognitoWorkspaceProps {
  user: UserProfile;
  onExit: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 Bytes";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

function buildEphemeralFeedMessages(msgs: Message[], maxTurns = 24): Message[] {
  const cleaned = msgs.filter(
    (m) =>
      m &&
      !(
        m.role === "assistant" &&
        (m.content?.startsWith("### 🔴 System Alert") ||
          m.content?.startsWith("### 🔴 Connection Error"))
      )
  );
  const sliced = cleaned.slice(-maxTurns);
  return sliced.map((msg, idx) => {
    if (!msg.attachment) return msg;
    if (!msg.attachment.unreadableReason && idx >= sliced.length - 2) {
      return msg;
    }
    const { dataUrl: _omitted, ...lightAttachment } = msg.attachment;
    return { ...msg, attachment: lightAttachment };
  });
}

export function IncognitoWorkspace({ user, onExit }: IncognitoWorkspaceProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState<IncognitoAttachment | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [showLearnMore, setShowLearnMore] = useState(false);
  const [toastText, setToastText] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const blobUrlsRef = useRef<Set<string>>(new Set());

  const revokeAllBlobs = useCallback(() => {
    blobUrlsRef.current.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore revoke errors during cleanup
      }
    });
    blobUrlsRef.current.clear();
  }, []);

  const showNotice = useCallback((msg: string) => {
    setToastText(msg);
    window.setTimeout(() => {
      setToastText((prev) => (prev === msg ? null : prev));
    }, 2400);
  }, []);

  const handleExit = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    revokeAllBlobs();
    setMessages([]);
    setInput("");
    setAttachment(null);
    setShowLearnMore(false);
    setIsLoading(false);
    setIsGenerating(false);
    onExit();
  }, [onExit, revokeAllBlobs]);

  // Ensure complete cleanup if component unmounts or user refreshes
  useEffect(() => {
    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
      revokeAllBlobs();
    };
  }, [revokeAllBlobs]);

  // Close Learn More dialog with Escape
  useEffect(() => {
    if (!showLearnMore) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowLearnMore(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showLearnMore]);

  // Auto-scroll to latest message in active incognito thread
  useEffect(() => {
    if (messages.length > 0) {
      scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length, isLoading]);

  // Auto-resize composer textarea cleanly
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [input, messages.length]);

  const clearDraftAttachment = useCallback(() => {
    setAttachment((prev) => {
      if (prev?.previewUrl && prev.previewUrl.startsWith("blob:")) {
        try {
          URL.revokeObjectURL(prev.previewUrl);
        } catch {
          // Ignore revoke error
        }
        blobUrlsRef.current.delete(prev.previewUrl);
      }
      return null;
    });
  }, []);

  const processLocalFile = useCallback(
    (file: File) => {
      const ext = file.name.split(".").pop()?.toLowerCase() || "";
      const isImage = ["jpg", "jpeg", "png", "webp", "gif"].includes(ext);
      const isVideo =
        ALLOWED_VIDEO_EXTENSIONS.includes(ext) ||
        (file.type || "").startsWith("video/");
      const isText = [
        "txt",
        "md",
        "markdown",
        "csv",
        "json",
        "xml",
        "html",
        "htm",
        "css",
        "js",
        "jsx",
        "ts",
        "tsx",
        "py",
        "java",
        "c",
        "cpp",
        "h",
        "go",
        "rs",
        "sql",
        "yaml",
        "yml",
        "toml",
        "log",
        "sh",
      ].includes(ext);

      if (isVideo) {
        if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
          setAttachment({
            name: file.name,
            type: "video",
            size: formatBytes(file.size),
            mimeType: file.type || "video/mp4",
            unreadableReason: `${file.name} (${formatBytes(file.size)}) exceeds the 50 MB video limit.`,
          });
          return;
        }
        const previewUrl = URL.createObjectURL(file);
        blobUrlsRef.current.add(previewUrl);
        setAttachment({
          name: file.name,
          type: "video",
          size: formatBytes(file.size),
          mimeType: file.type || `video/${ext === "mov" ? "quicktime" : ext || "mp4"}`,
          previewUrl,
        });
        return;
      }

      const maxInlineBytes = 10 * 1024 * 1024;
      if ((isImage || ext === "pdf") && file.size > maxInlineBytes) {
        setAttachment({
          name: file.name,
          type: isImage ? "image" : "pdf",
          size: formatBytes(file.size),
          unreadableReason: `${file.name} (${formatBytes(file.size)}) exceeds the 10 MB inline limit.`,
        });
        return;
      }

      if (isImage) {
        const previewUrl = URL.createObjectURL(file);
        blobUrlsRef.current.add(previewUrl);
        const reader = new FileReader();
        reader.onload = () => {
          setAttachment({
            name: file.name,
            type: "image",
            size: formatBytes(file.size),
            mimeType: file.type || `image/${ext === "jpg" ? "jpeg" : ext}`,
            dataUrl: typeof reader.result === "string" ? reader.result : undefined,
            previewUrl,
          });
        };
        reader.readAsDataURL(file);
        return;
      }

      if (ext === "pdf" || ext === "docx" || ext === "doc" || ext === "ppt" || ext === "pptx") {
        const reader = new FileReader();
        reader.onload = () => {
          setAttachment({
            name: file.name,
            type: ext === "pdf" ? "pdf" : ext.startsWith("doc") ? "docx" : "ppt",
            size: formatBytes(file.size),
            mimeType: file.type || undefined,
            dataUrl: typeof reader.result === "string" ? reader.result : undefined,
          });
        };
        reader.readAsDataURL(file);
        return;
      }

      if (isText || file.type?.startsWith("text/")) {
        const reader = new FileReader();
        reader.onload = () => {
          const text = typeof reader.result === "string" ? reader.result : "";
          setAttachment({
            name: file.name,
            type: "txt",
            size: formatBytes(file.size),
            mimeType: file.type || "text/plain",
            textPreview: text.slice(0, 60000),
          });
        };
        reader.readAsText(file);
        return;
      }

      setAttachment({
        name: file.name,
        type: ext || "file",
        size: formatBytes(file.size),
        unreadableReason: `Attached "${file.name}" for reference only. This file type cannot be parsed inline.`,
      });
    },
    []
  );

  const sendIncognitoMessage = useCallback(
    async (overridePrompt?: string, baseHistory?: Message[]) => {
      const prompt = (overridePrompt ?? input).trim();
      const activeAttachment = overridePrompt !== undefined ? null : attachment;
      if ((!prompt && !activeAttachment) || isLoading || isGenerating) return;

      const userNowMs = Date.now();
      const timestamp = new Date(userNowMs).toISOString();

      const userMsg: Message = {
        id: `inc-usr-${userNowMs}`,
        role: "user",
        content: prompt || (activeAttachment ? `Please review the attached file: ${activeAttachment.name}` : ""),
        timestamp,
        attachment: activeAttachment
          ? {
              name: activeAttachment.name,
              type: activeAttachment.type,
              size: activeAttachment.size,
              dataUrl: activeAttachment.dataUrl,
              textPreview: activeAttachment.textPreview,
              unreadableReason: activeAttachment.unreadableReason,
              // Keep preview URL purely local in memory (never uploaded to Supabase)
              signedUrl: activeAttachment.previewUrl,
            }
          : undefined,
      };

      const historyBefore = baseHistory ?? messages;
      const nextHistory = [...historyBefore, userMsg];
      setMessages(nextHistory);
      if (overridePrompt === undefined) {
        setInput("");
        // Do not revoke previewUrl yet because the message now references it;
        // revokeAllBlobs() cleans everything when exiting Incognito.
        setAttachment(null);
      }

      setIsLoading(true);
      if (abortRef.current) {
        abortRef.current.abort();
      }
      const controller = new AbortController();
      abortRef.current = controller;

      const assistantMsgId = `inc-ast-${Math.max(Date.now(), userNowMs + 1)}`;
      const assistantTimestamp = new Date().toISOString();
      let placeholderAdded = false;

      try {
        const headers = await getAuthHeaders({ "Content-Type": "application/json" });
        const payload = {
          messages: buildEphemeralFeedMessages(nextHistory),
          mode: "general",
          requestedProvider: "auto",
          stream: true,
          // Strictly bypass Memory, other chats, Spaces, and personalization
          memoryItems: [],
          otherSessions: [],
          personalizationContext: "",
          turboMode: true,
        };

        const response = await fetchWithTransientRetry("/api/chat", {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        let latestMeta: Partial<ChatResponsePayload> = {};

        const { data } = await consumeChatResponse(response, {
          onMeta: (meta) => {
            latestMeta = meta;
          },
          onDelta: (_delta, accumulated) => {
            if (!accumulated) return;
            if (!placeholderAdded) {
              placeholderAdded = true;
              setIsLoading(false);
              setIsGenerating(true);
              setMessages((prev) => [
                ...prev,
                {
                  id: assistantMsgId,
                  role: "assistant",
                  content: accumulated,
                  timestamp: assistantTimestamp,
                  engineId: (latestMeta.engineId as NexaEngineId) || "core",
                  providerUsed: latestMeta.providerUsed,
                  modelUsed: latestMeta.modelUsed,
                  fallbackUsed: latestMeta.fallbackUsed,
                },
              ]);
            } else {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId ? { ...m, content: accumulated } : m
                )
              );
            }
          },
        });

        const finalContent = (data?.content || "").trim();
        if (!finalContent) {
          throw new Error(data?.error || "No response received from Imbris.");
        }

        const finalMsg: Message = {
          id: assistantMsgId,
          role: "assistant",
          content: data.content || "",
          timestamp: assistantTimestamp,
          engineId: (data.engineId as NexaEngineId) || "core",
          providerUsed: data.providerUsed,
          modelUsed: data.modelUsed,
          fallbackUsed: data.fallbackUsed,
          durationMs: data.durationMs,
          grounded: data.grounded,
          sources: data.sources || undefined,
          followUpQuestions:
            Array.isArray(data.followUpQuestions) && data.followUpQuestions.length > 0
              ? data.followUpQuestions
              : undefined,
        };

        setMessages((prev) => {
          const exists = prev.some((m) => m.id === assistantMsgId);
          return exists
            ? prev.map((m) => (m.id === assistantMsgId ? finalMsg : m))
            : [...prev, finalMsg];
        });
      } catch (err: any) {
        if (err?.name === "AbortError") {
          return;
        }
        const errorMd = formatChatErrorMarkdown(err);
        setMessages((prev) => {
          const exists = prev.some((m) => m.id === assistantMsgId);
          const errMsg: Message = {
            id: assistantMsgId,
            role: "assistant",
            content: errorMd,
            timestamp: new Date().toISOString(),
            engineId: "core",
          };
          return exists
            ? prev.map((m) => (m.id === assistantMsgId ? errMsg : m))
            : [...prev, errMsg];
        });
      } finally {
        setIsLoading(false);
        setIsGenerating(false);
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
      }
    },
    [attachment, input, isGenerating, isLoading, messages]
  );

  const handleStop = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsLoading(false);
    setIsGenerating(false);
  }, []);

  const handleMessageAction = useCallback(
    (
      action:
        | "copy"
        | "share"
        | "bookmark"
        | "regenerate"
        | "translate"
        | "export"
        | "delete"
        | "remember"
        | "visualize"
        | "canvas_msg"
        | "tldr"
        | "simplify"
        | "deepdive",
      msgId: string
    ) => {
      const target = messages.find((m) => m.id === msgId);
      if (!target) return;

      if (action === "copy") {
        copyToClipboard(target.content);
        showNotice("Copied to clipboard");
      } else if (action === "delete") {
        setMessages((prev) => prev.filter((m) => m.id !== msgId));
      } else if (action === "share" || action === "bookmark" || action === "remember") {
        showNotice("Disabled in Incognito chat");
      } else if (action === "regenerate") {
        const idx = messages.findIndex((m) => m.id === msgId);
        if (idx > 0 && messages[idx - 1].role === "user") {
          const prevUser = messages[idx - 1];
          const earlier = messages.slice(0, idx - 1);
          void sendIncognitoMessage(prevUser.content, earlier);
        }
      } else if (action === "export") {
        const blob = new Blob([target.content], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `Imbris_Incognito_${msgId.slice(-5)}.txt`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      }
    },
    [messages, sendIncognitoMessage, showNotice]
  );

  const handleEditPrompt = useCallback(
    (msgId: string, newContent: string) => {
      const idx = messages.findIndex((m) => m.id === msgId);
      if (idx === -1) return;
      const earlier = messages.slice(0, idx);
      void sendIncognitoMessage(newContent, earlier);
    },
    [messages, sendIncognitoMessage]
  );

  const isBusy = isLoading || isGenerating;
  const canSend = (input.trim().length > 0 || Boolean(attachment)) && !isBusy;

  const composerElement = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (canSend) void sendIncognitoMessage();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        const file = e.dataTransfer.files?.[0];
        if (file) processLocalFile(file);
      }}
      className={`w-full rounded-2xl border transition-colors bg-white dark:bg-[#1f1f21] shadow-sm ${
        isDragging
          ? "border-[#C96A3D] bg-[#C96A3D]/5"
          : "border-slate-200 dark:border-white/[0.12] focus-within:border-[#C96A3D] dark:focus-within:border-[#C96A3D]/80"
      }`}
    >
      {/* In-session attachment preview */}
      {attachment && (
        <div className="px-4 pt-3 pb-1">
          <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-slate-50 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/[0.08]">
            <div className="flex items-center gap-2.5 min-w-0">
              {attachment.type === "image" && attachment.previewUrl ? (
                <img
                  src={attachment.previewUrl}
                  alt={attachment.name}
                  className="w-9 h-9 rounded-lg object-cover shrink-0 border border-slate-200 dark:border-white/10"
                />
              ) : attachment.type === "video" ? (
                <Film className="w-4 h-4 text-[#C96A3D] shrink-0" />
              ) : attachment.type === "image" ? (
                <ImageIcon className="w-4 h-4 text-[#C96A3D] shrink-0" />
              ) : (
                <FileText className="w-4 h-4 text-slate-500 dark:text-zinc-400 shrink-0" />
              )}
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-800 dark:text-zinc-100 truncate">
                  {attachment.name}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                  {attachment.unreadableReason
                    ? attachment.unreadableReason
                    : `${attachment.size} · In-session only`}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={clearDraftAttachment}
              aria-label="Remove attachment"
              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Textarea */}
      <div className="px-4 pt-3.5 pb-1">
        <textarea
          ref={textareaRef}
          id="incognito-message-input"
          rows={messages.length === 0 ? 2 : 1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (canSend) void sendIncognitoMessage();
            }
          }}
          placeholder="Message Imbris privately..."
          aria-label="Incognito message input"
          className="w-full resize-none bg-transparent text-[14.5px] leading-relaxed text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none max-h-[180px]"
        />
      </div>

      {/* Action row */}
      <div className="flex items-center justify-between gap-2 px-3 pb-2.5 pt-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            accept="image/*,video/mp4,video/webm,video/quicktime,.pdf,.doc,.docx,.ppt,.pptx,.txt,.md,.csv,.json,.py,.js,.ts,.tsx,.jsx,.html,.css,.sql,.yaml,.yml"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) processLocalFile(file);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Attach file (in-session only)"
            aria-label="Attach file in-session only"
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
          >
            <Paperclip className="w-4 h-4" />
          </button>
          <span className="hidden sm:inline text-[11px] text-slate-400 dark:text-zinc-500 truncate select-none">
            Not saved to history or memory
          </span>
        </div>

        {isBusy ? (
          <button
            type="button"
            onClick={handleStop}
            aria-label="Stop generating"
            title="Stop generating"
            className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-slate-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 transition-opacity cursor-pointer shrink-0"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!canSend}
            aria-label="Send incognito message"
            title="Send incognito message"
            className={`inline-flex items-center justify-center w-8 h-8 rounded-xl transition-all shrink-0 ${
              canSend
                ? "bg-[#C96A3D] text-white hover:brightness-110 cursor-pointer active:scale-95 shadow-xs"
                : "bg-slate-100 dark:bg-white/[0.07] text-slate-400 dark:text-zinc-500 cursor-not-allowed"
            }`}
          >
            <ArrowUp className="w-4 h-4" />
          </button>
        )}
      </div>
    </form>
  );

  return (
    <motion.div
      id="imbris-incognito-workspace"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      className="fixed inset-0 z-50 flex flex-col bg-white dark:bg-[#0b0b0c] text-slate-900 dark:text-zinc-100"
      style={{
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
      }}
    >
      {/* Top Bar matching screenshot */}
      <header className="h-14 px-4 sm:px-6 flex items-center justify-between gap-4 bg-white dark:bg-[#111113] border-b border-slate-200/80 dark:border-white/[0.08] shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <Ghost className="w-4 h-4 text-slate-900 dark:text-zinc-100 shrink-0" />
          <span className="text-[14px] font-semibold text-slate-900 dark:text-zinc-100 whitespace-nowrap truncate">
            Incognito chat
          </span>
        </div>
        <button
          type="button"
          id="incognito-exit-btn"
          onClick={handleExit}
          aria-label="Exit incognito chat"
          title="Exit incognito chat"
          className="inline-flex items-center justify-center w-9 h-9 rounded-xl text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-white/[0.08] hover:text-slate-950 dark:hover:text-white transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
        >
          <X className="w-5 h-5" />
        </button>
      </header>

      {/* Main Private Canvas */}
      <div className="flex-1 min-h-0 flex flex-col p-2 sm:p-3 overflow-hidden">
        <div className="flex-1 min-h-0 flex flex-col rounded-2xl bg-slate-50/70 dark:bg-[#141414] border border-slate-200/80 dark:border-white/[0.06] overflow-hidden relative">
          {messages.length === 0 ? (
            /* Empty State matching reference layout */
            <div className="flex-1 overflow-y-auto flex flex-col items-center justify-center px-4 sm:px-6 py-10">
              <div className="w-full max-w-[680px] flex flex-col items-center gap-7 my-auto">
                {/* Centered Emblem + Italic Serif Headline */}
                <div className="flex items-center justify-center gap-3.5 text-center">
                  <Logo size={44} showText={false} animate={false} />
                  <h1
                    className="text-slate-900 dark:text-[#f4f4f5] tracking-tight leading-none"
                    style={{
                      fontFamily: "'Times New Roman', Georgia, serif",
                      fontStyle: "italic",
                      fontSize: "clamp(2rem, 5vw, 3rem)",
                    }}
                  >
                    You&apos;re incognito
                  </h1>
                </div>

                {/* Live Message Box directly where the disabled card appeared */}
                {composerElement}

                {/* Privacy Caption below composer */}
                <div className="text-center max-w-md space-y-1">
                  <p className="text-[13px] leading-relaxed text-slate-600 dark:text-zinc-400">
                    Incognito chats stay out of your history, memory, and search, and
                    aren&apos;t used to train Imbris.
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowLearnMore(true)}
                    className="text-[13px] font-medium text-sky-600 dark:text-sky-400 underline underline-offset-4 hover:opacity-80 transition-opacity cursor-pointer"
                  >
                    Learn more
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* Active Ephemeral Thread */
            <>
              <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-6 scrollbar-thin">
                <div className="w-full max-w-4xl mx-auto">
                  <MessageList
                    messages={messages}
                    activeEngine="core"
                    userName={user?.fullName || "You"}
                    isLoading={isLoading}
                    isGenerating={isGenerating}
                    onAction={handleMessageAction}
                    onEditPrompt={handleEditPrompt}
                    onFollowUpClick={(q) => void sendIncognitoMessage(q)}
                  />
                  <div ref={scrollEndRef} />
                </div>
              </div>

              <div className="shrink-0 px-3 sm:px-6 pb-4 pt-2 border-t border-slate-200/70 dark:border-white/[0.06] bg-white/80 dark:bg-[#141414]/95 backdrop-blur-sm">
                <div className="w-full max-w-[780px] mx-auto space-y-2">
                  {composerElement}
                  <p className="text-center text-[11px] text-slate-500 dark:text-zinc-500">
                    Closing this window clears your incognito conversation permanently.
                  </p>
                </div>
              </div>
            </>
          )}

          {/* Lightweight Toast */}
          <AnimatePresence>
            {toastText && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 10 }}
                className="pointer-events-none absolute bottom-5 left-1/2 -translate-x-1/2 px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-medium shadow-lg"
              >
                {toastText}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Learn More Info Modal */}
      <AnimatePresence>
        {showLearnMore && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowLearnMore(false)}
              className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-[2px]"
            />
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="incognito-learn-more-title"
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.16 }}
              className="fixed z-[61] left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[min(92vw,420px)] rounded-2xl bg-white dark:bg-[#1a1a1d] border border-slate-200 dark:border-white/[0.1] p-6 shadow-2xl space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Ghost className="w-5 h-5 text-[#C96A3D] shrink-0" />
                  <h2
                    id="incognito-learn-more-title"
                    className="text-base font-semibold text-slate-900 dark:text-white"
                  >
                    How Incognito works
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowLearnMore(false)}
                  aria-label="Close"
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ul className="space-y-2.5 text-[13px] leading-relaxed text-slate-600 dark:text-zinc-300 list-disc pl-5">
                <li>
                  Your messages never appear in your sidebar history, chat search, or
                  synced cloud database.
                </li>
                <li>
                  Imbris does not read from or save anything to your Memory during an
                  Incognito conversation.
                </li>
                <li>
                  Uploaded files, images, and videos stay in-session only and are not
                  uploaded to cloud storage.
                </li>
                <li>
                  Closing the window or refreshing the page immediately clears this
                  conversation from memory.
                </li>
              </ul>
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setShowLearnMore(false)}
                  className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                >
                  Got it
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
