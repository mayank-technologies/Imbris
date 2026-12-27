/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  FlashcardRating,
  StudyFlashcard,
  StudyGoalProfile,
  StudyPack,
} from "../types";
import { safeStorage } from "./storage";

const GOAL_KEY_PREFIX = "imbris_study_goal_";

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getDaysRemaining(targetDate: string): number | null {
  if (!targetDate) return null;
  const target = new Date(`${targetDate}T23:59:59`);
  if (Number.isNaN(target.getTime())) return null;
  const diffMs = target.getTime() - Date.now();
  return Math.max(0, Math.ceil(diffMs / 86_400_000));
}

export function createDefaultStudyGoal(): StudyGoalProfile {
  const d = new Date();
  d.setDate(d.getDate() + 45);
  const targetDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;

  return {
    examName: "Semester Finals",
    examPreset: "College",
    targetDate,
    dailyCardGoal: 12,
    currentStreak: 0,
    bestStreak: 0,
    lastStudyDate: "",
    cardsReviewedToday: 0,
  };
}

export function loadStudyGoalForUser(uidKey: string): StudyGoalProfile {
  try {
    const key = `${GOAL_KEY_PREFIX}${(uidKey || "guest@nexa.ai").trim()}`;
    const raw = safeStorage.getItem(key);
    if (!raw) return createDefaultStudyGoal();
    const parsed = JSON.parse(raw) as Partial<StudyGoalProfile>;
    const today = getTodayIsoDate();
    const sameDay = parsed.lastStudyDate === today;

    // Preserve streak only if studied today or yesterday
    let streak = Number(parsed.currentStreak) || 0;
    if (parsed.lastStudyDate && parsed.lastStudyDate !== today) {
      const last = new Date(`${parsed.lastStudyDate}T00:00:00`).getTime();
      const now = new Date(`${today}T00:00:00`).getTime();
      const diffDays = Math.round((now - last) / 86_400_000);
      if (diffDays > 1) streak = 0;
    }

    return {
      ...createDefaultStudyGoal(),
      ...parsed,
      currentStreak: streak,
      bestStreak: Math.max(streak, Number(parsed.bestStreak) || 0),
      cardsReviewedToday: sameDay ? Number(parsed.cardsReviewedToday) || 0 : 0,
    };
  } catch {
    return createDefaultStudyGoal();
  }
}

export function saveStudyGoalForUser(
  uidKey: string,
  goal: StudyGoalProfile
): StudyGoalProfile {
  try {
    const key = `${GOAL_KEY_PREFIX}${(uidKey || "guest@nexa.ai").trim()}`;
    safeStorage.setItem(key, JSON.stringify(goal));
  } catch {}
  return goal;
}

export function recordCardReviewInGoal(
  prev: StudyGoalProfile,
  cardsDelta = 1
): StudyGoalProfile {
  const today = getTodayIsoDate();
  const isNewDay = prev.lastStudyDate !== today;

  let nextStreak = prev.currentStreak;
  if (isNewDay) {
    if (!prev.lastStudyDate) {
      nextStreak = 1;
    } else {
      const last = new Date(`${prev.lastStudyDate}T00:00:00`).getTime();
      const now = new Date(`${today}T00:00:00`).getTime();
      const diffDays = Math.round((now - last) / 86_400_000);
      nextStreak = diffDays === 1 ? prev.currentStreak + 1 : 1;
    }
  } else if (nextStreak === 0) {
    nextStreak = 1;
  }

  return {
    ...prev,
    currentStreak: nextStreak,
    bestStreak: Math.max(prev.bestStreak, nextStreak),
    lastStudyDate: today,
    cardsReviewedToday: (isNewDay ? 0 : prev.cardsReviewedToday) + cardsDelta,
  };
}

/**
 * Lightweight SM-2-style spaced repetition scheduler.
 */
export function scheduleFlashcardReview(
  card: StudyFlashcard,
  rating: FlashcardRating,
  nowMs = Date.now()
): StudyFlashcard {
  let ease = card.easeFactor || 2.5;
  let interval = card.intervalDays || 0;
  let reps = card.reps || 0;

  if (rating === "again") {
    reps = 0;
    interval = 0;
    ease = Math.max(1.3, Number((ease - 0.2).toFixed(2)));
    return {
      ...card,
      reps,
      intervalDays: 0,
      easeFactor: ease,
      lastRating: "again",
      // Due again in 10 minutes
      nextReviewAt: new Date(nowMs + 10 * 60_000).toISOString(),
    };
  }

  if (rating === "good") {
    reps += 1;
    if (reps === 1) interval = 1;
    else if (reps === 2) interval = 3;
    else interval = Math.max(4, Math.round(interval * ease));
    ease = Math.max(1.3, Number(ease.toFixed(2)));
  } else {
    // easy
    reps += 1;
    if (reps === 1) interval = 4;
    else interval = Math.max(5, Math.round(interval * ease * 1.3));
    ease = Math.min(3.2, Number((ease + 0.15).toFixed(2)));
  }

  return {
    ...card,
    reps,
    intervalDays: interval,
    easeFactor: ease,
    lastRating: rating,
    nextReviewAt: new Date(nowMs + interval * 86_400_000).toISOString(),
  };
}

export function countDueFlashcards(pack: StudyPack, nowMs = Date.now()): number {
  return (pack.flashcards || []).filter((c) => {
    const due = Date.parse(c.nextReviewAt);
    return Number.isNaN(due) || due <= nowMs || c.lastRating === "again";
  }).length;
}
