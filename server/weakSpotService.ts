/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { orchestrateGenerate } from "./aiOrchestrator.js";
import { extractJsonFromText } from "./providers/shared.js";
import {
  generateShortId,
  readJsonStore,
  writeJsonStoreAtomic,
} from "./workspaceStore.js";

export type WeakSpotSource = "flashcard" | "mcq" | "manual";

export interface WeakSpotRecord {
  id: string;
  owner: string;
  topicKey: string;
  label: string;
  docId?: string | null;
  docTitle?: string | null;
  source: WeakSpotSource;
  missCount: number;
  resolved: boolean;
  lastQuestion: string;
  lastAnswerHint: string;
  lastMissedAt: string;
  createdAt: string;
}

const WEAK_SPOTS_DB_FILE = "imbris_weak_spots_db.json";
const MAX_SPOTS_PER_OWNER = 120;

function loadSpots(): WeakSpotRecord[] {
  const data = readJsonStore<{ spots: WeakSpotRecord[] }>(WEAK_SPOTS_DB_FILE, {
    spots: [],
  });
  return Array.isArray(data.spots) ? data.spots : [];
}

function saveSpots(spots: WeakSpotRecord[]): void {
  writeJsonStoreAtomic(WEAK_SPOTS_DB_FILE, { spots });
}

function normalizeTopicKey(label: string, docId?: string | null): string {
  const base = label
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
  return `${docId || "global"}::${base || "general"}`;
}

export function listWeakSpots(owner: string): WeakSpotRecord[] {
  return loadSpots()
    .filter((s) => s.owner === owner)
    .sort((a, b) => {
      if (a.resolved !== b.resolved) return a.resolved ? 1 : -1;
      if (b.missCount !== a.missCount) return b.missCount - a.missCount;
      return b.lastMissedAt.localeCompare(a.lastMissedAt);
    });
}

export function logWeakSpot(
  owner: string,
  input: {
    label: string;
    docId?: string | null;
    docTitle?: string | null;
    source?: WeakSpotSource;
    question?: string;
    answerHint?: string;
  }
): WeakSpotRecord {
  const label = String(input.label || "").trim().slice(0, 90);
  if (!label) throw new Error("Topic label is required.");

  const docId = input.docId ? String(input.docId).trim().slice(0, 80) : null;
  const docTitle = input.docTitle ? String(input.docTitle).trim().slice(0, 120) : null;
  const source: WeakSpotSource =
    input.source === "flashcard" || input.source === "mcq" || input.source === "manual"
      ? input.source
      : "manual";
  const topicKey = normalizeTopicKey(label, docId);
  const now = new Date().toISOString();

  let all = loadSpots();
  const existing = all.find((s) => s.owner === owner && s.topicKey === topicKey);
  if (existing) {
    existing.missCount += 1;
    existing.resolved = false;
    existing.lastMissedAt = now;
    existing.source = source;
    if (input.question) {
      existing.lastQuestion = String(input.question).trim().slice(0, 260);
    }
    if (input.answerHint) {
      existing.lastAnswerHint = String(input.answerHint).trim().slice(0, 320);
    }
    if (docTitle) existing.docTitle = docTitle;
    saveSpots(all);
    return existing;
  }

  const record: WeakSpotRecord = {
    id: generateShortId("wsp"),
    owner,
    topicKey,
    label,
    docId,
    docTitle,
    source,
    missCount: 1,
    resolved: false,
    lastQuestion: String(input.question || "").trim().slice(0, 260),
    lastAnswerHint: String(input.answerHint || "").trim().slice(0, 320),
    lastMissedAt: now,
    createdAt: now,
  };

  all.unshift(record);
  const mine = all.filter((s) => s.owner === owner);
  if (mine.length > MAX_SPOTS_PER_OWNER) {
    const keep = new Set(
      [...mine]
        .sort((a, b) => b.lastMissedAt.localeCompare(a.lastMissedAt))
        .slice(0, MAX_SPOTS_PER_OWNER)
        .map((s) => s.id)
    );
    all = all.filter((s) => s.owner !== owner || keep.has(s.id));
  }
  saveSpots(all);
  return record;
}

