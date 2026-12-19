/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Type } from "@google/genai";
import type {
  CinematicAtmosphereType,
  CinematicAudioMood,
  CinematicCameraMove,
  CinematicSfxType,
  CinematicTransitionType,
  CinematicVideoAspectRatio,
  CinematicVideoAudioCue,
  CinematicVideoBeat,
  CinematicVideoDuration,
  CinematicVideoOptions,
  CinematicVideoQuality,
  CinematicVideoSpec,
  CinematicVisualBible,
  ImageGenerationAspectRatio,
  MessageVideoGeneration,
  VideoFormatHint,
} from "../src/types.js";
import { extractJsonFromText, generateUnifiedContent } from "./aiProvider.js";
import { generateImbrisNeuralImage } from "./imbrisImageEngine.js";

export type CinematicVideoProgressStage =
  | "planning"
  | "beat_progress"
  | "ready"
  | "error";

export interface CinematicVideoProgressEvent {
  stage: CinematicVideoProgressStage;
  message: string;
  beatIndex?: number;
  totalBeats?: number;
}

const ALLOWED_RATIOS = new Set<CinematicVideoAspectRatio>(["16:9", "9:16", "1:1"]);
const ALLOWED_DURATIONS = new Set<CinematicVideoDuration>([6, 10, 15]);
const ALLOWED_QUALITIES = new Set<CinematicVideoQuality>(["720p24", "1080p30"]);
const ALLOWED_MOVES = new Set<CinematicCameraMove>([
  "push_in",
  "dolly_out",
  "pan_left",
  "pan_right",
  "crane_up",
  "drift",
]);
const ALLOWED_TRANSITIONS = new Set<CinematicTransitionType>([
  "crossfade",
  "dip_black",
  "zoom_blur",
]);
const ALLOWED_ATMOSPHERES = new Set<CinematicAtmosphereType>([
  "none",
  "mist",
  "rain",
  "embers",
  "dust",
  "sunbeams",
]);
const ALLOWED_AUDIO_MOODS = new Set<CinematicAudioMood>([
  "mountain_wind",
  "soft_rain",
  "night_city",
  "ocean_waves",
  "golden_pad",
  "forest_breeze",
  "silence",
]);
const ALLOWED_GRADES = new Set<CinematicVisualBible["colorGrade"]>([
  "warm_cinema",
  "moonlit_teal",
  "neon_dusk",
  "golden_hour",
  "natural_film",
]);
const ALLOWED_SFX = new Set<CinematicSfxType>([
  "whoosh",
  "swell",
  "soft_chime",
  "thunder_soft",
]);

export function normalizeCinematicVideoOptions(
  raw: any,
  prompt: string
): CinematicVideoOptions {
  const obj = raw && typeof raw === "object" ? raw : {};
  const lower = (prompt || "").toLowerCase();

  let inferredRatio: CinematicVideoAspectRatio = "16:9";
  if (/\b(9:16|reel|short|shorts|tiktok|vertical|portrait|story)\b/i.test(lower)) {
    inferredRatio = "9:16";
  } else if (/\b(1:1|square)\b/i.test(lower)) {
    inferredRatio = "1:1";
  }

  const aspectRatio: CinematicVideoAspectRatio =
    typeof obj.aspectRatio === "string" && ALLOWED_RATIOS.has(obj.aspectRatio as CinematicVideoAspectRatio)
      ? (obj.aspectRatio as CinematicVideoAspectRatio)
      : inferredRatio;

  const rawDur = Number(obj.durationSec);
  const durationSec: CinematicVideoDuration = ALLOWED_DURATIONS.has(rawDur as CinematicVideoDuration)
    ? (rawDur as CinematicVideoDuration)
    : 10;

  const quality: CinematicVideoQuality =
    typeof obj.quality === "string" && ALLOWED_QUALITIES.has(obj.quality as CinematicVideoQuality)
      ? (obj.quality as CinematicVideoQuality)
      : "720p24";

  const audioEnabled = obj.audioEnabled !== false;

  return { aspectRatio, durationSec, quality, audioEnabled };
}

