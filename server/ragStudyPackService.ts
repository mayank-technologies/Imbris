/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { orchestrateGenerate } from "./aiOrchestrator.js";
import { extractJsonFromText } from "./providers/shared.js";
import { getRagDocumentContent } from "./ragEngine.js";
import {
  generateShortId,
  readJsonStore,
  writeJsonStoreAtomic,
} from "./workspaceStore.js";

export interface StoredRagStudyPack {
  docId: string;
  owner: string;
  docTitle: string;
  studyPack: {
    id: string;
    title: string;
    topic: string;
    examTag: string;
    language: "english" | "hinglish";
    difficulty: "easy" | "medium" | "hard";
    summary: string;
    keyTakeaways: string[];
    mnemonics: string[];
    checklist: Array<{ id: string; text: string; done: boolean }>;
    flashcards: Array<{
      id: string;
      front: string;
      back: string;
      hint?: string;
      tag: string;
      intervalDays: number;
      easeFactor: number;
      nextReviewAt: string;
      reps: number;
    }>;
    drillQuestions: Array<{
      id: string;
      question: string;
      options: string[];
      correctIndex: number;
      explanation: string;
      tag: string;
    }>;
    createdAt: string;
    updatedAt: string;
  };
}

const STUDY_PACKS_DB_FILE = "imbris_rag_study_packs.json";
const MAX_PACKS_PER_OWNER = 60;

function loadStudyPacks(): StoredRagStudyPack[] {
  const data = readJsonStore<{ packs: StoredRagStudyPack[] }>(
    STUDY_PACKS_DB_FILE,
    { packs: [] }
  );
  return Array.isArray(data.packs) ? data.packs : [];
}

function saveStudyPacks(packs: StoredRagStudyPack[]): void {
  writeJsonStoreAtomic(STUDY_PACKS_DB_FILE, { packs });
}

export function listRagStudyPacks(owner: string): StoredRagStudyPack[] {
  return loadStudyPacks().filter((p) => p.owner === owner);
}

export function getRagStudyPack(
  owner: string,
  docId: string
): StoredRagStudyPack | null {
  return (
    loadStudyPacks().find((p) => p.owner === owner && p.docId === docId) || null
  );
}

export function deleteRagStudyPack(owner: string, docId: string): boolean {
  const all = loadStudyPacks();
  const next = all.filter((p) => !(p.owner === owner && p.docId === docId));
  if (next.length === all.length) return false;
  saveStudyPacks(next);
  return true;
}

export function saveRagStudyPackProgress(
  owner: string,
  docId: string,
  studyPack: StoredRagStudyPack["studyPack"]
): StoredRagStudyPack | null {
  const all = loadStudyPacks();
  const idx = all.findIndex((p) => p.owner === owner && p.docId === docId);
  if (idx === -1) return null;
  all[idx] = {
    ...all[idx],
    studyPack: {
      ...all[idx].studyPack,
      checklist: Array.isArray(studyPack.checklist)
        ? studyPack.checklist.slice(0, 12)
        : all[idx].studyPack.checklist,
      flashcards: Array.isArray(studyPack.flashcards)
        ? studyPack.flashcards.slice(0, 16)
        : all[idx].studyPack.flashcards,
      updatedAt: new Date().toISOString(),
    },
  };
  saveStudyPacks(all);
  return all[idx];
}

