/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Type } from "@google/genai";
import type {
  ImageEnginePreference,
  ImageFormatHint,
  ImageGenerationAspectRatio,
  ImageGenerationSpec,
  ImageQualityTier,
  MessageImageGeneration,
  NeuralImageSpec,
} from "../src/types.js";
import { extractJsonFromText, generateUnifiedContent } from "./aiProvider.js";
import {
  inferAspectRatioFromPrompt,
  isMermaidSyntax,
  isRawHtmlInput,
  isRawSvgInput,
} from "./imageCodeBuilder.js";
import { extractFencedCodeBlock } from "./programmaticVideoBuilder.js";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_RATIOS = new Set<ImageGenerationAspectRatio>(["1:1", "16:9", "4:3", "3:4"]);
const ALLOWED_QUALITIES = new Set<ImageQualityTier>(["standard", "high", "hd"]);
const ALLOWED_ENGINE_PREFS = new Set<ImageEnginePreference>(["auto", "neural", "code"]);

export type NeuralGenerationStage =
  | "planning"
  | "generating"
  | "fallback_queue"
  | "ready"
  | "error";

export interface NeuralProgressEvent {
  stage: NeuralGenerationStage;
  message: string;
  queuePosition?: number;
  waitSeconds?: number;
  engine?: "flux-free" | "ai-horde" | "cf-sdxl";
}

export interface NormalizedImageOptions {
  aspectRatio: ImageGenerationAspectRatio;
  quality: ImageQualityTier;
  transparent: boolean;
  enginePreference: ImageEnginePreference;
  seed?: number;
  overridePrompt?: string;
  overrideNegativePrompt?: string;
}

export interface ImageDimensions {
  fetchWidth: number;
  fetchHeight: number;
  outputWidth: number;
  outputHeight: number;
}

export interface PlannedNeuralPrompt {
  title: string;
  summary: string;
  enhancedPrompt: string;
  negativePrompt: string;
  layoutPlan: string;
  backdropHint?: string;
  planningMode: "ai" | "local";
}

export interface GeneratedNeuralImageResult {
  imageGeneration: MessageImageGeneration;
  content: string;
  provider: string;
  model: string;
  fallbackUsed: boolean;
  fallbackFrom?: { provider: string; model: string; reason: string };
  durationMs: number;
}

export function normalizeImageOptions(
  raw: any,
  prompt: string
): NormalizedImageOptions {
  const obj = raw && typeof raw === "object" ? raw : {};
  const inferredRatio = inferAspectRatioFromPrompt(prompt);

  const aspectRatio: ImageGenerationAspectRatio =
    typeof obj.aspectRatio === "string" && ALLOWED_RATIOS.has(obj.aspectRatio as ImageGenerationAspectRatio)
      ? (obj.aspectRatio as ImageGenerationAspectRatio)
      : inferredRatio;

  const quality: ImageQualityTier =
    typeof obj.quality === "string" && ALLOWED_QUALITIES.has(obj.quality as ImageQualityTier)
      ? (obj.quality as ImageQualityTier)
      : "high";

  const transparent =
    obj.transparent === true ||
    /\b(transparent\s*bg|transparent\s*background|no\s*background|png\s*cutout|isolated\s+sticker|sticker\s+with\s+no\s+bg)\b/i.test(
      prompt
    );

  const enginePreference: ImageEnginePreference =
    typeof obj.enginePreference === "string" &&
    ALLOWED_ENGINE_PREFS.has(obj.enginePreference as ImageEnginePreference)
      ? (obj.enginePreference as ImageEnginePreference)
      : "auto";

  const seed =
    typeof obj.seed === "number" && Number.isFinite(obj.seed) && obj.seed >= 0
      ? Math.floor(obj.seed) % 2_147_483_647
      : undefined;

  const overridePrompt =
    typeof obj.overridePrompt === "string" && obj.overridePrompt.trim()
      ? obj.overridePrompt.trim().slice(0, 1200)
      : undefined;

  const overrideNegativePrompt =
    typeof obj.overrideNegativePrompt === "string" && obj.overrideNegativePrompt.trim()
      ? obj.overrideNegativePrompt.trim().slice(0, 400)
      : undefined;

  return {
    aspectRatio,
    quality,
    transparent,
    enginePreference,
    seed,
    overridePrompt,
    overrideNegativePrompt,
  };
}

