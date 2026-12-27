/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { extractJsonFromText, generateUnifiedContent } from "./aiProvider.js";
import type {
  ReelDurationSec,
  ReelHookVariant,
  ReelPlatform,
  ReelProject,
  ReelSceneBeat,
  ReelStudioOptions,
  ReelTone,
} from "../src/types.js";

const ALLOWED_PLATFORMS = new Set<ReelPlatform>([
  "Instagram Reel",
  "YouTube Short",
  "LinkedIn Clip",
]);
const ALLOWED_DURATIONS = new Set<ReelDurationSec>([15, 30, 60]);
const ALLOWED_TONES = new Set<ReelTone>([
  "Energetic",
  "Storytelling",
  "Educational",
  "Desi Relatable",
]);

export function normalizeReelOptions(raw: any): ReelStudioOptions {
  const obj = raw && typeof raw === "object" ? raw : {};
  const platform: ReelPlatform =
    typeof obj.platform === "string" && ALLOWED_PLATFORMS.has(obj.platform as ReelPlatform)
      ? (obj.platform as ReelPlatform)
      : "Instagram Reel";
  const rawDur = Number(obj.durationSec);
  const durationSec: ReelDurationSec = ALLOWED_DURATIONS.has(rawDur as ReelDurationSec)
    ? (rawDur as ReelDurationSec)
    : 30;
  const tone: ReelTone =
    typeof obj.tone === "string" && ALLOWED_TONES.has(obj.tone as ReelTone)
      ? (obj.tone as ReelTone)
      : "Desi Relatable";
  const language: "english" | "hinglish" =
    obj.language === "english" ? "english" : "hinglish";

  return { platform, durationSec, tone, language };
}

