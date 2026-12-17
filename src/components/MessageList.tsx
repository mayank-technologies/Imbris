/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { motion, AnimatePresence } from "motion/react";
import {
  Copy,
  Check,
  Share2,
  Bookmark,
  RefreshCw,
  Edit2,
  Globe2,
  AlertCircle,
  Clock,
  Sparkles,
  Link,
  Bot,
  User,
  Smile,
  MoreVertical,
  ThumbsUp,
  ThumbsDown,
  Volume2,
  VolumeX,
  Trash2,
  Maximize2,
  Minimize2,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  BookOpen,
  Play,
  PanelRightOpen,
  Code2,
  CornerDownRight,
  Plus,
  X,
  Brain,
  ListCollapse,
  Shapes,
  Wand2,
} from "lucide-react";
import {
  Message,
  GroundingSource,
  NexaEngineId,
  MessageVideoGeneration,
  MessageImageGeneration,
  LibraryImageItem,
} from "../types";
import { EngineBadge } from "./EngineBadge";
import { Logo } from "./Logo";
import { FactCheckWidget } from "./FactCheckWidget";
import { DeepResearchReport } from "./DeepResearchReport";
import { QuizGeneratorCenter } from "./QuizGeneratorCenter";
import { VideoGenerationCard } from "./VideoGenerationCard";
import { ImageGenerationCard } from "./ImageGenerationCard";
import { copyToClipboard } from "../utils/storage";
import { extractTldrAndBody } from "../utils/tldrParser";
import {
  buildArtifactId,
  extractArtifactTitle,
  getCanvasLanguageLabel,
  normalizeCanvasLanguage,
  parseMarkdownCodeBlocks,
} from "../utils/canvasArtifacts";

function formatDisplayTime(raw?: string): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (/^\d{1,2}:\d{2}(\s?[AP]M)?$/i.test(trimmed)) {
    return trimmed;
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  return trimmed;
}

interface MessageListProps {
  messages: Message[];
  activeEngine: string;
  onAction: (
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
  ) => void;
  onEditPrompt: (msgId: string, newContent: string) => void;
  onReact?: (msgId: string, reaction: string | null) => void;
  isLoading?: boolean;
  isGenerating?: boolean;
  onCompleteQuiz?: (score: number, total: number) => void;
  userName?: string;
  isFocusMode?: boolean;
  onToggleFocusMode?: () => void;
  activeCanvasArtifactId?: string | null;
  isCanvasOpen?: boolean;
  onOpenCanvas?: (payload: {
    messageId: string;
    blockIndex: number;
    code: string;
    lang: string;
  }) => void;
  onFollowUpClick?: (question: string) => void;
  onUpdateVideoState?: (msgId: string, patch: Partial<MessageVideoGeneration>) => void;
  onUpdateImageState?: (msgId: string, patch: Partial<MessageImageGeneration>) => void;
  libraryImages?: LibraryImageItem[];
  rememberedMsgIds?: Record<string, boolean>;
}

