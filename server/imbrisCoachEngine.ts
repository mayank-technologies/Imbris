/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { extractJsonFromText, generateUnifiedContent } from "./aiProvider.js";
import type {
  StudyChecklistItem,
  StudyCoachOptions,
  StudyDrillQuestion,
  StudyExamPreset,
  StudyFlashcard,
  StudyPack,
} from "../src/types.js";

const ALLOWED_EXAMS = new Set<StudyExamPreset>([
  "Boards",
  "JEE / NEET",
  "UPSC",
  "College",
  "Interview",
  "Custom",
]);

const ALLOWED_DIFF = new Set<"easy" | "medium" | "hard">([
  "easy",
  "medium",
  "hard",
]);

export function normalizeStudyCoachOptions(raw: any): StudyCoachOptions {
  const obj = raw && typeof raw === "object" ? raw : {};
  const examPreset: StudyExamPreset =
    typeof obj.examPreset === "string" && ALLOWED_EXAMS.has(obj.examPreset as StudyExamPreset)
      ? (obj.examPreset as StudyExamPreset)
      : "College";
  const difficulty: "easy" | "medium" | "hard" =
    typeof obj.difficulty === "string" && ALLOWED_DIFF.has(obj.difficulty as any)
      ? obj.difficulty
      : "medium";
  const language: "english" | "hinglish" =
    obj.language === "hinglish" ? "hinglish" : "english";
  const rawCount = Number(obj.cardCount);
  const cardCount = Number.isFinite(rawCount)
    ? Math.max(4, Math.min(10, Math.round(rawCount)))
    : 6;

  return { examPreset, difficulty, language, cardCount };
}