function toStringList(value: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => String(v || "").trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

export async function generateRagStudyPack(params: {
  owner: string;
  docId: string;
  language?: "english" | "hinglish";
  difficulty?: "easy" | "medium" | "hard";
}): Promise<{
  status: number;
  payload:
    | { ok: true; record: StoredRagStudyPack; modelUsed?: string }
    | { ok: false; error: string };
}> {
  const docId = String(params.docId || "").trim();
  if (!docId) {
    return { status: 400, payload: { ok: false, error: "Document ID is required." } };
  }

  const found = getRagDocumentContent(params.owner, docId, 11000);
  if (!found) {
    return {
      status: 404,
      payload: { ok: false, error: "Indexed document not found in your workspace." },
    };
  }

  const docText = found.text.trim();
  if (docText.length < 80) {
    return {
      status: 400,
      payload: {
        ok: false,
        error: "Document has too little text to build a Study Pack.",
      },
    };
  }

  const language: "english" | "hinglish" =
    params.language === "hinglish" ? "hinglish" : "english";
  const difficulty: "easy" | "medium" | "hard" =
    params.difficulty === "easy" || params.difficulty === "hard"
      ? params.difficulty
      : "medium";

  const langRule =
    language === "hinglish"
      ? "Write explanations, summary, flashcards, and quiz explanations in crisp, natural Hinglish (Roman script, keeping technical terms in English)."
      : "Write everything in clear, concise, high-signal English.";

  const aiRes = await orchestrateGenerate({
    taskType: "chat",
    mode: "study",
    thinkingDepth: "medium",
    systemInstruction:
      "You are an expert study designer. Build revision materials STRICTLY grounded in the provided document excerpts—include exact source section labels like [Page 2] or [Slide 4] in quiz explanations and flashcard hints when present. Never invent facts outside the document. Output ONLY valid JSON.",
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `Create a complete Study Pack from this indexed document.
DOCUMENT TITLE: ${found.document.title}
DIFFICULTY: ${difficulty}
LANGUAGE: ${langRule}

DOCUMENT EXCERPTS:
${docText}

Return STRICT JSON matching this exact shape:
{
  "title": "Concise study pack title (max 64 chars)",
  "examTag": "Short subject/topic label (1-3 words)",
  "summary": "2-4 sharp sentences summarizing the core concepts from the document.",
  "keyTakeaways": ["4 to 6 crisp factual takeaways"],
  "mnemonics": ["1 to 3 memory hooks or quick rules grounded in the document"],
  "checklist": ["4 to 6 concrete revision tasks to master this document"],
  "flashcards": [
    {
      "front": "Focused question, term, or concept",
      "back": "Concise accurate answer (1-3 sentences)",
      "hint": "Short clue + source label if present, e.g. Hint: check [Page 2]",
      "tag": "Short subtopic tag"
    }
  ],
  "drillQuestions": [
    {
      "question": "Clear multiple-choice question testing real understanding",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "correctIndex": 0,
      "explanation": "Why this option is right with source label (e.g. [Page 3])",
      "tag": "Short subtopic tag"
    }
  ]
}

Generate 8 flashcards and 5 drillQuestions (each with exactly 4 distinct options and valid 0-3 correctIndex).`,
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
        error: "Could not build the Study Pack from the AI response. Please retry.",
      },
    };
  }

  const nowIso = new Date().toISOString();
  const flashcards = (Array.isArray(parsed.flashcards) ? parsed.flashcards : [])
    .slice(0, 12)
    .map((c: any, idx: number) => ({
      id: `fc_${idx + 1}_${generateShortId("c").slice(-6)}`,
      front: String(c?.front || "").trim().slice(0, 260),
      back: String(c?.back || "").trim().slice(0, 520),
      hint: String(c?.hint || "").trim().slice(0, 160) || undefined,
      tag: String(c?.tag || parsed.examTag || "Core").trim().slice(0, 32),
      intervalDays: 0,
      easeFactor: 2.5,
      nextReviewAt: nowIso,
      reps: 0,
    }))
    .filter((c: any) => c.front && c.back);

  const drillQuestions = (Array.isArray(parsed.drillQuestions) ? parsed.drillQuestions : [])
    .slice(0, 8)
    .map((q: any, idx: number) => {
      const options = toStringList(q?.options, 4, 180);
      const rawIdx = Number(q?.correctIndex);
      const correctIndex =
        Number.isInteger(rawIdx) && rawIdx >= 0 && rawIdx < options.length ? rawIdx : 0;
      return {
        id: `dq_${idx + 1}_${generateShortId("q").slice(-6)}`,
        question: String(q?.question || "").trim().slice(0, 320),
        options,
        correctIndex,
        explanation: String(q?.explanation || "Review the cited section above.")
          .trim()
          .slice(0, 360),
        tag: String(q?.tag || parsed.examTag || "Concept").trim().slice(0, 32),
      };
    })
    .filter((q: any) => q.question && q.options.length >= 2);

  if (flashcards.length === 0 && drillQuestions.length === 0) {
    return {
      status: 502,
      payload: {
        ok: false,
        error: "Generated Study Pack was empty. Please try again.",
      },
    };
  }

  const checklistItems = toStringList(parsed.checklist, 8, 160).map((text, idx) => ({
    id: `chk_${idx + 1}`,
    text,
    done: false,
  }));

  const record: StoredRagStudyPack = {
    docId,
    owner: params.owner,
    docTitle: found.document.title,
    studyPack: {
      id: generateShortId("sp"),
      title: String(parsed.title || `${found.document.title} — Study Pack`)
        .trim()
        .slice(0, 80),
      topic: found.document.title.slice(0, 80),
      examTag: String(parsed.examTag || found.document.fileType.toUpperCase())
        .trim()
        .slice(0, 32),
      language,
      difficulty,
      summary: String(parsed.summary || "Grounded revision notes from your document.")
        .trim()
        .slice(0, 700),
      keyTakeaways: toStringList(parsed.keyTakeaways, 8, 220),
      mnemonics: toStringList(parsed.mnemonics, 5, 220),
      checklist: checklistItems,
      flashcards,
      drillQuestions,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  };

  let all = loadStudyPacks().filter(
    (p) => !(p.owner === params.owner && p.docId === docId)
  );
  const mineCount = all.filter((p) => p.owner === params.owner).length;
  if (mineCount >= MAX_PACKS_PER_OWNER) {
    const oldest = all
      .filter((p) => p.owner === params.owner)
      .sort((a, b) => a.studyPack.updatedAt.localeCompare(b.studyPack.updatedAt))[0];
    if (oldest) {
      all = all.filter(
        (p) => !(p.owner === params.owner && p.docId === oldest.docId)
      );
    }
  }
  all.unshift(record);
  saveStudyPacks(all);

  return {
    status: 200,
    payload: {
      ok: true,
      record,
      modelUsed: aiRes.model,
    },
  };
}