export function setWeakSpotResolved(
  owner: string,
  id: string,
  resolved: boolean
): WeakSpotRecord | null {
  const all = loadSpots();
  const spot = all.find((s) => s.owner === owner && s.id === id);
  if (!spot) return null;
  spot.resolved = resolved;
  saveSpots(all);
  return spot;
}

export function resolveWeakSpotByTag(
  owner: string,
  docId: string | null | undefined,
  label: string
): boolean {
  const key = normalizeTopicKey(String(label || ""), docId || null);
  const all = loadSpots();
  let changed = false;
  for (const s of all) {
    if (s.owner !== owner) continue;
    if (
      s.topicKey === key ||
      s.label.toLowerCase() === String(label || "").trim().toLowerCase()
    ) {
      if (!s.resolved) {
        s.resolved = true;
        changed = true;
      }
    }
  }
  if (changed) saveSpots(all);
  return changed;
}

export function deleteWeakSpot(owner: string, id: string): boolean {
  const all = loadSpots();
  const next = all.filter((s) => !(s.owner === owner && s.id === id));
  if (next.length === all.length) return false;
  saveSpots(next);
  return true;
}

export function pruneWeakSpotsForDoc(owner: string, docId: string): void {
  const all = loadSpots();
  const next = all.filter((s) => !(s.owner === owner && s.docId === docId));
  if (next.length !== all.length) saveSpots(next);
}

