/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { GoogleGenAI } from "@google/genai";
import { orchestrateGenerate } from "./aiOrchestrator.js";
import { extractJsonFromText } from "./providers/shared.js";
import { getRagDocumentContent } from "./ragEngine.js";
import { redactSensitiveText } from "./security.js";

export type OverviewLanguage = "en-IN" | "hi-IN" | "en-US";
export type OverviewLength = "short" | "standard";
export type OverviewHost = "Aarav" | "Meera";

export interface OverviewTranscriptTurn {
  speaker: OverviewHost;
  text: string;
}

export interface AudioOverviewResult {
  status: number;
  payload:
    | {
        ok: true;
        title: string;
        audioBase64: string;
        mimeType: string;
        transcript: OverviewTranscriptTurn[];
        hosts: Array<{ name: OverviewHost; voice: string; role: string }>;
        language: OverviewLanguage;
        length: OverviewLength;
        durationEstimateSec: number;
        scriptModel: string;
        audioModel: string;
      }
    | {
        ok: false;
        error: string;
        code?: string;
      };
}

const ALLOWED_LANGUAGES = new Set<OverviewLanguage>(["en-IN", "hi-IN", "en-US"]);

const HOSTS: Array<{ name: OverviewHost; voice: "Puck" | "Kore"; role: string }> = [
  { name: "Aarav", voice: "Puck", role: "Curious co-host" },
  { name: "Meera", voice: "Kore", role: "Lead explainer" },
];

let cachedOverviewAudioAi: GoogleGenAI | null = null;
let cachedOverviewAudioKey = "";

// Dedicated v1beta client: @google/genai 3.x defaults to v1, where gemini-3.8-flash-tts
// and speech_metadata / speech_config return HTTP 404.
function getOverviewAudioAi(apiKey: string): GoogleGenAI {
  if (!cachedOverviewAudioAi || cachedOverviewAudioKey !== apiKey) {
    cachedOverviewAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    cachedOverviewAudioKey = apiKey;
  }
  return cachedOverviewAudioAi;
}

function cleanSourceText(raw: unknown, maxLen: number = 9000): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, " ")
    .replace(/\[\/?TLDR\]/gi, " ")
    .replace(/```[\s\S]*?```/g, " [code snippet] ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/[\r\t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, maxLen);
}