function cleanStr(val: unknown, maxLen: number, fallback = ""): string {
  if (typeof val !== "string") return fallback;
  const trimmed = val.replace(/\s+/g, " ").trim();
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

export function recalcSceneTimings(scenes: ReelSceneBeat[]): ReelSceneBeat[] {
  let cursor = 0;
  return scenes.map((scene) => {
    const dur = Math.max(2, Math.min(20, Math.round((scene.endSec - scene.startSec) || 4)));
    const startSec = cursor;
    const endSec = cursor + dur;
    cursor = endSec;
    return { ...scene, startSec, endSec };
  });
}

export function sanitizeReelProject(
  raw: any,
  prompt: string,
  options: ReelStudioOptions
): ReelProject | null {
  if (!raw || typeof raw !== "object") return null;

  const nowIso = new Date().toISOString();
  const idPrefix = `reel-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  const labels: Array<"A" | "B" | "C"> = ["A", "B", "C"];
  const rawHooks = Array.isArray(raw.hooks) ? raw.hooks : [];
  const hooks: ReelHookVariant[] = rawHooks
    .slice(0, 3)
    .map((h: any, idx: number): ReelHookVariant | null => {
      const text = cleanStr(h?.text, 220);
      if (!text) return null;
      return {
        id: `${idPrefix}-hook-${labels[idx]}`,
        label: labels[idx],
        angle: cleanStr(h?.angle, 40, idx === 0 ? "Curiosity" : idx === 1 ? "Bold Claim" : "Relatable Pain"),
        text,
      };
    })
    .filter((h: ReelHookVariant | null): h is ReelHookVariant => Boolean(h));

  const rawScenes = Array.isArray(raw.scenes) ? raw.scenes : [];
  const parsedScenes: ReelSceneBeat[] = rawScenes
    .slice(0, 10)
    .map((s: any, idx: number): ReelSceneBeat | null => {
      const voiceover = cleanStr(s?.voiceover, 380);
      const onScreenText = cleanStr(s?.onScreenText, 120);
      if (!voiceover && !onScreenText) return null;
      const startSec = Number.isFinite(Number(s?.startSec)) ? Math.max(0, Number(s.startSec)) : idx * 5;
      const rawEnd = Number.isFinite(Number(s?.endSec)) ? Number(s.endSec) : startSec + 5;
      const endSec = rawEnd > startSec ? rawEnd : startSec + 4;
      return {
        id: `${idPrefix}-sc-${idx + 1}`,
        startSec: Math.round(startSec),
        endSec: Math.round(endSec),
        voiceover: voiceover || onScreenText,
        onScreenText: onScreenText || voiceover.slice(0, 64),
        visualDirection: cleanStr(s?.visualDirection, 220, "Direct-to-camera framing with clean jump cut"),
        audioCue: cleanStr(s?.audioCue, 100, "Subtle upbeat bed"),
      };
    })
    .filter((s: ReelSceneBeat | null): s is ReelSceneBeat => Boolean(s));

  if (parsedScenes.length < 2) {
    return null;
  }

  const scenes = recalcSceneTimings(parsedScenes);
  const totalSec = scenes[scenes.length - 1]?.endSec || options.durationSec;

  if (hooks.length === 0) {
    hooks.push({
      id: `${idPrefix}-hook-A`,
      label: "A",
      angle: "Curiosity",
      text: scenes[0].voiceover,
    });
  }

  const hashtags = Array.isArray(raw.hashtags)
    ? raw.hashtags
        .map((tag: unknown) => {
          const t = cleanStr(tag, 40).replace(/\s+/g, "");
          if (!t) return "";
          return t.startsWith("#") ? t : `#${t}`;
        })
        .filter((t: string) => t.length > 1)
        .slice(0, 10)
    : [];

  return {
    id: idPrefix,
    title: cleanStr(raw.title, 72, prompt.slice(0, 56) || "Viral Reel Script"),
    topic: cleanStr(prompt, 140, "Reel Idea"),
    platform: options.platform,
    durationSec: (totalSec <= 20 ? 15 : totalSec <= 45 ? 30 : 60) as ReelDurationSec,
    tone: options.tone,
    language: options.language,
    hooks,
    selectedHookId: hooks[0].id,
    scenes,
    postCaption: cleanStr(raw.postCaption, 420, "Save this before your next shoot!"),
    hashtags,
    ctaLine: cleanStr(raw.ctaLine, 160, "Follow for part 2 and drop your topic below."),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function generateImbrisReelProject(params: {
  prompt: string;
  options?: Partial<ReelStudioOptions>;
  spaceInstructionContext?: string;
  signal?: AbortSignal;
  onProgress?: (evt: { stage: string; message: string }) => void;
}): Promise<{
  content: string;
  model: string;
  fallbackUsed: boolean;
  durationMs: number;
  reelProject: ReelProject;
}> {
  const startMs = Date.now();
  const cleanPrompt = (params.prompt || "").trim();
  const opts = normalizeReelOptions(params.options);

  if (!cleanPrompt) {
    throw new Error("Please describe your Reel or Short idea to generate a shoot-ready script.");
  }

  params.onProgress?.({
    stage: "planning",
    message: `Writing ${opts.durationSec}s ${opts.platform} script & hooks...`,
  });

  const targetSceneCount = opts.durationSec === 15 ? "4" : opts.durationSec === 30 ? "5-6" : "7-8";

  const systemInstruction =
    "You are Imbris Reel & Video Script Director. Turn the user's idea into a tight, retention-engineered short-form video **production JSON**.\n" +
    "Return ONLY valid JSON matching this exact shape:\n" +
    "{\n" +
    '  "title": "Catchy working title (3-7 words)",\n' +
    '  "hooks": [\n' +
    '    { "label": "A", "angle": "Curiosity Gap", "text": "Opening line (0-3s)" },\n' +
    '    { "label": "B", "angle": "Bold Contrarian", "text": "Alternative opening line" },\n' +
    '    { "label": "C", "angle": "Relatable Moment", "text": "Alternative opening line" }\n' +
    "  ],\n" +
    '  "scenes": [\n' +
    '    { "startSec": 0, "endSec": 4, "voiceover": "Exact spoken words", "onScreenText": "Punchy 3-6 word caption", "visualDirection": "Camera shot / B-roll / framing note", "audioCue": "SFX or music mood" }\n' +
    "  ],\n" +
    '  "postCaption": "Ready-to-paste Instagram/YouTube caption",\n' +
    '  "hashtags": ["#tag1", "#tag2", "#tag3", "#tag4", "#tag5"],\n' +
    '  "ctaLine": "Strong natural ending CTA"\n' +
    "}\n" +
    `Platform: ${opts.platform}. Target duration: ~${opts.durationSec} seconds across ${targetSceneCount} tight scenes.\n` +
    `Tone: ${opts.tone}. Language: ${opts.language === "hinglish" ? "Natural spoken Hinglish (Roman script, punchy and authentic for Indian creators)" : "Crisp conversational English"}.\n` +
    "Cut all fluff — every scene must earn attention with concrete pacing, real spoken cadence, and actionable camera/B-roll directions.";

  const res = await generateUnifiedContent({
    taskType: "chat",
    preferredGeminiModel: "gemini-3.1-flash-lite",
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `${params.spaceInstructionContext ? `Context:\n${params.spaceInstructionContext}\n\n` : ""}Write a shoot-ready ${opts.durationSec}s ${opts.platform} script for:\n${cleanPrompt}`,
          },
        ],
      },
    ],
    systemInstruction,
    timeoutMs: 26000,
    maxOutputTokens: 4000,
    signal: params.signal,
  });

  const parsed = extractJsonFromText(res.text || "");
  const reelProject = sanitizeReelProject(parsed, cleanPrompt, opts);
  if (!reelProject) {
    throw new Error("Could not generate a structured Reel script. Please retry with a slightly clearer idea.");
  }

  return {
    content: `**${reelProject.title}** — ${reelProject.scenes.length} editable scenes ready with 3 A/B hooks, 9:16 teleprompter preview, and \`.srt\` export.`,
    model: res.model || "gemini-3.1-flash-lite",
    fallbackUsed: Boolean(res.fallbackUsed),
    durationMs: Date.now() - startMs,
    reelProject,
  };
}