export function resolveNeuralDimensions(
  aspectRatio: ImageGenerationAspectRatio,
  quality: ImageQualityTier
): ImageDimensions {
  const stdMap: Record<ImageGenerationAspectRatio, { w: number; h: number }> = {
    "1:1": { w: 768, h: 768 },
    "16:9": { w: 896, h: 512 },
    "4:3": { w: 768, h: 576 },
    "3:4": { w: 576, h: 768 },
  };
  const highMap: Record<ImageGenerationAspectRatio, { w: number; h: number }> = {
    "1:1": { w: 1024, h: 1024 },
    "16:9": { w: 1024, h: 576 },
    "4:3": { w: 1024, h: 768 },
    "3:4": { w: 768, h: 1024 },
  };
  const hdMap: Record<ImageGenerationAspectRatio, { w: number; h: number }> = {
    "1:1": { w: 1536, h: 1536 },
    "16:9": { w: 1536, h: 864 },
    "4:3": { w: 1536, h: 1152 },
    "3:4": { w: 1152, h: 1536 },
  };

  if (quality === "standard") {
    const s = stdMap[aspectRatio];
    return { fetchWidth: s.w, fetchHeight: s.h, outputWidth: s.w, outputHeight: s.h };
  }
  if (quality === "high") {
    const h = highMap[aspectRatio];
    return { fetchWidth: h.w, fetchHeight: h.h, outputWidth: h.w, outputHeight: h.h };
  }
  // HD fetches crisp 1024px base from free neural weights and applies client-side crisp upscale to 1536px
  const base = highMap[aspectRatio];
  const hd = hdMap[aspectRatio];
  return { fetchWidth: base.w, fetchHeight: base.h, outputWidth: hd.w, outputHeight: hd.h };
}

/**
 * Smart hybrid router: decides whether a request belongs to Imbris's free neural Image Engine
 * or the existing Code-to-Image studio (diagrams, flowcharts, code cards, HTML cards, raw SVG).
 */
export function shouldUseNeuralImageEngine(params: {
  prompt: string;
  imageFormatHint?: ImageFormatHint;
  enginePreference?: ImageEnginePreference;
}): boolean {
  const { prompt, imageFormatHint, enginePreference = "auto" } = params;

  if (enginePreference === "neural") return true;
  if (enginePreference === "code") return false;

  if (
    imageFormatHint === "code_card" ||
    imageFormatHint === "diagram_chart" ||
    imageFormatHint === "html_card" ||
    imageFormatHint === "svg_art"
  ) {
    return false;
  }

  const clean = (prompt || "").trim();
  const lower = clean.toLowerCase();

  // Preserve Code-to-Image studio for structured technical visuals and raw markup
  if (isRawSvgInput(clean) || isMermaidSyntax(clean) || isRawHtmlInput(clean)) {
    return false;
  }
  if (extractFencedCodeBlock(clean)) {
    return false;
  }
  if (
    /\b(code[\s-]to[\s-]image|ray\.so|carbon\s+(?:code|snippet|style)|codesnap|code\s*(?:screenshot|snippet\s*(?:image|card|photo)|card)|syntax\s*highlight(?:ed)?\s*(?:image|card)|html\s*(?:to|into)\s*image|ui\s*(?:card|mockup)|pricing\s+card|svg\s*(?:vector|code|icon\s+code)|mermaid|flowchart|flow\s*chart|system\s+architecture|architecture\s+diagram|sequence\s+diagram|bar\s+chart|line\s+chart|donut\s+chart|pie\s+chart|data\s+chart|histogram|matplotlib)\b/i.test(
      lower
    )
  ) {
    return false;
  }

  // Everything else (photos, landscapes, portraits, posters, logos, art, illustrations, products) -> Neural!
  return true;
}