function cleanStr(val: unknown, maxLen: number, fallback = ""): string {
  if (typeof val !== "string") return fallback;
  const trimmed = val.replace(/\s+/g, " ").trim();
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

export function sanitizeStudyPack(
  raw: any,
  prompt: string,
  options: StudyCoachOptions
): StudyPack | null {
  if (!raw || typeof raw !== "object") return null;

  const nowIso = new Date().toISOString();
  const idPrefix = `sp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  const rawCards = Array.isArray(raw.flashcards) ? raw.flashcards : [];
  const flashcards: StudyFlashcard[] = rawCards
    .slice(0, 12)
    .map((c: any, idx: number): StudyFlashcard | null => {
      const front = cleanStr(c?.front, 260);
      const back = cleanStr(c?.back, 420);
      if (!front || !back) return null;
      return {
        id: `${idPrefix}-fc-${idx + 1}`,
        front,
        back,
        hint: cleanStr(c?.hint, 160) || undefined,
        tag: cleanStr(c?.tag, 36, "Core Concept"),
        intervalDays: 0,
        easeFactor: 2.5,
        nextReviewAt: nowIso,
        reps: 0,
      };
    })
    .filter((c: StudyFlashcard | null): c is StudyFlashcard => Boolean(c));

  const rawQuestions = Array.isArray(raw.drillQuestions) ? raw.drillQuestions : [];
  const drillQuestions: StudyDrillQuestion[] = rawQuestions
    .slice(0, 8)
    .map((q: any, idx: number): StudyDrillQuestion | null => {
      const question = cleanStr(q?.question, 320);
      const opts = Array.isArray(q?.options)
        ? q.options
            .map((o: unknown) => cleanStr(o, 180))
            .filter((o: string) => o.length > 0)
            .slice(0, 4)
        : [];
      if (!question || opts.length < 2) return null;
      const rawIdx = Number(q?.correctIndex);
      const correctIndex =
        Number.isInteger(rawIdx) && rawIdx >= 0 && rawIdx < opts.length ? rawIdx : 0;
      return {
        id: `${idPrefix}-q-${idx + 1}`,
        question,
        options: opts,
        correctIndex,
        explanation: cleanStr(q?.explanation, 360, "Review this concept on the flashcards tab."),
        tag: cleanStr(q?.tag, 36, "Practice"),
      };
    })
    .filter((q: StudyDrillQuestion | null): q is StudyDrillQuestion => Boolean(q));

  if (flashcards.length < 2 && drillQuestions.length < 1) {
    return null;
  }

  const keyTakeaways = Array.isArray(raw.keyTakeaways)
    ? raw.keyTakeaways
        .map((t: unknown) => cleanStr(t, 240))
        .filter((t: string) => t.length > 0)
        .slice(0, 6)
    : [];

  const mnemonics = Array.isArray(raw.mnemonics)
    ? raw.mnemonics
        .map((m: unknown) => cleanStr(m, 220))
        .filter((m: string) => m.length > 0)
        .slice(0, 4)
    : [];

  const rawChecklist = Array.isArray(raw.checklist) ? raw.checklist : [];
  const checklist: StudyChecklistItem[] = rawChecklist
    .slice(0, 6)
    .map((item: any, idx: number) => {
      const text = typeof item === "string" ? cleanStr(item, 160) : cleanStr(item?.text, 160);
      if (!text) return null;
      return {
        id: `${idPrefix}-chk-${idx + 1}`,
        text,
        done: false,
      };
    })
    .filter((x: StudyChecklistItem | null): x is StudyChecklistItem => Boolean(x));

  if (checklist.length === 0) {
    checklist.push(
      { id: `${idPrefix}-chk-1`, text: "Read the summary and mnemonics once", done: false },
      { id: `${idPrefix}-chk-2`, text: `Complete all ${flashcards.length} flashcards`, done: false },
      { id: `${idPrefix}-chk-3`, text: "Score 80%+ on the Exam Drill", done: false }
    );
  }

  return {
    id: idPrefix,
    title: cleanStr(raw.title, 72, prompt.slice(0, 56) || "Daily Study Pack"),
    topic: cleanStr(prompt, 120, "Study Topic"),
    examTag: cleanStr(raw.examTag, 32, options.examPreset),
    language: options.language,
    difficulty: options.difficulty,
    summary: cleanStr(
      raw.summary,
      460,
      "Focused exam-ready breakdown with spaced-repetition flashcards and rapid practice."
    ),
    keyTakeaways,
    mnemonics,
    checklist,
    flashcards,
    drillQuestions,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function generateImbrisStudyPack(params: {
  prompt: string;
  options?: Partial<StudyCoachOptions>;
  explainLikeIm10?: boolean;
  spaceInstructionContext?: string;
  signal?: AbortSignal;
  onProgress?: (evt: { stage: string; message: string }) => void;
}): Promise<{
  content: string;
  model: string;
  fallbackUsed: boolean;
  durationMs: number;
  studyPack: StudyPack;
}> {
  const startMs = Date.now();
  const cleanPrompt = (params.prompt || "").trim();
  const opts = normalizeStudyCoachOptions(params.options);

  if (!cleanPrompt) {
    throw new Error("Please enter a topic, chapter, or paste notes to build your Study Pack.");
  }

  params.onProgress?.({
    stage: "planning",
    message: `Building ${opts.examPreset} study pack & flashcards...`,
  });

  const systemInstruction =
    "You are Imbris Daily Study & Exam Coach. Build an exam-focused, high-retention **Daily Study Pack JSON**.\n" +
    "Return ONLY valid JSON with this exact shape:\n" +
    "{\n" +
    '  "title": "Concise English title (3-7 words)",\n' +
    '  "examTag": "Exam name (e.g., JEE / NEET, UPSC, Boards, College)",\n' +
    '  "summary": "2-3 sentence crisp overview of what matters most for the exam",\n' +
    '  "keyTakeaways": ["4 to 6 sharp bullet points / formulas / high-yield facts"],\n' +
    '  "mnemonics": ["1 to 3 catchy memory tricks or analogy hooks"],\n' +
    '  "checklist": ["3 to 5 specific micro-tasks for today (e.g. Derive X formula, Recall Y dates)"],\n' +
    '  "flashcards": [{ "front": "Active recall prompt", "back": "Clear concise answer", "hint": "Short clue", "tag": "Sub-topic (1-2 words)" }],\n' +
    '  "drillQuestions": [{ "question": "Exam-level MCQ question", "options": ["A", "B", "C", "D"], "correctIndex": 0, "explanation": "Why this option is right", "tag": "Sub-topic" }]\n' +
    "}\n" +
    `Generate exactly ${opts.cardCount} flashcards and 4 drillQuestions.\n` +
    `Target exam: ${opts.examPreset}. Difficulty: ${opts.difficulty}.\n` +
    `Language style: ${opts.language === "hinglish" ? "Natural conversational Hinglish (Roman script, clear technical terms in English)" : "Clear crisp English"}.\n` +
    `${params.explainLikeIm10 ? "Simplify analogies like explaining to a curious 10-year-old without losing exam accuracy.\n" : ""}` +
    "Make every flashcard genuinely testable (avoid vague trivia).";

  const res = await generateUnifiedContent({
    taskType: "chat",
    preferredGeminiModel: "gemini-3.1-flash-lite",
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `${params.spaceInstructionContext ? `Reference Context:\n${params.spaceInstructionContext}\n\n` : ""}Create a Daily Study Pack for:\n${cleanPrompt}`,
          },
        ],
      },
    ],
    systemInstruction,
    timeoutMs: 26000,
    maxOutputTokens: 4200,
    signal: params.signal,
  });

  const parsed = extractJsonFromText(res.text || "");
  const studyPack = sanitizeStudyPack(parsed, cleanPrompt, opts);
  if (!studyPack) {
    throw new Error("Could not structure a complete Study Pack from the AI response. Please try again with a slightly clearer topic.");
  }

  return {
    content: `**${studyPack.title}** — ${studyPack.summary}`,
    model: res.model || "gemini-3.1-flash-lite",
    fallbackUsed: Boolean(res.fallbackUsed),
    durationMs: Date.now() - startMs,
    studyPack,
  };
}
