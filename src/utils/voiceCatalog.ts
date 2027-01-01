/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type NeuralVoiceId = "Charon" | "Puck" | "Fenrir" | "Kore" | "Zephyr";
export type VoiceLanguageCode = "en-IN" | "hi-IN" | "en-US";

export interface VoicePreset {
  id: NeuralVoiceId;
  label: string;
  gender: "male" | "female";
  description: string;
  stylePrompt: string;
  previewText: {
    "en-IN": string;
    "hi-IN": string;
    "en-US": string;
  };
}

export const DEFAULT_NEURAL_VOICE_ID: NeuralVoiceId = "Charon";
export const DEFAULT_VOICE_LANGUAGE: VoiceLanguageCode = "en-IN";

export const VOICE_PRESETS: VoicePreset[] = [
  {
    id: "Charon",
    label: "Kabir · Warm Male",
    gender: "male",
    description: "Natural, relaxed conversational tone",
    stylePrompt:
      "Warm, relaxed, natural human conversational male voice with soft pacing, subtle warmth, and authentic everyday phrasing.",
    previewText: {
      "en-IN": "Hey! I'm Kabir from Imbris. Kaise madad kar sakta hoon aapki aaj?",
      "hi-IN": "नमस्ते! मैं कबीर हूँ। आज मैं आपकी क्या मदद कर सकता हूँ?",
      "en-US": "Hey there, I'm Kabir from Imbris. How can I help you out today?",
    },
  },
  {
    id: "Puck",
    label: "Rohan · Friendly Male",
    gender: "male",
    description: "Approachable, upbeat everyday voice",
    stylePrompt:
      "Friendly, approachable, naturally upbeat male voice speaking smoothly like a helpful colleague.",
    previewText: {
      "en-IN": "Hi there, I'm Rohan! Tell me what you're working on and let's figure it out together.",
      "hi-IN": "नमस्ते, मैं रोहन हूँ! बताइए आप किस चीज़ पर काम कर रहे हैं, मिलकर हल करते हैं।",
      "en-US": "Hi there, I'm Rohan! Tell me what you're working on and let's tackle it together.",
    },
  },
  {
    id: "Fenrir",
    label: "Dev · Confident Male",
    gender: "male",
    description: "Rich, steady storyteller clarity",
    stylePrompt:
      "Rich, calm, confident baritone male voice with crisp articulation, measured pauses, and natural human resonance.",
    previewText: {
      "en-IN": "Hello, I'm Dev. Ask me anything — from quick ideas to deep research.",
      "hi-IN": "नमस्ते, मैं देव हूँ। कोई भी सवाल पूछिए, मैं साफ़ और आसान भाषा में समझाऊँगा।",
      "en-US": "Hello, I'm Dev. Ask me anything, from quick ideas to deep research.",
    },
  },
  {
    id: "Kore",
    label: "Aanya · Warm Female",
    gender: "female",
    description: "Clear, reassuring natural delivery",
    stylePrompt:
      "Warm, clear, natural conversational female voice with gentle pacing and poised, human expression.",
    previewText: {
      "en-IN": "Hi! I'm Aanya from Imbris. Whenever you're ready, just ask and we'll dive right in.",
      "hi-IN": "नमस्ते! मैं आन्या हूँ। जब आप तैयार हों, बस अपना सवाल पूछिए।",
      "en-US": "Hi! I'm Aanya from Imbris. Whenever you're ready, just ask and we'll dive right in.",
    },
  },
  {
    id: "Zephyr",
    label: "Meera · Calm Female",
    gender: "female",
    description: "Soft, soothing, easy-listening tone",
    stylePrompt:
      "Soft, calm, soothing female voice with natural breathing rhythm and relaxed conversational flow.",
    previewText: {
      "en-IN": "Hey, I'm Meera. Take your time — I'm right here whenever you want to talk.",
      "hi-IN": "आराम से बताइए, मैं मीरा हूँ। जब भी बात करनी हो, बस कहिए।",
      "en-US": "Hey, I'm Meera. Take your time — I'm right here whenever you want to talk.",
    },
  },
];

export const VOICE_LANGUAGE_OPTIONS: Array<{ code: VoiceLanguageCode; label: string }> = [
  { code: "en-IN", label: "English / Hinglish" },
  { code: "hi-IN", label: "Hindi" },
  { code: "en-US", label: "English (US)" },
];

export function resolveNeuralVoiceId(raw?: string | null): NeuralVoiceId {
  const val = (raw || "").trim();
  const exact = VOICE_PRESETS.find((v) => v.id === val || v.id.toLowerCase() === val.toLowerCase());
  if (exact) return exact.id;

  // Map legacy browser voice setting values cleanly to natural neural presets
  const lower = val.toLowerCase();
  if (lower === "nova" || lower === "fable") return "Kore";
  if (lower === "shimmer") return "Zephyr";
  if (lower === "echo") return "Puck";
  if (lower === "onyx") return "Fenrir";
  return DEFAULT_NEURAL_VOICE_ID;
}

export function resolveVoiceLanguage(raw?: string | null): VoiceLanguageCode {
  const val = (raw || "").trim();
  if (val === "hi-IN" || val === "en-IN" || val === "en-US") return val;
  if (val.toLowerCase().startsWith("hi")) return "hi-IN";
  if (val.toLowerCase() === "en-in") return "en-IN";
  return DEFAULT_VOICE_LANGUAGE;
}

export function getVoicePreset(raw?: string | null): VoicePreset {
  const id = resolveNeuralVoiceId(raw);
  return VOICE_PRESETS.find((v) => v.id === id) || VOICE_PRESETS[0];
}

export function cleanTextForSpeech(raw: string, maxChars: number = 2200): string {
  const stripped = (raw || "")
    .replace(/<!--\s*IMBRIS_FOLLOWUPS\s*:[\s\S]*?-->/gi, " ")
    .replace(/<!--\s*IMBRIS_FOLLOWUPS[\s\S]*$/gi, " ")
    .replace(/<!--\s*IMBRIS_BUILD_BRIEF\s*:[\s\S]*?-->/gi, " ")
    .replace(/<!--\s*IMBRIS_BUILD_BRIEF[\s\S]*$/gi, " ")
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, " ")
    .replace(/\[\/?TLDR\]/gi, " ")
    .replace(/```[\s\S]*?```/g, " code shown on screen. ")
    .replace(/`[^`]+`/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\[\d+\]/g, "")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/[*_~#>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (stripped.length <= maxChars) return stripped;
  const sliced = stripped.slice(0, maxChars);
  const lastStop = Math.max(
    sliced.lastIndexOf("."),
    sliced.lastIndexOf("।"),
    sliced.lastIndexOf("?"),
    sliced.lastIndexOf("!")
  );
  return (lastStop > maxChars * 0.6 ? sliced.slice(0, lastStop + 1) : sliced).trim();
}
