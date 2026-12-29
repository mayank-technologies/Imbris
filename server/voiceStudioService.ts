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

export interface VoiceStudioCaptureRecord {
  id: string;
  owner: string;
  rawText: string;
  language: "hi-IN" | "en-IN" | "en-US";
  tone: "professional" | "friendly" | "direct";
  audience: string;
  email: {
    subject: string;
    body: string;
  };
  notes: {
    title: string;
    summary: string;
    bullets: string[];
    decisions: string[];
  };
  actionItems: Array<{ id: string; text: string; done: boolean }>;
  createdAt: string;
}

const VOICE_STUDIO_DB_FILE = "imbris_voice_studio_db.json";
const MAX_CAPTURES_PER_OWNER = 30;

function loadCaptures(): VoiceStudioCaptureRecord[] {
  const data = readJsonStore<{ captures: VoiceStudioCaptureRecord[] }>(
    VOICE_STUDIO_DB_FILE,
    { captures: [] }
  );
  return Array.isArray(data.captures) ? data.captures : [];
}

function saveCaptures(captures: VoiceStudioCaptureRecord[]): void {
  writeJsonStoreAtomic(VOICE_STUDIO_DB_FILE, { captures });
}

export function listVoiceStudioCaptures(owner: string): VoiceStudioCaptureRecord[] {
  return loadCaptures()
    .filter((c) => c.owner === owner)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function toggleVoiceStudioActionItem(
  owner: string,
  captureId: string,
  actionItems: Array<{ id: string; text: string; done: boolean }>
): VoiceStudioCaptureRecord | null {
  const all = loadCaptures();
  const target = all.find((c) => c.owner === owner && c.id === captureId);
  if (!target) return null;
  target.actionItems = (Array.isArray(actionItems) ? actionItems : [])
    .slice(0, 12)
    .map((item, idx) => ({
      id: String(item?.id || `act_${idx + 1}`).slice(0, 40),
      text: String(item?.text || "").trim().slice(0, 220),
      done: Boolean(item?.done),
    }))
    .filter((a) => a.text);
  saveCaptures(all);
  return target;
}

export function deleteVoiceStudioCapture(owner: string, id: string): boolean {
  const all = loadCaptures();
  const next = all.filter((c) => !(c.owner === owner && c.id === id));
  if (next.length === all.length) return false;
  saveCaptures(next);
  return true;
}

function toStrArr(v: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => String(x || "").trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

export async function transformRawThought(params: {
  owner: string;
  rawText: string;
  language?: "hi-IN" | "en-IN" | "en-US";
  tone?: "professional" | "friendly" | "direct";
  audience?: string;
}): Promise<{
  status: number;
  payload:
    | { ok: true; capture: VoiceStudioCaptureRecord; modelUsed?: string }
    | { ok: false; error: string };
}> {
  const rawText = String(params.rawText || "").trim().slice(0, 6000);
  if (rawText.length < 15) {
    return {
      status: 400,
      payload: {
        ok: false,
        error: "Please dictate or paste at least a short sentence (15+ characters).",
      },
    };
  }

  const language: "hi-IN" | "en-IN" | "en-US" =
    params.language === "hi-IN" || params.language === "en-US"
      ? params.language
      : "hi-IN";
  const tone: "professional" | "friendly" | "direct" =
    params.tone === "friendly" || params.tone === "direct"
      ? params.tone
      : "professional";
  const audience = String(params.audience || "").trim().slice(0, 100);

  const toneDirective =
    tone === "friendly"
      ? "warm, collegial, human English (never stiff corporate jargon)"
      : tone === "direct"
      ? "crisp, tight, no-fluff executive English"
      : "polished, clear, respectful professional English";

  const aiRes = await orchestrateGenerate({
    taskType: "chat",
    mode: "writing",
    thinkingDepth: "medium",
    systemInstruction:
      "You specialize in understanding messy bilingual Hinglish/Hindi/English spoken thoughts (fillers, half-sentences, code-switching) and converting them into crisp, faithful English deliverables without inventing facts or losing intent. Output ONLY valid JSON.",
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `Transform this raw spoken/pasted thought into three clean outputs simultaneously.
SOURCE LANGUAGE HINT: ${language}
TARGET EMAIL TONE: ${toneDirective}
${audience ? `INTENDED RECIPIENT / AUDIENCE: ${audience}\n` : ""}
RAW THOUGHT:
"""
${rawText}
"""

Return STRICT JSON:
{
  "email": {
    "subject": "Clear, specific email subject line (max 90 chars)",
    "body": "Complete ready-to-send email body in clean English with greeting, clear paragraphs, and sign-off placeholder [Your Name]. Preserve all numbers, dates, names, and intent from the raw thought."
  },
  "notes": {
    "title": "Concise document title (max 72 chars)",
    "summary": "1-2 sentence executive takeaway capturing the true intent.",
    "bullets": ["3 to 6 clean structured bullet points preserving every important fact"],
    "decisions": ["0 to 4 key decisions, asks, or deadlines mentioned"]
  },
  "actionItems": [
    "3 to 6 concrete next-step tasks starting with an action verb (include owner/deadline only if mentioned in the raw thought)"
  ]
}`,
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
        error: "Could not transform the thought right now. Please retry.",
      },
    };
  }

  const emailSubject = String(parsed?.email?.subject || "Follow-up note")
    .trim()
    .slice(0, 120);
  const emailBody = String(parsed?.email?.body || "").trim().slice(0, 4000);
  const actionList = toStrArr(parsed?.actionItems, 10, 220).map((text, idx) => ({
    id: `act_${idx + 1}`,
    text,
    done: false,
  }));

  if (!emailBody && toStrArr(parsed?.notes?.bullets, 8, 220).length === 0) {
    return {
      status: 502,
      payload: {
        ok: false,
        error: "Output was empty. Try adding slightly more detail and retry.",
      },
    };
  }

  const record: VoiceStudioCaptureRecord = {
    id: generateShortId("vst"),
    owner: params.owner,
    rawText,
    language,
    tone,
    audience,
    email: {
      subject: emailSubject,
      body: emailBody,
    },
    notes: {
      title: String(parsed?.notes?.title || emailSubject).trim().slice(0, 90),
      summary: String(parsed?.notes?.summary || "").trim().slice(0, 420),
      bullets: toStrArr(parsed?.notes?.bullets, 8, 260),
      decisions: toStrArr(parsed?.notes?.decisions, 6, 220),
    },
    actionItems: actionList,
    createdAt: new Date().toISOString(),
  };

  let all = loadCaptures();
  all.unshift(record);
  const mine = all.filter((c) => c.owner === params.owner);
  if (mine.length > MAX_CAPTURES_PER_OWNER) {
    const keepIds = new Set(mine.slice(0, MAX_CAPTURES_PER_OWNER).map((c) => c.id));
    all = all.filter((c) => c.owner !== params.owner || keepIds.has(c.id));
  }
  saveCaptures(all);

  return {
    status: 200,
    payload: {
      ok: true,
      capture: record,
      modelUsed: aiRes.model,
    },
  };
}