function sanitizeTurnText(raw: unknown): string {
  return String(raw || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[*_#`~]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 380);
}

function getLanguageInstruction(language: OverviewLanguage): string {
  if (language === "hi-IN") {
    return "Write the podcast dialogue in natural, warm conversational Hindi/Hinglish (using Latin script or clean Hindi sentences that sound effortless when spoken aloud—no stiff textbook Hindi).";
  }
  if (language === "en-IN") {
    return "Write the podcast dialogue in crisp, warm, natural Indian English—friendly and easy to listen to.";
  }
  return "Write the podcast dialogue in natural, relaxed conversational American English.";
}

function getHostStyle(speaker: OverviewHost, language: OverviewLanguage): string {
  const accent =
    language === "hi-IN"
      ? "Natural colloquial Hindi/Hinglish cadence."
      : language === "en-IN"
      ? "Warm everyday Indian English pronunciation."
      : "Relaxed conversational American English.";
  if (speaker === "Aarav") {
    return `Enthusiastic, genuinely curious young male podcast co-host asking crisp follow-up questions with natural rhythm. ${accent}`;
  }
  return `Warm, articulate, insightful female lead podcast host explaining ideas clearly like talking to a friend. ${accent}`;
}

export async function handleAudioOverviewRequest(
  body: any,
  workspaceOwner: string,
  signal?: AbortSignal
): Promise<AudioOverviewResult> {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return {
      status: 503,
      payload: {
        ok: false,
        error: "Audio Overview voice generation is not configured right now.",
        code: "MISSING_API_KEY",
      },
    };
  }

  const language: OverviewLanguage = ALLOWED_LANGUAGES.has(body?.language)
    ? body.language
    : "en-IN";
  const length: OverviewLength = body?.length === "short" ? "short" : "standard";
  const sourceType = body?.sourceType === "rag" ? "rag" : "chat";

  let sourceTitle = String(body?.sourceTitle || "Summary").trim().slice(0, 120) || "Summary";
  let sourceText = "";

  if (sourceType === "rag") {
    const docId = String(body?.docId || "").trim();
    if (!docId) {
      return {
        status: 400,
        payload: { ok: false, error: "Document ID is required for a Knowledge Audio Overview." },
      };
    }
    const ragLoaded = getRagDocumentContent(workspaceOwner, docId, 9000);
    if (!ragLoaded) {
      return {
        status: 404,
        payload: { ok: false, error: "Indexed document not found in your workspace." },
      };
    }
    sourceTitle = ragLoaded.document.title || sourceTitle;
    sourceText = cleanSourceText(ragLoaded.text, 9000);
  } else {
    sourceText = cleanSourceText(body?.sourceText, 9000);
  }

  if (sourceText.length < 40) {
    return {
      status: 400,
      payload: {
        ok: false,
        error: "Not enough text to create an Audio Overview. Pick a longer note or document.",
        code: "SOURCE_TOO_SHORT",
      },
    };
  }

  const turnTarget = length === "short" ? "6 to 8 turns (~130-165 words total)" : "10 to 14 turns (~230-310 words total)";
  const maxTurns = length === "short" ? 8 : 14;

  // Stage 1: Draft grounded 2-host dialogue using existing free-tier orchestrator
  let title = `${sourceTitle} — Audio Overview`;
  let turns: OverviewTranscriptTurn[] = [];
  let scriptModel = "gemini-helium";

  try {
    const scriptRes = await orchestrateGenerate({
      taskType: "chat",
      mode: "general",
      thinkingDepth: "medium",
      signal,
      systemInstruction:
        "You are an expert podcast scriptwriter creating a crisp, engaging two-host Audio Overview (like NotebookLM). Stick STRICTLY to facts in the provided source text—never invent data, URLs, or claims. Output ONLY valid JSON.",
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `Turn the source below into a lively, natural two-host podcast discussion between:
- Aarav (curious co-host who opens, asks practical questions, reacts naturally)
- Meera (insightful lead explainer who breaks down key ideas, examples, and takeaways)

RULES:
- Target length: ${turnTarget}.
- ${getLanguageInstruction(language)}
- Alternate naturally between Aarav and Meera. Keep each turn concise (1-3 spoken sentences).
- You may sparingly use natural spoken cues like "yeah," or "right,"—avoid stage directions in brackets, markdown, bullet lists, or reading raw URLs/tables.
- End with one memorable takeaway.

SOURCE TITLE: ${sourceTitle}
SOURCE CONTENT:
${sourceText}

Return STRICT JSON:
{
  "title": "Short episode title (max 8 words)",
  "turns": [
    { "speaker": "Aarav", "text": "..." },
    { "speaker": "Meera", "text": "..." }
  ]
}`,
            },
          ],
        },
      ],
    });

    scriptModel = scriptRes.model || scriptModel;
    const parsed = extractJsonFromText(scriptRes.text || "");
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.turns)) {
      return {
        status: 502,
        payload: {
          ok: false,
          error: "Could not draft a podcast script from this source. Please try again.",
          code: "SCRIPT_PARSE_FAILED",
        },
      };
    }

    if (typeof parsed.title === "string" && parsed.title.trim()) {
      title = parsed.title.trim().slice(0, 90);
    }

    turns = parsed.turns
      .slice(0, maxTurns)
      .map((t: any, idx: number): OverviewTranscriptTurn => {
        const rawSpeaker = String(t?.speaker || "").toLowerCase();
        const speaker: OverviewHost =
          rawSpeaker.includes("meera") ? "Meera" : rawSpeaker.includes("aarav") ? "Aarav" : idx % 2 === 0 ? "Aarav" : "Meera";
        return {
          speaker,
          text: sanitizeTurnText(t?.text),
        };
      })
      .filter((t) => t.text.length >= 4);

    if (turns.length < 2) {
      return {
        status: 502,
        payload: {
          ok: false,
          error: "Generated podcast script was too short. Please try again.",
          code: "SCRIPT_TOO_SHORT",
        },
      };
    }
  } catch (err: any) {
    if (signal?.aborted) {
      return { status: 499, payload: { ok: false, error: "Cancelled." } };
    }
    const rawMsg = redactSensitiveText(err?.message || String(err || ""));
    console.error("[Imbris Audio Overview Script Error]", rawMsg);
    return {
      status: 502,
      payload: {
        ok: false,
        error: "Could not generate the conversation script right now. Please retry.",
        code: "SCRIPT_FAILED",
      },
    };
  }

  if (signal?.aborted) {
    return { status: 499, payload: { ok: false, error: "Cancelled." } };
  }

  // Stage 2: Synthesize dual-speaker WAV with gemini-3.8-flash-tts on v1beta
  const audioModel = "gemini-3.8-flash-tts";
  const audioAi = getOverviewAudioAi(apiKey);

  try {
    const interaction = await audioAi.interactions.create({
      model: audioModel,
      input: turns.map((turn, idx) => ({
        type: "text" as const,
        text: `${turn.speaker}: ${idx === 0 ? "<breath> " : ""}${turn.text}`,
        annotations: [
          {
            type: "speech_metadata" as const,
            speaker: turn.speaker,
            style: getHostStyle(turn.speaker, language),
          },
        ],
      })),
      response_format: { type: "audio" },
      generation_config: {
        speech_config: {
          speakers: HOSTS.map((h) => ({
            speaker: h.name,
            voice: h.voice,
          })),
        },
      },
      store: false,
    });

    const audio = interaction.output_audio;
    if (!audio?.data) {
      return {
        status: 502,
        payload: {
          ok: false,
          error: "No audio returned by the voice synthesizer. Please retry.",
          code: "EMPTY_AUDIO",
        },
      };
    }

    const totalWords = turns.reduce((acc, t) => acc + t.text.split(/\s+/).filter(Boolean).length, 0);
    const durationEstimateSec = Math.max(15, Math.round((totalWords / 145) * 60));

    return {
      status: 200,
      payload: {
        ok: true,
        title,
        audioBase64: audio.data,
        mimeType: audio.mime_type || "audio/wav",
        transcript: turns,
        hosts: HOSTS,
        language,
        length,
        durationEstimateSec,
        scriptModel,
        audioModel,
      },
    };
  } catch (err: any) {
    const rawMsg = redactSensitiveText(err?.message || String(err || ""));
    const statusCode = Number(err?.status || err?.statusCode || 0);
    console.error("[Imbris Audio Overview TTS Error]", statusCode, rawMsg);

    if (statusCode === 429 || rawMsg.toLowerCase().includes("resource_exhausted")) {
      return {
        status: 429,
        payload: {
          ok: false,
          error: "Voice quota rate limit reached. Please wait a moment and try again.",
          code: "RATE_LIMITED",
        },
      };
    }
    if (statusCode === 401 || statusCode === 403 || rawMsg.toLowerCase().includes("permission_denied")) {
      return {
        status: 403,
        payload: {
          ok: false,
          error: "Voice synthesis is not authorized right now.",
          code: "UNAUTHORIZED",
        },
      };
    }
    return {
      status: 502,
      payload: {
        ok: false,
        error: "Could not synthesize the 2-host audio right now. Please tap retry.",
        code: "TTS_FAILED",
      },
    };
  }
}