function toStrList(v: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => String(x || "").trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

export async function generateWeakSpotRecoveryDrill(params: {
  owner: string;
  spotIds?: string[];
  language?: "english" | "hinglish";
}): Promise<{
  status: number;
  payload:
    | { ok: true; studyPack: Record<string, any>; audioScriptSeed: string; spotLabels: string[] }
    | { ok: false; error: string };
}> {
  const allMine = listWeakSpots(params.owner).filter((s) => !s.resolved);
  const idFilter =
    Array.isArray(params.spotIds) && params.spotIds.length > 0
      ? new Set(params.spotIds)
      : null;
  const targets = (idFilter
    ? allMine.filter((s) => idFilter.has(s.id))
    : allMine
  ).slice(0, 6);

  if (targets.length === 0) {
    return {
      status: 400,
      payload: {
        ok: false,
        error: "No open weak spots yet. Miss a quiz/flashcard or add a topic manually first.",
      },
    };
  }

  const language: "english" | "hinglish" =
    params.language === "hinglish" ? "hinglish" : "english";
  const langRule =
    language === "hinglish"
      ? "Write explanations, flashcards, and quiz hints in crisp, natural Hinglish (Roman script, keeping technical terms in English)."
      : "Write everything in clear, concise, high-signal English.";

  const targetSummary = targets
    .map(
      (t, i) =>
        `${i + 1}. Topic: "${t.label}" (missed ${t.missCount}x${
          t.docTitle ? `, from ${t.docTitle}` : ""
        })${t.lastQuestion ? ` | Last missed Q: ${t.lastQuestion}` : ""}${
          t.lastAnswerHint ? ` | Key fix: ${t.lastAnswerHint}` : ""
        }`
    )
    .join("\n");

  const aiRes = await orchestrateGenerate({
    taskType: "chat",
    mode: "study",
    thinkingDepth: "medium",
    systemInstruction:
      "You are a laser-focused exam coach fixing the learner's exact recurring mistakes. Do NOT pad with unrelated topics. Output ONLY valid JSON.",
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `Build a quick 10-minute Recovery Drill focused strictly on these recurring weak spots.
${langRule}

WEAK SPOTS TO FIX:
${targetSummary}

Return STRICT JSON:
{
  "title": "10-Min Weak-Spot Fix",
  "summary": "2 crisp sentences explaining the core confusion points and how to stop missing them.",
  "keyTakeaways": ["3 to 5 surgical rules/corrections addressing these exact mistakes"],
  "mnemonics": ["1 to 3 quick memory tricks so the learner never mixes these up again"],
  "checklist": ["3 to 4 quick verification steps"],
  "flashcards": [
    {
      "front": "Focused recall prompt targeting a weak spot",
      "back": "Direct, memorable correct answer (1-2 sentences)",
      "hint": "Quick clue to avoid the common trap",
      "tag": "EXACT matching Topic name from the list above"
    }
  ],
  "drillQuestions": [
    {
      "question": "Tricky MCQ designed to test whether the learner truly fixed the misconception",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "correctIndex": 0,
      "explanation": "Why this option is right and why the common mistake is wrong",
      "tag": "EXACT matching Topic name from the list above"
    }
  ]
}
Generate 5 to 6 flashcards and 4 to 5 drillQuestions.`,
          },
        ],
      },
    ],
  });

  const parsed = extractJsonFromText<any>(aiRes.text || "", null);
  if (!parsed || typeof parsed !== "object") {
    return {
      status: 502,
      payload: {
        ok: false,
        error: "Could not parse the recovery drill. Please try again.",
      },
    };
  }

  const nowIso = new Date().toISOString();
  const flashcards = (Array.isArray(parsed.flashcards) ? parsed.flashcards : [])
    .slice(0, 8)
    .map((c: any, idx: number) => ({
      id: `wsfc_${idx + 1}_${generateShortId("c").slice(-5)}`,
      front: String(c?.front || "").trim().slice(0, 260),
      back: String(c?.back || "").trim().slice(0, 480),
      hint: String(c?.hint || "").trim().slice(0, 160) || undefined,
      tag: String(c?.tag || targets[idx % targets.length].label)
        .trim()
        .slice(0, 48),
      intervalDays: 0,
      easeFactor: 2.5,
      nextReviewAt: nowIso,
      reps: 0,
    }))
    .filter((c: any) => c.front && c.back);

  const drillQuestions = (Array.isArray(parsed.drillQuestions) ? parsed.drillQuestions : [])
    .slice(0, 6)
    .map((q: any, idx: number) => {
      const options = toStrList(q?.options, 4, 180);
      const rawIdx = Number(q?.correctIndex);
      const correctIndex =
        Number.isInteger(rawIdx) && rawIdx >= 0 && rawIdx < options.length ? rawIdx : 0;
      return {
        id: `wsdq_${idx + 1}_${generateShortId("q").slice(-5)}`,
        question: String(q?.question || "").trim().slice(0, 320),
        options,
        correctIndex,
        explanation: String(q?.explanation || "Review this weak spot rule.")
          .trim()
          .slice(0, 340),
        tag: String(q?.tag || targets[idx % targets.length].label)
          .trim()
          .slice(0, 48),
      };
    })
    .filter((q: any) => q.question && q.options.length >= 2);

  if (flashcards.length === 0 && drillQuestions.length === 0) {
    return {
      status: 502,
      payload: {
        ok: false,
        error: "Recovery drill returned empty content. Please retry.",
      },
    };
  }

  const studyPack = {
    id: generateShortId("wspack"),
    title: String(parsed.title || "10-Min Weak-Spot Fix").trim().slice(0, 80),
    topic: targets.map((t) => t.label).join(", ").slice(0, 120),
    examTag: "Weak-Spot Fix",
    language,
    difficulty: "medium" as const,
    summary: String(parsed.summary || "Targeted revision drill for your top recurring mistakes.")
      .trim()
      .slice(0, 600),
    keyTakeaways: toStrList(parsed.keyTakeaways, 6, 220),
    mnemonics: toStrList(parsed.mnemonics, 4, 220),
    checklist: toStrList(parsed.checklist, 6, 160).map((text, idx) => ({
      id: `wschk_${idx + 1}`,
      text,
      done: false,
    })),
    flashcards,
    drillQuestions,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const audioScriptSeed = [
    `Weak-Spot Recovery Overview covering: ${targets.map((t) => t.label).join(", ")}.`,
    `Core confusion summary: ${studyPack.summary}`,
    `Key corrections:\n${studyPack.keyTakeaways.map((k) => `- ${k}`).join("\n")}`,
    studyPack.mnemonics.length > 0
      ? `Memory hooks:\n${studyPack.mnemonics.map((m) => `- ${m}`).join("\n")}`
      : "",
    targets
      .map(
        (t) =>
          `Recurring miss (${t.missCount}x) in ${t.label}${
            t.lastAnswerHint ? `: ${t.lastAnswerHint}` : ""
          }`
      )
      .join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    status: 200,
    payload: {
      ok: true,
      studyPack,
      audioScriptSeed,
      spotLabels: targets.map((t) => t.label),
    },
  };
}
