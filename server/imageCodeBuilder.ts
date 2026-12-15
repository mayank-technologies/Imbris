/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Type } from "@google/genai";
import type {
  ImageCanvasEffects,
  ImageGenerationAspectRatio,
  ImageGenerationSpec,
  ImageParticleStyle,
} from "../src/types.js";
import { extractJsonFromText, generateUnifiedContent } from "./aiProvider.js";

const ASPECT_DIMENSIONS: Record<ImageGenerationAspectRatio, { width: number; height: number }> = {
  "1:1": { width: 1024, height: 1024 },
  "16:9": { width: 1280, height: 720 },
  "4:3": { width: 1200, height: 900 },
  "3:4": { width: 900, height: 1200 },
};

const ALLOWED_PARTICLES = new Set<ImageParticleStyle>([
  "stars",
  "dust",
  "embers",
  "bokeh",
  "rain",
  "none",
]);

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== "number" || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function sanitizeHexColor(val: unknown, fallback: string): string {
  if (typeof val === "string" && /^#[0-9a-f]{3,8}$/i.test(val.trim())) {
    return val.trim();
  }
  return fallback;
}

export function inferAspectRatioFromPrompt(prompt: string): ImageGenerationAspectRatio {
  const lower = (prompt || "").toLowerCase();
  if (/\b(16:9|landscape|widescreen|wallpaper|banner|cover|header|horizon|panorama)\b/i.test(lower)) {
    return "16:9";
  }
  if (/\b(3:4|portrait|poster|vertical|book cover|phone|story|card)\b/i.test(lower)) {
    return "3:4";
  }
  if (/\b(4:3|classic|album|frame)\b/i.test(lower)) {
    return "4:3";
  }
  return "1:1";
}

export function detectImageGenerationIntent(prompt: string, explicitMode?: string): boolean {
  const clean = (prompt || "").trim();
  if (!clean) return false;
  if (explicitMode === "image") return true;
  if (explicitMode && explicitMode !== "general") return false;

  const lower = clean.toLowerCase();

  // Do not hijack video/animation prompts
  if (/\b(video|mp4|webm|movie|reel|animate|animation)\b/i.test(lower)) {
    return false;
  }

  // Reject conceptual/explanation queries
  if (
    /\b(how does|what is|explain|why does|difference between|compare|tutorial|guide|kya hota|kaise kaam|samjhao)\b/i.test(
      lower
    ) &&
    !/\b(code to image|convert.*to image|image banao|tasveer banao)\b/i.test(lower)
  ) {
    return false;
  }

  // Reject pure programming requests unless user explicitly asks for code-to-image
  if (
    /\b(sirf code|only code|give me code|react code|python code|javascript|typescript|sql|algorithm|debug|fix error|component)\b/i.test(
      lower
    ) &&
    !/\b(code to image|code-to-image)\b/i.test(lower)
  ) {
    return false;
  }

  if (/\b(code to image|code-to-image|text to image|text-to-image)\b/i.test(lower)) {
    return true;
  }

  const hasVisualNoun =
    /\b(image|images|picture|pic|photo|poster|logo|banner|wallpaper|illustration|artwork|art|portrait|landscape|diagram|infographic|icon|badge|tasveer|chitra|scene|painting|sketch)\b/i.test(
      lower
    );

  const hasCreateVerb =
    /\b(create|generate|make|draw|paint|sketch|design|render|illustrate|convert|turn|banao|banana|banado|bna|bnado|dikhao|likho|do)\b/i.test(
      lower
    );

  if (hasVisualNoun && hasCreateVerb) return true;
  if (/^(?:draw|sketch|paint|illustrate)\s+[a-z0-9]/i.test(lower)) return true;

  return false;
}