export function resolveCinematicDimensions(
  aspectRatio: CinematicVideoAspectRatio,
  quality: CinematicVideoQuality
): { width: number; height: number; fps: number } {
  const isHd = quality === "1080p30";
  const fps = isHd ? 30 : 24;
  if (aspectRatio === "9:16") {
    return isHd
      ? { width: 1080, height: 1920, fps }
      : { width: 720, height: 1280, fps };
  }
  if (aspectRatio === "1:1") {
    return isHd
      ? { width: 1080, height: 1080, fps }
      : { width: 720, height: 720, fps };
  }
  return isHd
    ? { width: 1920, height: 1080, fps }
    : { width: 1280, height: 720, fps };
}

export function getBeatCountForDuration(durationSec: CinematicVideoDuration): number {
  if (durationSec === 6) return 2;
  if (durationSec === 15) return 4;
  return 3;
}

/**
 * Smart hybrid video router: preserves existing Code Walkthrough, Motion Template,
 * and Storyboard/3D modes while routing cinematic/Hinglish/Image-to-Video requests
 * to Imbris's free multi-scene AI Video Engine.
 */
export function shouldUseCinematicVideoEngine(params: {
  prompt: string;
  videoFormatHint?: VideoFormatHint;
  hasStartingImage: boolean;
}): boolean {
  const { prompt, videoFormatHint, hasStartingImage } = params;

  if (videoFormatHint === "cinematic_ai") return true;
  if (
    videoFormatHint === "code_walkthrough" ||
    videoFormatHint === "template_motion" ||
    videoFormatHint === "storyboard"
  ) {
    return false;
  }

  if (hasStartingImage) return true;

  const lower = (prompt || "").toLowerCase();
  // Preserve developer code reels, kinetic stats/templates, and explicit 3D/SVG storyboard requests
  if (
    /\b(code\s+walkthrough|walkthrough\s+video|animate\s+code|python\s+code|typescript\s+code|javascript\s+code|fibonacci|syntax\s+highlight|kinetic\s+stats|product\s+launch\s+video|saas\s+metrics|template\s+video|json\s+template|3d\s+primitive|three\.?js|blender|svg\s+storyboard)\b/i.test(
      lower
    )
  ) {
    return false;
  }

  return true;
}

function inferAudioMoodFromText(text: string): CinematicAudioMood {
  const lower = text.toLowerCase();
  if (/\b(rain|baarish|barish|monsoon|drizzle|storm|wet)\b/i.test(lower)) return "soft_rain";
  if (/\b(ocean|sea|wave|beach|samundar|shore|coast)\b/i.test(lower)) return "ocean_waves";
  if (/\b(forest|jungle|tree|birds|meadow|garden|chai|morning\s+leaves)\b/i.test(lower)) return "forest_breeze";
  if (/\b(city|neon|cyberpunk|street|traffic|night|tokyo|jaipur|market|gali)\b/i.test(lower)) return "night_city";
  if (/\b(mountain|pahad|himalaya|peak|snow|cliff|valley|sunrise|dawn|fog|mist|kohra)\b/i.test(lower))
    return "mountain_wind";
  return "golden_pad";
}

function inferAtmosphereFromText(text: string): CinematicAtmosphereType {
  const lower = text.toLowerCase();
  if (/\b(rain|baarish|barish|monsoon|drizzle|wet)\b/i.test(lower)) return "rain";
  if (/\b(fire|flame|campfire|lava|ember|spark|lantern)\b/i.test(lower)) return "embers";
  if (/\b(mist|fog|kohra|cloud|haze|steam|mountain|valley)\b/i.test(lower)) return "mist";
  if (/\b(sun|sunrise|dawn|golden|ray|morning|light)\b/i.test(lower)) return "sunbeams";
  return "dust";
}

function mapVideoRatioToImageRatio(ratio: CinematicVideoAspectRatio): ImageGenerationAspectRatio {
  if (ratio === "9:16") return "3:4";
  if (ratio === "1:1") return "1:1";
  return "16:9";
}

function buildBeatTimings(
  durationSec: CinematicVideoDuration,
  beatCount: number
): Array<{ tStart: number; tEnd: number }> {
  const step = Number((durationSec / beatCount).toFixed(2));
  const out: Array<{ tStart: number; tEnd: number }> = [];
  for (let i = 0; i < beatCount; i++) {
    const tStart = i === 0 ? 0 : Number((i * step).toFixed(2));
    const tEnd = i === beatCount - 1 ? durationSec : Number(((i + 1) * step).toFixed(2));
    out.push({ tStart, tEnd });
  }
  return out;
}