export function MessageList({
  messages,
  activeEngine,
  onAction,
  onEditPrompt,
  onReact,
  isLoading,
  isGenerating,
  onCompleteQuiz,
  userName,
  isFocusMode,
  onToggleFocusMode,
  activeCanvasArtifactId,
  isCanvasOpen,
  onOpenCanvas,
  onFollowUpClick,
  onUpdateVideoState,
  onUpdateImageState,
  libraryImages,
  rememberedMsgIds,
}: MessageListProps) {
  const [copyingId, setCopyingId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editPromptValue, setEditPromptValue] = useState("");
  const [showTranslatorId, setShowTranslatorId] = useState<string | null>(null);
  const [showReactionPickerId, setShowReactionPickerId] = useState<string | null>(null);
  const [showThumbsDownReasonsId, setShowThumbsDownReasonsId] = useState<string | null>(null);
  const [showMoreActionsId, setShowMoreActionsId] = useState<string | null>(null);
  const [feedbackToastId, setFeedbackToastId] = useState<string | null>(null);
  const [activeSpeechId, setActiveSpeechId] = useState<string | null>(null);
  const [expandedSources, setExpandedSources] = useState<Record<string, boolean>>({});
  const [collapsedTldrMap, setCollapsedTldrMap] = useState<Record<string, boolean>>({});
  const [activeCitation, setActiveCitation] = useState<{
    messageId: string;
    sourceIndex: number;
  } | null>(null);
  const [highlightedSourceKey, setHighlightedSourceKey] = useState<string | null>(null);
  const [confirmDeleteMsgId, setConfirmDeleteMsgId] = useState<string | null>(null);

  useEffect(() => {
    if (!confirmDeleteMsgId) return;
    const timer = window.setTimeout(() => setConfirmDeleteMsgId(null), 3000);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteMsgId]);

  useEffect(() => {
    if (!showMoreActionsId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowMoreActionsId(null);
        setConfirmDeleteMsgId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showMoreActionsId]);

  useEffect(() => {
    if (!activeCitation) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActiveCitation(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeCitation]);

  useEffect(() => {
    if (!highlightedSourceKey) return;
    const timer = setTimeout(() => setHighlightedSourceKey(null), 1800);
    return () => clearTimeout(timer);
  }, [highlightedSourceKey]);

  const handleJumpToSourceCard = (messageId: string, sourceIndex: number) => {
    setExpandedSources((prev) => ({ ...prev, [messageId]: true }));
    setActiveCitation(null);
    const cardKey = `${messageId}-${sourceIndex}`;
    setHighlightedSourceKey(cardKey);
    setTimeout(() => {
      const el = document.getElementById(`source-card-${cardKey}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }, 60);
  };

  // Auto-clear feedback toast after 3 seconds
  useEffect(() => {
    if (feedbackToastId) {
      const timer = setTimeout(() => {
        setFeedbackToastId(null);
      }, 3000);
      return () => clearTimeout(timer);
    }
  }, [feedbackToastId]);

  // Cancel active speech when MessageList unmounts (do not interrupt mid-stream message deltas)
  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const handleToggleSpeech = (msgId: string, content: string) => {
    if (typeof window === "undefined" || !window.speechSynthesis) {
      console.warn("Speech synthesis (TTS) is not supported or accessible on this browser.");
      return;
    }

    if (activeSpeechId === msgId) {
      window.speechSynthesis.cancel();
      setActiveSpeechId(null);
      return;
    }

    // Cancel currently speaking/queued utterances
    window.speechSynthesis.cancel();

    // Clean text of markdown characters, blocks etc for flawless natural reading
    const cleanSpeechText = content
      .replace(/\[\/?TLDR\]/gi, "")
      .replace(/\*\*|__/g, "") // Bold
      .replace(/\*|_/g, "") // Italic
      .replace(/`{3}[\s\S]*?`{3}/g, "[Code snippet omitted]") // Multi-line code
      .replace(/`[^`]+`/g, "") // Single-line code
      .replace(/#+\s+/g, "") // Headers
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1") // Links
      .replace(/>\s+/g, "") // Blockquotes
      .replace(/[-*+]\s+/g, "") // List points
      .replace(/\s+/g, " ") // Extra whitespace
      .trim();

    if (!cleanSpeechText) return;

    const utterance = new SpeechSynthesisUtterance(cleanSpeechText);
    const voices = window.speechSynthesis.getVoices();
    const optimalVoice = voices.find(
      (v) =>
        (v.lang.startsWith("en-") && v.name.toLowerCase().includes("natural")) ||
        (v.lang.startsWith("en-") && v.name.toLowerCase().includes("google")) ||
        v.lang.startsWith("en-")
    ) || voices[0];

    if (optimalVoice) {
      utterance.voice = optimalVoice;
    }

    utterance.onend = () => {
      setActiveSpeechId(null);
    };

    utterance.onerror = () => {
      setActiveSpeechId(null);
    };

    setActiveSpeechId(msgId);
    window.speechSynthesis.speak(utterance);
  };

  const handleCopy = (id: string, text: string) => {
    copyToClipboard(text);
    setCopyingId(id);
    onAction("copy", id);
    setTimeout(() => setCopyingId(null), 1500);
  };

  const handleStartEdit = (msg: Message) => {
    setEditingMsgId(msg.id);
    setEditPromptValue(msg.content);
  };

  const handleSaveEdit = (id: string) => {
    if (editPromptValue.trim()) {
      onEditPrompt(id, editPromptValue);
    }
    setEditingMsgId(null);
  };

  const translationShortlist = [
    "English",
    "Hindi (हिन्दी)",
    "Hinglish",
    "Urdu (اردو)",
    "Tamil (தமிழ்)",
    "Telugu (తెలుగు)",
    "Gujarati (ગુજરાતી)",
  ];

  return (
    <div className="flex flex-col gap-6 w-full max-w-4xl mx-auto py-4 select-text" id="nexa-message-list">
      <AnimatePresence initial={false}>
        {messages.map((msg, idx) => {
          const isModel = msg.role === "assistant";
          const hasVisibleModelPayload =
            Boolean(msg.content?.trim()) ||
            Boolean(msg.quiz) ||
            Boolean(msg.factCheck) ||
            Boolean(msg.researchReport) ||
            Boolean(msg.videoGeneration) ||
            Boolean(msg.imageGeneration) ||
            Boolean(msg.attachment) ||
            Boolean(msg.sources && msg.sources.length > 0);
          if (isModel && !hasVisibleModelPayload) {
            return null;
          }
          const isEditing = editingMsgId === msg.id;
          const parsedTldr = isModel
            ? extractTldrAndBody(msg.content || "")
            : { tldrItems: [], body: msg.content || "", isStreamingTldr: false };

          return (
            <motion.div
              key={msg.id}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{
                type: "spring",
                stiffness: 260,
                damping: 24,
                mass: 0.8
              }}
              className={
                isModel
                  ? "flex flex-col gap-2 py-5 border-b border-slate-100/50 dark:border-slate-800/30 transition-all duration-300 relative w-full last:border-b-0 self-start text-left"
                  : "flex flex-col gap-2 py-3 transition-all duration-300 relative w-full max-w-[92%] md:max-w-[82%] self-end text-left my-1"
              }
              id={`m-card-${msg.id}`}
            >
            {/* Header: Role Title + Engine badges */}
            <div className="flex justify-between items-center select-none mb-1">
              <div className="flex items-center gap-2.5">
                {isModel ? (
                  <div className="w-8 h-8 flex items-center justify-center shrink-0 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-150 dark:border-slate-800/80 shadow-3xs">
                    <Logo size={24} showText={false} animate={false} />
                  </div>
                ) : (
                  <div
                    className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border border-[#14213D] shadow-2xs bg-[#14213D] text-white"
                  >
                    <User className="w-4 h-4" />
                  </div>
                )}
                <div>
                  <h5 className="text-xs font-black text-[#14213D] dark:text-white capitalize leading-tight flex items-center gap-1.5">
                    {isModel ? (
                      "Imbris Intelligence"
                    ) : (
                      <>
                        <span>{msg.senderName || userName || "User Account"}</span>
                        {msg.senderEmail && (
                          <span className="text-[9px] font-mono font-bold text-slate-400 dark:text-slate-550 border border-slate-200 dark:border-slate-800 px-1 rounded bg-slate-50 dark:bg-slate-900/50">
                            {msg.senderEmail.split("@")[0]}
                          </span>
                        )}
                      </>
                    )}
                  </h5>
                  <div className="flex items-center flex-wrap gap-1.5 mt-0.5 text-[9px] text-slate-400 font-semibold font-mono">
                    <Clock className="w-3 h-3 shrink-0" />
                    <span>{formatDisplayTime(msg.timestamp)}</span>
                  </div>
                </div>
              </div>

              {/* Engine Badge Routing + Dedicated Copy Button + User Edit Actions */}
              <div className="flex items-center gap-2" />
            </div>

            {/* Prompt editing container with enhanced controls */}
            {!isModel && isEditing ? (
              <div className="space-y-2 mt-2 leading-none w-full" id={`nexa-edit-container-${msg.id}`}>
                <div className="flex justify-between items-center text-[10px] text-slate-400 select-none">
                  <span className="font-semibold text-slate-500 dark:text-slate-400">Editing Message Prompt</span>
                  <span className="font-mono text-[9px] opacity-80">Press Enter to submit, Shift+Enter for new line</span>
                </div>
                <textarea
                  value={editPromptValue}
                  onChange={(e) => setEditPromptValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleSaveEdit(msg.id);
                    }
                  }}
                  rows={3}
                  className="w-full text-xs p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 focus:border-[#C96A3D] focus:ring-2 focus:ring-[#C96A3D]/10 outline-none text-[#14213D] dark:text-white transition-all shadow-inner"
                  placeholder="Enter your new prompt here to re-trigger the query..."
                  autoFocus
                />
                <div className="flex gap-2 justify-end items-center pt-1 select-none">
                  <button
                    onClick={() => setEditingMsgId(null)}
                    className="px-3 py-1.5 text-[10px] font-bold rounded-lg border border-slate-150 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900 text-slate-550 transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => handleSaveEdit(msg.id)}
                    className="px-4 py-1.5 text-[10px] font-extrabold bg-[#C96A3D] hover:bg-[#b0582e] text-white rounded-lg transition-colors flex items-center gap-1 cursor-pointer shadow-3xs"
                  >
                    <span>Resubmit Prompt</span>
                  </button>
                </div>
              </div>
            ) : isModel ? (
              // Message Text Body Content (Model: standard flow)
              <div className="space-y-4 text-xs font-normal text-slate-650 dark:text-slate-200 mt-2 text-left leading-relaxed">
                {/* 1. Attachment preview card */}
                {msg.attachment && (
                  <div className="inline-flex items-center gap-2.5 p-3.5 bg-slate-100/50 dark:bg-slate-900 border border-slate-150/10 rounded-2xl max-w-xs mb-2">
                    <div className="p-2 bg-white dark:bg-slate-800 rounded-lg shrink-0">
                      <Link className="w-4 h-4 text-[#C96A3D]" />
                    </div>
                    <div className="text-left select-none min-w-0">
                      <h6 className="text-xs font-bold text-slate-700 dark:text-slate-200 truncate max-w-[150px]">
                        {msg.attachment.name}
                      </h6>
                      <span className="text-[9px] font-mono font-bold text-slate-400 bg-slate-50 dark:bg-slate-800 px-1 py-0.5 rounded-sm capitalize">
                        {msg.attachment.type} ({msg.attachment.size})
                      </span>
                    </div>
                  </div>
                )}

                {/* 2. Structured Quiz custom view */}
                {msg.quiz && (
                  <QuizGeneratorCenter quiz={msg.quiz} onRestart={() => {}} onCompleteQuiz={onCompleteQuiz} />
                )}

                {/* 3. Structured Fact Check custom view */}
                {msg.factCheck && <FactCheckWidget details={msg.factCheck} />}

                {/* 4. Structured Deep Research custom view */}
                {msg.researchReport && (
                  <DeepResearchReport
                    report={msg.researchReport}
                    onExport={() => onAction("export", msg.id)}
                  />
                )}

                {/* 5. Custom parsed text body (with Auto TL;DR strip & interactive inline citations) */}
                {!msg.quiz && !msg.factCheck && !msg.researchReport && (
                  <div className="space-y-3">
                    {parsedTldr.tldrItems.length > 0 && (
                      <div
                        id={`tldr-strip-${msg.id}`}
                        className="rounded-xl border border-[#C96A3D]/25 bg-[#C96A3D]/[0.04] dark:bg-[#C96A3D]/[0.07] overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedTldrMap((prev) => ({
                              ...prev,
                              [msg.id]: !prev[msg.id],
                            }))
                          }
                          aria-expanded={!collapsedTldrMap[msg.id]}
                          className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-left cursor-pointer hover:bg-[#C96A3D]/[0.06] transition-colors select-none"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <ListCollapse className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />
                            <span className="text-[11px] font-bold text-slate-900 dark:text-white tracking-tight whitespace-nowrap">
                              TL;DR
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                              · {parsedTldr.tldrItems.length}{" "}
                              {parsedTldr.tldrItems.length === 1 ? "takeaway" : "takeaways"}
                            </span>
                          </div>
                          {collapsedTldrMap[msg.id] ? (
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          )}
                        </button>

                        {!collapsedTldrMap[msg.id] && (
                          <ul className="px-3.5 pb-2.5 pt-0.5 space-y-1.5 border-t border-[#C96A3D]/15 text-[12px] text-slate-700 dark:text-slate-200 leading-relaxed">
                            {parsedTldr.tldrItems.map((point, pIdx) => (
                              <li key={`${msg.id}-tldr-${pIdx}`} className="flex items-start gap-2">
                                <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[#C96A3D] shrink-0" />
                                <span>{point}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                    {(parsedTldr.body.trim().length > 0 || (isGenerating && idx === messages.length - 1)) && (
                      <div className="space-y-3 prose prose-sm max-w-none dark:prose-invert" id="nexa-rich-text-container">
                        {parseCustomMarkdown(parsedTldr.body, {
                          messageId: msg.id,
                          activeCanvasArtifactId,
                          isCanvasOpen,
                          onOpenCanvas,
                          sources: (msg.sources || []).filter(
                            (src) => typeof src?.uri === "string" && /^https?:\/\//i.test(src.uri)
                          ),
                          activeCitationSourceIndex:
                            activeCitation?.messageId === msg.id ? activeCitation.sourceIndex : null,
                          onToggleCitation: (sourceIndex) =>
                            setActiveCitation((prev) =>
                              prev && prev.messageId === msg.id && prev.sourceIndex === sourceIndex
                                ? null
                                : { messageId: msg.id, sourceIndex }
                            ),
                          onCloseCitation: () => setActiveCitation(null),
                          onJumpToSource: (sourceIndex) =>
                            handleJumpToSourceCard(msg.id, sourceIndex),
                        })}
                        {isGenerating && idx === messages.length - 1 && (
                          <span className="inline-block w-1.5 h-3.5 bg-slate-900 dark:bg-white ml-0.5 animate-cursor-blink align-middle rounded-xs" />
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* 5.5 8-Second HD Video Generation Card */}
                {msg.videoGeneration && (
                  <VideoGenerationCard
                    videoGeneration={msg.videoGeneration}
                    libraryImages={libraryImages}
                    resolveSourceImageUrl={(sourceImageId) => {
                      if (sourceImageId) {
                        const fromLib = libraryImages?.find((i) => i.id === sourceImageId)?.url;
                        if (fromLib) return fromLib;
                        const targetMsgId = sourceImageId.replace(/^img-/, "");
                        const matchedMsg = messages.find((m) => m.id === targetMsgId);
                        if (matchedMsg?.attachment?.type === "image") {
                          return matchedMsg.attachment.dataUrl || matchedMsg.attachment.signedUrl;
                        }
                      }
                      for (let j = idx - 1; j >= 0; j--) {
                        const prevMsg = messages[j];
                        if (prevMsg.role === "user" && prevMsg.attachment?.type === "image") {
                          return prevMsg.attachment.dataUrl || prevMsg.attachment.signedUrl;
                        }
                      }
                      return undefined;
                    }}
                    onUpdateState={(patch) => onUpdateVideoState?.(msg.id, patch)}
                  />
                )}

                {/* 5.6 Code-to-Image Generation Card */}
                {msg.imageGeneration && (
                  <ImageGenerationCard
                    imageGeneration={msg.imageGeneration}
                    onUpdateState={(patch) => onUpdateImageState?.(msg.id, patch)}
                  />
                )}

                {/* 6. Interactive Canvas Quick-Launch Bar for messages containing previewable artifacts */}
                {!msg.quiz &&
                  !msg.factCheck &&
                  !msg.researchReport &&
                  onOpenCanvas &&
                  !(isGenerating && idx === messages.length - 1) &&
                  (() => {
                    const previewableBlocks = parseMarkdownCodeBlocks(msg.content).filter(
                      (b) => b.language !== null && b.code.trim().length > 0
                    );
                    if (previewableBlocks.length === 0) return null;
                    const primaryBlock = previewableBlocks[previewableBlocks.length - 1];
                    const lang = primaryBlock.language!;
                    const artifactId = buildArtifactId(msg.id, primaryBlock.blockIndex);
                    const isActive = Boolean(isCanvasOpen && activeCanvasArtifactId === artifactId);
                    const artifactTitle = extractArtifactTitle(
                      primaryBlock.code,
                      lang,
                      primaryBlock.blockIndex + 1
                    );

                    return (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenCanvas({
                            messageId: msg.id,
                            blockIndex: primaryBlock.blockIndex,
                            code: primaryBlock.code,
                            lang: primaryBlock.rawLanguage || lang,
                          })
                        }
                        className={`mt-3 w-full sm:w-auto inline-flex items-center justify-between gap-4 px-3.5 py-2.5 rounded-xl border text-left transition-colors cursor-pointer select-none ${
                          isActive
                            ? "border-[#C96A3D] bg-[#C96A3D]/8 dark:bg-[#C96A3D]/12"
                            : "border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0b1120] hover:border-[#C96A3D]/60"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-lg bg-white dark:bg-[#131d35] border border-slate-200 dark:border-slate-700/80 flex items-center justify-center shrink-0">
                            <Code2 className="w-4 h-4 text-[#C96A3D]" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-900 dark:text-white truncate max-w-[220px] sm:max-w-[280px]">
                              {artifactTitle}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {getCanvasLanguageLabel(lang)} ·{" "}
                              {previewableBlocks.length > 1
                                ? `${previewableBlocks.length} blocks`
                                : "Interactive Canvas"}
                            </div>
                          </div>
                        </div>
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C96A3D] whitespace-nowrap shrink-0">
                          <PanelRightOpen className="w-3.5 h-3.5" />
                          <span>{isActive ? "Viewing" : "Open Canvas"}</span>
                        </span>
                      </button>
                    );
                  })()}
              </div>
            ) : (
              // USER MESSAGE BOX (for user messages - inside a distinct premium box bubble)
              <div className="bg-slate-100 dark:bg-[#1a243a] text-slate-700 dark:text-slate-100 px-5 py-4 rounded-2xl rounded-tr-none border border-slate-200/55 dark:border-slate-800/80 shadow-xs mt-2 relative w-full self-end leading-relaxed" id={`user-msg-box-${msg.id}`}>
                <div className="space-y-3 text-xs font-normal">
                  {/* Inline Image Preview or File Chip */}
                  {msg.attachment && (
                    msg.attachment.type === "image" && (msg.attachment.dataUrl || msg.attachment.signedUrl) ? (
                      <div className="space-y-1.5">
                        <div className="inline-block rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700/80 bg-white/60 dark:bg-slate-900/60">
                          <img
                            src={msg.attachment.dataUrl || msg.attachment.signedUrl}
                            alt={msg.attachment.name || "Attached image"}
                            referrerPolicy="no-referrer"
                            className="max-h-56 w-auto object-contain block"
                          />
                        </div>
                        <div className="flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                          <span className="truncate max-w-[200px]">{msg.attachment.name}</span>
                          {msg.attachment.size && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">{msg.attachment.size}</span>
                            </>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-1.5 mb-2">
                        <div className="inline-flex items-center gap-2.5 p-2.5 bg-white/70 dark:bg-slate-900 border border-slate-200/10 rounded-xl max-w-xs">
                          <div className="p-1.5 bg-[#C96A3D]/10 dark:bg-[#C96A3D]/25 rounded-lg shrink-0">
                            <Link className="w-3.5 h-3.5 text-[#C96A3D]" />
                          </div>
                          <div className="text-left select-none min-w-0">
                            <h6 className="text-[11px] font-bold text-slate-700 dark:text-slate-200 truncate max-w-[140px]">
                              {msg.attachment.name}
                            </h6>
                            <span className="text-[8px] font-mono font-bold text-slate-400 bg-slate-50 dark:bg-slate-800 px-1 rounded-sm capitalize">
                              {msg.attachment.type}
                            </span>
                          </div>
                        </div>
                        {msg.attachment.unreadableReason && (
                          <p className="text-[10px] text-amber-600 dark:text-amber-400 leading-snug">
                            {msg.attachment.unreadableReason}
                          </p>
                        )}
                      </div>
                    )
                  )}

                  <div className="space-y-3 prose prose-sm max-w-none dark:prose-invert" id="nexa-rich-text-container">
                    {parseCustomMarkdown(msg.content)}
                  </div>
                </div>
              </div>
            )}

            {/* Citations/Grounding Sources & Learning Resources if present */}
            {isModel && (
              (() => {
                const isSearchExpected =
                  activeEngine === "research" || activeEngine === "factcheck";
                const validSources = (msg.sources || []).filter(
                  (src) => typeof src?.uri === "string" && /^https?:\/\//i.test(src.uri)
                );
                const hasSources = validSources.length > 0;

                if (!hasSources && !isSearchExpected) return null;

                const indexedSources = validSources.map((src, globalIdx) => ({
                  src,
                  globalIdx,
                }));
                const videoSources = indexedSources.filter((item) => isYouTubeSource(item.src));
                const websiteSources = indexedSources.filter((item) => !isYouTubeSource(item.src));
                const isExpanded = expandedSources[msg.id] !== false;

                return (
                  <div className="border-t border-slate-200/70 dark:border-slate-800/80 pt-4 mt-4 text-left select-none space-y-3">
                    <div
                      className="flex items-center justify-between cursor-pointer group"
                      onClick={() =>
                        setExpandedSources((prev) => ({ ...prev, [msg.id]: !isExpanded }))
                      }
                    >
                      <h6 className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                        <Globe2 className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400" />
                        {hasSources ? `Sources (${validSources.length})` : "Sources Check"}
                      </h6>
                      <button
                        type="button"
                        className="flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300 transition-colors"
                      >
                        {isExpanded ? (
                          <>
                            Hide details <ChevronUp className="w-3.5 h-3.5" />
                          </>
                        ) : (
                          <>
                            Show details <ChevronDown className="w-3.5 h-3.5" />
                          </>
                        )}
                      </button>
                    </div>

                    {!hasSources && (isSearchExpected || msg.grounded === false) ? (
                      <div className="border border-amber-500/20 bg-amber-500/5 rounded-xl p-3 text-slate-600 dark:text-slate-300 text-xs flex items-start gap-2.5">
                        <AlertCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                        <div>
                          <p className="font-semibold text-slate-700 dark:text-slate-200">
                            {msg.grounded === false || msg.groundingUnavailableReason
                              ? "Live web search grounding was unavailable for this response."
                              : "No verified public web citations were attached to this response."}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                            {msg.groundingUnavailableReason
                              ? "Web search quota limits prevented live retrieval on this turn, so this answer reflects model synthesis without verified live web sources."
                              : "This answer was synthesized without attached live web citations; double-check time-sensitive claims against primary sources."}
                          </p>
                        </div>
                      </div>
                    ) : !isExpanded ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                        {validSources.map((src, sIdx) => {
                          const domain = getDomain(src.uri);
                          const isVideo = isYouTubeSource(src);
                          const { website } = getWebsiteNameAndPublisher(
                            src.uri,
                            src.title,
                            src.siteName,
                            src.publisher
                          );
                          const isHighlighted = highlightedSourceKey === `${msg.id}-${sIdx}`;
                          return (
                            <a
                              key={`${src.uri}-${sIdx}`}
                              id={`source-card-${msg.id}-${sIdx}`}
                              href={src.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`flex items-center gap-2.5 px-3 py-2 rounded-xl bg-white dark:bg-[#11192e] hover:border-indigo-400/60 dark:hover:border-indigo-500/50 border transition-colors text-left min-w-0 ${
                                isHighlighted
                                  ? "border-[#C96A3D] ring-2 ring-[#C96A3D]/35"
                                  : "border-slate-200 dark:border-slate-800"
                              }`}
                            >
                              <span className="font-mono tabular-nums text-[10px] font-semibold text-slate-400 dark:text-slate-500 shrink-0">
                                {String(sIdx + 1).padStart(2, "0")}
                              </span>
                              {isVideo ? (
                                <Play className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400 shrink-0" />
                              ) : (
                                <SourceFavicon domain={domain} />
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate leading-tight">
                                  {website}
                                </p>
                                <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate leading-tight mt-0.5">
                                  {isVideo ? "YouTube Video" : domain || "Web Source"}
                                </p>
                              </div>
                              <ExternalLink className="w-3 h-3 text-slate-400 dark:text-slate-500 shrink-0" />
                            </a>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {videoSources.length > 0 && (
                          <div className="space-y-2">
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                              <Play className="w-3 h-3 text-rose-500 dark:text-rose-400" />
                              YouTube Videos
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              {videoSources.map(({ src, globalIdx }) => (
                                <YouTubeSourceCard
                                  key={`${src.uri}-${globalIdx}`}
                                  cardId={`source-card-${msg.id}-${globalIdx}`}
                                  isHighlighted={highlightedSourceKey === `${msg.id}-${globalIdx}`}
                                  source={src}
                                  index={globalIdx}
                                />
                              ))}
                            </div>
                          </div>
                        )}

                        {websiteSources.length > 0 && (
                          <div className="space-y-2">
                            {videoSources.length > 0 && (
                              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                                <BookOpen className="w-3 h-3 text-indigo-500 dark:text-indigo-400" />
                                Websites & Study References
                              </p>
                            )}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              {websiteSources.map(({ src, globalIdx }) => {
                                const domain = getDomain(src.uri);
                                const { website, publisher } = getWebsiteNameAndPublisher(
                                  src.uri,
                                  src.title,
                                  src.siteName,
                                  src.publisher
                                );
                                const pubDate = extractDate(src.uri, src.title);
                                const cleanDomain =
                                  domain && !domain.includes("vertexaisearch.cloud.google.com")
                                    ? domain
                                    : publisher || "Verified Source";
                                const originText =
                                  publisher &&
                                  publisher.toLowerCase() !== website.toLowerCase() &&
                                  !cleanDomain.toLowerCase().includes(publisher.toLowerCase())
                                    ? publisher
                                    : "Live Web";
                                const isHighlighted =
                                  highlightedSourceKey === `${msg.id}-${globalIdx}`;

                                return (
                                  <a
                                    key={`${src.uri}-${globalIdx}`}
                                    id={`source-card-${msg.id}-${globalIdx}`}
                                    href={src.uri}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={`group flex flex-col justify-between gap-2 p-3 rounded-xl bg-white dark:bg-[#11192e] hover:border-indigo-400/60 dark:hover:border-indigo-500/50 border transition-colors min-w-0 ${
                                      isHighlighted
                                        ? "border-[#C96A3D] ring-2 ring-[#C96A3D]/35"
                                        : "border-slate-200 dark:border-slate-800"
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2 min-w-0">
                                      <div className="flex items-center gap-2 min-w-0">
                                        <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-400 dark:text-slate-500 shrink-0">
                                          {String(globalIdx + 1).padStart(2, "0")}
                                        </span>
                                        <SourceFavicon domain={domain} />
                                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                                          {website}
                                        </span>
                                      </div>
                                      <ExternalLink className="w-3.5 h-3.5 text-slate-400 group-hover:text-indigo-500 dark:text-slate-500 dark:group-hover:text-indigo-400 shrink-0 transition-colors" />
                                    </div>

                                    <p className="text-xs font-medium text-slate-700 dark:text-slate-200 line-clamp-2 leading-snug">
                                      {src.title || website}
                                    </p>

                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                      {cleanDomain} · {originText}
                                      {pubDate ? ` · ${pubDate}` : ""}
                                    </div>
                                  </a>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()
            )}

            {/* Perplexity-Style Related Follow-Up Questions */}
            {isModel &&
              onFollowUpClick &&
              idx === messages.length - 1 &&
              !isLoading &&
              !isGenerating &&
              Array.isArray(msg.followUpQuestions) &&
              msg.followUpQuestions.length > 0 && (
                <div
                  className="mt-4 pt-3.5 border-t border-slate-200/70 dark:border-slate-800/80 text-left select-none space-y-2"
                  id={`followup-questions-${msg.id}`}
                >
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <CornerDownRight className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />
                    <span>Related</span>
                  </div>
                  <div className="rounded-xl border border-slate-200/80 dark:border-slate-800/80 bg-slate-50/50 dark:bg-[#0e1628]/70 divide-y divide-slate-200/70 dark:divide-slate-800/70 overflow-hidden">
                    {msg.followUpQuestions.slice(0, 3).map((question, qIdx) => (
                      <button
                        key={`${msg.id}-followup-${qIdx}`}
                        type="button"
                        onClick={() => onFollowUpClick(question)}
                        className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-[#131d35] hover:text-[#C96A3D] dark:hover:text-[#C96A3D] transition-colors cursor-pointer group focus-visible:outline-2 focus-visible:outline-[#C96A3D]"
                      >
                        <span className="leading-snug">{question}</span>
                        <Plus className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#C96A3D] shrink-0 transition-colors" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

            {/* Quick Actions Row */}
            {isModel ? (
              <div className="flex flex-wrap items-center justify-between gap-y-2 gap-x-3 border-t border-slate-150/10 dark:border-slate-805/35 pt-3 mt-4 text-slate-400 select-none text-[11px]">
                {/* NEXA MESSAGE ACTIONS (Copy, Audio, Feedback & More) */}
                <div className="flex items-center gap-3.5">
                  <button
                    onClick={() => handleCopy(msg.id, parsedTldr.body || msg.content)}
                    className="flex items-center hover:text-[#C96A3D] cursor-pointer"
                    title="Copy to Clipboard"
                  >
                    {copyingId === msg.id ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>

                  <button
                    onClick={() => handleToggleSpeech(msg.id, msg.content)}
                    className={`flex items-center hover:text-[#C96A3D] cursor-pointer transition-all ${
                      activeSpeechId === msg.id ? "text-[#C96A3D]" : ""
                    }`}
                    title={activeSpeechId === msg.id ? "Stop voice playback" : "Read response aloud"}
                  >
                    {activeSpeechId === msg.id ? (
                      <VolumeX className="w-3.5 h-3.5 text-[#C96A3D] animate-pulse" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                  </button>

                  {/* Thumbs Up Button */}
                  <button
                    onClick={() => {
                      const isActivating = msg.reaction !== "👍";
                      if (onReact) {
                        onReact(msg.id, isActivating ? "👍" : null);
                      }
                      setShowThumbsDownReasonsId(null);
                    }}
                    className={`flex items-center justify-center p-1.5 hover:text-emerald-500 cursor-pointer transition-all duration-200 ${
                      msg.reaction === "👍"
                        ? "text-emerald-500 scale-110"
                        : "text-slate-400 hover:scale-105"
                    }`}
                    title="Correct / Helpful response"
                    id={`thumbs-up-btn-${msg.id}`}
                  >
                    <ThumbsUp className="w-4 h-4" />
                  </button>

                  {/* Thumbs Down Button */}
                  <div className="relative flex items-center">
                    <button
                      onClick={() => {
                        setShowThumbsDownReasonsId(showThumbsDownReasonsId === msg.id ? null : msg.id);
                      }}
                      className={`flex items-center justify-center p-1.5 hover:text-rose-500 cursor-pointer transition-all duration-200 ${
                        msg.reaction && msg.reaction.startsWith("👎")
                          ? "text-rose-500 scale-110"
                          : "text-slate-400 hover:scale-105"
                      }`}
                      title="Incorrect / Unhelpful response"
                      id={`thumbs-down-btn-${msg.id}`}
                    >
                      <ThumbsDown className="w-4 h-4" />
                    </button>

                    {/* Thumbs Down Reasons Dialog */}
                    <AnimatePresence>
                      {showThumbsDownReasonsId === msg.id && (
                        <>
                          <div
                            className="fixed inset-0 z-40 bg-transparent cursor-default"
                            onClick={() => setShowThumbsDownReasonsId(null)}
                          />
                          <motion.div
                            initial={{ opacity: 0, scale: 0.9, y: 10 }}
                            animate={{ opacity: 1, scale: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.9, y: 10 }}
                            transition={{ duration: 0.15, ease: "easeOut" }}
                            className="absolute bottom-7 left-0 z-50 min-w-[210px] flex flex-col gap-1 p-2 bg-white dark:bg-[#121c33] border border-slate-200 dark:border-slate-850 rounded-2xl shadow-xl text-left"
                            id={`thumbs-down-reasons-${msg.id}`}
                          >
                            <div className="px-2 py-1 text-[9px] uppercase font-black text-slate-400 dark:text-slate-505 tracking-wider mb-1">
                              Why thumbs down?
                            </div>
                            {[
                              "Inaccurate Information",
                              "Irrelevant Response",
                              "Poor Formatting or Hard to Read",
                            ].map((reason) => (
                              <button
                                key={reason}
                                type="button"
                                onClick={() => {
                                  if (onReact) {
                                    onReact(msg.id, `👎: ${reason}`);
                                  }
                                  setShowThumbsDownReasonsId(null);
                                }}
                                className="px-2.5 py-1.5 w-full hover:bg-rose-500/5 dark:hover:bg-rose-500/10 hover:text-[#C96A3D] text-slate-600 dark:text-slate-300 rounded-xl cursor-pointer text-left text-[11px] font-semibold transition-colors"
                              >
                                {reason}
                              </button>
                            ))}
                          </motion.div>
                        </>
                      )}
                    </AnimatePresence>
                  </div>

                  {msg.reaction && msg.reaction !== "👍" && (
                    <motion.button
                      initial={{ scale: 0.8, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      onClick={() => {
                        if (onReact) onReact(msg.id, null);
                      }}
                      className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#C96A3D]/10 hover:bg-[#C96A3D]/20 text-[#C96A3D] border border-[#C96A3D]/25 hover:border-[#C96A3D]/40 transition-all cursor-pointer font-bold text-[10px]"
                      title="Click to remove your feedback"
                    >
                      <span className="text-[11px]">{msg.reaction.startsWith("👎") ? "👎" : "👍"}</span>
                      <span>{msg.reaction.startsWith("👎") ? msg.reaction.replace("👎:", "Feedback:").trim() : "Correct"}</span>
                      <span className="text-[8px] opacity-60 ml-0.5">✕</span>
                    </motion.button>
                  )}

                  {/* More Action 3-dots dropdown */}
                  <div className="relative flex items-center">
                    <button
                      onClick={() => setShowMoreActionsId(showMoreActionsId === msg.id ? null : msg.id)}
                      className={`flex items-center gap-1.5 cursor-pointer hover:text-[#C96A3D] transition-colors ${
                        showMoreActionsId === msg.id ? "text-[#C96A3D]" : ""
                      }`}
                      title="More action"
                      id={`more-actions-btn-${msg.id}`}
                    >
                      <MoreVertical className="w-4 h-4 text-slate-400 group-hover:text-[#C96A3D]" />
                      <span className="font-medium whitespace-nowrap">more action</span>
                    </button>

                    <AnimatePresence>
                      {showMoreActionsId === msg.id && (
                        <>
                          <div
                            className="fixed inset-0 z-40 bg-transparent cursor-default"
                            onClick={() => setShowMoreActionsId(null)}
                          />
                          <motion.div
                            initial={{ opacity: 0, scale: 0.9, y: 10 }}
                            animate={{ opacity: 1, scale: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.9, y: 10 }}
                            transition={{ duration: 0.15, ease: "easeOut" }}
                            className="absolute bottom-7 left-0 z-50 min-w-[148px] flex flex-col gap-1 p-1.5 bg-white dark:bg-[#121c33] border border-slate-200 dark:border-slate-850 rounded-2xl shadow-xl text-left"
                            id={`more-actions-menu-${msg.id}`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                onAction("deepdive", msg.id);
                                setShowMoreActionsId(null);
                              }}
                              className="flex items-center gap-2 px-2.5 py-1.5 w-full hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] dark:hover:text-[#C96A3D] cursor-pointer text-left font-medium transition-colors whitespace-nowrap"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                              <span>Deep Dive</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                onAction("share", msg.id);
                                setShowMoreActionsId(null);
                              }}
                              className="flex items-center gap-2 px-2.5 py-1.5 w-full hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] dark:hover:text-[#C96A3D] cursor-pointer text-left font-medium transition-colors"
                            >
                              <Share2 className="w-3.5 h-3.5" />
                              <span>Share</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setShowTranslatorId(showTranslatorId === msg.id ? null : msg.id);
                                setShowMoreActionsId(null);
                              }}
                              className="flex items-center gap-2 px-2.5 py-1.5 w-full hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl cursor-pointer text-left font-medium text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] transition-colors"
                            >
                              <Globe2 className="w-3.5 h-3.5" />
                              <span>Translate</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                onAction("regenerate", msg.id);
                                setShowMoreActionsId(null);
                              }}
                              className="flex items-center gap-2 px-2.5 py-1.5 w-full hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] dark:hover:text-[#C96A3D] cursor-pointer text-left font-medium transition-colors"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>Regenerate</span>
                            </button>

                            {onToggleFocusMode && (
                              <button
                                type="button"
                                onClick={() => {
                                  onToggleFocusMode();
                                  setShowMoreActionsId(null);
                                }}
                                className="flex items-center gap-2 px-2.5 py-1.5 w-full hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] dark:hover:text-[#C96A3D] cursor-pointer text-left font-medium transition-colors"
                              >
                                {isFocusMode ? (
                                  <>
                                    <Minimize2 className="w-3.5 h-3.5 text-[#C96A3D]" />
                                    <span>Exit Focus</span>
                                  </>
                                ) : (
                                  <>
                                    <Maximize2 className="w-3.5 h-3.5 text-slate-500" />
                                    <span>Focus Mode</span>
                                  </>
                                )}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                if (confirmDeleteMsgId === msg.id) {
                                  onAction("delete", msg.id);
                                  setConfirmDeleteMsgId(null);
                                  setShowMoreActionsId(null);
                                } else {
                                  setConfirmDeleteMsgId(msg.id);
                                }
                              }}
                              className={`flex items-center gap-2 px-2.5 py-1.5 w-full rounded-xl cursor-pointer text-left font-medium transition-colors whitespace-nowrap ${
                                confirmDeleteMsgId === msg.id
                                  ? "bg-rose-600 text-white hover:bg-rose-700"
                                  : "hover:bg-rose-50 dark:hover:bg-rose-950/20 text-rose-600 dark:text-rose-400 hover:text-rose-700"
                              }`}
                            >
                              <Trash2 className={`w-3.5 h-3.5 ${confirmDeleteMsgId === msg.id ? "text-white" : "text-rose-500"}`} />
                              <span>{confirmDeleteMsgId === msg.id ? "Confirm Remove?" : "Remove"}</span>
                            </button>
                          </motion.div>
                        </>
                      )}
                    </AnimatePresence>
                  </div>
                </div>

                {/* One-Click Smart Answer Action Buttons */}
                {!(isGenerating && idx === messages.length - 1) &&
                  !isLoading &&
                  msg.content &&
                  msg.content.trim().length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {parsedTldr.tldrItems.length === 0 && msg.content.trim().length > 140 && (
                        <button
                          type="button"
                          onClick={() => onAction("tldr", msg.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-[#C96A3D]/60 text-[10.5px] font-medium text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                          title="Generate concise 3-bullet TL;DR summary"
                        >
                          <ListCollapse className="w-3 h-3" />
                          <span>TL;DR</span>
                        </button>
                      )}

                      {!msg.imageGeneration && !msg.videoGeneration && msg.content.trim().length > 40 && (
                        <button
                          type="button"
                          onClick={() => onAction("visualize", msg.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-[#C96A3D]/60 text-[10.5px] font-medium text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                          title="Turn this answer or table into a visual diagram/chart"
                        >
                          <Shapes className="w-3 h-3" />
                          <span>Visualize</span>
                        </button>
                      )}

                      {onOpenCanvas && !msg.quiz && !msg.factCheck && !msg.researchReport && (
                        <button
                          type="button"
                          onClick={() => {
                            const blocks = parseMarkdownCodeBlocks(msg.content).filter(
                              (b) => b.language !== null && b.code.trim().length > 0
                            );
                            if (blocks.length > 0) {
                              const latest = blocks[blocks.length - 1];
                              onOpenCanvas({
                                messageId: msg.id,
                                blockIndex: latest.blockIndex,
                                code: latest.code,
                                lang: latest.rawLanguage || latest.language!,
                              });
                            } else {
                              onAction("canvas_msg", msg.id);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-[#C96A3D]/60 text-[10.5px] font-medium text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                          title="Open and edit this answer in Canvas"
                        >
                          <PanelRightOpen className="w-3 h-3" />
                          <span>Canvas</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onAction("remember", msg.id)}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10.5px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          rememberedMsgIds?.[msg.id]
                            ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold"
                            : "border-slate-200 dark:border-slate-800 hover:border-[#C96A3D]/60 text-slate-600 dark:text-slate-300 hover:text-[#C96A3D]"
                        }`}
                        title="Save key takeaway to persistent Cross-Chat Memory"
                      >
                        {rememberedMsgIds?.[msg.id] ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <Brain className="w-3 h-3" />
                        )}
                        <span>{rememberedMsgIds?.[msg.id] ? "Saved" : "Remember"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onAction("simplify", msg.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-[#C96A3D]/60 text-[10.5px] font-medium text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        title="Simplify this answer into plain, easy language"
                      >
                        <Wand2 className="w-3 h-3" />
                        <span>Simplify</span>
                      </button>
                    </div>
                  )}
              </div>
            ) : (
              // USER MESSAGE ACTIONS (completely outside of user message box/bubble)
              !isEditing && (
                <div className="flex items-center justify-end gap-3.5 mt-1.5 text-slate-400 select-none text-[10px]">
                  <button
                    onClick={() => handleCopy(msg.id, msg.content)}
                    className="flex items-center gap-1 hover:text-[#C96A3D] cursor-pointer transition-colors px-2 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/40 font-bold"
                    title="Copy to Clipboard"
                  >
                    {copyingId === msg.id ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-500" />
                        <span className="text-emerald-500">Copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>

                  <button
                    onClick={() => onAction("share", msg.id)}
                    className="flex items-center gap-1 hover:text-[#C96A3D] cursor-pointer transition-colors px-2 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/40 font-bold"
                    title="Share message"
                  >
                    <Share2 className="w-3 h-3" />
                    <span>Share</span>
                  </button>

                  <button
                    onClick={() => handleStartEdit(msg)}
                    className="flex items-center gap-1 hover:text-[#C96A3D] cursor-pointer transition-colors px-2 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/40 font-bold"
                    title="Edit Prompt"
                  >
                    <Edit2 className="w-3 h-3" />
                    <span>Edit</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (confirmDeleteMsgId === msg.id) {
                        onAction("delete", msg.id);
                        setConfirmDeleteMsgId(null);
                      } else {
                        setConfirmDeleteMsgId(msg.id);
                      }
                    }}
                    className={`flex items-center gap-1 cursor-pointer transition-colors px-2 py-1 rounded-lg font-bold whitespace-nowrap ${
                      confirmDeleteMsgId === msg.id
                        ? "bg-rose-600 text-white hover:bg-rose-700"
                        : "hover:text-rose-500 text-slate-400 hover:bg-rose-50 dark:hover:bg-rose-950/20"
                    }`}
                    title={confirmDeleteMsgId === msg.id ? "Click again to permanently remove" : "Remove Message"}
                  >
                    <Trash2 className={`w-3 h-3 ${confirmDeleteMsgId === msg.id ? "text-white" : "text-rose-500/80"}`} />
                    <span>{confirmDeleteMsgId === msg.id ? "Confirm?" : "Remove"}</span>
                  </button>
                </div>
              )
            )}

            {/* Translation Selection drawer */}
            {isModel && showTranslatorId === msg.id && (
              <div className="mt-4 p-4 bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-2xl select-none animate-fadeIn text-left space-y-2">
                <h6 className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">
                  Translate Response to regional channel
                </h6>
                <div className="flex flex-wrap gap-2">
                  {translationShortlist.map((lang) => (
                    <button
                      key={lang}
                      onClick={() => {
                        onAction("translate", `${msg.id}::${lang}`);
                        setShowTranslatorId(null);
                      }}
                      className="px-2.5 py-1 text-[10px] font-semibold hover:text-white bg-white dark:bg-[#151f38] hover:bg-[#C96A3D] border border-slate-150 dark:border-slate-800 rounded-xl transition-colors shrink-0"
                    >
                      {lang}
                    </button>
                  ))}
                </div>
              </div>
            )}

          </motion.div>
        );
      })}

      {isLoading && (
        <motion.div
          key="nexa-thinking-loader"
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          transition={{ duration: 0.25, ease: "easeOut" }}
          className="flex flex-col gap-2 p-5 md:p-6 rounded-3xl border border-slate-100 dark:border-slate-800/60 bg-slate-50/45 dark:bg-[#11192e]/40 relative w-full max-w-[88%] md:max-w-[78%] self-start"
          id="nexa-thinking-bubble"
        >
          {/* Header */}
          <div className="flex justify-between items-center select-none mb-1">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 flex items-center justify-center shrink-0 rounded-xl bg-white dark:bg-slate-900 border border-slate-150 dark:border-slate-800/80 animate-pulse">
                <Logo size={24} showText={false} animate={false} />
              </div>
              <div>
                <h5 className="text-xs font-black text-[#14213D] dark:text-white capitalize leading-tight">
                  Imbris Intelligence
                </h5>
                <div className="flex items-center gap-1 mt-0.5 text-[9px] text-slate-400 font-semibold font-mono">
                  <Clock className="w-3 h-3 shrink-0 animate-spin [animation-duration:3s]" />
                  <span>Formulating response...</span>
                </div>
              </div>
            </div>
            {activeEngine && <EngineBadge engineId={activeEngine as NexaEngineId} size="sm" />}
          </div>

          {/* Body with bouncing dots */}
          <div className="space-y-4 text-xs font-normal mt-2 text-left leading-relaxed">
            <div className="flex items-center gap-1.5 px-1 py-1">
              <motion.div
                className="w-2 h-2 rounded-full bg-[#C96A3D]"
                animate={{ y: [0, -6, 0] }}
                transition={{ duration: 0.8, repeat: Infinity, ease: "easeInOut", delay: 0 }}
              />
              <motion.div
                className="w-2 h-2 rounded-full bg-[#C96A3D]/70"
                animate={{ y: [0, -6, 0] }}
                transition={{ duration: 0.8, repeat: Infinity, ease: "easeInOut", delay: 0.15 }}
              />
              <motion.div
                className="w-2 h-2 rounded-full bg-[#C96A3D]/40"
                animate={{ y: [0, -6, 0] }}
                transition={{ duration: 0.8, repeat: Infinity, ease: "easeInOut", delay: 0.3 }}
              />
              <span className="text-xs text-slate-400 dark:text-slate-505 font-medium ml-2 select-none">
                Imbris is thinking...
              </span>
            </div>
          </div>
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
}

interface ParseMarkdownOptions {
  messageId?: string;
  activeCanvasArtifactId?: string | null;
  isCanvasOpen?: boolean;
  onOpenCanvas?: (payload: {
    messageId: string;
    blockIndex: number;
    code: string;
    lang: string;
  }) => void;
  sources?: GroundingSource[];
  activeCitationSourceIndex?: number | null;
  onToggleCitation?: (sourceIndex: number) => void;
  onCloseCitation?: () => void;
  onJumpToSource?: (sourceIndex: number) => void;
}

function InlineCitationBadge({
  number,
  source,
  isOpen,
  onToggle,
  onClose,
  onJumpToSource,
}: {
  number: number;
  source: GroundingSource;
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
  onJumpToSource?: () => void;
}) {
  const domain = getDomain(source.uri);
  const { website } = getWebsiteNameAndPublisher(
    source.uri,
    source.title,
    source.siteName,
    source.publisher
  );
  const isVideo = isYouTubeSource(source);

  return (
    <span className="relative inline-flex items-baseline align-baseline">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        aria-label={`Citation ${number}: ${website}`}
        aria-expanded={isOpen}
        className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 mx-0.5 -translate-y-0.5 text-[10px] font-mono tabular-nums font-semibold leading-none rounded transition-colors cursor-pointer select-none focus-visible:outline-2 focus-visible:outline-[#C96A3D] ${
          isOpen
            ? "bg-[#C96A3D] text-white"
            : "bg-slate-200/80 dark:bg-slate-800/95 text-slate-700 dark:text-slate-200 hover:bg-[#C96A3D] hover:text-white dark:hover:bg-[#C96A3D] dark:hover:text-white"
        }`}
      >
        {number}
      </button>

      {isOpen && (
        <>
          <span
            className="fixed inset-0 z-40 bg-transparent cursor-default"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
          />
          <span
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-full left-0 mb-2 z-50 w-72 max-w-[82vw] p-3 rounded-xl bg-white dark:bg-[#11192e] border border-slate-200 dark:border-slate-700/80 shadow-xl text-left font-sans not-italic"
          >
            <span className="flex items-center justify-between gap-2 mb-1.5">
              <span className="flex items-center gap-1.5 min-w-0">
                {isVideo ? (
                  <Play className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400 shrink-0" />
                ) : (
                  <SourceFavicon domain={domain} />
                )}
                <span className="text-[11px] font-semibold text-slate-900 dark:text-white truncate">
                  {website}
                </span>
              </span>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close source preview"
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5 rounded cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>

            <span className="block text-xs font-medium text-slate-700 dark:text-slate-200 line-clamp-2 leading-snug mb-2">
              {source.title || website}
            </span>

            <span className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px]">
              <a
                href={source.uri}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-[#C96A3D] hover:underline whitespace-nowrap"
              >
                <span>Open source</span>
                <ExternalLink className="w-3 h-3" />
              </a>
              {onJumpToSource && (
                <button
                  type="button"
                  onClick={onJumpToSource}
                  className="text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-medium cursor-pointer whitespace-nowrap"
                >
                  View in list
                </button>
              )}
            </span>
          </span>
        </>
      )}
    </span>
  );
}

function renderInlineCitationsInChildren(
  children: ReactNode,
  options?: ParseMarkdownOptions
): ReactNode {
  const sources = options?.sources;
  if (!sources || sources.length === 0 || !options?.onToggleCitation) {
    return children;
  }

  return React.Children.map(children, (child) => {
    if (typeof child === "string") {
      if (!/\[\d{1,2}\]/.test(child)) return child;
      const parts = child.split(/(\[\d{1,2}\])/g);
      return parts.map((part, pIdx) => {
        const m = /^\[(\d{1,2})\]$/.exec(part);
        if (!m) return part;
        const num = parseInt(m[1], 10);
        const srcIdx = num - 1;
        const src = sources[srcIdx];
        if (!src) return part;
        return (
          <InlineCitationBadge
            key={`cit-${num}-${pIdx}`}
            number={num}
            source={src}
            isOpen={options.activeCitationSourceIndex === srcIdx}
            onToggle={() => options.onToggleCitation?.(srcIdx)}
            onClose={() => options.onCloseCitation?.()}
            onJumpToSource={
              options.onJumpToSource ? () => options.onJumpToSource?.(srcIdx) : undefined
            }
          />
        );
      });
    }

    if (React.isValidElement<{ children?: ReactNode }>(child)) {
      const tag = typeof child.type === "string" ? child.type.toLowerCase() : "";
      if (tag === "code" || tag === "pre" || tag === "a") {
        return child;
      }
      if (child.props && child.props.children) {
        return React.cloneElement(child, {
          children: renderInlineCitationsInChildren(child.props.children, options),
        });
      }
    }

    return child;
  });
}

// Highly polished parsing tokenizer helper translating markdown tags directly into premium layout HTML
function parseCustomMarkdown(content: string, options?: ParseMarkdownOptions) {
  if (!content) return null;
  let blockCounter = 0;

  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        table: ({ children }) => <SortableTable>{children}</SortableTable>,
        h1: ({ children }) => (
          <h2 className="text-lg font-black text-[#14213D] dark:text-white mt-6 mb-3 first:mt-0 font-sans tracking-tight">
            {children}
          </h2>
        ),
        h2: ({ children }) => (
          <h3 className="text-base font-black text-[#14213D] dark:text-white mt-5 mb-2 first:mt-0 font-sans tracking-tight border-b border-slate-150/45 dark:border-slate-800 pb-1">
            {children}
          </h3>
        ),
        h3: ({ children }) => (
          <h4 className="text-sm font-extrabold text-[#14213D] dark:text-white mt-4 mb-2 first:mt-0 font-sans tracking-tight">
            {children}
          </h4>
        ),
        h4: ({ children }) => (
          <h5 className="text-xs font-bold text-[#14213D] dark:text-white mt-3 mb-1 first:mt-0 font-sans tracking-tight">
            {children}
          </h5>
        ),
        ul: ({ children }) => (
          <ul className="list-disc pl-5 my-2.5 space-y-1.5 text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
            {children}
          </ul>
        ),
        ol: ({ children }) => (
          <ol className="list-decimal pl-5 my-2.5 space-y-1.5 text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
            {children}
          </ol>
        ),
        li: ({ children, ...props }) => (
          <li {...props} className="marker:text-[#C96A3D]">
            {renderInlineCitationsInChildren(children, options)}
          </li>
        ),
        input: ({ ...props }) => {
          if (props.type === "checkbox") {
            return (
              <input
                {...props}
                className="rounded border-slate-300 dark:border-slate-700 text-[#C96A3D] focus:ring-[#C96A3D] mr-1.5 h-3.5 w-3.5 accent-[#C96A3D]"
              />
            );
          }
          return <input {...props} />;
        },
        blockquote: ({ children }) => (
          <blockquote className="border-l-4 border-[#C96A3D] pl-4 py-1.5 my-3 bg-slate-50 dark:bg-slate-900/40 text-slate-650 dark:text-slate-350 rounded-r-lg italic">
            {renderInlineCitationsInChildren(children, options)}
          </blockquote>
        ),
        strong: ({ children }) => (
          <strong className="font-extrabold text-[#14213D] dark:text-white">
            {renderInlineCitationsInChildren(children, options)}
          </strong>
        ),
        em: ({ children }) => (
          <em className="italic text-slate-800 dark:text-slate-100">
            {renderInlineCitationsInChildren(children, options)}
          </em>
        ),
        p: ({ children }) => (
          <p className="text-xs text-slate-705 dark:text-slate-200 leading-relaxed font-normal my-1.5 break-words">
            {renderInlineCitationsInChildren(children, options)}
          </p>
        ),
        td: ({ children, ...props }) => (
          <td {...props}>{renderInlineCitationsInChildren(children, options)}</td>
        ),
        code({ className, children, ...props }) {
          const match = /language-(\w+)/.exec(className || "");
          const codeVal = String(children).replace(/\n$/, "");
          const isInline = !className;

          if (!isInline && (match || codeVal.includes("\n"))) {
            const currentBlockIndex = blockCounter++;
            const rawLang = match ? match[1] : "";
            const previewLang = normalizeCanvasLanguage(rawLang, codeVal);
            const canPreview = Boolean(
              previewLang && options?.messageId && options?.onOpenCanvas
            );
            const isActiveInCanvas = Boolean(
              options?.isCanvasOpen &&
                options?.messageId &&
                options?.activeCanvasArtifactId ===
                  buildArtifactId(options.messageId, currentBlockIndex)
            );

            return (
              <CodeBlockContainer
                code={codeVal}
                lang={rawLang}
                isActiveInCanvas={isActiveInCanvas}
                onOpenInCanvas={
                  canPreview
                    ? () =>
                        options!.onOpenCanvas!({
                          messageId: options!.messageId!,
                          blockIndex: currentBlockIndex,
                          code: codeVal,
                          lang: rawLang || previewLang!,
                        })
                    : undefined
                }
              />
            );
          }

          return (
            <code
              className="bg-slate-100 dark:bg-slate-850 text-[#C96A3D] dark:text-[#C96A3D] font-mono text-[10px] px-1.5 py-0.5 rounded-md font-semibold select-text"
              {...props}
            >
              {children}
            </code>
          );
        },
      }}
    >
      {content}
    </ReactMarkdown>
  );
}

// Separate component for copyable code blocks that manages copy state locally
function CodeBlockContainer({
  code,
  lang,
  onOpenInCanvas,
  isActiveInCanvas,
}: {
  code: string;
  lang: string;
  key?: string;
  onOpenInCanvas?: () => void;
  isActiveInCanvas?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    copyToClipboard(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="my-4 bg-slate-900 dark:bg-[#0c0f16] text-slate-100 rounded-2xl border border-slate-800 shadow-md font-mono text-[11px] overflow-hidden">
      {/* Code Header Bar with language identifier, Preview button, and Copy button */}
      <div className="flex justify-between items-center gap-2 text-[10px] font-bold text-slate-400 bg-slate-950/70 px-4 py-2.5 select-none leading-none border-b border-slate-850">
        <span className="uppercase tracking-wider text-slate-500 font-mono">{lang || "code"}</span>
        <div className="flex items-center gap-3 shrink-0">
          {onOpenInCanvas && (
            <button
              type="button"
              onClick={onOpenInCanvas}
              className={`flex items-center gap-1.5 transition-colors cursor-pointer font-bold text-[10px] whitespace-nowrap shrink-0 ${
                isActiveInCanvas
                  ? "text-[#C96A3D]"
                  : "text-slate-300 hover:text-[#C96A3D]"
              }`}
              title="Open in Interactive Canvas"
            >
              <Play className="w-3 h-3 shrink-0" />
              <span>{isActiveInCanvas ? "In Canvas" : "Preview"}</span>
            </button>
          )}
          <button
            onClick={handleCopy}
            className="flex items-center gap-1.5 hover:text-white transition-all cursor-pointer font-bold text-[10px] whitespace-nowrap shrink-0"
            type="button"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span className="text-emerald-500">Copied!</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 shrink-0" />
                <span>Copy Code</span>
              </>
            )}
          </button>
        </div>
      </div>
      {/* Code Body with Horizontal Scrollbar & No Wrapping */}
      <pre className="p-4.5 m-0 overflow-x-auto whitespace-pre leading-relaxed select-text font-mono text-[11px] scrollbar-thin scrollbar-thumb-slate-800">
        {code}
      </pre>
    </div>
  );
}

// Helper to recursively extract text from React nodes for sorting comparisons
function getNodeText(node: any): string {
  if (!node) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(getNodeText).join("");
  if (node.props && node.props.children) return getNodeText(node.props.children);
  return "";
}

// A feature-rich sorting table component that intercepts Markdown elements
function SortableTable({ children }: { children: React.ReactNode }) {
  const [sortConfig, setSortConfig] = useState<{ key: number; direction: "asc" | "desc" } | null>(null);

  const childrenElements = React.Children.toArray(children).filter(React.isValidElement);

  const thead: any = childrenElements.find(
    (c: any) => typeof c.type === "string" && c.type.toLowerCase() === "thead"
  );
  const tbody: any = childrenElements.find(
    (c: any) => typeof c.type === "string" && c.type.toLowerCase() === "tbody"
  );

  if (!thead || !tbody) {
    return (
      <div className="markdown-table-wrapper scrollbar-thin scrollbar-thumb-slate-200 dark:scrollbar-thumb-slate-800">
        <table className="markdown-table">{children}</table>
      </div>
    );
  }

  const theadRows = React.Children.toArray(thead.props.children).filter(React.isValidElement);
  const mainHeaderRow: any = theadRows[0];
  if (!mainHeaderRow) {
    return (
      <div className="markdown-table-wrapper scrollbar-thin scrollbar-thumb-slate-200 dark:scrollbar-thumb-slate-800">
        <table className="markdown-table">{children}</table>
      </div>
    );
  }

  const headerCells = React.Children.toArray(mainHeaderRow.props.children).filter(React.isValidElement);
  const bodyRows = React.Children.toArray(tbody.props.children).filter(React.isValidElement);

  // Sort rows based on active sort column and direction
  const sortedRows = [...bodyRows];
  if (sortConfig !== null) {
    sortedRows.sort((a: any, b: any) => {
      const aCells = React.Children.toArray(a.props.children).filter(React.isValidElement);
      const bCells = React.Children.toArray(b.props.children).filter(React.isValidElement);

      const aCell = aCells[sortConfig.key];
      const bCell = bCells[sortConfig.key];

      const aText = getNodeText(aCell).toLowerCase().trim();
      const bText = getNodeText(bCell).toLowerCase().trim();

      // Check for numeric sorting
      const aNum = parseFloat(aText.replace(/[^\d.-]/g, ""));
      const bNum = parseFloat(bText.replace(/[^\d.-]/g, ""));

      if (!isNaN(aNum) && !isNaN(bNum)) {
        return sortConfig.direction === "asc" ? aNum - bNum : bNum - aNum;
      }

      return sortConfig.direction === "asc"
        ? aText.localeCompare(bText, undefined, { numeric: true, sensitivity: "base" })
        : bText.localeCompare(aText, undefined, { numeric: true, sensitivity: "base" });
    });
  }

  const handleSort = (index: number) => {
    let direction: "asc" | "desc" = "asc";
    if (sortConfig && sortConfig.key === index && sortConfig.direction === "asc") {
      direction = "desc";
    }
    setSortConfig({ key: index, direction });
  };

  // Clone standard table header cells to make them clickable and render sort icons
  const renderedHeaderRow = React.cloneElement(mainHeaderRow, {},
    headerCells.map((th: any, idx: number) => {
      const isSorted = sortConfig?.key === idx;
      const sortDir = sortConfig?.direction;
      return React.cloneElement(th, {
        key: idx,
        onClick: () => handleSort(idx),
        className: `${th.props.className || ""} cursor-pointer select-none group hover:bg-slate-100/70 dark:hover:bg-slate-900/60 transition-colors`,
        children: (
          <div className="flex items-center justify-between gap-1.5 py-1">
            <span className="flex-1">{th.props.children}</span>
            <span className="shrink-0 text-slate-400 dark:text-slate-500 group-hover:text-[#C96A3D] dark:group-hover:text-[#C96A3D] transition-colors">
              {isSorted ? (
                sortDir === "asc" ? (
                  <ArrowUp className="w-3.5 h-3.5 text-[#C96A3D] inline" />
                ) : (
                  <ArrowDown className="w-3.5 h-3.5 text-[#C96A3D] inline" />
                )
              ) : (
                <ArrowUpDown className="w-3.5 h-3.5 opacity-30 group-hover:opacity-100 transition-opacity inline" />
              )}
            </span>
          </div>
        )
      });
    })
  );

  return (
    <div className="markdown-table-wrapper scrollbar-thin scrollbar-thumb-slate-200 dark:scrollbar-thumb-slate-800">
      <table className="markdown-table">
        <thead>
          {theadRows.map((row: any, idx: number) =>
            idx === 0 ? renderedHeaderRow : row
          )}
        </thead>
        <tbody>
          {sortedRows}
        </tbody>
      </table>
    </div>
  );
}

function isYouTubeSource(src: GroundingSource): boolean {
  if (src.kind === "video") return true;
  const domain = getDomain(src.uri).toLowerCase();
  return domain.includes("youtube.com") || domain.includes("youtu.be");
}

function SourceFavicon({ domain }: { domain: string }) {
  const [failed, setFailed] = useState(false);

  if (!domain || domain.includes("vertexaisearch.cloud.google.com") || failed) {
    return <Globe2 className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />;
  }

  return (
    <img
      src={`https://www.google.com/s2/favicons?sz=64&domain=${encodeURIComponent(domain)}`}
      alt=""
      referrerPolicy="no-referrer"
      className="w-3.5 h-3.5 rounded-sm shrink-0"
      onError={() => setFailed(true)}
    />
  );
}

function YouTubeSourceCard({
  source,
  index,
  cardId,
  isHighlighted,
}: {
  source: GroundingSource;
  index: number;
  cardId?: string;
  isHighlighted?: boolean;
}) {
  const [thumbFailed, setThumbFailed] = useState(false);
  const showThumb = Boolean(source.thumbnailUrl) && !thumbFailed;
  const displayTitle = (source.title || "Watch Video Tutorial on YouTube")
    .replace(/\s+[—-]\s+YouTube$/i, "")
    .trim();

  return (
    <a
      id={cardId}
      href={source.uri}
      target="_blank"
      rel="noopener noreferrer"
      className={`group flex flex-col overflow-hidden rounded-xl bg-white dark:bg-[#11192e] border hover:border-rose-400/70 dark:hover:border-rose-500/60 transition-colors min-w-0 ${
        isHighlighted
          ? "border-[#C96A3D] ring-2 ring-[#C96A3D]/35"
          : "border-slate-200 dark:border-slate-800"
      }`}
    >
      <div className="relative aspect-video w-full overflow-hidden bg-slate-900 dark:bg-slate-950 flex items-center justify-center">
        {showThumb ? (
          <img
            src={source.thumbnailUrl}
            alt={displayTitle}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
            onError={() => setThumbFailed(true)}
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-slate-900 via-[#1b1420] to-[#2a1218] flex flex-col items-center justify-center px-4 text-center">
            <div className="w-11 h-8 rounded-lg bg-rose-600/95 group-hover:bg-rose-500 flex items-center justify-center shadow-sm transition-colors">
              <Play className="w-4 h-4 text-white fill-white ml-0.5" />
            </div>
            <span className="mt-2 text-[11px] font-medium text-slate-200 line-clamp-1">
              {displayTitle}
            </span>
          </div>
        )}
        {showThumb && (
          <div className="absolute inset-0 bg-black/15 group-hover:bg-black/5 transition-colors flex items-center justify-center">
            <div className="w-10 h-7 rounded-lg bg-rose-600/95 flex items-center justify-center shadow-sm">
              <Play className="w-3.5 h-3.5 text-white fill-white ml-0.5" />
            </div>
          </div>
        )}
      </div>

      <div className="p-3 flex flex-col gap-1.5 min-w-0">
        <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 line-clamp-2 leading-snug">
          {source.title || displayTitle}
        </p>
        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span className="truncate">
            YouTube · Watch Tutorial ·{" "}
            <span className="font-mono tabular-nums">{String(index + 1).padStart(2, "0")}</span>
          </span>
          <ExternalLink className="w-3 h-3 text-slate-400 group-hover:text-rose-500 dark:text-slate-500 dark:group-hover:text-rose-400 shrink-0 transition-colors" />
        </div>
      </div>
    </a>
  );
}

// ----------------------------------------------------
// HELPER FUNCTIONS FOR UNIVERSAL LINK & SOURCES PARSING
// ----------------------------------------------------
function getDomain(urlStr: string): string {
  try {
    const url = new URL(urlStr);
    return url.hostname.replace("www.", "");
  } catch (e) {
    return "";
  }
}

function getWebsiteNameAndPublisher(
  urlStr: string,
  title?: string,
  siteNameOverride?: string,
  publisherOverride?: string
): { website: string; publisher: string } {
  if (siteNameOverride && siteNameOverride.trim()) {
    return {
      website: siteNameOverride.trim(),
      publisher: publisherOverride?.trim() || siteNameOverride.trim(),
    };
  }
  try {
    const url = new URL(urlStr);
    const domain = url.hostname.replace("www.", "").toLowerCase();

    if (domain.includes("youtube.com") || domain.includes("youtu.be")) return { website: "YouTube", publisher: "YouTube" };
    if (domain.includes("wikipedia.org")) return { website: "Wikipedia", publisher: "Wikimedia Foundation" };
    if (domain.includes("pw.live")) return { website: "Physics Wallah", publisher: "Physics Wallah" };
    if (domain.includes("byjus.com")) return { website: "BYJU'S", publisher: "BYJU'S" };
    if (domain.includes("khanacademy.org")) return { website: "Khan Academy", publisher: "Khan Academy" };
    if (domain.includes("vedantu.com")) return { website: "Vedantu", publisher: "Vedantu" };
    if (domain.includes("toppr.com")) return { website: "Toppr", publisher: "Toppr" };
    if (domain.includes("britannica.com")) return { website: "Britannica", publisher: "Encyclopaedia Britannica" };
    if (domain.includes("geeksforgeeks.org")) return { website: "GeeksforGeeks", publisher: "GeeksforGeeks" };
    if (domain.includes("freecodecamp.org")) return { website: "freeCodeCamp", publisher: "freeCodeCamp" };
    if (domain.includes("w3schools.com")) return { website: "W3Schools", publisher: "W3Schools" };
    if (domain.includes("github.com")) return { website: "GitHub", publisher: "GitHub, Inc." };
    if (domain.includes("stackoverflow.com")) return { website: "Stack Overflow", publisher: "Stack Overflow" };
    if (domain.includes("learn.microsoft.com")) return { website: "Microsoft Learn", publisher: "Microsoft" };
    if (domain.includes("developer.mozilla.org") || domain.includes("mdn")) return { website: "MDN Web Docs", publisher: "Mozilla" };
    if (domain.includes("python.org")) return { website: "Python Docs", publisher: "Python Software Foundation" };
    if (domain.includes("react.dev") || domain.includes("reactjs.org")) return { website: "React Docs", publisher: "Meta Open Source" };
    if (domain.includes("typescriptlang.org")) return { website: "TypeScript Docs", publisher: "Microsoft" };
    if (domain.includes("nodejs.org")) return { website: "Node.js Docs", publisher: "OpenJS Foundation" };
    if (domain.includes("openai.com")) return { website: "OpenAI", publisher: "OpenAI" };
    if (domain.includes("google.com")) return { website: "Google", publisher: "Google" };
    if (domain.includes("who.int")) return { website: "WHO", publisher: "World Health Organization" };
    if (domain.includes("nih.gov")) return { website: "NIH", publisher: "National Institutes of Health" };
    if (domain.includes("nhs.uk")) return { website: "NHS", publisher: "National Health Service" };
    if (domain.includes("cdc.gov")) return { website: "CDC", publisher: "Centers for Disease Control and Prevention" };

    if (domain.includes("vertexaisearch.cloud.google.com") && title && !/^https?:/i.test(title)) {
      return { website: title, publisher: publisherOverride || title };
    }

    const parts = domain.split(".");
    let defaultName = parts[0];
    if (defaultName.length <= 4 && parts[1]) {
      defaultName = parts[1];
    }
    const capitalized = defaultName.charAt(0).toUpperCase() + defaultName.slice(1);
    return { website: capitalized, publisher: publisherOverride || capitalized };
  } catch (e) {
    return { website: "Web Source", publisher: "Web Publisher" };
  }
}

function extractDate(urlStr: string, title?: string): string | undefined {
  try {
    const url = new URL(urlStr);
    const path = url.pathname;
    
    // Match /2025/07/15/ or /2025-07-15 or similar
    const dateMatch = path.match(/\/(\d{4})[/-](\d{2})[/-](\d{2})/);
    if (dateMatch) {
      return `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`;
    }
    const yearMonthMatch = path.match(/\/(\d{4})[/-](\d{2})/);
    if (yearMonthMatch) {
      return `${yearMonthMatch[1]}-${yearMonthMatch[2]}`;
    }
    const yearMatch = path.match(/\/(\d{4})\//);
    if (yearMatch) {
      const year = parseInt(yearMatch[1], 10);
      if (year >= 1990 && year <= 2027) {
        return `${year}`;
      }
    }
  } catch (e) {}

  if (title) {
    const titleMatch = title.match(/\b(19\d{2}|20[0-2]\d)\b/);
    if (titleMatch) {
      return titleMatch[1];
    }
  }

  return undefined;
}