/**
 * Validates raw binary bytes to ensure the upstream returned a real PNG, JPEG, or WebP image
 * rather than an HTML error page or empty response.
 */
export function detectImageMimeFromBytes(buf: Buffer): "image/png" | "image/jpeg" | "image/webp" | null {
  if (!buf || buf.length < 16) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "image/png";
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

function buildLocalPromptPlan(
  prompt: string,
  options: NormalizedImageOptions
): PlannedNeuralPrompt {
  const cleanPrompt = prompt.trim().slice(0, 600);
  const titleWords = cleanPrompt
    .replace(/[^\w\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1)
    .slice(0, 5)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
  const title = titleWords.length > 0 ? titleWords.join(" ") : "Imbris AI Image";

  const qualityTags =
    options.quality === "hd"
      ? "ultra detailed, sharp focus, rich natural lighting, crisp textures, professional composition, high dynamic range, 8k photographic clarity"
      : options.quality === "high"
      ? "highly detailed, sharp focus, natural lighting, balanced composition, clean textures"
      : "clean detail, clear subject, balanced lighting";

  const backdropSuffix = options.transparent
    ? ", centered single isolated subject on a pure flat solid #FFFFFF white studio background, clean crisp silhouette edges, no ground shadows, no background clutter, product cutout style"
    : "";

  const enhancedPrompt = `${cleanPrompt}, ${qualityTags}${backdropSuffix}`.slice(0, 1100);
  const negativePrompt =
    "blurry, low quality, distorted anatomy, extra limbs, jpeg artifacts, muddy colors, cropped subject, ugly text, duplicate watermark";
  const layoutPlan = options.transparent
    ? "Centered subject isolated cleanly against a flat studio white backdrop for transparent PNG extraction."
    : `Balanced ${options.aspectRatio} composition with clear focal subject, natural depth, and cohesive lighting.`;

  return {
    title,
    summary: `Generated with Imbris Image Engine (${options.aspectRatio}, ${options.quality.toUpperCase()}${options.transparent ? ", Transparent" : ""}).`,
    enhancedPrompt,
    negativePrompt,
    layoutPlan,
    backdropHint: options.transparent ? "white" : undefined,
    planningMode: "local",
  };
}

/**
 * Stage 1 & 2: Prompt Understanding & Layout Planning via Imbris's existing text LLM.
 * Translates Hinglish/short prompts into vivid visual descriptions with composition planning.
 */
async function planNeuralImagePrompt(params: {
  prompt: string;
  options: NormalizedImageOptions;
  spaceInstructionContext?: string;
  signal?: AbortSignal;
}): Promise<PlannedNeuralPrompt> {
  const { prompt, options, spaceInstructionContext, signal } = params;

  if (options.overridePrompt) {
    const local = buildLocalPromptPlan(prompt, options);
    const backdropNote =
      options.transparent && !/\b(white background|solid background|isolated)\b/i.test(options.overridePrompt)
        ? ", centered isolated subject on a pure flat solid #FFFFFF white studio background, crisp silhouette edges, no ground shadow"
        : "";
    return {
      ...local,
      enhancedPrompt: `${options.overridePrompt}${backdropNote}`.slice(0, 1100),
      negativePrompt: options.overrideNegativePrompt || local.negativePrompt,
      planningMode: "local",
    };
  }

  const plannerTimeout = new AbortController();
  const timer = setTimeout(() => plannerTimeout.abort(), 9000);
  const onParentAbort = () => plannerTimeout.abort();
  signal?.addEventListener("abort", onParentAbort, { once: true });

  try {
    const transparentRule = options.transparent
      ? `\n- TRANSPARENT MODE IS ON: You MUST instruct the generator to place the single centered subject on a pure flat solid #FFFFFF white studio background with crisp silhouette edges, NO cast shadow, NO scenery, and NO background objects.`
      : "";

    const styleLine = spaceInstructionContext
      ? `\nWorkspace context to respect:\n${spaceInstructionContext.slice(0, 500)}`
      : "";

    const systemPrompt = `You are Imbris Image Planner — Stage 1 & 2 of Imbris's own AI image generation engine.
Your job is to convert the user's request (English, Hindi, or Hinglish) into a vivid, concrete, photorealistic or artistically accurate English prompt for an open-source FLUX/SDXL neural image model.

Rules:
- Translate Hinglish/Hindi faithfully into rich natural English visual detail (e.g. "pahad ke upar ugta suraj" -> dramatic Himalayan sunrise breaking over snow-dusted mountain peaks...).
- Plan layout explicitly: describe foreground, midground, background, lighting direction, color mood, atmosphere, and lens/medium (e.g. 35mm documentary photography, studio macro, digital concept painting, clean minimal vector-style logo — match user intent!).
- If the user wants text/spelling inside the image, specify the exact quoted text and placement cleanly.
- Never include brand buzzwords like "Nano Banana", "Midjourney", or "GPT Image". Keep enhancedPrompt concise (45-95 words) and visually dense.${transparentRule}${styleLine}

Return ONLY valid JSON matching the schema.`;

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        summary: { type: Type.STRING },
        enhancedPrompt: { type: Type.STRING },
        negativePrompt: { type: Type.STRING },
        layoutPlan: { type: Type.STRING },
      },
      required: ["title", "summary", "enhancedPrompt", "negativePrompt", "layoutPlan"],
    };

    const result = await generateUnifiedContent({
      contents: [{ role: "user", parts: [{ text: `Plan this image request: ${prompt.trim()}` }] }],
      systemInstruction: systemPrompt,
      responseSchema,
      temperature: 0.55,
      maxOutputTokens: 500,
      turboMode: true,
      signal: plannerTimeout.signal,
    });

    const parsed = extractJsonFromText(result.text || "");
    if (
      parsed &&
      typeof parsed.enhancedPrompt === "string" &&
      parsed.enhancedPrompt.trim().length >= 15
    ) {
      let enhanced = parsed.enhancedPrompt.trim();
      if (
        options.transparent &&
        !/\b(white background|solid #ffffff|plain white backdrop|isolated on white)\b/i.test(enhanced)
      ) {
        enhanced +=
          ", isolated centered subject on a pure flat solid #FFFFFF white studio background, crisp edges, no shadows";
      }
      return {
        title:
          typeof parsed.title === "string" && parsed.title.trim()
            ? parsed.title.trim().slice(0, 64)
            : buildLocalPromptPlan(prompt, options).title,
        summary:
          typeof parsed.summary === "string" && parsed.summary.trim()
            ? parsed.summary.trim().slice(0, 180)
            : buildLocalPromptPlan(prompt, options).summary,
        enhancedPrompt: enhanced.slice(0, 1100),
        negativePrompt:
          typeof parsed.negativePrompt === "string" && parsed.negativePrompt.trim()
            ? parsed.negativePrompt.trim().slice(0, 380)
            : buildLocalPromptPlan(prompt, options).negativePrompt,
        layoutPlan:
          typeof parsed.layoutPlan === "string" && parsed.layoutPlan.trim()
            ? parsed.layoutPlan.trim().slice(0, 320)
            : buildLocalPromptPlan(prompt, options).layoutPlan,
        backdropHint: options.transparent ? "white" : undefined,
        planningMode: "ai",
      };
    }
  } catch {
    // Graceful local planner fallback if text model times out or is unavailable
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onParentAbort);
  }

  return buildLocalPromptPlan(prompt, options);
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();
  parentSignal?.addEventListener("abort", onParentAbort, { once: true });

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener("abort", onParentAbort);
  }
}

