/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Type } from "@google/genai";
import type {
  ImageMotionKeyframe,
  ImageMotionSpec,
  StoryboardBeat,
  StoryboardCameraMotion,
  StoryboardTransition,
  VideoAtmosphereFx,
  VideoStoryboardSpec,
} from "../src/types.js";
import { extractJsonFromText, generateUnifiedContent } from "./aiProvider.js";

const VIDEO_DURATION_SEC = 8;

const ALLOWED_ATMOSPHERE = new Set<VideoAtmosphereFx>([
  "sparks",
  "embers",
  "rain",
  "dust",
  "snow",
  "petals",
  "stars",
  "none",
]);

const ALLOWED_TRANSITIONS = new Set<StoryboardTransition>([
  "crossfade",
  "whip_pan",
  "zoom_burst",
  "fade",
]);

const ALLOWED_CAMERA_MOTIONS = new Set<StoryboardCameraMotion>([
  "zoom_in",
  "zoom_out",
  "pan_left",
  "pan_right",
  "dutch_push",
  "impact_shake",
]);

const ALLOWED_COLOR_GRADES = new Set<VideoStoryboardSpec["colorGrade"]>([
  "warm_cinema",
  "moonlit_teal",
  "neon_dusk",
  "golden_hour",
  "vivid_anime",
]);

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== "number" || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function sanitizePair(
  raw: unknown,
  min: number,
  max: number,
  fallback: [number, number]
): [number, number] {
  if (!Array.isArray(raw) || raw.length < 2) return fallback;
  return [
    clampNum(raw[0], min, max, fallback[0]),
    clampNum(raw[1], min, max, fallback[1]),
  ];
}

/**
 * Sanitizes AI-generated SVG layers so they are 100% self-contained, XSS-free,
 * free of external network URLs (which taint HTML5 canvas), and guaranteed
 * to have a valid 1280x720 SVG root wrapper.
 */
