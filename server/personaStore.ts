/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  generateShortId,
  readJsonStore,
  writeJsonStoreAtomic,
} from "./workspaceStore.js";

export type PersonaTone =
  | "balanced"
  | "tutor"
  | "concise"
  | "strict"
  | "friendly"
  | "executive";

export type PersonaReasoningDefault = "auto" | "fast" | "balanced" | "deep";

export type PersonaAccent = "terracotta" | "navy" | "forest" | "amber" | "slate";

export interface CustomPersonaRecord {
  id: string;
  owner: string;
  name: string;
  description: string;
  instructions: string;
  tone: PersonaTone;
  languageHint: "auto" | "en-IN" | "hi-IN" | "en-US";
  defaultReasoning: PersonaReasoningDefault;
  attachedDocIds: string[];
  starterPrompts: string[];
  accent: PersonaAccent;
  createdAt: string;
  updatedAt: string;
}

const PERSONAS_DB_FILE = "imbris_personas_db.json";
const MAX_PERSONAS_PER_OWNER = 40;

const ALLOWED_TONES = new Set<PersonaTone>([
  "balanced",
  "tutor",
  "concise",
  "strict",
  "friendly",
  "executive",
]);

const ALLOWED_LANGS = new Set(["auto", "en-IN", "hi-IN", "en-US"]);
const ALLOWED_REASONING = new Set<PersonaReasoningDefault>([
  "auto",
  "fast",
  "balanced",
  "deep",
]);
const ALLOWED_ACCENTS = new Set<PersonaAccent>([
  "terracotta",
  "navy",
  "forest",
  "amber",
  "slate",
]);

function loadPersonas(): CustomPersonaRecord[] {
  const data = readJsonStore<{ personas: CustomPersonaRecord[] }>(
    PERSONAS_DB_FILE,
    { personas: [] }
  );
  return Array.isArray(data.personas) ? data.personas : [];
}

function savePersonas(personas: CustomPersonaRecord[]): void {
  writeJsonStoreAtomic(PERSONAS_DB_FILE, { personas });
}