async function generateViaCloudflareSdxl(params: {
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  seed: number;
  signal?: AbortSignal;
}): Promise<{ dataUrl: string; mimeType: string; engine: "cf-sdxl" } | null> {
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
  const apiToken = (process.env.CLOUDFLARE_API_TOKEN || "").trim();
  if (!accountId || !apiToken) return null;

  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/@cf/stabilityai/stable-diffusion-xl-base-1.0`;
  const resp = await fetchWithTimeout(
    url,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        prompt: params.prompt,
        negative_prompt: params.negativePrompt,
        width: Math.min(1024, Math.max(512, params.width)),
        height: Math.min(1024, Math.max(512, params.height)),
        seed: params.seed,
        num_steps: 20,
      }),
    },
    35000,
    params.signal
  );

  if (!resp.ok) {
    throw new Error(`Cloudflare SDXL returned HTTP ${resp.status}`);
  }

  const rawBuf = Buffer.from(await resp.arrayBuffer());
  if (rawBuf.length > MAX_IMAGE_BYTES) {
    throw new Error("Generated image exceeded safe size limit.");
  }
  const mime = detectImageMimeFromBytes(rawBuf);
  if (!mime) {
    throw new Error("Cloudflare SDXL did not return a valid image binary.");
  }
  return {
    dataUrl: `data:${mime};base64,${rawBuf.toString("base64")}`,
    mimeType: mime,
    engine: "cf-sdxl",
  };
}

async function generateViaPollinationsFree(params: {
  prompt: string;
  width: number;
  height: number;
  seed: number;
  signal?: AbortSignal;
}): Promise<{ dataUrl: string; mimeType: string; engine: "flux-free" }> {
  // Keep prompt compact in URL path (<= 700 chars) to avoid proxy URL-length errors
  const safePrompt = params.prompt.slice(0, 700);
  const encoded = encodeURIComponent(safePrompt);

  const candidateUrls = [
    `https://image.pollinations.ai/prompt/${encoded}?width=${params.width}&height=${params.height}&seed=${params.seed}&nologo=true&model=flux`,
    `https://image.pollinations.ai/prompt/${encoded}?width=${params.width}&height=${params.height}&seed=${params.seed}&nologo=true`,
  ];

  let lastError = "Primary free image endpoint unavailable.";

  for (let i = 0; i < candidateUrls.length; i++) {
    if (params.signal?.aborted) {
      throw Object.assign(new Error("Image generation canceled."), { name: "AbortError" });
    }
    try {
      const resp = await fetchWithTimeout(
        candidateUrls[i],
        {
          method: "GET",
          headers: {
            Accept: "image/png,image/webp,image/jpeg,*/*;q=0.8",
            "User-Agent": "ImbrisImageEngine/1.0",
          },
        },
        32000,
        params.signal
      );

      if (resp.status === 429) {
        lastError = "Primary free image engine is temporarily rate-limited.";
        break;
      }
      if (!resp.ok) {
        lastError = `Primary free image engine returned HTTP ${resp.status}.`;
        continue;
      }

      const contentLen = Number(resp.headers.get("content-length") || 0);
      if (contentLen > MAX_IMAGE_BYTES) {
        throw new Error("Generated image exceeded safe size limit.");
      }

      const rawBuf = Buffer.from(await resp.arrayBuffer());
      if (rawBuf.length > MAX_IMAGE_BYTES) {
        throw new Error("Generated image exceeded safe size limit.");
      }
      const mime = detectImageMimeFromBytes(rawBuf);
      if (!mime) {
        lastError = "Primary free image engine returned an invalid payload.";
        continue;
      }

      return {
        dataUrl: `data:${mime};base64,${rawBuf.toString("base64")}`,
        mimeType: mime,
        engine: "flux-free",
      };
    } catch (err: any) {
      if (params.signal?.aborted) {
        throw Object.assign(new Error("Image generation canceled."), { name: "AbortError" });
      }
      lastError = err?.name === "AbortError"
        ? "Primary free image engine timed out."
        : err?.message || lastError;
    }
  }

  throw new Error(lastError);
}