export async function rewriteReelSceneWithAI(params: {
  scene: Partial<ReelSceneBeat>;
  instruction: string;
  tone?: string;
  language?: "english" | "hinglish";
  topic?: string;
  signal?: AbortSignal;
}): Promise<{
  voiceover: string;
  onScreenText: string;
  visualDirection: string;
  audioCue: string;
}> {
  const voiceover = cleanStr(params.scene?.voiceover, 380);
  const instruction = cleanStr(params.instruction, 240, "Make this scene punchier and tighter for higher retention");
  const lang = params.language === "english" ? "English" : "Hinglish (Roman script)";

  if (!voiceover) {
    throw new Error("Scene voiceover is required to rewrite.");
  }

  const res = await generateUnifiedContent({
    taskType: "chat",
    preferredGeminiModel: "gemini-3.1-flash-lite",
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `Topic: ${cleanStr(params.topic, 120, "Short-form Reel")}\nTone: ${cleanStr(params.tone, 40, "Energetic")}\nLanguage: ${lang}\nCurrent scene:\n- voiceover: ${voiceover}\n- onScreenText: ${cleanStr(params.scene?.onScreenText, 120)}\n- visualDirection: ${cleanStr(params.scene?.visualDirection, 220)}\n- audioCue: ${cleanStr(params.scene?.audioCue, 100)}\n\nRewrite instruction: ${instruction}`,
          },
        ],
      },
    ],
    systemInstruction:
      'You are a sharp short-form video script editor. Return ONLY valid JSON: { "voiceover": "...", "onScreenText": "3-6 punchy words", "visualDirection": "...", "audioCue": "..." }.',
    timeoutMs: 18000,
    maxOutputTokens: 700,
    signal: params.signal,
  });

  const parsed = extractJsonFromText(res.text || "");
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Could not rewrite scene right now. Please try again.");
  }

  return {
    voiceover: cleanStr(parsed.voiceover, 380, voiceover),
    onScreenText: cleanStr(parsed.onScreenText, 120, cleanStr(params.scene?.onScreenText, 120)),
    visualDirection: cleanStr(parsed.visualDirection, 220, cleanStr(params.scene?.visualDirection, 220)),
    audioCue: cleanStr(parsed.audioCue, 100, cleanStr(params.scene?.audioCue, 100)),
  };
}