export function sanitizeSvgLayer(rawSvg: unknown, fallbackInner: string): string {
  let raw = typeof rawSvg === "string" ? rawSvg.trim() : "";

  // Strip dangerous tags and event handlers
  raw = raw
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/<(?:iframe|object|embed|link|meta|style)[\s\S]*?(?:<\/(?:iframe|object|embed|link|meta|style)>|\/>)/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(?:href|xlink:href|src)\s*=\s*(?:"\s*(?:https?:|javascript:|data:text\/html)[^"]*"|'\s*(?:https?:|javascript:|data:text\/html)[^']*')/gi, "")
    .replace(/url\(\s*['"]?\s*https?:\/\/[^)]+\)/gi, "none");

  const hasShapes = /<(?:path|circle|ellipse|rect|polygon|polyline|line|g|text)\b/i.test(raw);
  if (!hasShapes || raw.length < 24) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720">${fallbackInner}</svg>`;
  }

  // Extract inner content if wrapped in <svg ...>...</svg>
  const openMatch = raw.match(/<svg[^>]*>/i);
  const closeIdx = raw.lastIndexOf("</svg>");
  let inner = raw;
  if (openMatch && closeIdx > openMatch.index!) {
    inner = raw.slice((openMatch.index || 0) + openMatch[0].length, closeIdx);
  } else {
    inner = raw.replace(/<\/?svg[^>]*>/gi, "");
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720">${inner}</svg>`;
}

function buildCatFightFallbackStoryboard(prompt: string): VideoStoryboardSpec {
  const moonSkyBg = `
    <defs>
      <linearGradient id="cfSky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#070d1f"/>
        <stop offset="55%" stop-color="#142347"/>
        <stop offset="100%" stop-color="#2c3e66"/>
      </linearGradient>
      <radialGradient id="cfMoonGlow" cx="0.72" cy="0.24" r="0.34">
        <stop offset="0%" stop-color="#fef9c3" stop-opacity="0.95"/>
        <stop offset="25%" stop-color="#fde68a" stop-opacity="0.45"/>
        <stop offset="65%" stop-color="#60a5fa" stop-opacity="0.16"/>
        <stop offset="100%" stop-color="#070d1f" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="cfRoof" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#1b263b"/>
        <stop offset="100%" stop-color="#0b1120"/>
      </linearGradient>
    </defs>
    <rect width="1280" height="720" fill="url(#cfSky)"/>
    <circle cx="920" cy="175" r="240" fill="url(#cfMoonGlow)"/>
    <circle cx="920" cy="175" r="56" fill="#fefce8"/>
    <circle cx="210" cy="95" r="2" fill="#e2e8f0" opacity="0.8"/>
    <circle cx="430" cy="140" r="1.6" fill="#e2e8f0" opacity="0.7"/>
    <circle cx="660" cy="70" r="2.2" fill="#e2e8f0" opacity="0.85"/>
    <circle cx="1110" cy="110" r="1.8" fill="#e2e8f0" opacity="0.75"/>
    <path d="M0 490 L180 410 L350 455 L520 380 L710 445 L910 390 L1140 435 L1280 395 L1280 720 L0 720 Z" fill="#111a2e" opacity="0.85"/>
    <path d="M0 545 Q640 515 1280 545 L1280 720 L0 720 Z" fill="url(#cfRoof)"/>
  `;

  const alleyMidground = `
    <defs>
      <radialGradient id="lanternGlow" cx="0.5" cy="0.5" r="0.5">
        <stop offset="0%" stop-color="#fb923c" stop-opacity="0.85"/>
        <stop offset="50%" stop-color="#ea580c" stop-opacity="0.32"/>
        <stop offset="100%" stop-color="#ea580c" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect x="70" y="340" width="90" height="220" rx="6" fill="#0f172a" opacity="0.85"/>
    <rect x="1110" y="310" width="110" height="250" rx="6" fill="#0f172a" opacity="0.85"/>
    <circle cx="155" cy="390" r="110" fill="url(#lanternGlow)"/>
    <rect x="140" y="366" width="30" height="46" rx="12" fill="#fdba74" stroke="#7c2d12" stroke-width="3"/>
    <circle cx="1120" cy="365" r="95" fill="url(#lanternGlow)"/>
    <rect x="1106" y="344" width="28" height="42" rx="11" fill="#fde68a" stroke="#7c2d12" stroke-width="3"/>
    <ellipse cx="640" cy="585" rx="460" ry="38" fill="#090d16" opacity="0.55"/>
    <path d="M220 562 L1060 562" stroke="#93c5fd" stroke-width="2" opacity="0.22"/>
  `;

  // Beat 1: Low-angle tense standoff between Ginger Tabby (left) & Midnight Black Cat (right)
  const beat1Subject = `
    <defs>
      <linearGradient id="gingerFur" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#fb923c"/>
        <stop offset="60%" stop-color="#c2410c"/>
        <stop offset="100%" stop-color="#7c2d12"/>
      </linearGradient>
      <linearGradient id="shadowFur" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#334155"/>
        <stop offset="55%" stop-color="#1e293b"/>
        <stop offset="100%" stop-color="#090d16"/>
      </linearGradient>
    </defs>
    <!-- Ginger Tabby Left (arched aggressive stance) -->
    <g transform="translate(270, 345)">
      <ellipse cx="110" cy="228" rx="110" ry="20" fill="#000000" opacity="0.45"/>
      <path d="M18 115 Q-40 40 -10 -15 Q12 -32 22 -5 Q5 48 52 102 Z" fill="url(#gingerFur)"/>
      <path d="M35 128 Q95 55 175 102 Q205 125 182 178 Q120 190 48 176 Z" fill="url(#gingerFur)" stroke="#fed7aa" stroke-width="2.5" stroke-opacity="0.45"/>
      <path d="M72 95 Q85 122 76 146 M106 90 Q118 118 109 144 M136 96 Q146 120 138 142" stroke="#7c2d12" stroke-width="7" stroke-linecap="round" fill="none"/>
      <path d="M58 168 L44 224 L68 224 L82 172 Z M148 170 L166 224 L190 224 L170 166 Z" fill="#c2410c"/>
      <circle cx="192" cy="112" r="46" fill="url(#gingerFur)" stroke="#fed7aa" stroke-width="2" stroke-opacity="0.45"/>
      <polygon points="154,84 166,34 188,74" fill="#ea580c"/>
      <polygon points="196,74 222,36 228,86" fill="#ea580c"/>
      <ellipse cx="210" cy="108" rx="9" ry="7" fill="#fef08a"/>
      <ellipse cx="212" cy="108" rx="3" ry="6" fill="#0f172a"/>
      <path d="M236 122 L280 116 M236 129 L282 132" stroke="#ffedd5" stroke-width="2" opacity="0.8"/>
    </g>
    <!-- Midnight Panther Cat Right (low stalking crouch) -->
    <g transform="translate(740, 355)">
      <ellipse cx="135" cy="218" rx="115" ry="20" fill="#000000" opacity="0.45"/>
      <path d="M242 122 Q308 75 316 12 Q302 -6 286 15 Q282 68 220 108 Z" fill="url(#shadowFur)"/>
      <path d="M74 110 Q158 70 236 114 Q256 150 228 178 Q145 186 76 168 Z" fill="url(#shadowFur)" stroke="#93c5fd" stroke-width="2.5" stroke-opacity="0.5"/>
      <path d="M90 162 L70 216 L96 216 L112 166 Z M188 165 L202 216 L226 216 L210 160 Z" fill="#0f172a"/>
      <circle cx="62" cy="126" r="45" fill="url(#shadowFur)" stroke="#93c5fd" stroke-width="2.2" stroke-opacity="0.55"/>
      <polygon points="28,94 34,42 62,84" fill="#1e293b"/>
      <polygon points="68,84 94,40 98,92" fill="#1e293b"/>
      <ellipse cx="44" cy="122" rx="9" ry="7" fill="#38bdf8"/>
      <ellipse cx="42" cy="122" rx="3" ry="6" fill="#020617"/>
      <path d="M18 134 L-26 126 M18 141 L-24 146" stroke="#cbd5e1" stroke-width="2" opacity="0.7"/>
    </g>
  `;

  // Beat 2: Mid-air explosive pounce and claw clash at center
  const beat2Subject = `
    <defs>
      <linearGradient id="gingerFur2" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#fb923c"/>
        <stop offset="100%" stop-color="#9a3412"/>
      </linearGradient>
      <linearGradient id="shadowFur2" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#475569"/>
        <stop offset="100%" stop-color="#090d16"/>
      </linearGradient>
    </defs>
    <!-- Ginger Cat leaping forward -->
    <g transform="translate(335, 215) rotate(-14, 150, 120)">
      <path d="M15 125 Q-65 110 -80 65 Q-52 82 22 105 Z" fill="url(#gingerFur2)"/>
      <path d="M32 95 Q118 45 208 88 Q232 125 190 162 Q105 162 42 138 Z" fill="url(#gingerFur2)" stroke="#fed7aa" stroke-width="2.5" stroke-opacity="0.55"/>
      <path d="M198 112 L272 86 L282 106 L210 132 Z" fill="#ea580c"/>
      <circle cx="212" cy="78" r="44" fill="url(#gingerFur2)" stroke="#fed7aa" stroke-width="2.5" stroke-opacity="0.6"/>
      <polygon points="178,48 188,6 212,42" fill="#c2410c"/>
      <polygon points="218,40 248,12 246,56" fill="#c2410c"/>
      <ellipse cx="232" cy="76" rx="10" ry="6" fill="#fef08a"/>
      <ellipse cx="234" cy="76" rx="3" ry="6" fill="#0f172a"/>
    </g>
    <!-- Midnight Cat counter-striking upward -->
    <g transform="translate(650, 225) rotate(16, 130, 120)">
      <path d="M230 132 Q315 118 335 72 Q295 94 222 110 Z" fill="url(#shadowFur2)"/>
      <path d="M46 92 Q132 48 214 96 Q226 142 178 164 Q98 162 52 135 Z" fill="url(#shadowFur2)" stroke="#93c5fd" stroke-width="2.5" stroke-opacity="0.6"/>
      <path d="M56 116 L-18 82 L-24 102 L48 134 Z" fill="#1e293b"/>
      <circle cx="48" cy="78" r="44" fill="url(#shadowFur2)" stroke="#93c5fd" stroke-width="2.5" stroke-opacity="0.65"/>
      <polygon points="14,50 18,8 46,44" fill="#1e293b"/>
      <polygon points="56,42 86,10 86,52" fill="#1e293b"/>
      <ellipse cx="28" cy="76" rx="10" ry="6" fill="#38bdf8"/>
      <ellipse cx="26" cy="76" rx="3" ry="6" fill="#020617"/>
    </g>
  `;

  const beat2Fx = `
    <defs>
      <radialGradient id="clashFlash" cx="0.5" cy="0.5" r="0.5">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0.95"/>
        <stop offset="28%" stop-color="#fde047" stop-opacity="0.85"/>
        <stop offset="65%" stop-color="#f97316" stop-opacity="0.35"/>
        <stop offset="100%" stop-color="#f97316" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <circle cx="640" cy="315" r="145" fill="url(#clashFlash)"/>
    <path d="M555 245 Q640 285 725 230" stroke="#fef08a" stroke-width="7" stroke-linecap="round" fill="none"/>
    <path d="M540 315 Q645 335 745 295" stroke="#ffffff" stroke-width="5" stroke-linecap="round" fill="none"/>
    <path d="M565 375 Q640 360 725 385" stroke="#38bdf8" stroke-width="6" stroke-linecap="round" fill="none"/>
  `;

  // Beat 3: Fierce close-up swipe & dodge with speed lines
  const beat3Subject = `
    <g transform="translate(220, 260) rotate(5, 220, 140)">
      <path d="M40 260 Q145 120 295 160 Q360 190 320 290 L70 300 Z" fill="#c2410c" stroke="#fed7aa" stroke-width="3" stroke-opacity="0.5"/>
      <circle cx="290" cy="135" r="76" fill="#ea580c" stroke="#fed7aa" stroke-width="3" stroke-opacity="0.55"/>
      <polygon points="232,78 242,14 282,66" fill="#9a3412"/>
      <polygon points="300,66 346,16 346,84" fill="#9a3412"/>
      <ellipse cx="322" cy="128" rx="14" ry="9" fill="#fef08a"/>
      <ellipse cx="325" cy="128" rx="4" ry="8" fill="#0f172a"/>
      <path d="M350 185 L495 125 L515 155 L368 218 Z" fill="#ea580c"/>
    </g>
    <g transform="translate(690, 220) rotate(-10, 180, 150)">
      <path d="M85 180 Q210 120 330 205 L315 315 L90 305 Z" fill="#1e293b" stroke="#93c5fd" stroke-width="3" stroke-opacity="0.6"/>
      <circle cx="120" cy="155" r="74" fill="#1e293b" stroke="#93c5fd" stroke-width="3" stroke-opacity="0.65"/>
      <polygon points="62,102 64,34 108,88" fill="#0f172a"/>
      <polygon points="128,88 168,32 172,104" fill="#0f172a"/>
      <ellipse cx="90" cy="148" rx="14" ry="9" fill="#38bdf8"/>
      <ellipse cx="87" cy="148" rx="4" ry="8" fill="#020617"/>
    </g>
  `;

  const beat3Fx = `
    <path d="M120 120 L480 210 M90 190 L420 260 M840 160 L1180 90 M890 230 L1210 170" stroke="#e2e8f0" stroke-width="3" opacity="0.28" stroke-linecap="round"/>
    <path d="M510 210 Q665 150 795 250" stroke="#fb7185" stroke-width="9" stroke-linecap="round" fill="none" opacity="0.9"/>
    <path d="M495 265 Q655 210 775 295" stroke="#fef08a" stroke-width="6" stroke-linecap="round" fill="none"/>
  `;

  // Beat 4: Dramatic wide standoff silhouette under moonlit mist
  const beat4Subject = `
    <g transform="translate(215, 340)">
      <ellipse cx="120" cy="232" rx="115" ry="18" fill="#000000" opacity="0.45"/>
      <path d="M25 120 Q-30 55 -8 0 Q12 -14 24 8 Q12 64 60 105 Z" fill="#c2410c"/>
      <path d="M46 116 Q120 68 188 112 Q204 150 182 176 L58 176 Z" fill="#ea580c" stroke="#fed7aa" stroke-width="2.5" stroke-opacity="0.5"/>
      <path d="M62 170 L52 226 L74 226 L86 170 Z M156 170 L168 226 L190 226 L176 170 Z" fill="#9a3412"/>
      <circle cx="195" cy="108" r="44" fill="#ea580c" stroke="#fed7aa" stroke-width="2.5" stroke-opacity="0.55"/>
      <polygon points="158,78 170,30 192,70" fill="#c2410c"/>
      <polygon points="200,70 226,34 230,82" fill="#c2410c"/>
      <ellipse cx="215" cy="104" rx="9" ry="6" fill="#fef08a"/>
    </g>
    <g transform="translate(790, 340)">
      <ellipse cx="120" cy="232" rx="115" ry="18" fill="#000000" opacity="0.45"/>
      <path d="M225 120 Q282 55 262 0 Q242 -14 228 10 Q238 66 192 106 Z" fill="#1e293b"/>
      <path d="M64 112 Q132 68 206 116 L194 176 L70 176 Z" fill="#1e293b" stroke="#93c5fd" stroke-width="2.5" stroke-opacity="0.6"/>
      <path d="M74 170 L64 226 L86 226 L98 170 Z M166 170 L178 226 L200 226 L186 170 Z" fill="#0f172a"/>
      <circle cx="58" cy="108" r="44" fill="#1e293b" stroke="#93c5fd" stroke-width="2.5" stroke-opacity="0.65"/>
      <polygon points="22,80 28,32 54,70" fill="#0f172a"/>
      <polygon points="64,70 88,30 92,80" fill="#0f172a"/>
      <ellipse cx="40" cy="104" rx="9" ry="6" fill="#38bdf8"/>
    </g>
  `;

  return {
    title: prompt.slice(0, 64) || "Moonlit Rooftop Cat Clash",
    summary: "Four cinematic storyboard beats following two rival cats clashing across a moonlit rooftop.",
    durationSec: VIDEO_DURATION_SEC,
    atmosphere: "embers",
    colorGrade: "moonlit_teal",
    beats: [
      {
        id: "beat-1",
        tStart: 0,
        tEnd: 2.0,
        cameraMotion: "zoom_in",
        transition: "crossfade",
        bgMove: [-12, 0],
        midMove: [-24, 0],
        subjectMove: [28, 0],
        subjectScale: [1.0, 1.05],
        backgroundSvg: sanitizeSvgLayer(moonSkyBg, ""),
        midgroundSvg: sanitizeSvgLayer(alleyMidground, ""),
        subjectSvg: sanitizeSvgLayer(beat1Subject, ""),
      },
      {
        id: "beat-2",
        tStart: 2.0,
        tEnd: 4.2,
        cameraMotion: "impact_shake",
        transition: "zoom_burst",
        shakeAt: 2.65,
        bgMove: [18, -8],
        midMove: [30, -10],
        subjectMove: [0, -18],
        subjectScale: [0.96, 1.12],
        backgroundSvg: sanitizeSvgLayer(moonSkyBg, ""),
        midgroundSvg: sanitizeSvgLayer(alleyMidground, ""),
        subjectSvg: sanitizeSvgLayer(beat2Subject, ""),
        fxSvg: sanitizeSvgLayer(beat2Fx, ""),
      },
      {
        id: "beat-3",
        tStart: 4.2,
        tEnd: 6.2,
        cameraMotion: "dutch_push",
        transition: "whip_pan",
        shakeAt: 4.85,
        bgMove: [-25, 6],
        midMove: [-42, 10],
        subjectMove: [-32, -8],
        subjectScale: [1.02, 1.1],
        backgroundSvg: sanitizeSvgLayer(moonSkyBg, ""),
        midgroundSvg: sanitizeSvgLayer(alleyMidground, ""),
        subjectSvg: sanitizeSvgLayer(beat3Subject, ""),
        fxSvg: sanitizeSvgLayer(beat3Fx, ""),
      },
      {
        id: "beat-4",
        tStart: 6.2,
        tEnd: 8.0,
        cameraMotion: "zoom_out",
        transition: "crossfade",
        bgMove: [10, 0],
        midMove: [18, 0],
        subjectMove: [0, 0],
        subjectScale: [1.06, 1.0],
        backgroundSvg: sanitizeSvgLayer(moonSkyBg, ""),
        midgroundSvg: sanitizeSvgLayer(alleyMidground, ""),
        subjectSvg: sanitizeSvgLayer(beat4Subject, ""),
      },
    ],
  };
}

export function buildFallbackStoryboardSpec(prompt: string): VideoStoryboardSpec {
  const lower = (prompt || "").toLowerCase();

  if (
    /\b(cat|cats|billi|billiya|kitten|tiger|lion|dog|dogs|fight|fighting|duel|clash|battle|vs)\b/i.test(
      lower
    )
  ) {
    return buildCatFightFallbackStoryboard(prompt);
  }

  const isSpace = /\b(space|rocket|planet|galaxy|moon|mars|cosmos|star|orbit)\b/i.test(lower);
  const isCityRace = /\b(car|cars|race|racing|drift|neon|city|bike|cyber|street)\b/i.test(lower);

  const skyTop = isSpace ? "#020617" : isCityRace ? "#090d1f" : "#0f172a";
  const skyMid = isSpace ? "#0f172a" : isCityRace ? "#1e1b4b" : "#1e3a5f";
  const accent = isSpace ? "#38bdf8" : isCityRace ? "#f43f5e" : "#f59e0b";
  const warmAccent = isSpace ? "#fbbf24" : "#fb923c";

  const bgSvg = sanitizeSvgLayer(
    `<defs>
      <linearGradient id="genSky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${skyTop}"/>
        <stop offset="60%" stop-color="${skyMid}"/>
        <stop offset="100%" stop-color="#090d16"/>
      </linearGradient>
      <radialGradient id="genOrb" cx="0.65" cy="0.32" r="0.35">
        <stop offset="0%" stop-color="${warmAccent}" stop-opacity="0.85"/>
        <stop offset="45%" stop-color="${accent}" stop-opacity="0.28"/>
        <stop offset="100%" stop-color="${skyTop}" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="1280" height="720" fill="url(#genSky)"/>
    <circle cx="840" cy="230" r="260" fill="url(#genOrb)"/>
    <path d="M0 520 Q320 430 640 495 T1280 465 L1280 720 L0 720 Z" fill="#0b1120" opacity="0.9"/>`,
    ""
  );

  const midSvg = sanitizeSvgLayer(
    `<path d="M0 575 Q410 540 820 570 T1280 550 L1280 720 L0 720 Z" fill="#111827" opacity="0.85"/>
     <ellipse cx="640" cy="610" rx="480" ry="34" fill="${accent}" opacity="0.14"/>`,
    ""
  );

  const mkSubject = (shiftX: number, liftY: number, scale: number) =>
    sanitizeSvgLayer(
      `<g transform="translate(${shiftX}, ${liftY}) scale(${scale})">
        <ellipse cx="640" cy="545" rx="170" ry="26" fill="#000000" opacity="0.45"/>
        <path d="M480 470 Q640 160 800 470 Z" fill="${accent}" opacity="0.22"/>
        <circle cx="640" cy="340" r="96" fill="${warmAccent}" opacity="0.9"/>
        <circle cx="640" cy="340" r="64" fill="#ffffff" opacity="0.35"/>
      </g>`,
      ""
    );

  return {
    title: prompt.slice(0, 64) || "8s Cinematic AI Storyboard",
    summary: "Four animated 2.5D keyframe shots rendered with smooth camera motion and atmospheric effects.",
    durationSec: VIDEO_DURATION_SEC,
    atmosphere: isSpace ? "stars" : isCityRace ? "sparks" : "dust",
    colorGrade: isCityRace ? "neon_dusk" : isSpace ? "moonlit_teal" : "golden_hour",
    beats: [
      {
        id: "beat-1",
        tStart: 0,
        tEnd: 2,
        cameraMotion: "zoom_in",
        transition: "crossfade",
        bgMove: [-16, 0],
        midMove: [-28, 0],
        subjectMove: [24, -10],
        subjectScale: [1.0, 1.08],
        backgroundSvg: bgSvg,
        midgroundSvg: midSvg,
        subjectSvg: mkSubject(-40, 10, 0.95),
      },
      {
        id: "beat-2",
        tStart: 2,
        tEnd: 4,
        cameraMotion: "pan_right",
        transition: "whip_pan",
        bgMove: [22, -6],
        midMove: [36, -12],
        subjectMove: [36, -18],
        subjectScale: [1.02, 1.12],
        backgroundSvg: bgSvg,
        midgroundSvg: midSvg,
        subjectSvg: mkSubject(0, -10, 1.05),
      },
      {
        id: "beat-3",
        tStart: 4,
        tEnd: 6,
        cameraMotion: "dutch_push",
        transition: "zoom_burst",
        shakeAt: 4.5,
        bgMove: [-20, 8],
        midMove: [-38, 12],
        subjectMove: [-26, 8],
        subjectScale: [1.08, 1.16],
        backgroundSvg: bgSvg,
        midgroundSvg: midSvg,
        subjectSvg: mkSubject(35, -18, 1.1),
      },
      {
        id: "beat-4",
        tStart: 6,
        tEnd: 8,
        cameraMotion: "zoom_out",
        transition: "crossfade",
        bgMove: [12, 0],
        midMove: [20, 0],
        subjectMove: [0, 0],
        subjectScale: [1.06, 1.0],
        backgroundSvg: bgSvg,
        midgroundSvg: midSvg,
        subjectSvg: mkSubject(0, 0, 1.0),
      },
    ],
  };
}

export function buildStoryboardProgrammaticCode(
  spec: Pick<VideoStoryboardSpec, "title" | "atmosphere" | "colorGrade" | "beats">
): string {
  const beatSummaries = spec.beats.map((b) => ({
    id: b.id,
    tStart: b.tStart,
    tEnd: b.tEnd,
    cameraMotion: b.cameraMotion,
    transition: b.transition,
    layers: ["backgroundSvg", "midgroundSvg", "subjectSvg", ...(b.fxSvg ? ["fxSvg"] : [])],
  }));

  return `// Imbris Declarative Storyboard Composition (1280x720 · 30fps · 8s)
export const StoryboardConfig = {
  title: ${JSON.stringify(spec.title)},
  durationSec: 8,
  atmosphere: ${JSON.stringify(spec.atmosphere)},
  colorGrade: ${JSON.stringify(spec.colorGrade)},
};

export const beats = ${JSON.stringify(beatSummaries, null, 2)};

export function getActiveBeat(tSec: number) {
  return beats.find((b) => tSec >= b.tStart && tSec <= b.tEnd) || beats[beats.length - 1];
}`;
}

export function sanitizeStoryboardSpec(
  raw: unknown,
  prompt: string
): VideoStoryboardSpec {
  const fallback = buildFallbackStoryboardSpec(prompt);
  if (!fallback.programmaticCode) {
    fallback.programmaticCode = buildStoryboardProgrammaticCode(fallback);
  }
  if (!raw || typeof raw !== "object") return fallback;
  const src = raw as Record<string, any>;

  const rawBeats = Array.isArray(src.beats) ? src.beats.slice(0, 4) : [];
  if (rawBeats.length < 2) {
    return fallback;
  }

  const slotDur = VIDEO_DURATION_SEC / rawBeats.length;
  const beats: StoryboardBeat[] = rawBeats.map((b: any, idx: number) => {
    const fbBeat = fallback.beats[idx % fallback.beats.length];
    const tStart = Number((idx * slotDur).toFixed(2));
    const tEnd = Number(((idx + 1) * slotDur).toFixed(2));

    const cameraMotion: StoryboardCameraMotion = ALLOWED_CAMERA_MOTIONS.has(b?.cameraMotion)
      ? b.cameraMotion
      : fbBeat.cameraMotion;
    const transition: StoryboardTransition = ALLOWED_TRANSITIONS.has(b?.transition)
      ? b.transition
      : fbBeat.transition;

    return {
      id: typeof b?.id === "string" && b.id.trim() ? b.id.trim().slice(0, 24) : `beat-${idx + 1}`,
      tStart,
      tEnd,
      caption:
        typeof b?.caption === "string" && b.caption.trim()
          ? b.caption.trim().slice(0, 90)
          : undefined,
      cameraMotion,
      transition,
      shakeAt:
        typeof b?.shakeAt === "number" && Number.isFinite(b.shakeAt)
          ? clampNum(b.shakeAt, tStart, tEnd, tStart + 0.5)
          : undefined,
      bgMove: sanitizePair(b?.bgMove, -45, 45, fbBeat.bgMove || [-15, 0]),
      midMove: sanitizePair(b?.midMove, -70, 70, fbBeat.midMove || [-25, 0]),
      subjectMove: sanitizePair(b?.subjectMove, -90, 90, fbBeat.subjectMove || [20, 0]),
      subjectScale: sanitizePair(b?.subjectScale, 0.85, 1.25, fbBeat.subjectScale || [1.0, 1.06]),
      backgroundSvg: sanitizeSvgLayer(b?.backgroundSvg, fbBeat.backgroundSvg),
      midgroundSvg: sanitizeSvgLayer(b?.midgroundSvg, fbBeat.midgroundSvg),
      subjectSvg: sanitizeSvgLayer(b?.subjectSvg, fbBeat.subjectSvg),
      fxSvg: b?.fxSvg ? sanitizeSvgLayer(b.fxSvg, fbBeat.fxSvg || "") : fbBeat.fxSvg,
    };
  });

  const sanitized: VideoStoryboardSpec = {
    title:
      typeof src.title === "string" && src.title.trim()
        ? src.title.trim().slice(0, 80)
        : fallback.title,
    summary:
      typeof src.summary === "string" && src.summary.trim()
        ? src.summary.trim().slice(0, 220)
        : fallback.summary,
    durationSec: VIDEO_DURATION_SEC,
    atmosphere: ALLOWED_ATMOSPHERE.has(src.atmosphere) ? src.atmosphere : fallback.atmosphere,
    colorGrade: ALLOWED_COLOR_GRADES.has(src.colorGrade) ? src.colorGrade : fallback.colorGrade,
    beats,
  };
  sanitized.programmaticCode = buildStoryboardProgrammaticCode(sanitized);
  return sanitized;
}

export function buildFallbackImageMotionSpec(
  prompt: string,
  sourceImageUrl?: string,
  sourceImageId?: string
): ImageMotionSpec {
  const lower = (prompt || "").toLowerCase();
  let atmosphere: VideoAtmosphereFx = "dust";
  if (/\b(rain|barish|storm|water)\b/i.test(lower)) atmosphere = "rain";
  else if (/\b(fire|flame|ember|fight|clash|battle|lava)\b/i.test(lower)) atmosphere = "embers";
  else if (/\b(snow|winter|ice|cold)\b/i.test(lower)) atmosphere = "snow";
  else if (/\b(petal|flower|cherry|blossom|garden)\b/i.test(lower)) atmosphere = "petals";
  else if (/\b(star|night|space|galaxy|moon)\b/i.test(lower)) atmosphere = "stars";
  else if (/\b(spark|electric|lightning|neon|magic)\b/i.test(lower)) atmosphere = "sparks";

  const colorGrade: ImageMotionSpec["colorGrade"] = /\b(night|moon|dark|space|rain)\b/i.test(lower)
    ? "moonlit_teal"
    : /\b(neon|cyber|city)\b/i.test(lower)
    ? "neon_dusk"
    : /\b(sunset|sun|gold|warm)\b/i.test(lower)
    ? "golden_hour"
    : "warm_cinema";

  return {
    title: prompt.trim().slice(0, 64) || "Animated Image Clip",
    summary: "Smooth 8-second 2.5D camera motion, lighting sweep, and ambient atmospheric particles.",
    durationSec: VIDEO_DURATION_SEC,
    sourceImageUrl,
    sourceImageId,
    focalPoint: [0.5, 0.48],
    atmosphere,
    colorGrade,
    lightingSweep: true,
    captions: [],
    keyframes: [
      { t: 0.0, zoom: 1.02, panX: -0.04, panY: 0.02, tiltDeg: -1.2, exposure: 0.96 },
      { t: 2.0, zoom: 1.1, panX: 0.0, panY: -0.01, tiltDeg: 0.4, exposure: 1.04 },
      { t: 4.5, zoom: 1.19, panX: 0.04, panY: -0.02, tiltDeg: 1.3, exposure: 1.08 },
      { t: 6.5, zoom: 1.14, panX: 0.01, panY: 0.01, tiltDeg: 0.2, exposure: 1.02 },
      { t: 8.0, zoom: 1.06, panX: -0.02, panY: 0.0, tiltDeg: -0.5, exposure: 0.98 },
    ],
  };
}

export function sanitizeImageMotionSpec(
  raw: unknown,
  prompt: string,
  sourceImageUrl?: string,
  sourceImageId?: string
): ImageMotionSpec {
  const fallback = buildFallbackImageMotionSpec(prompt, sourceImageUrl, sourceImageId);
  if (!raw || typeof raw !== "object") return fallback;
  const src = raw as Record<string, any>;

  const rawKfs = Array.isArray(src.keyframes) ? src.keyframes.slice(0, 8) : [];
  const keyframes: ImageMotionKeyframe[] = rawKfs
    .filter((k: any) => k && typeof k === "object")
    .map((k: any) => ({
      t: clampNum(k.t, 0, VIDEO_DURATION_SEC, 0),
      zoom: clampNum(k.zoom, 1.0, 1.42, 1.08),
      panX: clampNum(k.panX, -0.15, 0.15, 0),
      panY: clampNum(k.panY, -0.15, 0.15, 0),
      tiltDeg: clampNum(k.tiltDeg, -4.5, 4.5, 0),
      exposure: clampNum(k.exposure, 0.88, 1.18, 1.02),
    }))
    .sort((a, b) => a.t - b.t);

  if (keyframes.length < 2) {
    return fallback;
  }
  keyframes[0].t = 0;
  keyframes[keyframes.length - 1].t = VIDEO_DURATION_SEC;

  const captions = Array.isArray(src.captions)
    ? src.captions
        .slice(0, 4)
        .filter((c: any) => c && typeof c === "object" && typeof c.text === "string" && c.text.trim())
        .map((c: any) => ({
          tStart: clampNum(c.tStart, 0, VIDEO_DURATION_SEC - 0.5, 0),
          tEnd: clampNum(c.tEnd, 0.5, VIDEO_DURATION_SEC, 2),
          text: c.text.trim().slice(0, 80),
        }))
    : [];

  return {
    title:
      typeof src.title === "string" && src.title.trim()
        ? src.title.trim().slice(0, 80)
        : fallback.title,
    summary:
      typeof src.summary === "string" && src.summary.trim()
        ? src.summary.trim().slice(0, 220)
        : fallback.summary,
    durationSec: VIDEO_DURATION_SEC,
    sourceImageUrl,
    sourceImageId,
    focalPoint: sanitizePair(src.focalPoint, 0.15, 0.85, fallback.focalPoint),
    atmosphere: ALLOWED_ATMOSPHERE.has(src.atmosphere) ? src.atmosphere : fallback.atmosphere,
    colorGrade: ALLOWED_COLOR_GRADES.has(src.colorGrade) ? src.colorGrade : fallback.colorGrade,
    lightingSweep: typeof src.lightingSweep === "boolean" ? src.lightingSweep : true,
    captions,
    keyframes,
  };
}

export async function generateVideoStoryboardWithAI(params: {
  prompt: string;
  spaceInstructionContext?: string;
  signal?: AbortSignal;
}) {
  const prompt = (params.prompt || "").trim();

  const storyboardSchema = {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING },
      summary: { type: Type.STRING },
      atmosphere: { type: Type.STRING },
      colorGrade: { type: Type.STRING },
      beats: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING },
            cameraMotion: { type: Type.STRING },
            transition: { type: Type.STRING },
            shakeAt: { type: Type.NUMBER },
            bgMove: { type: Type.ARRAY, items: { type: Type.NUMBER } },
            midMove: { type: Type.ARRAY, items: { type: Type.NUMBER } },
            subjectMove: { type: Type.ARRAY, items: { type: Type.NUMBER } },
            subjectScale: { type: Type.ARRAY, items: { type: Type.NUMBER } },
            backgroundSvg: { type: Type.STRING },
            midgroundSvg: { type: Type.STRING },
            subjectSvg: { type: Type.STRING },
            fxSvg: { type: Type.STRING },
          },
          required: [
            "id",
            "cameraMotion",
            "transition",
            "backgroundSvg",
            "midgroundSvg",
            "subjectSvg",
          ],
        },
      },
    },
    required: ["title", "summary", "atmosphere", "colorGrade", "beats"],
  };

  const systemInstruction = `You are Imbris Cinematic Storyboard Director & Lead Vector Illustrator.
Create a vivid 4-beat animated storyboard (covering 8.0 seconds total) rendered as rich, layered 1280x720 SVG artwork.

CRITICAL VISUAL RULES:
- Return EXACTLY 4 beats in "beats" representing sequential action shots (e.g. Beat 1: setup/standoff, Beat 2: explosive action/lunge, Beat 3: dynamic close-up/counter, Beat 4: dramatic climax/resolution).
- Every SVG string ("backgroundSvg", "midgroundSvg", "subjectSvg", optional "fxSvg") MUST be valid standalone SVG using viewBox="0 0 1280 720" with <defs> linearGradient/radialGradient shading, layered organic <path> silhouettes, expressive eyes/poses, dramatic rim lighting, and cinematic depth.
- NEVER use plain bare rectangles/circles on flat solid backgrounds, and NEVER include <script>, event handlers, or external http/https URLs inside SVG.
- Keep "backgroundSvg" opaque (full sky/horizon/atmosphere). Keep "midgroundSvg", "subjectSvg", and "fxSvg" transparent backgrounds so parallax layers composite cleanly!
- Use distinct <defs> gradient IDs per beat (e.g., b1Sky, b2Sky) so rasterization never collides.
- "atmosphere" MUST be one of: "sparks", "embers", "rain", "dust", "snow", "petals", "stars", "none".
- "colorGrade" MUST be one of: "warm_cinema", "moonlit_teal", "neon_dusk", "golden_hour", "vivid_anime".
- "cameraMotion" MUST be one of: "zoom_in", "zoom_out", "pan_left", "pan_right", "dutch_push", "impact_shake".
- "transition" MUST be one of: "crossfade", "whip_pan", "zoom_burst", "fade".
- "bgMove", "midMove", "subjectMove" are [dx, dy] pixel shift vectors across the beat (keep within [-40, 40] for smooth parallax). "subjectScale" is [startScale, endScale] around 1.0.
- Match the user's language/intent in "title" and "summary".${
    params.spaceInstructionContext
      ? `\n\nWORKSPACE CONTEXT:\n${params.spaceInstructionContext.slice(0, 1200)}`
      : ""
  }`;

  const result = await generateUnifiedContent({
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `Direct a dramatic 4-beat 1280x720 illustrated storyboard video for: "${prompt}"`,
          },
        ],
      },
    ],
    systemInstruction,
    responseSchema: storyboardSchema,
    useSearch: false,
    turboMode: false,
    thinkingDepth: "medium",
    signal: params.signal,
    timeoutMs: 35000,
  });

  const parsed = extractJsonFromText<Record<string, any>>(result.text, {});
  const storyboardSpec = sanitizeStoryboardSpec(parsed, prompt);

  return {
    storyboardSpec,
    provider: result.provider,
    model: result.model,
    fallbackUsed: result.fallbackUsed,
    fallbackFrom: result.fallbackFrom,
    durationMs: result.durationMs,
    usage: result.usage,
  };
}