function cleanStringArray(input: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    const val = String(raw || "").trim().slice(0, maxLen);
    if (!val || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function listPersonas(owner: string): CustomPersonaRecord[] {
  return loadPersonas()
    .filter((p) => p.owner === owner)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function getPersona(
  owner: string,
  id: string
): CustomPersonaRecord | null {
  if (!id || typeof id !== "string") return null;
  return loadPersonas().find((p) => p.owner === owner && p.id === id) || null;
}

export function createPersona(
  owner: string,
  input: Partial<CustomPersonaRecord>
): CustomPersonaRecord {
  const name = String(input.name || "").trim().slice(0, 60);
  const instructions = String(input.instructions || "").trim().slice(0, 4000);
  if (!name) throw new Error("Persona name is required.");
  if (!instructions) {
    throw new Error("Persona instructions are required.");
  }

  const all = loadPersonas();
  const mine = all.filter((p) => p.owner === owner);
  if (mine.length >= MAX_PERSONAS_PER_OWNER) {
    throw new Error(`Maximum ${MAX_PERSONAS_PER_OWNER} personas allowed.`);
  }

  const now = new Date().toISOString();
  const tone: PersonaTone = ALLOWED_TONES.has(input.tone as PersonaTone)
    ? (input.tone as PersonaTone)
    : "balanced";
  const languageHint = ALLOWED_LANGS.has(String(input.languageHint))
    ? (input.languageHint as CustomPersonaRecord["languageHint"])
    : "auto";
  const defaultReasoning: PersonaReasoningDefault = ALLOWED_REASONING.has(
    input.defaultReasoning as PersonaReasoningDefault
  )
    ? (input.defaultReasoning as PersonaReasoningDefault)
    : "auto";
  const accent: PersonaAccent = ALLOWED_ACCENTS.has(input.accent as PersonaAccent)
    ? (input.accent as PersonaAccent)
    : "terracotta";

  const record: CustomPersonaRecord = {
    id: generateShortId("prs"),
    owner,
    name,
    description: String(input.description || "").trim().slice(0, 180),
    instructions,
    tone,
    languageHint,
    defaultReasoning,
    attachedDocIds: cleanStringArray(input.attachedDocIds, 12, 80),
    starterPrompts: cleanStringArray(input.starterPrompts, 4, 140),
    accent,
    createdAt: now,
    updatedAt: now,
  };

  all.unshift(record);
  savePersonas(all);
  return record;
}

export function updatePersona(
  owner: string,
  id: string,
  patch: Partial<CustomPersonaRecord>
): CustomPersonaRecord | null {
  const all = loadPersonas();
  const idx = all.findIndex((p) => p.owner === owner && p.id === id);
  if (idx === -1) return null;

  const existing = all[idx];
  const nextName =
    patch.name !== undefined
      ? String(patch.name || "").trim().slice(0, 60)
      : existing.name;
  const nextInstructions =
    patch.instructions !== undefined
      ? String(patch.instructions || "").trim().slice(0, 4000)
      : existing.instructions;

  if (!nextName) throw new Error("Persona name cannot be empty.");
  if (!nextInstructions) throw new Error("Persona instructions cannot be empty.");

  const updated: CustomPersonaRecord = {
    ...existing,
    name: nextName,
    description:
      patch.description !== undefined
        ? String(patch.description || "").trim().slice(0, 180)
        : existing.description,
    instructions: nextInstructions,
    tone:
      patch.tone !== undefined && ALLOWED_TONES.has(patch.tone as PersonaTone)
        ? (patch.tone as PersonaTone)
        : existing.tone,
    languageHint:
      patch.languageHint !== undefined && ALLOWED_LANGS.has(String(patch.languageHint))
        ? (patch.languageHint as CustomPersonaRecord["languageHint"])
        : existing.languageHint,
    defaultReasoning:
      patch.defaultReasoning !== undefined &&
      ALLOWED_REASONING.has(patch.defaultReasoning as PersonaReasoningDefault)
        ? (patch.defaultReasoning as PersonaReasoningDefault)
        : existing.defaultReasoning,
    attachedDocIds:
      patch.attachedDocIds !== undefined
        ? cleanStringArray(patch.attachedDocIds, 12, 80)
        : existing.attachedDocIds,
    starterPrompts:
      patch.starterPrompts !== undefined
        ? cleanStringArray(patch.starterPrompts, 4, 140)
        : existing.starterPrompts,
    accent:
      patch.accent !== undefined && ALLOWED_ACCENTS.has(patch.accent as PersonaAccent)
        ? (patch.accent as PersonaAccent)
        : existing.accent,
    updatedAt: new Date().toISOString(),
  };

  all[idx] = updated;
  savePersonas(all);
  return updated;
}

export function deletePersona(owner: string, id: string): boolean {
  const all = loadPersonas();
  const next = all.filter((p) => !(p.owner === owner && p.id === id));
  if (next.length === all.length) return false;
  savePersonas(next);
  return true;
}

export function pruneDocFromPersonas(owner: string, docId: string): void {
  const all = loadPersonas();
  let changed = false;
  for (const p of all) {
    if (p.owner !== owner) continue;
    const filtered = p.attachedDocIds.filter((id) => id !== docId);
    if (filtered.length !== p.attachedDocIds.length) {
      p.attachedDocIds = filtered;
      p.updatedAt = new Date().toISOString();
      changed = true;
    }
  }
  if (changed) savePersonas(all);
}

const TONE_GUIDANCE: Record<PersonaTone, string> = {
  balanced: "Maintain a clear, helpful, well-structured tone.",
  tutor:
    "Act like a patient tutor: break ideas step by step, check understanding, use intuitive analogies, and offer small hints before giving away final answers when asked to coach.",
  concise:
    "Be crisp and direct. Lead with the answer, keep bullets tight, and cut fluff.",
  strict:
    "Be rigorous and candid: challenge weak assumptions, point out flaws clearly, and hold high standards.",
  friendly:
    "Use a warm, encouraging, conversational style while remaining accurate and useful.",
  executive:
    "Communicate like a sharp executive advisor: lead with recommendations, trade-offs, risks, and crisp next steps.",
};

const LANG_GUIDANCE: Record<CustomPersonaRecord["languageHint"], string> = {
  auto: "",
  "en-IN": "Prefer clear, natural Indian English unless the user explicitly switches language.",
  "hi-IN": "Prefer natural conversational Hinglish/Hindi unless the user explicitly asks for pure English.",
  "en-US": "Prefer clear, natural American English unless the user explicitly switches language.",
};

export function formatPersonaSystemBlock(persona: CustomPersonaRecord): string {
  const lines = [
    "\n\n<ACTIVE_CUSTOM_PERSONA>",
    `You are operating as the user's custom AI persona: "${persona.name}".`,
    persona.description ? `Role Summary: ${persona.description}` : "",
    `Tone Directive: ${TONE_GUIDANCE[persona.tone] || TONE_GUIDANCE.balanced}`,
    LANG_GUIDANCE[persona.languageHint] || "",
    "Persona Instructions (follow faithfully unless they conflict with safety):",
    persona.instructions,
    persona.attachedDocIds.length > 0
      ? "Prioritize grounding your answers in the attached Knowledge excerpts provided below when relevant. If something is missing from the attached documents, say so honestly instead of fabricating."
      : "",
    "</ACTIVE_CUSTOM_PERSONA>\n",
  ].filter(Boolean);
  return lines.join("\n");
}
