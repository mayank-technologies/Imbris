/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { GoogleGenAI, LiveServerMessage, Modality } from "@google/genai";
import type { WebSocket } from "ws";
import { redactSensitiveText } from "./security.js";

export type LiveVoiceName = "Charon" | "Puck" | "Fenrir" | "Kore" | "Zephyr";
export type LiveLanguageCode = "en-IN" | "hi-IN" | "en-US";

const ALLOWED_VOICES = new Set<LiveVoiceName>(["Charon", "Puck", "Fenrir", "Kore", "Zephyr"]);
const ALLOWED_LANGUAGES = new Set<LiveLanguageCode>(["en-IN", "hi-IN", "en-US"]);

const MAX_VIDEO_FRAME_BASE64 = 1_200_000; // ~900KB JPEG max per frame
const MAX_AUDIO_CHUNK_BASE64 = 128_000;

let cachedLiveAi: GoogleGenAI | null = null;
let cachedLiveKey = "";

// Dedicated v1beta client: Live API (BidiGenerateContent) is v1beta-only;
// @google/genai 3.x defaults to v1 and returns HTTP 404.
function getLiveAiClient(apiKey: string): GoogleGenAI {
  if (!cachedLiveAi || cachedLiveKey !== apiKey) {
    cachedLiveAi = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    cachedLiveKey = apiKey;
  }
  return cachedLiveAi;
}

function sanitizeVoice(raw: string | null): LiveVoiceName {
  const val = (raw || "").trim();
  if (ALLOWED_VOICES.has(val as LiveVoiceName)) {
    return val as LiveVoiceName;
  }
  return "Charon";
}

function sanitizeLanguage(raw: string | null): LiveLanguageCode {
  const val = (raw || "").trim();
  if (ALLOWED_LANGUAGES.has(val as LiveLanguageCode)) {
    return val as LiveLanguageCode;
  }
  return "en-IN";
}

function buildLiveSystemInstruction(language: LiveLanguageCode): string {
  const langRule =
    language === "hi-IN"
      ? "Speak naturally in everyday conversational Hindi (matching the user if they switch to Hinglish or English)."
      : language === "en-US"
      ? "Speak naturally in relaxed conversational American English."
      : "Speak naturally in warm, everyday English or Hinglish, mirroring whichever language the user speaks.";

  return [
    "You are Imbris in a real-time live voice and vision conversation.",
    langRule,
    "Sound genuinely human: warm, calm, friendly, relaxed pacing, short conversational sentences (1 to 3 sentences unless asked for detail), natural rhythm, zero robotic tone, never read markdown symbols or bullet lists aloud.",
    "When the user shares their camera or screen, describe only what you can actually see clearly and directly, and help them step by step.",
  ].join(" ");
}

function safeSendJson(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === ws.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Ignore send errors on closing socket
    }
  }
}

export async function attachLiveAudioSession(
  clientWs: WebSocket,
  rawUrl: string | undefined
): Promise<void> {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    safeSendJson(clientWs, {
      type: "error",
      message: "Live voice service is not configured right now.",
    });
    clientWs.close(1011, "Missing API key");
    return;
  }

  let voice: LiveVoiceName = "Charon";
  let language: LiveLanguageCode = "en-IN";
  try {
    const parsed = new URL(rawUrl || "/ws/live", "http://127.0.0.1");
    voice = sanitizeVoice(parsed.searchParams.get("voice"));
    language = sanitizeLanguage(parsed.searchParams.get("lang"));
  } catch {
    // Use defaults
  }

  const liveAi = getLiveAiClient(apiKey);
  let closed = false;
  let geminiSession: any = null;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (geminiSession) {
      try {
        geminiSession.close();
      } catch {
        // Ignore close errors
      }
      geminiSession = null;
    }
  };

  clientWs.on("close", cleanup);
  clientWs.on("error", cleanup);

  try {
    const session = await liveAi.live.connect({
      model: "gemini-4-live",
      config: {
        responseModalities: [Modality.AUDIO],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: voice,
            },
          },
        },
        systemInstruction: buildLiveSystemInstruction(language),
      },
      callbacks: {
        onmessage: (message: LiveServerMessage) => {
          if (closed) return;
          const content = message.serverContent;

          if (content?.inputTranscription?.text) {
            safeSendJson(clientWs, {
              type: "inputTranscript",
              text: content.inputTranscription.text,
            });
          }

          if (content?.outputTranscription?.text) {
            safeSendJson(clientWs, {
              type: "outputTranscript",
              text: content.outputTranscription.text,
            });
          }

          for (const part of content?.modelTurn?.parts ?? []) {
            if (part.inlineData?.data) {
              safeSendJson(clientWs, {
                type: "audio",
                data: part.inlineData.data,
              });
            }
          }

          if (content?.interrupted) {
            safeSendJson(clientWs, { type: "interrupted" });
          }

          if (content?.turnComplete) {
            safeSendJson(clientWs, { type: "turnComplete" });
          }
        },
        onerror: (err: any) => {
          const msg = redactSensitiveText(err?.message || String(err || ""));
          console.error("[Imbris Live Session Error]", msg);
          if (!closed) {
            safeSendJson(clientWs, {
              type: "error",
              message: "Live voice connection encountered an error.",
            });
          }
        },
        onclose: () => {
          if (!closed) {
            cleanup();
            try {
              clientWs.close(1000, "Live session ended");
            } catch {
              // Ignore
            }
          }
        },
      },
    });

    if (closed) {
      try {
        session.close();
      } catch {
        // Ignore
      }
      return;
    }

    geminiSession = session;
    safeSendJson(clientWs, {
      type: "ready",
      voice,
      language,
      model: "gemini-4-live",
    });

    clientWs.on("message", (raw: any) => {
      if (closed || !geminiSession) return;
      try {
        const text = typeof raw === "string" ? raw : raw.toString("utf8");
        const msg = JSON.parse(text);

        if (
          msg?.type === "audio" &&
          typeof msg.data === "string" &&
          msg.data.length > 0 &&
          msg.data.length <= MAX_AUDIO_CHUNK_BASE64
        ) {
          geminiSession.sendRealtimeInput({
            audio: { data: msg.data, mimeType: "audio/pcm;rate=16000" },
          });
        } else if (
          msg?.type === "video" &&
          typeof msg.data === "string" &&
          msg.data.length > 0 &&
          msg.data.length <= MAX_VIDEO_FRAME_BASE64
        ) {
          geminiSession.sendRealtimeInput({
            video: { data: msg.data, mimeType: "image/jpeg" },
          });
        } else if (msg?.type === "text" && typeof msg.text === "string" && msg.text.trim()) {
          geminiSession.sendRealtimeInput({
            text: msg.text.trim().slice(0, 1000),
          });
        }
      } catch {
        // Ignore malformed client frames
      }
    });
  } catch (err: any) {
    const rawMsg = redactSensitiveText(err?.message || String(err || ""));
    console.error("[Imbris Live Connect Error]", rawMsg);
    const isQuota = rawMsg.toLowerCase().includes("resource_exhausted") || rawMsg.includes("429");
    safeSendJson(clientWs, {
      type: "error",
      message: isQuota
        ? "Live voice limit reached right now. Please try again shortly."
        : "Could not start real-time live voice right now. Please tap Reconnect.",
    });
    cleanup();
    try {
      clientWs.close(1011, "Live connect failed");
    } catch {
      // Ignore
    }
  }
}