interface PlannedCinematicVideo {
  title: string;
  summary: string;
  visualBible: CinematicVisualBible;
  audioMood: CinematicAudioMood;
  beats: Array<{
    title: string;
    prompt: string;
    caption: string;
    cameraMove: CinematicCameraMove;
    transition: CinematicTransitionType;
    atmosphere: CinematicAtmosphereType;
  }>;
  cues: CinematicVideoAudioCue[];
}

function buildLocalCinematicPlan(
  prompt: string,
  options: CinematicVideoOptions
): PlannedCinematicVideo {
  const beatCount = getBeatCountForDuration(options.durationSec);
  const timings = buildBeatTimings(options.durationSec, beatCount);
  const mood = inferAudioMoodFromText(prompt);
  const atmosphere = inferAtmosphereFromText(prompt);
  const moves: CinematicCameraMove[] = ["push_in", "pan_right", "crane_up", "dolly_out"];
  const transitions: CinematicTransitionType[] = ["crossfade", "zoom_blur", "crossfade", "dip_black"];

  const clean = prompt.trim().slice(0, 320);
  const words = clean
    .replace(/[^\w\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1)
    .slice(0, 5)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
  const title = words.length > 0 ? words.join(" ") : "Imbris Cinematic Video";

  const shotFramings = [
    "wide establishing shot introducing the full environment",
    "medium cinematic tracking angle focusing on the central subject and texture",
    "dramatic golden-light side angle highlighting motion and depth",
    "sweeping atmospheric closing vista as light softens across the scene",
  ];

  const beats = Array.from({ length: beatCount }, (_, i) => ({
    title: `Scene ${i + 1}`,
    prompt: `${clean}, ${shotFramings[i % shotFramings.length]}, realistic 35mm cinema photography, natural depth of field`,
    caption: i === 0 ? title : "",
    cameraMove: moves[i % moves.length],
    transition: i === 0 ? "crossfade" : transitions[i % transitions.length],
    atmosphere,
  }));

  const cues: CinematicVideoAudioCue[] = timings
    .slice(1)
    .map((t) => ({
      tSec: Math.max(0.2, Number((t.tStart - 0.15).toFixed(2))),
      type: "whoosh" as CinematicSfxType,
      intensity: 0.45,
    }));
  cues.unshift({ tSec: 0.1, type: "swell", intensity: 0.5 });

  return {
    title,
    summary: `${options.durationSec}s cinematic video (${options.aspectRatio}, ${beatCount} consistent scenes${options.audioEnabled ? ", synced ambient audio" : ""}).`,
    visualBible: {
      styleLock: "photorealistic 35mm cinema photography, cohesive film grain, sharp focus, rich natural dynamic range",
      subjectAnchor: clean.slice(0, 140),
      lightingMood: mood === "night_city" ? "moody warm practical lanterns & cool ambient night shadows" : "natural soft cinematic daylight",
      colorGrade:
        mood === "night_city"
          ? "neon_dusk"
          : mood === "mountain_wind"
          ? "golden_hour"
          : mood === "ocean_waves"
          ? "moonlit_teal"
          : "warm_cinema",
    },
    audioMood: mood,
    beats,
    cues,
  };
}

/**
 * Stage 1 & 2: Director Planner — translates Hinglish/English into a cohesive Visual Bible,
 * consistent multi-scene beat sheet, camera choreography, and synced audio cue sheet.
 */
async function planCinematicVideo(params: {
  prompt: string;
  options: CinematicVideoOptions;
  hasStartingImage: boolean;
  spaceInstructionContext?: string;
  signal?: AbortSignal;
}): Promise<PlannedCinematicVideo> {
  const { prompt, options, hasStartingImage, spaceInstructionContext, signal } = params;
  const beatCount = getBeatCountForDuration(options.durationSec);
  const timings = buildBeatTimings(options.durationSec, beatCount);
  const fallback = buildLocalCinematicPlan(prompt, options);

  const plannerTimeout = new AbortController();
  const timer = setTimeout(() => plannerTimeout.abort(), 16000);
  const onParentAbort = () => plannerTimeout.abort();
  signal?.addEventListener("abort", onParentAbort, { once: true });

  const parseResult = (rawText: string): PlannedCinematicVideo | null => {
    const parsed = extractJsonFromText(rawText || "");
    if (!parsed || !Array.isArray(parsed.beats) || parsed.beats.length === 0) return null;

    const rawBible = parsed.visualBible && typeof parsed.visualBible === "object" ? parsed.visualBible : {};
    const visualBible: CinematicVisualBible = {
      styleLock:
        typeof rawBible.styleLock === "string" && rawBible.styleLock.trim()
          ? rawBible.styleLock.trim().slice(0, 260)
          : fallback.visualBible.styleLock,
      subjectAnchor:
        typeof rawBible.subjectAnchor === "string" && rawBible.subjectAnchor.trim()
          ? rawBible.subjectAnchor.trim().slice(0, 220)
          : fallback.visualBible.subjectAnchor,
      lightingMood:
        typeof rawBible.lightingMood === "string" && rawBible.lightingMood.trim()
          ? rawBible.lightingMood.trim().slice(0, 180)
          : fallback.visualBible.lightingMood,
      colorGrade:
        typeof rawBible.colorGrade === "string" &&
        ALLOWED_GRADES.has(rawBible.colorGrade as CinematicVisualBible["colorGrade"])
          ? (rawBible.colorGrade as CinematicVisualBible["colorGrade"])
          : fallback.visualBible.colorGrade,
    };

    const audioMood: CinematicAudioMood =
      typeof parsed.audioMood === "string" && ALLOWED_AUDIO_MOODS.has(parsed.audioMood as CinematicAudioMood)
        ? (parsed.audioMood as CinematicAudioMood)
        : inferAudioMoodFromText(prompt + " " + visualBible.styleLock);

    const beats = parsed.beats.slice(0, beatCount).map((b: any, i: number) => ({
      title:
        typeof b?.title === "string" && b.title.trim()
          ? b.title.trim().slice(0, 48)
          : `Scene ${i + 1}`,
      prompt:
        typeof b?.prompt === "string" && b.prompt.trim().length > 10
          ? b.prompt.trim().slice(0, 620)
          : fallback.beats[i]?.prompt || fallback.beats[0].prompt,
      caption: typeof b?.caption === "string" ? b.caption.trim().slice(0, 90) : "",
      cameraMove:
        typeof b?.cameraMove === "string" && ALLOWED_MOVES.has(b.cameraMove as CinematicCameraMove)
          ? (b.cameraMove as CinematicCameraMove)
          : fallback.beats[i % fallback.beats.length].cameraMove,
      transition:
        typeof b?.transition === "string" && ALLOWED_TRANSITIONS.has(b.transition as CinematicTransitionType)
          ? (b.transition as CinematicTransitionType)
          : i === 0
          ? "crossfade"
          : "crossfade",
      atmosphere:
        typeof b?.atmosphere === "string" && ALLOWED_ATMOSPHERES.has(b.atmosphere as CinematicAtmosphereType)
          ? (b.atmosphere as CinematicAtmosphereType)
          : fallback.beats[i % fallback.beats.length].atmosphere,
    }));

    while (beats.length < beatCount) {
      beats.push(fallback.beats[beats.length % fallback.beats.length]);
    }

    const cues: CinematicVideoAudioCue[] = timings
      .slice(1)
      .map((t, idx) => ({
        tSec: Math.max(0.2, Number((t.tStart - 0.18).toFixed(2))),
        type: (idx % 2 === 0 ? "whoosh" : "soft_chime") as CinematicSfxType,
        intensity: 0.48,
      }));
    cues.unshift({ tSec: 0.08, type: "swell", intensity: 0.52 });

    return {
      title:
        typeof parsed.title === "string" && parsed.title.trim()
          ? parsed.title.trim().slice(0, 64)
          : fallback.title,
      summary:
        typeof parsed.summary === "string" && parsed.summary.trim()
          ? parsed.summary.trim().slice(0, 180)
          : fallback.summary,
      visualBible,
      audioMood,
      beats,
      cues,
    };
  };

  try {
    const startImgNote = hasStartingImage
      ? "\n- Beat 1 uses the user's attached starting image directly, so design Beats 2+ as seamless natural continuations matching its subject, palette, and lighting."
      : "";
    const spaceNote = spaceInstructionContext
      ? `\nWorkspace context:\n${spaceInstructionContext.slice(0, 450)}`
      : "";

    const systemPrompt = `You are Imbris Video Director — Stage 1 & 2 of Imbris's free cinematic AI video pipeline.
Convert the user's request (English, Hindi, or Hinglish) into a coherent ${beatCount}-scene cinematic shot list with STRICT visual consistency.

Rules:
- Translate Hindi/Hinglish completely into vivid natural ENGLISH inside visualBible and every beat.prompt. NEVER leave Hinglish words untranslated.
- visualBible.subjectAnchor MUST describe exact recurring subject details (clothing, colors, landmark, weather) so subjects do NOT change between shots.
- Plan progressive shots: establishing wide -> closer dynamic action/detail -> atmospheric climax/ending.
- Choose realistic cameraMove values ("push_in" | "dolly_out" | "pan_left" | "pan_right" | "crane_up" | "drift"), transition ("crossfade" | "dip_black" | "zoom_blur"), atmosphere ("none" | "mist" | "rain" | "embers" | "dust" | "sunbeams"), colorGrade ("warm_cinema" | "moonlit_teal" | "neon_dusk" | "golden_hour" | "natural_film"), and audioMood ("mountain_wind" | "soft_rain" | "night_city" | "ocean_waves" | "golden_pad" | "forest_breeze" | "silence").
- Keep captions short (<= 7 words, cinematic subtitle style, or empty).${startImgNote}${spaceNote}

Return ONLY valid JSON matching the schema.`;

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        summary: { type: Type.STRING },
        audioMood: { type: Type.STRING },
        visualBible: {
          type: Type.OBJECT,
          properties: {
            styleLock: { type: Type.STRING },
            subjectAnchor: { type: Type.STRING },
            lightingMood: { type: Type.STRING },
            colorGrade: { type: Type.STRING },
          },
          required: ["styleLock", "subjectAnchor", "lightingMood", "colorGrade"],
        },
        beats: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              prompt: { type: Type.STRING },
              caption: { type: Type.STRING },
              cameraMove: { type: Type.STRING },
              transition: { type: Type.STRING },
              atmosphere: { type: Type.STRING },
            },
            required: ["title", "prompt", "cameraMove", "transition", "atmosphere"],
          },
        },
      },
      required: ["title", "summary", "audioMood", "visualBible", "beats"],
    };

    const res = await generateUnifiedContent({
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `Direct a ${options.durationSec}s (${beatCount} scenes, ${options.aspectRatio}) video for: ${prompt.trim()}`,
            },
          ],
        },
      ],
      systemInstruction: systemPrompt,
      preferredGeminiModel: "gemini-3.1-flash-lite",
      responseSchema,
      temperature: 0.5,
      maxOutputTokens: 1100,
      turboMode: true,
      timeoutMs: 12000,
      signal: plannerTimeout.signal,
    });

    const parsed = parseResult(res.text || "");
    if (parsed) return parsed;

    const retry = await generateUnifiedContent({
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `Return JSON {title, summary, audioMood, visualBible:{styleLock,subjectAnchor,lightingMood,colorGrade}, beats:[...${beatCount} items]} in vivid English for: ${prompt.trim()}`,
            },
          ],
        },
      ],
      systemInstruction: systemPrompt,
      preferredGeminiModel: "gemini-3.1-flash-lite",
      temperature: 0.4,
      maxOutputTokens: 1000,
      turboMode: true,
      timeoutMs: 10000,
      signal: plannerTimeout.signal,
    });
    const retryParsed = parseResult(retry.text || "");
    if (retryParsed) return retryParsed;
    console.warn("[Imbris Video Planner] Using deterministic local plan fallback.");
  } catch (err: any) {
    console.warn("[Imbris Video Planner] Fallback triggered:", err?.message || err);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onParentAbort);
  }

  return fallback;
}