export function sanitizeArtworkSvg(
  rawSvg: unknown,
  width: number,
  height: number,
  fallbackInner: string
): string {
  let raw = typeof rawSvg === "string" ? rawSvg.trim() : "";

  raw = raw
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
    .replace(
      /<(?:iframe|object|embed|link|meta|style)[\s\S]*?(?:<\/(?:iframe|object|embed|link|meta|style)>|\/>)/gi,
      ""
    )
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(
      /(?:href|xlink:href|src)\s*=\s*(?:"\s*(?:https?:|javascript:|data:text\/html)[^"]*"|'\s*(?:https?:|javascript:|data:text\/html)[^']*')/gi,
      ""
    )
    .replace(/url\(\s*['"]?\s*https?:\/\/[^)]+\)/gi, "none");

  const hasShapes = /<(?:path|circle|ellipse|rect|polygon|polyline|line|g|text)\b/i.test(raw);
  if (!hasShapes || raw.length < 28) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${fallbackInner}</svg>`;
  }

  const openMatch = raw.match(/<svg[^>]*>/i);
  const closeIdx = raw.lastIndexOf("</svg>");
  let inner = raw;
  if (openMatch && closeIdx > openMatch.index!) {
    inner = raw.slice((openMatch.index || 0) + openMatch[0].length, closeIdx);
  } else {
    inner = raw.replace(/<\/?svg[^>]*>/gi, "");
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${inner}</svg>`;
}

function buildSourceCodePreview(
  width: number,
  height: number,
  backgroundColor: string,
  canvasEffects: ImageCanvasEffects,
  svgCode: string
): string {
  return `// Imbris Code-to-Image (HTML5 Canvas + Vector SVG)
const canvas = document.createElement("canvas");
canvas.width = ${width};
canvas.height = ${height};
const ctx = canvas.getContext("2d");

ctx.fillStyle = "${backgroundColor}";
ctx.fillRect(0, 0, ${width}, ${height});

// Ambient Canvas 2D Lighting & Effects
// palette: ${JSON.stringify(canvasEffects.palette)}
// particles: "${canvasEffects.particles}", lightRays: ${canvasEffects.lightRays}, vignette: ${canvasEffects.vignetteStrength}

const svgMarkup = \`
${svgCode}
\`;`;
}

export function buildFallbackImageSpec(prompt: string): ImageGenerationSpec {
  const aspectRatio = inferAspectRatioFromPrompt(prompt);
  const { width, height } = ASPECT_DIMENSIONS[aspectRatio];
  const lower = (prompt || "").toLowerCase();

  let backgroundColor = "#0b1224";
  let glowColor = "#f59e0b";
  let palette: [string, string, string] = ["#f59e0b", "#38bdf8", "#0f172a"];
  let particles: ImageParticleStyle = "dust";
  let gridOverlay = false;
  let lightRays = true;
  let inner = "";

  if (/\b(space|galaxy|planet|cosmos|astronaut|moon|nebula|star)\b/i.test(lower)) {
    backgroundColor = "#040714";
    glowColor = "#38bdf8";
    palette = ["#38bdf8", "#a855f7", "#fef08a"];
    particles = "stars";
    inner = `
      <defs>
        <radialGradient id="spNeb" cx="0.62" cy="0.38" r="0.55">
          <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.45"/>
          <stop offset="48%" stop-color="#7c3aed" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="#040714" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="spPlanet" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#7dd3fc"/>
          <stop offset="45%" stop-color="#1d4ed8"/>
          <stop offset="100%" stop-color="#090d1f"/>
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="#040714"/>
      <ellipse cx="${width * 0.56}" cy="${height * 0.44}" rx="${width * 0.45}" ry="${height * 0.35}" fill="url(#spNeb)"/>
      <circle cx="${width * 0.52}" cy="${height * 0.48}" r="${Math.min(width, height) * 0.22}" fill="url(#spPlanet)" stroke="#bae6fd" stroke-opacity="0.35" stroke-width="2"/>
      <ellipse cx="${width * 0.52}" cy="${height * 0.49}" rx="${Math.min(width, height) * 0.38}" ry="${Math.min(width, height) * 0.08}" transform="rotate(-18 ${width * 0.52} ${height * 0.49})" fill="none" stroke="#e0f2fe" stroke-width="6" stroke-opacity="0.55"/>
      <circle cx="${width * 0.22}" cy="${height * 0.25}" r="${Math.min(width, height) * 0.045}" fill="#fde68a"/>
    `;
  } else if (/\b(cyber|neon|city|futuristic|synth|retro)\b/i.test(lower)) {
    backgroundColor = "#070b19";
    glowColor = "#f97316";
    palette = ["#f97316", "#06b6d4", "#1e1b4b"];
    particles = "bokeh";
    gridOverlay = true;
    inner = `
      <defs>
        <linearGradient id="cySky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#090d1f"/>
          <stop offset="55%" stop-color="#1e1b4b"/>
          <stop offset="100%" stop-color="#311042"/>
        </linearGradient>
        <linearGradient id="cySun" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fde047"/>
          <stop offset="55%" stop-color="#fb923c"/>
          <stop offset="100%" stop-color="#e11d48"/>
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#cySky)"/>
      <circle cx="${width * 0.5}" cy="${height * 0.45}" r="${Math.min(width, height) * 0.21}" fill="url(#cySun)"/>
      <path d="M0 ${height * 0.68} L${width * 0.14} ${height * 0.46} L${width * 0.22} ${height * 0.46} L${width * 0.22} ${height * 0.68} L${width * 0.32} ${height * 0.36} L${width * 0.42} ${height * 0.36} L${width * 0.42} ${height * 0.68} L${width * 0.58} ${height * 0.32} L${width * 0.69} ${height * 0.32} L${width * 0.69} ${height * 0.68} L${width * 0.8} ${height * 0.43} L${width * 0.91} ${height * 0.43} L${width} ${height * 0.68} L${width} ${height} L0 ${height} Z" fill="#090d1c"/>
      <path d="M0 ${height * 0.68} L${width} ${height * 0.68}" stroke="#22d3ee" stroke-width="3" stroke-opacity="0.85"/>
    `;
  } else if (/\b(cat|kitten|billi|tiger|lion|dog|fox|animal)\b/i.test(lower)) {
    backgroundColor = "#0f172a";
    glowColor = "#fb923c";
    palette = ["#fb923c", "#fde047", "#1e293b"];
    particles = "embers";
    inner = `
      <defs>
        <radialGradient id="catHalo" cx="0.5" cy="0.45" r="0.5">
          <stop offset="0%" stop-color="#fb923c" stop-opacity="0.55"/>
          <stop offset="100%" stop-color="#0f172a" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="catCoat" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#fdba74"/>
          <stop offset="55%" stop-color="#ea580c"/>
          <stop offset="100%" stop-color="#7c2d12"/>
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="#0f172a"/>
      <circle cx="${width * 0.5}" cy="${height * 0.46}" r="${Math.min(width, height) * 0.44}" fill="url(#catHalo)"/>
      <path d="M${width * 0.32} ${height * 0.86} Q${width * 0.35} ${height * 0.56} ${width * 0.5} ${height * 0.54} Q${width * 0.65} ${height * 0.56} ${width * 0.68} ${height * 0.86} Z" fill="url(#catCoat)"/>
      <polygon points="${width * 0.34},${height * 0.39} ${width * 0.36},${height * 0.2} ${width * 0.46},${height * 0.33}" fill="#ea580c"/>
      <polygon points="${width * 0.66},${height * 0.39} ${width * 0.64},${height * 0.2} ${width * 0.54},${height * 0.33}" fill="#ea580c"/>
      <circle cx="${width * 0.5}" cy="${height * 0.44}" r="${Math.min(width, height) * 0.16}" fill="url(#catCoat)" stroke="#fed7aa" stroke-opacity="0.5" stroke-width="2.5"/>
      <ellipse cx="${width * 0.44}" cy="${height * 0.43}" rx="${width * 0.024}" ry="${height * 0.018}" fill="#fef08a"/>
      <ellipse cx="${width * 0.56}" cy="${height * 0.43}" rx="${width * 0.024}" ry="${height * 0.018}" fill="#fef08a"/>
      <ellipse cx="${width * 0.44}" cy="${height * 0.43}" rx="${width * 0.008}" ry="${height * 0.016}" fill="#090d16"/>
      <ellipse cx="${width * 0.56}" cy="${height * 0.43}" rx="${width * 0.008}" ry="${height * 0.016}" fill="#090d16"/>
      <polygon points="${width * 0.485},${height * 0.475} ${width * 0.515},${height * 0.475} ${width * 0.5},${height * 0.495}" fill="#fda4af"/>
    `;
  } else {
    // Sunset Mountain / Editorial Illustration fallback
    backgroundColor = "#111827";
    glowColor = "#f59e0b";
    palette = ["#fb923c", "#facc15", "#1e293b"];
    particles = "dust";
    inner = `
      <defs>
        <linearGradient id="edSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#0f172a"/>
          <stop offset="48%" stop-color="#431407"/>
          <stop offset="100%" stop-color="#9a3412"/>
        </linearGradient>
        <radialGradient id="edSun" cx="0.5" cy="0.46" r="0.35">
          <stop offset="0%" stop-color="#fef9c3"/>
          <stop offset="45%" stop-color="#fb923c" stop-opacity="0.8"/>
          <stop offset="100%" stop-color="#fb923c" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="edPeak" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#1e293b"/>
          <stop offset="100%" stop-color="#090d16"/>
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#edSky)"/>
      <circle cx="${width * 0.5}" cy="${height * 0.44}" r="${Math.min(width, height) * 0.34}" fill="url(#edSun)"/>
      <circle cx="${width * 0.5}" cy="${height * 0.44}" r="${Math.min(width, height) * 0.13}" fill="#fef3c7"/>
      <path d="M0 ${height * 0.72} L${width * 0.24} ${height * 0.48} L${width * 0.46} ${height * 0.66} L${width * 0.7} ${height * 0.42} L${width} ${height * 0.68} L${width} ${height} L0 ${height} Z" fill="#1e293b" opacity="0.85"/>
      <path d="M0 ${height * 0.8} Q${width * 0.32} ${height * 0.64} ${width * 0.6} ${height * 0.76} T${width} ${height * 0.72} L${width} ${height} L0 ${height} Z" fill="url(#edPeak)"/>
    `;
  }

  const canvasEffects: ImageCanvasEffects = {
    ambientGlow: true,
    glowColor,
    particles,
    gridOverlay,
    lightRays,
    grainStrength: 0.04,
    vignetteStrength: 0.38,
    palette,
  };

  const svgCode = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${inner}</svg>`;

  return {
    title: prompt.trim().slice(0, 64) || "Imbris Generated Illustration",
    summary: "Rendered via Imbris SVG + HTML5 Canvas Art Engine.",
    aspectRatio,
    width,
    height,
    backgroundColor,
    svgCode,
    canvasEffects,
    sourceCodePreview: buildSourceCodePreview(
      width,
      height,
      backgroundColor,
      canvasEffects,
      svgCode
    ),
  };
}

export function sanitizeImageGenerationSpec(
  raw: unknown,
  prompt: string
): ImageGenerationSpec {
  const fallback = buildFallbackImageSpec(prompt);
  if (!raw || typeof raw !== "object") return fallback;
  const src = raw as Record<string, any>;

  const aspectRatio: ImageGenerationAspectRatio =
    src.aspectRatio === "1:1" ||
    src.aspectRatio === "16:9" ||
    src.aspectRatio === "4:3" ||
    src.aspectRatio === "3:4"
      ? src.aspectRatio
      : fallback.aspectRatio;

  const dims = ASPECT_DIMENSIONS[aspectRatio];
  const backgroundColor = sanitizeHexColor(src.backgroundColor, fallback.backgroundColor);

  const fxRaw = src.canvasEffects && typeof src.canvasEffects === "object" ? src.canvasEffects : {};
  const rawPalette = Array.isArray(fxRaw.palette) ? fxRaw.palette : fallback.canvasEffects.palette;
  const palette: [string, string, string] = [
    sanitizeHexColor(rawPalette[0], fallback.canvasEffects.palette[0]),
    sanitizeHexColor(rawPalette[1], fallback.canvasEffects.palette[1]),
    sanitizeHexColor(rawPalette[2], fallback.canvasEffects.palette[2]),
  ];

  const canvasEffects: ImageCanvasEffects = {
    ambientGlow:
      typeof fxRaw.ambientGlow === "boolean"
        ? fxRaw.ambientGlow
        : fallback.canvasEffects.ambientGlow,
    glowColor: sanitizeHexColor(fxRaw.glowColor, fallback.canvasEffects.glowColor),
    particles: ALLOWED_PARTICLES.has(fxRaw.particles)
      ? fxRaw.particles
      : fallback.canvasEffects.particles,
    gridOverlay:
      typeof fxRaw.gridOverlay === "boolean"
        ? fxRaw.gridOverlay
        : fallback.canvasEffects.gridOverlay,
    lightRays:
      typeof fxRaw.lightRays === "boolean"
        ? fxRaw.lightRays
        : fallback.canvasEffects.lightRays,
    grainStrength: clampNum(fxRaw.grainStrength, 0, 0.12, fallback.canvasEffects.grainStrength),
    vignetteStrength: clampNum(
      fxRaw.vignetteStrength,
      0,
      0.65,
      fallback.canvasEffects.vignetteStrength
    ),
    palette,
  };

  const fallbackInner = fallback.svgCode
    .replace(/^<svg[^>]*>/i, "")
    .replace(/<\/svg>$/i, "");

  const svgCode = sanitizeArtworkSvg(src.svgCode, dims.width, dims.height, fallbackInner);

  return {
    title:
      typeof src.title === "string" && src.title.trim()
        ? src.title.trim().slice(0, 80)
        : fallback.title,
    summary:
      typeof src.summary === "string" && src.summary.trim()
        ? src.summary.trim().slice(0, 220)
        : fallback.summary,
    aspectRatio,
    width: dims.width,
    height: dims.height,
    backgroundColor,
    svgCode,
    canvasEffects,
    sourceCodePreview: buildSourceCodePreview(
      dims.width,
      dims.height,
      backgroundColor,
      canvasEffects,
      svgCode
    ),
  };
}

export async function generateCodeToImageWithAI(params: {
  prompt: string;
  spaceInstructionContext?: string;
  signal?: AbortSignal;
}) {
  const prompt = (params.prompt || "").trim();

  const schema = {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING },
      summary: { type: Type.STRING },
      aspectRatio: { type: Type.STRING },
      backgroundColor: { type: Type.STRING },
      svgCode: { type: Type.STRING },
      canvasEffects: {
        type: Type.OBJECT,
        properties: {
          ambientGlow: { type: Type.BOOLEAN },
          glowColor: { type: Type.STRING },
          particles: { type: Type.STRING },
          gridOverlay: { type: Type.BOOLEAN },
          lightRays: { type: Type.BOOLEAN },
          grainStrength: { type: Type.NUMBER },
          vignetteStrength: { type: Type.NUMBER },
          palette: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ["ambientGlow", "glowColor", "particles", "lightRays"],
      },
    },
    required: ["title", "summary", "aspectRatio", "backgroundColor", "svgCode", "canvasEffects"],
  };

  const preferredAspect = inferAspectRatioFromPrompt(prompt);
  const { width, height } = ASPECT_DIMENSIONS[preferredAspect];

  const systemInstruction = `You are Imbris Visual Code Artist & Vector Graphics Engineer.
Convert the user's text prompt into a detailed, studio-grade standalone SVG illustration paired with HTML5 Canvas lighting parameters.

STRICT ARTWORK RULES:
- Target canvas dimensions: ${width}x${height} (aspectRatio "${preferredAspect}", or pick from "1:1", "16:9", "4:3", "3:4" matching the prompt).
- "svgCode": MUST be valid standalone SVG using viewBox="0 0 ${width} ${height}". Craft rich layered artwork with <defs> linearGradient/radialGradient shading, organic Bezier <path> silhouettes, focal highlights, shadows, textures, and crisp stylized typography ONLY if the prompt requests poster/logo text.
- NEVER draw lazy plain bare circles/boxes on empty solid fills. Compose rich multi-plane foreground, subject, midground, and background depth!
- NEVER include <script>, <foreignObject>, on*= event attributes, or external http/https URLs inside SVG.
- "canvasEffects.particles" MUST be one of: "stars", "dust", "embers", "bokeh", "rain", "none".
- "canvasEffects.grainStrength": 0..0.10, "canvasEffects.vignetteStrength": 0..0.55.
- "canvasEffects.palette": array of 3 hex colors harmonizing with the scene.
- Match the user's language/intent in "title" and "summary".${
    params.spaceInstructionContext
      ? `\n\nWORKSPACE CONTEXT:\n${params.spaceInstructionContext.slice(0, 1000)}`
      : ""
  }`;

  const result = await generateUnifiedContent({
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `Convert this prompt into rich SVG + Canvas visual art code: "${prompt}"`,
          },
        ],
      },
    ],
    systemInstruction,
    responseSchema: schema,
    useSearch: false,
    turboMode: false,
    thinkingDepth: "medium",
    signal: params.signal,
    timeoutMs: 30000,
  });

  const parsed = extractJsonFromText<Record<string, any>>(result.text, {});
  const spec = sanitizeImageGenerationSpec(parsed, prompt);

  return {
    spec,
    provider: result.provider,
    model: result.model,
    fallbackUsed: result.fallbackUsed,
    fallbackFrom: result.fallbackFrom,
    durationMs: result.durationMs,
    usage: result.usage,
  };
}