function roundTo64(val: number, min = 512, max = 1024): number {
  const clamped = Math.max(min, Math.min(max, val));
  return Math.round(clamped / 64) * 64;
}

async function generateViaAiHordeFree(params: {
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  seed: number;
  signal?: AbortSignal;
  onProgress?: (evt: NeuralProgressEvent) => void;
}): Promise<{ dataUrl: string; mimeType: string; engine: "ai-horde" }> {
  const w = roundTo64(params.width, 512, 1024);
  const h = roundTo64(params.height, 512, 1024);

  const combinedPrompt = params.negativePrompt
    ? `${params.prompt.slice(0, 700)} ### ${params.negativePrompt.slice(0, 220)}`
    : params.prompt.slice(0, 700);

  const submitResp = await fetchWithTimeout(
    "https://aihorde.net/api/v2/generate/async",
    {
      method: "POST",
      headers: {
        apikey: "0000000000",
        "Client-Agent": "ImbrisImageEngine:1.0:imbris-app",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        prompt: combinedPrompt,
        params: {
          width: w,
          height: h,
          steps: 20,
          cfg_scale: 7,
          sampler_name: "k_euler_a",
          seed: String(params.seed),
          n: 1,
        },
        nsfw: false,
        censor_nsfw: true,
        r2: true,
        shared: false,
      }),
    },
    18000,
    params.signal
  );

  if (!submitResp.ok) {
    const detail = submitResp.status === 429
      ? "Free fallback GPU queue is currently busy."
      : `Free fallback GPU queue returned HTTP ${submitResp.status}.`;
    throw new Error(detail);
  }

  const submitted = (await submitResp.json()) as { id?: string; message?: string };
  if (!submitted?.id) {
    throw new Error(submitted?.message || "Free fallback GPU queue did not return a job ID.");
  }

  const jobId = encodeURIComponent(submitted.id);
  const deadline = Date.now() + 75_000;

  while (Date.now() < deadline) {
    if (params.signal?.aborted) {
      throw Object.assign(new Error("Image generation canceled."), { name: "AbortError" });
    }

    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, 2500);
      const onAbort = () => {
        clearTimeout(t);
        reject(Object.assign(new Error("Image generation canceled."), { name: "AbortError" }));
      };
      params.signal?.addEventListener("abort", onAbort, { once: true });
    });

    const checkResp = await fetchWithTimeout(
      `https://aihorde.net/api/v2/generate/check/${jobId}`,
      {
        method: "GET",
        headers: {
          "Client-Agent": "ImbrisImageEngine:1.0:imbris-app",
        },
      },
      12000,
      params.signal
    );

    if (!checkResp.ok) {
      continue;
    }

    const status = (await checkResp.json()) as {
      done?: boolean;
      faulted?: boolean;
      queue_position?: number;
      wait_time?: number;
    };

    if (status.faulted) {
      throw new Error("Free GPU worker encountered an error while rendering.");
    }

    if (status.done) {
      break;
    }

    params.onProgress?.({
      stage: "fallback_queue",
      message:
        typeof status.wait_time === "number" && status.wait_time > 0
          ? `Free community GPU queue (~${Math.max(1, Math.round(status.wait_time))}s left)`
          : "Waiting for a free community GPU worker...",
      queuePosition: typeof status.queue_position === "number" ? status.queue_position : undefined,
      waitSeconds: typeof status.wait_time === "number" ? status.wait_time : undefined,
      engine: "ai-horde",
    });
  }

  const finalResp = await fetchWithTimeout(
    `https://aihorde.net/api/v2/generate/status/${jobId}`,
    {
      method: "GET",
      headers: {
        "Client-Agent": "ImbrisImageEngine:1.0:imbris-app",
      },
    },
    15000,
    params.signal
  );

  if (!finalResp.ok) {
    throw new Error("Could not retrieve completed image from free fallback queue.");
  }

  const finalData = (await finalResp.json()) as {
    done?: boolean;
    generations?: Array<{ img?: string; censored?: boolean }>;
  };

  const firstGen = finalData?.generations?.[0];
  if (!firstGen?.img) {
    throw new Error("Free fallback GPU queue did not finish in time. Please try again.");
  }

  let imgBuf: Buffer;
  if (firstGen.img.startsWith("https://")) {
    const imgResp = await fetchWithTimeout(
      firstGen.img,
      { method: "GET" },
      20000,
      params.signal
    );
    if (!imgResp.ok) {
      throw new Error("Could not download rendered image from free fallback storage.");
    }
    imgBuf = Buffer.from(await imgResp.arrayBuffer());
  } else {
    // AI Horde can return raw base64 when r2 is disabled
    imgBuf = Buffer.from(firstGen.img, "base64");
  }

  if (imgBuf.length > MAX_IMAGE_BYTES) {
    throw new Error("Generated image exceeded safe size limit.");
  }

  const mime = detectImageMimeFromBytes(imgBuf);
  if (!mime) {
    throw new Error("Free fallback engine returned an invalid image format.");
  }

  return {
    dataUrl: `data:${mime};base64,${imgBuf.toString("base64")}`,
    mimeType: mime,
    engine: "ai-horde",
  };
}