function buildConsistentShotPrompt(
  beatPrompt: string,
  visualBible: CinematicVisualBible
): string {
  return `${beatPrompt}. Subject & scene continuity: ${visualBible.subjectAnchor}. Visual style: ${visualBible.styleLock}. Lighting: ${visualBible.lightingMood}.`.slice(
    0,
    900
  );
}

/**
 * Full server-side Stage 1-3 Imbris Free Cinematic Video Pipeline:
 * 1) Plans cohesive Visual Bible & shot list (translating Hinglish -> English)
 * 2) Plans synced ambient audio mood & beat-aligned SFX cues
 * 3) Synthesizes real watermark-free keyframes (reusing attached starting frame as Beat 1)
 */
export async function generateImbrisCinematicVideo(params: {
  prompt: string;
  options?: unknown;
  startingImageDataUrl?: string;
  startingImageMimeType?: string;
  spaceInstructionContext?: string;
  signal?: AbortSignal;
  onProgress?: (evt: CinematicVideoProgressEvent) => void;
}): Promise<{
  videoGeneration: MessageVideoGeneration;
  content: string;
  durationMs: number;
  model: string;
  fallbackUsed: boolean;
}> {
  const startedAt = Date.now();
  const prompt = (params.prompt || "").trim();
  if (!prompt) {
    throw new Error("Please describe the video you want to generate.");
  }

  const options = normalizeCinematicVideoOptions(params.options, prompt);
  const dims = resolveCinematicDimensions(options.aspectRatio, options.quality);
  const beatCount = getBeatCountForDuration(options.durationSec);
  const timings = buildBeatTimings(options.durationSec, beatCount);
  const hasStartingImage = Boolean(
    params.startingImageDataUrl && params.startingImageDataUrl.startsWith("data:image/")
  );

  // Stage 1 & 2: Director Planning
  params.onProgress?.({
    stage: "planning",
    message: "Directing scenes, visual consistency & audio cues...",
    totalBeats: beatCount,
  });

  const plan = await planCinematicVideo({
    prompt,
    options,
    hasStartingImage,
    spaceInstructionContext: params.spaceInstructionContext,
    signal: params.signal,
  });

  // Stage 3: Keyframe synthesis with visual consistency lock
  const imgRatio = mapVideoRatioToImageRatio(options.aspectRatio);
  const beats: CinematicVideoBeat[] = [];
  let succeededCount = 0;
  let fallbackUsed = false;
  let usedModel = "imbris-video-free";

  for (let i = 0; i < beatCount; i++) {
    if (params.signal?.aborted) {
      throw Object.assign(new Error("Video generation canceled."), { name: "AbortError" });
    }

    const plannedBeat = plan.beats[i];
    const timing = timings[i];
    const beatId = `beat-${Date.now()}-${i}`;

    // Reuse attached starting image directly as Beat 1 in Image-to-Video mode!
    if (i === 0 && hasStartingImage && params.startingImageDataUrl) {
      succeededCount++;
      beats.push({
        id: beatId,
        index: i,
        tStart: timing.tStart,
        tEnd: timing.tEnd,
        title: plannedBeat.title,
        prompt: plannedBeat.prompt,
        caption: plannedBeat.caption,
        cameraMove: plannedBeat.cameraMove,
        transition: plannedBeat.transition,
        atmosphere: plannedBeat.atmosphere,
        imageDataUrl: params.startingImageDataUrl,
        mimeType: params.startingImageMimeType || "image/png",
        status: "ready",
        isStartingFrame: true,
        sourceEngine: "starting-frame",
      });
      continue;
    }

    params.onProgress?.({
      stage: "beat_progress",
      message: `Generating scene frame ${i + 1} of ${beatCount}...`,
      beatIndex: i + 1,
      totalBeats: beatCount,
    });

    const consistentPrompt = buildConsistentShotPrompt(plannedBeat.prompt, plan.visualBible);

    try {
      const imgRes = await generateImbrisNeuralImage({
        prompt: plannedBeat.prompt,
        options: {
          aspectRatio: imgRatio,
          quality: options.quality === "1080p30" ? "high" : "standard",
          transparent: false,
          enginePreference: "neural",
          overridePrompt: consistentPrompt,
        },
        signal: params.signal,
      });

      succeededCount++;
      if (imgRes.fallbackUsed) fallbackUsed = true;
      usedModel = imgRes.model || usedModel;

      beats.push({
        id: beatId,
        index: i,
        tStart: timing.tStart,
        tEnd: timing.tEnd,
        title: plannedBeat.title,
        prompt: plannedBeat.prompt,
        caption: plannedBeat.caption,
        cameraMove: plannedBeat.cameraMove,
        transition: plannedBeat.transition,
        atmosphere: plannedBeat.atmosphere,
        imageDataUrl: imgRes.imageGeneration.renderedDataUrl,
        mimeType: imgRes.imageGeneration.mimeType || "image/webp",
        seed: imgRes.imageGeneration.neuralSpec?.seed,
        sourceEngine: imgRes.imageGeneration.neuralSpec?.sourceEngine,
        status: "ready",
      });
    } catch (beatErr: any) {
      if (params.signal?.aborted) throw beatErr;
      console.warn(`[Imbris Video Engine] Beat ${i + 1} failed:`, beatErr?.message || beatErr);
      fallbackUsed = true;
      beats.push({
        id: beatId,
        index: i,
        tStart: timing.tStart,
        tEnd: timing.tEnd,
        title: plannedBeat.title,
        prompt: plannedBeat.prompt,
        caption: plannedBeat.caption,
        cameraMove: plannedBeat.cameraMove,
        transition: plannedBeat.transition,
        atmosphere: plannedBeat.atmosphere,
        status: "error",
        errorMessage: beatErr?.message || "Free GPU server temporarily busy for this scene.",
      });
    }
  }

  if (succeededCount === 0) {
    throw new Error(
      "Could not generate scene frames right now — free watermark-free GPU servers are temporarily busy. Please wait ~30 seconds and retry."
    );
  }

  const cinematicSpec: CinematicVideoSpec = {
    title: plan.title,
    summary: plan.summary,
    aspectRatio: options.aspectRatio,
    width: dims.width,
    height: dims.height,
    fps: dims.fps,
    durationSec: options.durationSec,
    quality: options.quality,
    captionsEnabled: false,
    startingImageUsed: hasStartingImage,
    visualBible: plan.visualBible,
    audioPlan: {
      enabled: options.audioEnabled,
      mood: plan.audioMood,
      volume: 0.72,
      cues: plan.cues,
    },
    beats,
  };

  const videoGeneration: MessageVideoGeneration = {
    id: `cvid-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    prompt,
    title: plan.title,
    durationSec: options.durationSec,
    engineMode: "cinematic_ai",
    cinematicSpec,
    status: "pending",
    progressPct: 0,
  };

  return {
    videoGeneration,
    content: `**${plan.title}** — ${plan.summary}`,
    durationMs: Date.now() - startedAt,
    model: usedModel,
    fallbackUsed,
  };
}

/**
 * Regenerates a single scene frame inside an existing cinematic video without discarding
 * any other completed beats.
 */
export async function regenerateCinematicBeat(params: {
  prompt: string;
  visualBible: CinematicVisualBible;
  aspectRatio: CinematicVideoAspectRatio;
  quality: CinematicVideoQuality;
  seed?: number;
  signal?: AbortSignal;
}): Promise<{
  imageDataUrl: string;
  mimeType: string;
  seed: number;
  sourceEngine: string;
}> {
  const consistentPrompt = buildConsistentShotPrompt(params.prompt, params.visualBible);
  const imgRes = await generateImbrisNeuralImage({
    prompt: params.prompt,
    options: {
      aspectRatio: mapVideoRatioToImageRatio(params.aspectRatio),
      quality: params.quality === "1080p30" ? "high" : "standard",
      transparent: false,
      enginePreference: "neural",
      seed: params.seed,
      overridePrompt: consistentPrompt,
    },
    signal: params.signal,
  });

  if (!imgRes.imageGeneration.renderedDataUrl) {
    throw new Error("Could not generate replacement frame.");
  }

  return {
    imageDataUrl: imgRes.imageGeneration.renderedDataUrl,
    mimeType: imgRes.imageGeneration.mimeType || "image/webp",
    seed: imgRes.imageGeneration.neuralSpec?.seed ?? 0,
    sourceEngine: imgRes.imageGeneration.neuralSpec?.sourceEngine || "flux-hf",
  };
}