export async function generateImageToVideoPlanWithAI(params: {
  prompt: string;
  imageBase64?: string;
  imageMimeType?: string;
  sourceImageUrl?: string;
  sourceImageId?: string;
  spaceInstructionContext?: string;
  signal?: AbortSignal;
}) {
  const prompt = (params.prompt || "Animate this image with smooth cinematic camera motion").trim();

  const motionSchema = {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING },
      summary: { type: Type.STRING },
      focalPoint: { type: Type.ARRAY, items: { type: Type.NUMBER } },
      atmosphere: { type: Type.STRING },
      colorGrade: { type: Type.STRING },
      lightingSweep: { type: Type.BOOLEAN },
      keyframes: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            t: { type: Type.NUMBER },
            zoom: { type: Type.NUMBER },
            panX: { type: Type.NUMBER },
            panY: { type: Type.NUMBER },
            tiltDeg: { type: Type.NUMBER },
            exposure: { type: Type.NUMBER },
          },
          required: ["t", "zoom", "panX", "panY", "tiltDeg", "exposure"],
        },
      },
    },
    required: ["title", "summary", "focalPoint", "atmosphere", "colorGrade", "keyframes"],
  };

  const parts: any[] = [];
  if (params.imageBase64 && params.imageMimeType) {
    parts.push({
      inlineData: {
        mimeType: params.imageMimeType,
        data: params.imageBase64,
      },
    });
  }
  parts.push({
    text: `Analyze this image and design an 8.0-second cinematic 2.5D motion choreography for: "${prompt}".`,
  });

  const systemInstruction = `You are Imbris Cinematic Motion Director. Given a still image and user motion prompt, design smooth 8.0-second 2.5D animation choreography.
RULES:
- "focalPoint": [x, y] normalized 0.15..0.85 pointing to the visual hero subject in the image.
- "atmosphere": one of "sparks", "embers", "rain", "dust", "snow", "petals", "stars", "none".
- "colorGrade": one of "warm_cinema", "moonlit_teal", "neon_dusk", "golden_hour", "vivid_anime".
- "keyframes": 5 keyframes from t=0 to t=8 with smooth zoom (1.0..1.35), subtle panX/panY (-0.12..0.12), gentle tiltDeg (-3..3), and exposure (0.94..1.12).${
    params.spaceInstructionContext
      ? `\n\nWORKSPACE CONTEXT:\n${params.spaceInstructionContext.slice(0, 800)}`
      : ""
  }`;

  const result = await generateUnifiedContent({
    taskType: "chat",
    engineId: "vision",
    hasImage: Boolean(params.imageBase64),
    contents: [{ role: "user", parts }],
    systemInstruction,
    responseSchema: motionSchema,
    useSearch: false,
    turboMode: false,
    thinkingDepth: "low",
    signal: params.signal,
    timeoutMs: 25000,
  });

  const parsed = extractJsonFromText<Record<string, any>>(result.text, {});
  const imageMotionSpec = sanitizeImageMotionSpec(
    parsed,
    prompt,
    params.sourceImageUrl,
    params.sourceImageId
  );

  return {
    imageMotionSpec,
    provider: result.provider,
    model: result.model,
    fallbackUsed: result.fallbackUsed,
    fallbackFrom: result.fallbackFrom,
    durationMs: result.durationMs,
    usage: result.usage,
  };
}