/**
 * Full 4-stage Imbris Free AI Image Engine entry point:
 * Stage 1 & 2: Prompt Understanding & Layout Planning
 * Stage 3: Free Open-Source Neural Pixel Synthesis (with automatic fallback)
 * (Stage 4: HD Upscale & Alpha Transparency run interactively in the client studio card)
 */
export async function generateImbrisNeuralImage(params: {
  prompt: string;
  options?: unknown;
  spaceInstructionContext?: string;
  signal?: AbortSignal;
  onProgress?: (evt: NeuralProgressEvent) => void;
}): Promise<GeneratedNeuralImageResult> {
  const startedAt = Date.now();
  const prompt = (params.prompt || "").trim();
  if (!prompt) {
    throw new Error("Please describe the image you want to create.");
  }

  const options = normalizeImageOptions(params.options, prompt);
  const dims = resolveNeuralDimensions(options.aspectRatio, options.quality);
  const seed = options.seed ?? Math.floor(Math.random() * 2_000_000_000);

  // Stage 1 & 2: Understand prompt & plan composition
  params.onProgress?.({
    stage: "planning",
    message: "Understanding prompt & planning layout...",
  });
  const plan = await planNeuralImagePrompt({
    prompt,
    options,
    spaceInstructionContext: params.spaceInstructionContext,
    signal: params.signal,
  });

  if (params.signal?.aborted) {
    throw Object.assign(new Error("Image generation canceled."), { name: "AbortError" });
  }

  // Stage 3: Synthesize real pixels using free neural backends with automatic fallback
  params.onProgress?.({
    stage: "generating",
    message: "Generating pixels with Imbris Image Engine...",
    engine: "flux-free",
  });

  let pixelResult: {
    dataUrl: string;
    mimeType: string;
    engine: "flux-free" | "ai-horde" | "cf-sdxl";
  } | null = null;
  let fallbackUsed = false;
  let fallbackReason: string | undefined;
  let fallbackFrom: { provider: string; model: string; reason: string } | undefined;

  // Optional free-tier Cloudflare Workers AI SDXL if server env vars are configured
  if (process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN) {
    try {
      pixelResult = await generateViaCloudflareSdxl({
        prompt: plan.enhancedPrompt,
        negativePrompt: plan.negativePrompt,
        width: dims.fetchWidth,
        height: dims.fetchHeight,
        seed,
        signal: params.signal,
      });
    } catch (cfErr: any) {
      if (params.signal?.aborted) throw cfErr;
      fallbackUsed = true;
      fallbackReason = cfErr?.message || "Optional SDXL backend unavailable.";
    }
  }

  // Primary zero-key free neural backend: Pollinations FLUX/SDXL
  if (!pixelResult) {
    try {
      pixelResult = await generateViaPollinationsFree({
        prompt: plan.enhancedPrompt,
        width: dims.fetchWidth,
        height: dims.fetchHeight,
        seed,
        signal: params.signal,
      });
    } catch (primaryErr: any) {
      if (params.signal?.aborted) throw primaryErr;
      fallbackUsed = true;
      fallbackReason = primaryErr?.message || "Primary free image backend busy.";
      fallbackFrom = {
        provider: "imbris-image",
        model: "flux-free",
        reason: fallbackReason,
      };
    }
  }

  // Automatic zero-key fallback: AI Horde anonymous crowd-GPU queue
  if (!pixelResult) {
    params.onProgress?.({
      stage: "fallback_queue",
      message: "Primary free GPU busy — routing to backup free queue...",
      engine: "ai-horde",
    });
    try {
      pixelResult = await generateViaAiHordeFree({
        prompt: plan.enhancedPrompt,
        negativePrompt: plan.negativePrompt,
        width: dims.fetchWidth,
        height: dims.fetchHeight,
        seed,
        signal: params.signal,
        onProgress: params.onProgress,
      });
    } catch (hordeErr: any) {
      if (params.signal?.aborted) throw hordeErr;
      const errMsg =
        hordeErr?.message ||
        "Both free image engines are temporarily busy. Please retry in a moment or switch to Standard quality.";
      throw new Error(errMsg);
    }
  }

  const durationMs = Date.now() - startedAt;

  const neuralSpec: NeuralImageSpec = {
    enhancedPrompt: plan.enhancedPrompt,
    negativePrompt: plan.negativePrompt,
    layoutPlan: plan.layoutPlan,
    backdropHint: plan.backdropHint,
    quality: options.quality,
    transparentRequested: options.transparent,
    transparentApplied: false,
    seed,
    sourceEngine: pixelResult.engine,
    bgTolerance: 36,
    bgDespill: true,
    fallbackUsed,
    fallbackReason,
    generationMs: durationMs,
  };

  // Provide lightweight metadata spec for seamless backward compatibility with Library/saved chats
  const compatSpec: ImageGenerationSpec = {
    title: plan.title,
    summary: plan.summary,
    aspectRatio: options.aspectRatio,
    width: dims.outputWidth,
    height: dims.outputHeight,
    backgroundColor: options.transparent ? "transparent" : "#0f172a",
    svgCode: "",
    canvasEffects: {
      ambientGlow: false,
      glowColor: "#C96A3D",
      particles: "none",
      gridOverlay: false,
      lightRays: false,
      grainStrength: 0,
      vignetteStrength: 0,
      palette: ["#0f172a", "#1e293b", "#C96A3D"],
    },
    sourceCodePreview: plan.enhancedPrompt,
  };

  const imageGeneration: MessageImageGeneration = {
    id: `iimg-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    prompt,
    title: plan.title,
    engineType: "neural",
    spec: compatSpec,
    neuralSpec,
    status: "ready",
    generationStage: "ready",
    originalDataUrl: pixelResult.dataUrl,
    renderedDataUrl: pixelResult.dataUrl,
    mimeType: pixelResult.mimeType,
  };

  return {
    imageGeneration,
    content: `**${plan.title}** — ${plan.summary}`,
    provider: "imbris-image",
    model:
      pixelResult.engine === "cf-sdxl"
        ? "imbris-sdxl-free"
        : pixelResult.engine === "ai-horde"
        ? "imbris-horde-free"
        : "imbris-flux-free",
    fallbackUsed,
    fallbackFrom,
    durationMs,
  };
}
