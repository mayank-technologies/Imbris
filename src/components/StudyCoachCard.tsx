/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Flame,
  HelpCircle,
  Layers,
  Maximize2,
  MessageSquarePlus,
  RotateCcw,
  Sparkles,
  Target,
  ThumbsUp,
  X,
  Zap,
} from "lucide-react";
import type {
  FlashcardRating,
  StudyFlashcard,
  StudyGoalProfile,
  StudyPack,
} from "../types";
import {
  countDueFlashcards,
  getDaysRemaining,
  scheduleFlashcardReview,
} from "../utils/studyCoachStorage";

type StudyTab = "overview" | "flashcards" | "drill" | "weak";
type CardFilter = "all" | "due" | "weak";

interface StudyCoachCardProps {
  pack: StudyPack;
  goalProfile?: StudyGoalProfile;
  onUpdatePack: (next: StudyPack) => void;
  onRecordReview?: (cardsDelta?: number) => void;
  onAskCoach?: (prompt: string) => void;
  onMistakeEvent?: (evt: {
    source: "flashcard" | "mcq";
    tag: string;
    question: string;
    answerHint: string;
  }) => void;
  onMasteredTag?: (tag: string) => void;
  defaultExpanded?: boolean;
}

export function StudyCoachCard({
  pack,
  goalProfile,
  onUpdatePack,
  onRecordReview,
  onAskCoach,
  onMistakeEvent,
  onMasteredTag,
  defaultExpanded = false,
}: StudyCoachCardProps) {
  const [activeTab, setActiveTab] = useState<StudyTab>("overview");
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);

  // Flashcard state
  const [cardFilter, setCardFilter] = useState<CardFilter>("all");
  const [cardIndex, setCardIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [sessionReviewed, setSessionReviewed] = useState(0);

  // Drill state
  const [drillIndex, setDrillIndex] = useState(0);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number>>({});
  const [drillFinished, setDrillFinished] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);

  const dueCount = useMemo(() => countDueFlashcards(pack), [pack]);
  const completedChecklist = useMemo(
    () => (pack.checklist || []).filter((item) => item.done).length,
    [pack.checklist]
  );

  const weakCards = useMemo(
    () => (pack.flashcards || []).filter((c) => c.lastRating === "again"),
    [pack.flashcards]
  );

  const missedDrillQuestions = useMemo(() => {
    return (pack.drillQuestions || []).filter((q) => {
      const picked = selectedAnswers[q.id];
      return picked !== undefined && picked !== q.correctIndex;
    });
  }, [pack.drillQuestions, selectedAnswers]);

  const weakTags = useMemo(() => {
    const tagSet = new Set<string>();
    for (const c of weakCards) {
      if (c.tag?.trim()) tagSet.add(c.tag.trim());
    }
    for (const q of missedDrillQuestions) {
      if (q.tag?.trim()) tagSet.add(q.tag.trim());
    }
    return Array.from(tagSet);
  }, [weakCards, missedDrillQuestions]);

  const filteredCards = useMemo<StudyFlashcard[]>(() => {
    const all = pack.flashcards || [];
    const nowMs = Date.now();
    if (cardFilter === "weak") {
      return all.filter((c) => c.lastRating === "again");
    }
    if (cardFilter === "due") {
      return all.filter((c) => {
        const due = Date.parse(c.nextReviewAt);
        return Number.isNaN(due) || due <= nowMs || c.lastRating === "again";
      });
    }
    return all;
  }, [pack.flashcards, cardFilter]);

  useEffect(() => {
    if (cardIndex >= filteredCards.length && filteredCards.length > 0) {
      setCardIndex(0);
    }
  }, [filteredCards.length, cardIndex]);

  const currentCard = filteredCards[cardIndex] || null;
  const currentQuestion = (pack.drillQuestions || [])[drillIndex] || null;

  const daysRemaining = goalProfile ? getDaysRemaining(goalProfile.targetDate) : null;

  const handleToggleChecklist = useCallback(
    (itemId: string) => {
      const nextChecklist = (pack.checklist || []).map((item) =>
        item.id === itemId ? { ...item, done: !item.done } : item
      );
      onUpdatePack({
        ...pack,
        checklist: nextChecklist,
        updatedAt: new Date().toISOString(),
      });
    },
    [onUpdatePack, pack]
  );

  const handleRateCard = useCallback(
    (rating: FlashcardRating) => {
      if (!currentCard) return;
      const updatedCard = scheduleFlashcardReview(currentCard, rating);
      const nextCards = (pack.flashcards || []).map((c) =>
        c.id === updatedCard.id ? updatedCard : c
      );
      onUpdatePack({
        ...pack,
        flashcards: nextCards,
        updatedAt: new Date().toISOString(),
      });
      onRecordReview?.(1);
      if (rating === "again") {
        onMistakeEvent?.({
          source: "flashcard",
          tag: currentCard.tag || pack.examTag || pack.topic || "General",
          question: currentCard.front,
          answerHint: currentCard.back,
        });
      } else if (rating === "easy") {
        onMasteredTag?.(currentCard.tag || pack.examTag || pack.topic || "General");
      }
      setSessionReviewed((n) => n + 1);
      setIsFlipped(false);
      setShowHint(false);
      if (filteredCards.length > 1) {
        setCardIndex((prev) => (prev + 1) % filteredCards.length);
      }
    },
    [
      currentCard,
      filteredCards.length,
      onMasteredTag,
      onMistakeEvent,
      onRecordReview,
      onUpdatePack,
      pack,
    ]
  );

  // Keyboard shortcuts for flashcards (Space flip, 1/2/3 rate)
  useEffect(() => {
    if (activeTab !== "flashcards" || !currentCard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      const inFocusScope =
        isExpanded ||
        (rootRef.current && rootRef.current.contains(document.activeElement));
      if (!inFocusScope) return;

      if (e.code === "Space") {
        e.preventDefault();
        setIsFlipped((prev) => !prev);
      } else if (isFlipped && e.key === "1") {
        e.preventDefault();
        handleRateCard("again");
      } else if (isFlipped && e.key === "2") {
        e.preventDefault();
        handleRateCard("good");
      } else if (isFlipped && e.key === "3") {
        e.preventDefault();
        handleRateCard("easy");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setIsFlipped(false);
        setShowHint(false);
        setCardIndex((prev) => (prev + 1) % Math.max(1, filteredCards.length));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setIsFlipped(false);
        setShowHint(false);
        setCardIndex(
          (prev) =>
            (prev - 1 + Math.max(1, filteredCards.length)) %
            Math.max(1, filteredCards.length)
        );
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTab, currentCard, filteredCards.length, handleRateCard, isExpanded, isFlipped]);

  useEffect(() => {
    if (!isExpanded) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsExpanded(false);
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [isExpanded]);

  const handleSelectOption = (questionId: string, optionIndex: number) => {
    if (selectedAnswers[questionId] !== undefined) return;
    setSelectedAnswers((prev) => ({ ...prev, [questionId]: optionIndex }));
    const q = (pack.drillQuestions || []).find((item) => item.id === questionId);
    if (q) {
      const tag = q.tag || pack.examTag || pack.topic || "General";
      if (optionIndex !== q.correctIndex) {
        onMistakeEvent?.({
          source: "mcq",
          tag,
          question: q.question,
          answerHint: q.explanation || q.options[q.correctIndex] || "",
        });
      } else {
        onMasteredTag?.(tag);
      }
    }
  };

  const handleResetDrill = () => {
    setSelectedAnswers({});
    setDrillIndex(0);
    setDrillFinished(false);
  };

  const drillTotal = (pack.drillQuestions || []).length;
  const drillAnsweredCount = Object.keys(selectedAnswers).length;
  const drillCorrectCount = (pack.drillQuestions || []).filter(
    (q) => selectedAnswers[q.id] === q.correctIndex
  ).length;
  const drillAccuracy =
    drillTotal > 0 ? Math.round((drillCorrectCount / drillTotal) * 100) : 0;

  const handleAskWeakExplain = (focusTopic?: string) => {
    if (!onAskCoach) return;
    const targetLabel =
      focusTopic ||
      (weakTags.length > 0 ? weakTags.join(", ") : pack.topic || pack.title);
    const langHint =
      pack.language === "hinglish"
        ? "in simple Hinglish with everyday examples and a quick memory trick"
        : "in simple clear English with concrete examples and a quick memory trick";
    onAskCoach(
      `Re-explain my weak spot "${targetLabel}" from "${pack.title}" (${pack.examTag}) ${langHint}. Include 2 quick practice questions.`
    );
  };

  const handleRedrillWeak = () => {
    setCardFilter("weak");
    setCardIndex(0);
    setIsFlipped(false);
    setShowHint(false);
    setActiveTab("flashcards");
  };

  const tabs: Array<{ id: StudyTab; label: string; count?: number }> = [
    { id: "overview", label: "Overview" },
    { id: "flashcards", label: "Flashcards", count: dueCount },
    { id: "drill", label: "Exam Drill", count: drillTotal },
    {
      id: "weak",
      label: "Weak Spots",
      count: weakCards.length + missedDrillQuestions.length,
    },
  ];

  const renderBody = (expanded: boolean) => (
    <div
      ref={expanded ? modalRef : rootRef}
      tabIndex={-1}
      className={`flex flex-col outline-none ${
        expanded
          ? "h-full bg-white dark:bg-[#1E1D1B]"
          : "rounded-2xl border border-slate-200/90 dark:border-[#3A3835]/90 bg-white dark:bg-[#262624] overflow-hidden"
      }`}
    >
      {/* Header */}
      <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-slate-200/80 dark:border-[#3A3835]/80">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="text-[16px] font-semibold tracking-tight text-slate-900 dark:text-slate-100 leading-snug truncate">
              {pack.title}
            </h3>
            <p className="mt-1 text-[12px] text-slate-500 dark:text-[#A8A49B] flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-normal">
              <span className="font-medium text-[#C96A3D]">{pack.examTag}</span>
              <span aria-hidden="true">·</span>
              <span className="capitalize">{pack.difficulty}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {(pack.flashcards || []).length} cards
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                {dueCount} due today
              </span>
              {goalProfile && goalProfile.currentStreak > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums text-amber-600 dark:text-amber-400">
                    <Flame className="w-3 h-3" />
                    {goalProfile.currentStreak}d streak
                  </span>
                </>
              )}
              {daysRemaining !== null && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {daysRemaining}d to exam
                  </span>
                </>
              )}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {!expanded ? (
              <button
                type="button"
                onClick={() => setIsExpanded(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#302F2C]/80 transition-colors cursor-pointer"
                title="Open distraction-free revision"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Expand</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setIsExpanded(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#302F2C] transition-colors cursor-pointer"
                aria-label="Close expanded study view"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Underline Tab Bar */}
        <div
          role="tablist"
          className="mt-3 -mb-3 flex items-center gap-4 sm:gap-5 overflow-x-auto no-scrollbar"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`relative pb-2.5 text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer flex items-center gap-1.5 ${
                  active
                    ? "text-slate-900 dark:text-white"
                    : "text-slate-500 dark:text-[#A8A49B] hover:text-slate-800 dark:hover:text-slate-200"
                }`}
              >
                <span>{tab.label}</span>
                {typeof tab.count === "number" && tab.count > 0 && (
                  <span
                    className={`font-mono tabular-nums text-[11px] ${
                      tab.id === "weak" && tab.count > 0
                        ? "text-[#C96A3D]"
                        : "text-slate-400 dark:text-slate-500"
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
                {active && (
                  <motion.span
                    layoutId={`study-tab-indicator-${pack.id}-${expanded ? "modal" : "inline"}`}
                    transition={{ type: "spring", stiffness: 460, damping: 36 }}
                    className="absolute left-0 right-0 bottom-0 h-[2px] bg-[#C96A3D] rounded-full"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab Content */}
      <div
        className={`p-4 sm:p-5 ${
          expanded ? "flex-1 overflow-y-auto max-w-4xl w-full mx-auto" : ""
        }`}
      >
        <AnimatePresence mode="wait">
          {activeTab === "overview" && (
            <motion.div
              key="overview"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="space-y-5"
            >
              <p className="text-[14px] leading-relaxed text-slate-700 dark:text-slate-300">
                {pack.summary}
              </p>

              {(pack.keyTakeaways || []).length > 0 && (
                <div>
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#A8A49B] mb-2">
                    <BookOpen className="w-3.5 h-3.5 text-[#C96A3D]" />
                    <span>Key Takeaways</span>
                  </div>
                  <ul className="space-y-1.5">
                    {pack.keyTakeaways.map((point, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2.5 text-[13.5px] leading-relaxed text-slate-700 dark:text-slate-200"
                      >
                        <span className="mt-2 w-1.5 h-1.5 rounded-full bg-[#C96A3D]/80 shrink-0" />
                        <span>{point}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {(pack.mnemonics || []).length > 0 && (
                <div className="pt-3 border-t border-slate-100 dark:border-[#3A3835]/80">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#A8A49B] mb-2">
                    <Sparkles className="w-3.5 h-3.5 text-[#C96A3D]" />
                    <span>Memory Tricks</span>
                  </div>
                  <div className="space-y-2">
                    {pack.mnemonics.map((m, idx) => (
                      <p
                        key={idx}
                        className="text-[13px] leading-relaxed text-slate-700 dark:text-slate-300 pl-3 border-l-2 border-[#C96A3D]/40"
                      >
                        {m}
                      </p>
                    ))}
                  </div>
                </div>
              )}

              {(pack.checklist || []).length > 0 && (
                <div className="pt-3 border-t border-slate-100 dark:border-[#3A3835]/80">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#A8A49B]">
                      <Target className="w-3.5 h-3.5 text-[#C96A3D]" />
                      <span>Revision Checklist</span>
                    </div>
                    <span className="text-[12px] font-mono tabular-nums text-slate-500 dark:text-[#A8A49B]">
                      {completedChecklist}/{pack.checklist.length} done
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
                    {pack.checklist.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleToggleChecklist(item.id)}
                        className="w-full py-2 flex items-start gap-2.5 text-left hover:bg-slate-50 dark:hover:bg-[#302F2C]/40 rounded-md px-1.5 -mx-1.5 transition-colors cursor-pointer"
                      >
                        {item.done ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                        ) : (
                          <Circle className="w-4 h-4 text-slate-300 dark:text-slate-600 mt-0.5 shrink-0" />
                        )}
                        <span
                          className={`text-[13.5px] leading-snug ${
                            item.done
                              ? "line-through text-slate-400 dark:text-slate-500"
                              : "text-slate-700 dark:text-slate-200"
                          }`}
                        >
                          {item.text}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="pt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab("flashcards")}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[13px] font-medium bg-[#C96A3D] hover:bg-[#b85e33] text-white transition-colors cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Start Flashcards</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("drill")}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[13px] font-medium border border-slate-200 dark:border-[#4A4742] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#302F2C] transition-colors cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>Take Exam Drill</span>
                </button>
              </div>
            </motion.div>
          )}

          {activeTab === "flashcards" && (
            <motion.div
              key="flashcards"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="space-y-4"
            >
              {/* Filter strip + progress */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <div className="flex items-center gap-3">
                  {(
                    [
                      { id: "all", label: `All (${(pack.flashcards || []).length})` },
                      { id: "due", label: `Due (${dueCount})` },
                      { id: "weak", label: `Weak (${weakCards.length})` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setCardFilter(f.id);
                        setCardIndex(0);
                        setIsFlipped(false);
                        setShowHint(false);
                      }}
                      className={`font-medium transition-colors cursor-pointer pb-0.5 ${
                        cardFilter === f.id
                          ? "text-[#C96A3D] border-b border-[#C96A3D]"
                          : "text-slate-500 dark:text-[#A8A49B] hover:text-slate-800 dark:hover:text-slate-200"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <div className="font-mono tabular-nums text-slate-500 dark:text-[#A8A49B] flex items-center gap-2">
                  {sessionReviewed > 0 && <span>{sessionReviewed} reviewed</span>}
                  {filteredCards.length > 0 && (
                    <span>
                      {cardIndex + 1} / {filteredCards.length}
                    </span>
                  )}
                </div>
              </div>

              {!currentCard ? (
                <div className="py-10 text-center border border-dashed border-slate-200 dark:border-[#4A4742] rounded-xl">
                  <CheckCircle2 className="w-6 h-6 text-emerald-500 mx-auto mb-2" />
                  <p className="text-[14px] font-medium text-slate-800 dark:text-slate-200">
                    {cardFilter === "weak"
                      ? "No weak cards right now."
                      : "All cards in this filter are caught up."}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setCardFilter("all");
                      setCardIndex(0);
                    }}
                    className="mt-3 text-[13px] font-medium text-[#C96A3D] hover:underline cursor-pointer"
                  >
                    Show all flashcards
                  </button>
                </div>
              ) : (
                <>
                  {/* Interactive Flip Card */}
                  <button
                    type="button"
                    onClick={() => setIsFlipped((prev) => !prev)}
                    className={`w-full text-left rounded-xl border border-slate-200 dark:border-[#4A4742]/90 bg-slate-50/70 dark:bg-[#1E1D1B] transition-colors cursor-pointer ${
                      expanded ? "min-h-[260px] p-7 sm:p-9" : "min-h-[190px] p-5 sm:p-6"
                    } flex flex-col justify-between focus:outline-none focus:ring-2 focus:ring-[#C96A3D]/40`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-[#A8A49B]">
                      <span>{isFlipped ? "Answer" : "Prompt"}</span>
                      <span className="truncate">{currentCard.tag}</span>
                    </div>

                    <AnimatePresence mode="wait">
                      <motion.div
                        key={`${currentCard.id}-${isFlipped ? "back" : "front"}`}
                        initial={{ opacity: 0, rotateX: -12, y: 4 }}
                        animate={{ opacity: 1, rotateX: 0, y: 0 }}
                        exit={{ opacity: 0, rotateX: 12, y: -4 }}
                        transition={{ duration: 0.17 }}
                        className="my-5"
                      >
                        <p
                          className={`${
                            expanded ? "text-[20px]" : "text-[16px]"
                          } font-medium leading-relaxed text-slate-900 dark:text-slate-100 whitespace-pre-line`}
                        >
                          {isFlipped ? currentCard.back : currentCard.front}
                        </p>
                      </motion.div>
                    </AnimatePresence>

                    <div className="flex items-center justify-between gap-2 text-[12px] text-slate-500 dark:text-[#A8A49B]">
                      <span>
                        {isFlipped
                          ? "Rate recall below · keys 1 / 2 / 3"
                          : "Tap or press Space to flip"}
                      </span>
                      {currentCard.lastRating && (
                        <span className="font-mono capitalize text-slate-500 dark:text-[#A8A49B]">
                          Last: {currentCard.lastRating}
                        </span>
                      )}
                    </div>
                  </button>

                  {/* Hint toggle + Navigation */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {currentCard.hint && !isFlipped && (
                        <button
                          type="button"
                          onClick={() => setShowHint((h) => !h)}
                          className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] transition-colors cursor-pointer"
                        >
                          <HelpCircle className="w-3.5 h-3.5" />
                          <span>{showHint ? "Hide hint" : "Show hint"}</span>
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setIsFlipped(false);
                          setShowHint(false);
                          setCardIndex(
                            (prev) =>
                              (prev - 1 + filteredCards.length) %
                              filteredCards.length
                          );
                        }}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-[#4A4742] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#302F2C] cursor-pointer"
                        aria-label="Previous card"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsFlipped(false);
                          setShowHint(false);
                          setCardIndex(
                            (prev) => (prev + 1) % filteredCards.length
                          );
                        }}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-[#4A4742] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#302F2C] cursor-pointer"
                        aria-label="Next card"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {showHint && currentCard.hint && !isFlipped && (
                    <p className="text-[13px] text-slate-600 dark:text-slate-300 pl-3 border-l-2 border-amber-400/70">
                      Hint: {currentCard.hint}
                    </p>
                  )}

                  {/* Rating Controls (paired icon + text labels, zero hue-only states) */}
                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleRateCard("again")}
                      className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[13px] font-medium transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Again</span>
                      <span className="hidden sm:inline font-mono text-[11px] opacity-70">
                        1
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRateCard("good")}
                      className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-lg border border-amber-200 dark:border-amber-900/60 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-[13px] font-medium transition-colors cursor-pointer"
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                      <span>Good</span>
                      <span className="hidden sm:inline font-mono text-[11px] opacity-70">
                        2
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRateCard("easy")}
                      className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-lg border border-emerald-200 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-[13px] font-medium transition-colors cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Easy</span>
                      <span className="hidden sm:inline font-mono text-[11px] opacity-70">
                        3
                      </span>
                    </button>
                  </div>
                </>
              )}
            </motion.div>
          )}

          {activeTab === "drill" && (
            <motion.div
              key="drill"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="space-y-4"
            >
              {drillTotal === 0 ? (
                <p className="text-[13.5px] text-slate-500 dark:text-[#A8A49B] py-6 text-center">
                  No drill questions generated for this pack.
                </p>
              ) : drillFinished ? (
                <div className="space-y-4 py-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200 dark:border-[#3A3835]">
                    <div>
                      <p className="text-[12px] uppercase tracking-wider text-slate-500 dark:text-[#A8A49B]">
                        Drill Result
                      </p>
                      <p className="text-[28px] font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                        {drillCorrectCount}/{drillTotal}{" "}
                        <span className="text-[16px] text-[#C96A3D]">
                          ({drillAccuracy}%)
                        </span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleResetDrill}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#4A4742] text-[12.5px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#302F2C] cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Retry Drill</span>
                    </button>
                  </div>

                  {missedDrillQuestions.length > 0 ? (
                    <div className="space-y-2.5">
                      <p className="text-[13px] font-medium text-slate-700 dark:text-slate-200">
                        Missed questions ({missedDrillQuestions.length})
                      </p>
                      {missedDrillQuestions.map((q) => (
                        <div
                          key={q.id}
                          className="pb-2.5 border-b border-slate-100 dark:border-[#3A3835]/80 last:border-0 text-[13px] space-y-1"
                        >
                          <p className="font-medium text-slate-800 dark:text-slate-100">
                            {q.question}
                          </p>
                          <p className="text-emerald-700 dark:text-emerald-400">
                            Correct: {q.options[q.correctIndex]}
                          </p>
                          <p className="text-slate-500 dark:text-[#A8A49B]">
                            {q.explanation}
                          </p>
                        </div>
                      ))}
                      {onAskCoach && (
                        <button
                          type="button"
                          onClick={() => handleAskWeakExplain()}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#C96A3D] hover:bg-[#b85e33] text-white text-[13px] font-medium transition-colors cursor-pointer"
                        >
                          <MessageSquarePlus className="w-3.5 h-3.5" />
                          <span>Ask Coach to Re-explain</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className="text-[14px] text-emerald-700 dark:text-emerald-400 font-medium">
                      Clean sweep! Every question answered correctly.
                    </p>
                  )}
                </div>
              ) : (
                currentQuestion && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between text-[12px] text-slate-500 dark:text-[#A8A49B]">
                      <span className="truncate font-medium text-slate-600 dark:text-slate-300">
                        {currentQuestion.tag}
                      </span>
                      <span className="font-mono tabular-nums">
                        Q{drillIndex + 1} / {drillTotal} · {drillCorrectCount}{" "}
                        correct
                      </span>
                    </div>

                    <p className="text-[15px] font-medium leading-snug text-slate-900 dark:text-slate-100">
                      {currentQuestion.question}
                    </p>

                    <div className="space-y-2">
                      {currentQuestion.options.map((opt, idx) => {
                        const picked = selectedAnswers[currentQuestion.id];
                        const isAnswered = picked !== undefined;
                        const isPicked = picked === idx;
                        const isRight = idx === currentQuestion.correctIndex;

                        let styleClass =
                          "border-slate-200 dark:border-[#4A4742] text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#302F2C]/60";
                        if (isAnswered) {
                          if (isRight) {
                            styleClass =
                              "border-emerald-400 dark:border-emerald-700 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200";
                          } else if (isPicked && !isRight) {
                            styleClass =
                              "border-rose-400 dark:border-rose-700 bg-rose-50/70 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200";
                          } else {
                            styleClass =
                              "border-slate-200/70 dark:border-[#3A3835] text-slate-400 dark:text-slate-500";
                          }
                        }

                        return (
                          <button
                            key={idx}
                            type="button"
                            disabled={isAnswered}
                            onClick={() =>
                              handleSelectOption(currentQuestion.id, idx)
                            }
                            className={`w-full text-left px-3.5 py-2.5 rounded-lg border text-[13.5px] transition-colors flex items-start gap-2.5 ${
                              isAnswered ? "cursor-default" : "cursor-pointer"
                            } ${styleClass}`}
                          >
                            <span className="font-mono text-[12px] mt-0.5 shrink-0 opacity-75">
                              {String.fromCharCode(65 + idx)}.
                            </span>
                            <span className="flex-1">{opt}</span>
                            {isAnswered && isRight && (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                            )}
                            {isAnswered && isPicked && !isRight && (
                              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {selectedAnswers[currentQuestion.id] !== undefined && (
                      <div className="pt-2 space-y-3">
                        <p className="text-[13px] leading-relaxed text-slate-600 dark:text-slate-300 pl-3 border-l-2 border-[#C96A3D]/60">
                          {currentQuestion.explanation}
                        </p>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] font-mono tabular-nums text-slate-500 dark:text-[#A8A49B]">
                            {drillAnsweredCount}/{drillTotal} answered
                          </span>
                          {drillIndex < drillTotal - 1 ? (
                            <button
                              type="button"
                              onClick={() => setDrillIndex((i) => i + 1)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#C96A3D] hover:bg-[#b85e33] text-white text-[13px] font-medium cursor-pointer"
                            >
                              <span>Next Question</span>
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setDrillFinished(true)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#C96A3D] hover:bg-[#b85e33] text-white text-[13px] font-medium cursor-pointer"
                            >
                              <span>See Result</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )
              )}
            </motion.div>
          )}

          {activeTab === "weak" && (
            <motion.div
              key="weak"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="space-y-4"
            >
              {weakCards.length === 0 && missedDrillQuestions.length === 0 ? (
                <div className="py-8 text-center border border-dashed border-slate-200 dark:border-[#4A4742] rounded-xl">
                  <CheckCircle2 className="w-6 h-6 text-emerald-500 mx-auto mb-2" />
                  <p className="text-[14px] font-medium text-slate-800 dark:text-slate-200">
                    No weak spots flagged yet
                  </p>
                  <p className="text-[12.5px] text-slate-500 dark:text-[#A8A49B] mt-1">
                    Rate tough flashcards “Again” or complete an Exam Drill to
                    surface topics to revise.
                  </p>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-[#3A3835]">
                    <p className="text-[13px] text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                      {weakCards.length} weak card{weakCards.length === 1 ? "" : "s"} ·{" "}
                      {missedDrillQuestions.length} missed drill
                      {missedDrillQuestions.length === 1 ? "" : "s"}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      {weakCards.length > 0 && (
                        <button
                          type="button"
                          onClick={handleRedrillWeak}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#4A4742] text-[12.5px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#302F2C] cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Re-drill Weak Cards</span>
                        </button>
                      )}
                      {onAskCoach && (
                        <button
                          type="button"
                          onClick={() => handleAskWeakExplain()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b85e33] text-white text-[12.5px] font-medium cursor-pointer"
                        >
                          <MessageSquarePlus className="w-3.5 h-3.5" />
                          <span>Ask Coach to Re-explain</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {weakTags.length > 0 && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px]">
                      <span className="text-slate-500 dark:text-[#A8A49B] font-medium">
                        Focus tags:
                      </span>
                      {weakTags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => handleAskWeakExplain(tag)}
                          className="text-[#C96A3D] hover:underline font-medium cursor-pointer"
                        >
                          {tag}
                        </button>
                      ))}
                    </div>
                  )}

                  {weakCards.length > 0 && (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {weakCards.map((c) => (
                        <div key={c.id} className="py-2.5 text-[13px] space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-medium text-slate-800 dark:text-slate-100">
                              {c.front}
                            </p>
                            <span className="text-[11px] text-rose-600 dark:text-rose-400 shrink-0">
                              Needs review
                            </span>
                          </div>
                          <p className="text-slate-500 dark:text-[#A8A49B] line-clamp-2">
                            {c.back}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );

  return (
    <>
      {renderBody(false)}

      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-[120] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-6"
            onClick={() => setIsExpanded(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 10 }}
              transition={{ type: "spring", stiffness: 380, damping: 32 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-4xl h-[92vh] max-h-[840px] rounded-2xl overflow-hidden border border-slate-200 dark:border-[#3A3835] shadow-2xl bg-white dark:bg-[#1E1D1B]"
            >
              {renderBody(true)}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
