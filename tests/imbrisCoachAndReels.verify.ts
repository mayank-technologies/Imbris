/**
 * Verification tests for Daily AI Study & Exam Coach + Reel & Video Script Editor Studio.
 * Run with: npx tsx tests/imbrisCoachAndReels.verify.ts
 */

import assert from "node:assert/strict";
import {
  normalizeStudyCoachOptions,
  sanitizeStudyPack,
} from "../server/imbrisCoachEngine";
import {
  normalizeReelOptions,
  recalcSceneTimings,
  sanitizeReelProject,
} from "../server/imbrisReelsEngine";
import {
  countDueFlashcards,
  createDefaultStudyGoal,
  getDaysRemaining,
  recordCardReviewInGoal,
  scheduleFlashcardReview,
} from "../src/utils/studyCoachStorage";
import {
  buildReelPlainTextScript,
  buildReelSrtContent,
  formatTimecode,
} from "../src/utils/reelExport";

function run() {
  // 1. Study Coach options normalization
  const coachOpts = normalizeStudyCoachOptions({
    examPreset: "JEE / NEET",
    difficulty: "hard",
    language: "english",
    cardCount: 50,
  });
  assert.equal(coachOpts.examPreset, "JEE / NEET");
  assert.equal(coachOpts.difficulty, "hard");
  assert.equal(coachOpts.language, "english");
  assert.ok(coachOpts.cardCount <= 12 && coachOpts.cardCount >= 4);

  const defaultCoachOpts = normalizeStudyCoachOptions({});
  assert.equal(defaultCoachOpts.language, "english");

  // 2. Study Pack sanitization
  const pack = sanitizeStudyPack(
    {
      title: "Newton's Laws Revision",
      summary: "Quick crash pack covering all three laws and F=ma numericals.",
      keyTakeaways: ["F = ma", "Action equals opposite reaction"],
      mnemonics: ["I-F-R: Inertia, Force, Reaction"],
      checklist: ["Memorize definitions", "Solve 3 numericals"],
      flashcards: [
        { front: "Define 1st law", back: "Law of inertia", hint: "No net force", tag: "Concept" },
        { front: "Formula of 2nd law", back: "F = dp/dt = ma", tag: "Formula" },
      ],
      drillQuestions: [
        {
          question: "SI unit of force is?",
          options: ["Joule", "Newton", "Watt", "Pascal"],
          correctIndex: 1,
          explanation: "Force is measured in Newton (kg·m/s²).",
          tag: "Units",
        },
      ],
    },
    "Newton's Laws",
    coachOpts
  );
  assert.ok(pack, "sanitizeStudyPack should return a valid StudyPack");
  assert.equal(pack.flashcards.length, 2);
  assert.equal(pack.drillQuestions.length, 1);
  assert.equal(pack.checklist.length, 2);
  assert.equal(pack.checklist[0].done, false);

  // Invalid study pack should return null (no silent fake fallback)
  assert.equal(sanitizeStudyPack({}, "Topic", coachOpts), null);

  // 3. SM-2 scheduling & due counter
  const nowMs = Date.now();
  const baseCard = pack.flashcards[0];
  const ratedAgain = scheduleFlashcardReview(baseCard, "again", nowMs);
  assert.equal(ratedAgain.lastRating, "again");
  assert.equal(ratedAgain.reps, 0);
  assert.equal(ratedAgain.intervalDays, 0);

  const ratedGood = scheduleFlashcardReview(baseCard, "good", nowMs);
  assert.equal(ratedGood.lastRating, "good");
  assert.equal(ratedGood.reps, 1);
  assert.equal(ratedGood.intervalDays, 1);

  const ratedEasy = scheduleFlashcardReview(ratedGood, "easy", nowMs);
  assert.equal(ratedEasy.lastRating, "easy");
  assert.equal(ratedEasy.reps, 2);
  assert.ok(ratedEasy.intervalDays >= 5);

  const updatedPack = {
    ...pack,
    flashcards: [ratedAgain, ratedEasy],
  };
  assert.equal(countDueFlashcards(updatedPack, nowMs), 1);

  // 4. Streak goal tracking
  const goal = createDefaultStudyGoal();
  assert.ok((getDaysRemaining(goal.targetDate) ?? -1) >= 0);
  const g1 = recordCardReviewInGoal(goal, 2);
  assert.equal(g1.currentStreak, 1);
  assert.equal(g1.cardsReviewedToday, 2);
  const g2 = recordCardReviewInGoal(g1, 3);
  assert.equal(g2.currentStreak, 1);
  assert.equal(g2.cardsReviewedToday, 5);

  // Yesterday continuation
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yIso = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(
    yesterday.getDate()
  ).padStart(2, "0")}`;
  const gCont = recordCardReviewInGoal(
    { ...g2, lastStudyDate: yIso, currentStreak: 4, bestStreak: 4, cardsReviewedToday: 10 },
    1
  );
  assert.equal(gCont.currentStreak, 5);
  assert.equal(gCont.bestStreak, 5);
  assert.equal(gCont.cardsReviewedToday, 1);

  // 5. Reel Studio options, timings, sanitizer & SRT export
  const reelOpts = normalizeReelOptions({
    platform: "YouTube Short",
    durationSec: 30,
    tone: "Educational",
    language: "hinglish",
  });
  assert.equal(reelOpts.platform, "YouTube Short");
  assert.equal(reelOpts.durationSec, 30);

  const rawReel = {
    title: "3 Hostel Study Mistakes",
    hooks: [
      { label: "A", angle: "Curiosity", text: "Hostel ke 90% log ye galti karte hain." },
      { label: "B", angle: "Bold", text: "Tumhari neend nahi, ye habit marks gira rahi hai." },
    ],
    scenes: [
      {
        startSec: 0,
        endSec: 4,
        voiceover: "Hostel ke 90% log ye galti karte hain.",
        onScreenText: "3 Hostel Study Mistakes",
        visualDirection: "Close-up phone screen then face",
        audioCue: "Whoosh pop",
      },
      {
        startSec: 4,
        endSec: 10,
        voiceover: "Pehli galti: bed par baith ke padhai karna.",
        onScreenText: "1. Studying on bed",
        visualDirection: "Overhead bed desk contrast",
        audioCue: "Soft beat drop",
      },
    ],
    postCaption: "Save this before your next exam!",
    hashtags: ["hostel", "#exam"],
    ctaLine: "Share with your roommate.",
  };

  const reel = sanitizeReelProject(rawReel, "Hostel study mistakes", reelOpts);
  assert.ok(reel, "sanitizeReelProject should return a valid ReelProject");
  assert.equal(reel.hooks.length, 2);
  assert.equal(reel.scenes.length, 2);
  assert.deepEqual(reel.hashtags, ["#hostel", "#exam"]);

  // Invalid reel should return null (no silent fake fallback)
  assert.equal(sanitizeReelProject({}, "Empty idea", reelOpts), null);

  // Timing recalc
  const retimed = recalcSceneTimings([
    { ...reel.scenes[0], startSec: 10, endSec: 15 },
    { ...reel.scenes[1], startSec: 2, endSec: 6 },
  ]);
  assert.equal(retimed[0].startSec, 0);
  assert.equal(retimed[0].endSec, 5);
  assert.equal(retimed[1].startSec, 5);
  assert.equal(retimed[1].endSec, 9);

  // Export formatting
  assert.equal(formatTimecode(65), "1:05");
  const srt = buildReelSrtContent(reel);
  assert.ok(srt.includes("00:00:00,000 --> 00:00:04,000"));
  assert.ok(srt.includes("3 Hostel Study Mistakes"));

  const plain = buildReelPlainTextScript(reel);
  assert.ok(plain.includes("3 Hostel Study Mistakes"));
  assert.ok(plain.includes("HOOK (A - Curiosity):"));

  console.log("✅ All Study Coach & Reel Studio verification checks passed.");
}

run();
