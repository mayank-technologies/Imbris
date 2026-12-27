/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { GoogleGenAI } from "@google/genai";
import { redactSensitiveText } from "./security.js";

export type TtsVoiceId = "Charon" | "Puck" | "Fenrir" | "Kore" | "Zephyr";
export type TtsLanguage = "en-IN" | "hi-IN" | "en-US";

const ALLOWED_VOICES = new Set<TtsVoiceId>(["Charon", "Puck", "Fenrir", "Kore", "Zephyr"]);
const ALLOWED_LANGUAGES = new Set<TtsLanguage>(["en-IN", "hi-IN", "en-US"]);

// Expressive human delivery prompts tuned for flagship gemini-3.8-flash-tts
const DEFAULT_STYLE_BY_VOICE: Record<TtsVoiceId, string> = {
  Charon:
    "Speak like a real, warm, grounded man talking casually to a friend across the table. Relaxed human pacing, natural micro-pauses, gentle downward warmth at sentence ends, subtle breathiness, zero robotic cadence or announcer stiffness.",
  Puck:
    "Speak like an authentic, friendly, upbeat young man having a genuine everyday conversation. Natural smiles in the voice, organic rhythm and varied pitch, zero monotone reading or synthetic stiffness.",
  Fenrir:
    "Speak like a calm, thoughtful, confident man with a rich natural baritone. Measured human pacing, crisp warm articulation, genuine emotional presence, effortless pauses between thoughts.",
  Kore:
    "Speak like a warm, articulate, genuinely helpful woman in a relaxed natural conversation. Soft human inflection, clear organic pacing, reassuring warmth, never stiff or scripted.",
  Zephyr:
    "Speak like a calm, soothing, gentle woman talking softly in person. Relaxed breathing rhythm, effortless warmth, smooth organic transitions between phrases.",
};

const LANGUAGE_ACCENT_HINT: Record<TtsLanguage, string> = {
  "en-IN": "Natural everyday Indian English and Hinglish pronunciation, fluent and warm.",
  "hi-IN": "Natural colloquial Hindi pronunciation, warm and conversational, not overly formal or news-anchor stiff.",
  "en-US": "Natural relaxed conversational American English.",
};

const MAX_TTS_TEXT_LENGTH = 2400;

let cachedAudioAi: GoogleGenAI | null = null;
let cachedAudioKey = "";

// Dedicated v1beta client: @google/genai 3.x defaults to v1, where gemini-3.8-flash-tts
// and speech_metadata / speech_config return HTTP 404.
function getAudioAiClient(apiKey: string): GoogleGenAI {
  if (!cachedAudioAi || cachedAudioKey !== apiKey) {
    cachedAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    cachedAudioKey = apiKey;
  }
  return cachedAudioAi;
}

export interface TtsServiceResult {
  status: number;
  payload:
    | {
        audioBase64: string;
        mimeType: string;
        voice: TtsVoiceId;
        language: TtsLanguage;
        model: string;
      }
    | {
        error: string;
        code?: string;
      };
}

function sanitizeVoiceId(raw: unknown): TtsVoiceId {
  const val = typeof raw === "string" ? raw.trim() : "";
  if (ALLOWED_VOICES.has(val as TtsVoiceId)) {
    return val as TtsVoiceId;
  }
  return "Charon";
}

function sanitizeLanguage(raw: unknown): TtsLanguage {
  const val = typeof raw === "string" ? raw.trim() : "";
  if (ALLOWED_LANGUAGES.has(val as TtsLanguage)) {
    return val as TtsLanguage;
  }
  return "en-IN";
}

function sanitizeSpokenText(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, " ")
    .replace(/\[\/?TLDR\]/gi, " ")
    .replace(/```[\s\S]*?```/g, " code shown on screen. ")
    .replace(/`[^`]+`/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\[\d+\]/g, "")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/[*_~#>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TTS_TEXT_LENGTH);
}

export async function handleTtsRequest(body: any): Promise<TtsServiceResult> {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return {
      status: 503,
      payload: {
        error: "Natural voice synthesis is not configured right now.",
        code: "MISSING_API_KEY",
      },
    };
  }

  const text = sanitizeSpokenText(body?.text);
  if (!text) {
    return {
      status: 400,
      payload: {
        error: "Text is required to generate speech.",
        code: "INVALID_TEXT",
      },
    };
  }

  const voice = sanitizeVoiceId(body?.voiceId ?? body?.voice);
  const language = sanitizeLanguage(body?.language);
  const style = `${DEFAULT_STYLE_BY_VOICE[voice]} ${LANGUAGE_ACCENT_HINT[language]}`;

  const audioAi = getAudioAiClient(apiKey);
  const primaryModel = "gemini-3.8-flash-tts";

  try {
    const interaction = await audioAi.interactions.create({
      model: primaryModel,
      input: [
        {
          type: "text",
          text,
          annotations: [
            {
              type: "speech_metadata",
              style,
            },
          ],
        },
      ],
      response_format: { type: "audio" },
      generation_config: {
        speech_config: [
          {
            language,
            voice,
          },
        ],
      },
      store: false,
    });

    const audio = interaction.output_audio;
    if (!audio?.data) {
      return {
        status: 502,
        payload: {
          error: "No audio returned by voice synthesizer.",
          code: "EMPTY_AUDIO",
        },
      };
    }

    return {
      status: 200,
      payload: {
        audioBase64: audio.data,
        mimeType: audio.mime_type || "audio/wav",
        voice,
        language,
        model: primaryModel,
      },
    };
  } catch (err: any) {
    const rawMsg = redactSensitiveText(err?.message || String(err || ""));
    const statusCode = Number(err?.status || err?.statusCode || 0);
    console.error("[Imbris Flagship TTS Error]", statusCode, rawMsg);

    if (statusCode === 429 || rawMsg.toLowerCase().includes("resource_exhausted")) {
      return {
        status: 429,
        payload: {
          error: "Voice synthesis rate limit reached. Please wait a moment and try again.",
          code: "RATE_LIMITED",
        },
      };
    }
    if (statusCode === 401 || statusCode === 403 || rawMsg.toLowerCase().includes("permission_denied")) {
      return {
        status: 403,
        payload: {
          error: "Voice synthesis is not authorized right now.",
          code: "UNAUTHORIZED",
        },
      };
    }

    return {
      status: 500,
      payload: {
        error: "Could not synthesize natural voice right now. Please tap retry.",
        code: "TTS_FAILED",
      },
    };
  }
}
