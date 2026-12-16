/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Type } from "@google/genai";
import type {
  VideoActorKeyframe,
  VideoActorSpec,
  VideoArchetype,
  VideoCameraStyle,
  VideoCustomPart,
  VideoEnvironment,
  VideoImpactFx,
  VideoPose,
  VideoPropSpec,
  VideoSceneSpec,
} from "../src/types.js";
import { generateUnifiedContent, extractJsonFromText } from "./aiProvider.js";

const VIDEO_DURATION_SEC = 8;

const ALLOWED_ARCHETYPES = new Set<VideoArchetype>([
  "quadruped",
  "biped",
  "vehicle",
  "spacecraft",
  "celestial",
  "custom",
]);

const ALLOWED_POSES = new Set<VideoPose>([
  "idle",
  "walk",
  "run",
  "pounce",
  "swipe",
  "dodge",
  "jump",
  "spin",
  "recoil",
  "celebrate",
]);

const ALLOWED_ENVIRONMENTS = new Set<VideoEnvironment>([
  "moonlit_alley",
  "dojo_arena",
  "outdoor_park",
  "neon_city",
  "deep_space",
  "studio_stage",
]);

const ALLOWED_CAMERA_STYLES = new Set<VideoCameraStyle>([
  "orbit",
  "tracking",
  "dramatic_pan",
  "action_cuts",
]);

const ALLOWED_PROP_KINDS = new Set<VideoPropSpec["kind"]>([
  "crate",
  "pillar",
  "tree",
  "rock",
  "fence",
  "lamp",
  "ring",
  "asteroid",
]);

const ALLOWED_FX_KINDS = new Set<VideoImpactFx["kind"]>([
  "sparks",
  "shockwave",
  "dust",
]);

const ALLOWED_SHAPES = new Set<VideoCustomPart["shape"]>([
  "box",
  "sphere",
  "cylinder",
  "cone",
  "torus",
  "capsule",
]);

export function detectVideoGenerationIntent(
  prompt: string,
  explicitMode?: string,
  hasImage?: boolean
): boolean {
  if (explicitMode === "video") return true;
  const text = (prompt || "").trim();
  if (!text) return false;

  // Do not hijack conceptual/code-only questions that happen to mention video
  if (
    /\b(how\s+does|how\s+to\s+code|explain|what\s+is|difference\s+between|write\s+(?:only|just)\s+(?:the\s+)?code|sirf\s+code|kya\s+hota|samjhao)\b/i.test(
      text
    ) &&
    !/\b(video\s+(banao|banado|bana\s+do|generate|create|make|render)|generate\s+(?:a|an)?\s*(?:\d+\s*s(?:ec)?\s*)?video|make\s+(?:a|an)?\s*(?:\d+\s*s(?:ec)?\s*)?video|create\s+(?:a|an)?\s*(?:\d+\s*s(?:ec)?\s*)?video)\b/i.test(
      text
    )
  ) {
    return false;
  }

  if (
    hasImage &&
    /\b(animate|animation|motion|image\s*to\s*video|photo\s*(?:se|ko)\s*video|move|moving|bring\s+(?:this|it)\s+to\s+life|reel|cinematic\s+zoom|chalao|hilao)\b/i.test(
      text
    )
  ) {
    return true;
  }

  return (
    /\b(video\s*(?:banao|banado|bana\s*do|bana\s*de|create|generate|make|render)|(?:ek|a|an|me|8\s*sec(?:ond)?)\s*(?:3d\s+)?video\s*(?:banao|banado|bana\s*do|of|for|about|showing)?|(?:generate|create|make|render|convert|turn)\s+(?:a|an|me|this\s+text(?:\s+into|\s+to)?\s+)?(?:\d+\s*s(?:ec(?:ond)?)?\s+)?(?:3d\s+|animated\s+|ai\s+|programmatic\s+|template\s+|code\s+walkthrough\s+)?video|text\s*(?:to|se)\s*(?:code\s*(?:and|&|to|se)\s*)?video|code\s+walkthrough\s*(?:video|reel)|json\s+to\s+video|code\s+to\s+video|ki\s+(?:[\w]+\s+)?video\s*(?:banao|banado|bana\s*do)?|ka\s+(?:[\w]+\s+)?video\s*(?:banao|banado|bana\s*do)?|8\s*(?:sec|second)s?\s*(?:ka|ki)?\s*video)\b/i.test(
      text
    ) ||
    /(?:वीडियो\s*(?:बनाओ|बना\s*दो|जनरेट))/.test(text)
  );
}

function sanitizeHexColor(raw: unknown, fallback: string): string {
  if (typeof raw === "string") {
    const cleaned = raw.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) {
      return cleaned;
    }
    if (/^#[0-9a-fA-F]{3}$/.test(cleaned)) {
      const r = cleaned[1];
      const g = cleaned[2];
      const b = cleaned[3];
      return `#${r}${r}${g}${g}${b}${b}`;
    }
  }
  return fallback;
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== "number" || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function sanitizeVec3(
  raw: unknown,
  min: number,
  max: number,
  fallback: [number, number, number]
): [number, number, number] {
  if (!Array.isArray(raw) || raw.length < 3) return fallback;
  return [
    clampNum(raw[0], min, max, fallback[0]),
    clampNum(raw[1], min, max, fallback[1]),
    clampNum(raw[2], min, max, fallback[2]),
  ];
}

export function buildFallbackVideoSpec(prompt: string): VideoSceneSpec {
  const lower = (prompt || "").toLowerCase();

  // Case 1: Two fighters / cats / dogs / animals / duel
  if (
    /\b(cat|cats|billi|billiya|dog|dogs|tiger|lion|fight|fighting|duel|clash|battle|vs|ninja|warrior|robot)\b/i.test(
      lower
    )
  ) {
    const isRobotOrNinja = /\b(robot|ninja|warrior|knight|mecha)\b/i.test(lower);
    const archetype: VideoArchetype = isRobotOrNinja ? "biped" : "quadruped";
    const env: VideoEnvironment = isRobotOrNinja ? "dojo_arena" : "moonlit_alley";
    const species = /\b(dog|wolf)\b/i.test(lower)
      ? "dog"
      : isRobotOrNinja
      ? "robot"
      : "cat";

    return {
      title: prompt.slice(0, 60) || "8s 3D Duel Scene",
      summary: "Two articulated 3D fighters circle, pounce, clash mid-arena, and finish in a dramatic standoff.",
      durationSec: VIDEO_DURATION_SEC,
      environment: env,
      skyColor: isRobotOrNinja ? "#151a2d" : "#0b1120",
      groundColor: isRobotOrNinja ? "#332924" : "#1e293b",
      keyLightColor: isRobotOrNinja ? "#ffd6a5" : "#ffe8cc",
      cameraStyle: "action_cuts",
      cameraDistance: 7.4,
      cameraHeight: 2.6,
      actors: [
        {
          id: "fighter-1",
          label: isRobotOrNinja ? "Crimson Fighter" : "Ginger Tabby",
          archetype,
          speciesOrVariant: species,
          primaryColor: "#d97736",
          secondaryColor: "#f6d5b0",
          accentColor: "#38bdf8",
          scale: 1.05,
          keyframes: [
            { t: 0.0, position: [-2.8, 0, 0.3], rotationY: Math.PI / 2, pose: "idle" },
            { t: 1.2, position: [-1.5, 0, 0.1], rotationY: Math.PI / 2, pose: "walk" },
            { t: 2.3, position: [-0.6, 0.55, 0], rotationY: Math.PI / 2, pose: "pounce" },
            { t: 3.1, position: [-1.4, 0, -0.4], rotationY: Math.PI / 2.2, pose: "recoil" },
            { t: 4.4, position: [-0.45, 0.3, 0.2], rotationY: Math.PI / 1.9, pose: "swipe" },
            { t: 5.5, position: [-1.6, 0.5, -0.5], rotationY: Math.PI / 2.3, pose: "dodge" },
            { t: 6.7, position: [-0.55, 0.45, 0], rotationY: Math.PI / 2, pose: "swipe" },
            { t: 8.0, position: [-1.8, 0, 0.2], rotationY: Math.PI / 2, pose: "idle" },
          ],
        },
        {
          id: "fighter-2",
          label: isRobotOrNinja ? "Cobalt Challenger" : "Midnight Panther",
          archetype,
          speciesOrVariant: species,
          primaryColor: "#334155",
          secondaryColor: "#cbd5e1",
          accentColor: "#f59e0b",
          scale: 1.05,
          keyframes: [
            { t: 0.0, position: [2.8, 0, -0.3], rotationY: -Math.PI / 2, pose: "idle" },
            { t: 1.2, position: [1.5, 0, -0.1], rotationY: -Math.PI / 2, pose: "walk" },
            { t: 2.3, position: [0.6, 0.2, 0], rotationY: -Math.PI / 2, pose: "swipe" },
            { t: 3.1, position: [1.4, 0.6, 0.5], rotationY: -Math.PI / 1.8, pose: "dodge" },
            { t: 4.4, position: [0.5, 0.55, 0.1], rotationY: -Math.PI / 2, pose: "pounce" },
            { t: 5.5, position: [1.5, 0, -0.2], rotationY: -Math.PI / 2.1, pose: "recoil" },
            { t: 6.7, position: [0.55, 0.2, 0], rotationY: -Math.PI / 2, pose: "swipe" },
            { t: 8.0, position: [1.8, 0, -0.2], rotationY: -Math.PI / 2, pose: "idle" },
          ],
        },
      ],
      props: [
        { id: "p1", kind: isRobotOrNinja ? "pillar" : "crate", position: [-4.5, 0, -3.2], scale: 1.1 },
        { id: "p2", kind: isRobotOrNinja ? "pillar" : "crate", position: [4.6, 0, -2.8], scale: 1.0 },
        { id: "p3", kind: "lamp", position: [-3.8, 0, 2.8], scale: 1.0 },
        { id: "p4", kind: isRobotOrNinja ? "ring" : "fence", position: [0, 0, -4.4], scale: 1.2 },
      ],
      effects: [
        { t: 2.3, position: [0, 0.85, 0], color: "#fbbf24", kind: "sparks" },
        { t: 4.4, position: [0.1, 0.9, 0.1], color: "#fb7185", kind: "shockwave" },
        { t: 6.7, position: [0, 0.8, 0], color: "#38bdf8", kind: "sparks" },
      ],
    };
  }

  // Case 2: Space / rocket / planet
  if (/\b(space|rocket|spaceship|planet|galaxy|orbit|star|moon|mars)\b/i.test(lower)) {
    return {
      title: prompt.slice(0, 60) || "8s Space Voyage",
      summary: "A sleek spacecraft ignites thrusters and orbits past a ringed celestial world.",
      durationSec: VIDEO_DURATION_SEC,
      environment: "deep_space",
      skyColor: "#040814",
      groundColor: "#0b132b",
      keyLightColor: "#fff1d6",
      cameraStyle: "tracking",
      cameraDistance: 8.5,
      cameraHeight: 2.8,
      actors: [
        {
          id: "ship-1",
          label: "Star Explorer",
          archetype: "spacecraft",
          primaryColor: "#e2e8f0",
          secondaryColor: "#1e293b",
          accentColor: "#38bdf8",
          scale: 1.1,
          keyframes: [
            { t: 0.0, position: [-3.8, 0.9, 1.5], rotationY: 0.6, pose: "idle" },
            { t: 2.5, position: [-1.0, 1.8, -0.5], rotationY: 0.2, pose: "run" },
            { t: 5.0, position: [1.8, 2.5, 0.8], rotationY: -0.5, pose: "spin" },
            { t: 8.0, position: [3.6, 2.0, -1.6], rotationY: -0.9, pose: "celebrate" },
          ],
        },
        {
          id: "planet-1",
          label: "Ringed Planet",
          archetype: "celestial",
          primaryColor: "#c96a3d",
          secondaryColor: "#f59e0b",
          accentColor: "#fde68a",
          scale: 1.4,
          keyframes: [
            { t: 0.0, position: [0, 1.5, -2.5], rotationY: 0, pose: "idle" },
            { t: 8.0, position: [0, 1.5, -2.5], rotationY: Math.PI * 1.2, pose: "idle" },
          ],
        },
      ],
      props: [
        { id: "a1", kind: "asteroid", position: [-4.2, 2.2, -3.5], scale: 0.9 },
        { id: "a2", kind: "asteroid", position: [4.4, 1.4, 2.2], scale: 0.7 },
        { id: "a3", kind: "asteroid", position: [-2.4, 3.0, 2.8], scale: 0.6 },
      ],
      effects: [
        { t: 2.5, position: [-1.0, 1.8, -0.5], color: "#38bdf8", kind: "shockwave" },
        { t: 5.0, position: [1.8, 2.5, 0.8], color: "#fbbf24", kind: "sparks" },
      ],
    };
  }

  // Case 3: Car / racing / vehicle
  if (/\b(car|cars|race|racing|drift|truck|rover|vehicle)\b/i.test(lower)) {
    return {
      title: prompt.slice(0, 60) || "8s Track Duel",
      summary: "Two high-speed 3D racers sprint through a neon circuit with sharp overtakes.",
      durationSec: VIDEO_DURATION_SEC,
      environment: "neon_city",
      skyColor: "#0a0f1f",
      groundColor: "#181f30",
      keyLightColor: "#ffe4c4",
      cameraStyle: "tracking",
      cameraDistance: 7.8,
      cameraHeight: 2.4,
      actors: [
        {
          id: "car-1",
          label: "Apex Copper",
          archetype: "vehicle",
          primaryColor: "#c96a3d",
          secondaryColor: "#0f172a",
          accentColor: "#38bdf8",
          scale: 1.0,
          keyframes: [
            { t: 0.0, position: [-4.2, 0, -0.8], rotationY: Math.PI / 2, pose: "idle" },
            { t: 2.5, position: [-1.2, 0, -0.7], rotationY: Math.PI / 2, pose: "run" },
            { t: 5.5, position: [1.8, 0, 0.5], rotationY: Math.PI / 2.2, pose: "run" },
            { t: 8.0, position: [4.2, 0, 0.6], rotationY: Math.PI / 2, pose: "celebrate" },
          ],
        },
        {
          id: "car-2",
          label: "Silver Bolt",
          archetype: "vehicle",
          primaryColor: "#64748b",
          secondaryColor: "#0f172a",
          accentColor: "#f43f5e",
          scale: 1.0,
          keyframes: [
            { t: 0.0, position: [-4.0, 0, 0.9], rotationY: Math.PI / 2, pose: "idle" },
            { t: 3.0, position: [-0.5, 0, 0.8], rotationY: Math.PI / 2, pose: "run" },
            { t: 5.5, position: [1.5, 0, -0.6], rotationY: Math.PI / 1.85, pose: "dodge" },
            { t: 8.0, position: [3.6, 0, -0.6], rotationY: Math.PI / 2, pose: "run" },
          ],
        },
      ],
      props: [
        { id: "l1", kind: "lamp", position: [-3.5, 0, -3.2], scale: 1.1 },
        { id: "l2", kind: "lamp", position: [3.5, 0, -3.2], scale: 1.1 },
        { id: "f1", kind: "fence", position: [0, 0, -3.5], scale: 1.2 },
      ],
      effects: [
        { t: 5.2, position: [1.5, 0.4, 0], color: "#fbbf24", kind: "sparks" },
      ],
    };
  }

  // General vibrant 3D showcase fallback
  return {
    title: prompt.slice(0, 60) || "8s 3D Animated Scene",
    summary: "An articulated 3D scene brought to life across an 8-second cinematic sequence.",
    durationSec: VIDEO_DURATION_SEC,
    environment: "studio_stage",
    skyColor: "#0e1628",
    groundColor: "#1b2640",
    keyLightColor: "#fff0d6",
    cameraStyle: "orbit",
    cameraDistance: 7.2,
    cameraHeight: 2.6,
    actors: [
      {
        id: "hero-1",
        label: "Hero Subject",
        archetype: "biped",
        primaryColor: "#c96a3d",
        secondaryColor: "#e2e8f0",
        accentColor: "#38bdf8",
        scale: 1.1,
        keyframes: [
          { t: 0.0, position: [-1.4, 0, 0], rotationY: 0.4, pose: "idle" },
          { t: 2.2, position: [0, 0.6, 0], rotationY: 0, pose: "jump" },
          { t: 4.5, position: [1.2, 0, 0.4], rotationY: -0.5, pose: "spin" },
          { t: 6.5, position: [0, 0, 0], rotationY: 0, pose: "celebrate" },
          { t: 8.0, position: [0, 0, 0], rotationY: 0.2, pose: "idle" },
        ],
      },
    ],
    props: [
      { id: "p1", kind: "pillar", position: [-3.6, 0, -2.5], scale: 1.0 },
      { id: "p2", kind: "pillar", position: [3.6, 0, -2.5], scale: 1.0 },
    ],
    effects: [
      { t: 2.2, position: [0, 0.5, 0], color: "#38bdf8", kind: "shockwave" },
      { t: 6.5, position: [0, 1.2, 0], color: "#fbbf24", kind: "sparks" },
    ],
  };
}

export function sanitizeVideoSceneSpec(
  raw: unknown,
  prompt: string
): VideoSceneSpec {
  const fallback = buildFallbackVideoSpec(prompt);
  if (!raw || typeof raw !== "object") return fallback;
  const src = raw as Record<string, any>;

  const environment: VideoEnvironment = ALLOWED_ENVIRONMENTS.has(src.environment)
    ? src.environment
    : fallback.environment;

  const cameraStyle: VideoCameraStyle = ALLOWED_CAMERA_STYLES.has(src.cameraStyle)
    ? src.cameraStyle
    : fallback.cameraStyle;

  const rawActors = Array.isArray(src.actors) ? src.actors.slice(0, 6) : [];
  const actors: VideoActorSpec[] = rawActors
    .filter((a: any) => a && typeof a === "object")
    .map((a: any, idx: number): VideoActorSpec => {
      const archetype: VideoArchetype = ALLOWED_ARCHETYPES.has(a.archetype)
        ? a.archetype
        : fallback.actors[idx % fallback.actors.length]?.archetype || "biped";

      const rawKfs = Array.isArray(a.keyframes) ? a.keyframes.slice(0, 14) : [];
      const keyframes: VideoActorKeyframe[] = rawKfs
        .filter((k: any) => k && typeof k === "object")
        .map((k: any): VideoActorKeyframe => {
          const pos = sanitizeVec3(k.position, -8, 8, [0, 0, 0]);
          pos[1] = Math.max(0, pos[1]);
          return {
            t: clampNum(k.t, 0, VIDEO_DURATION_SEC, 0),
            position: pos,
            rotationY: clampNum(k.rotationY, -Math.PI * 4, Math.PI * 4, 0),
            pose: ALLOWED_POSES.has(k.pose) ? k.pose : "idle",
            scale: clampNum(k.scale, 0.4, 2.5, 1),
          };
        })
        .sort((x, y) => x.t - y.t);

      // Ensure timeline spans 0s..8s smoothly
      if (keyframes.length === 0) {
        keyframes.push(
          { t: 0, position: [idx === 0 ? -1.5 : 1.5, 0, 0], rotationY: 0, pose: "idle" },
          { t: VIDEO_DURATION_SEC, position: [idx === 0 ? -1.0 : 1.0, 0, 0], rotationY: 0, pose: "idle" }
        );
      } else {
        if (keyframes[0].t > 0.05) {
          keyframes.unshift({ ...keyframes[0], t: 0 });
        } else {
          keyframes[0].t = 0;
        }
        const last = keyframes[keyframes.length - 1];
        if (last.t < VIDEO_DURATION_SEC - 0.05) {
          keyframes.push({ ...last, t: VIDEO_DURATION_SEC });
        } else {
          last.t = VIDEO_DURATION_SEC;
        }
      }

      const customParts: VideoCustomPart[] | undefined = Array.isArray(a.customParts)
        ? a.customParts
            .slice(0, 12)
            .filter((p: any) => p && typeof p === "object")
            .map((p: any): VideoCustomPart => ({
              shape: ALLOWED_SHAPES.has(p.shape) ? p.shape : "box",
              position: sanitizeVec3(p.position, -3, 3, [0, 0.5, 0]),
              rotation: Array.isArray(p.rotation)
                ? sanitizeVec3(p.rotation, -Math.PI * 2, Math.PI * 2, [0, 0, 0])
                : [0, 0, 0],
              scale: sanitizeVec3(p.scale, 0.05, 3, [0.5, 0.5, 0.5]),
              color: sanitizeHexColor(p.color, "#cbd5e1"),
              roughness: clampNum(p.roughness, 0.05, 1, 0.5),
              metalness: clampNum(p.metalness, 0, 1, 0.15),
              emissive: p.emissive ? sanitizeHexColor(p.emissive, "#000000") : undefined,
            }))
        : undefined;

      return {
        id: typeof a.id === "string" && a.id.trim() ? a.id.trim().slice(0, 32) : `actor-${idx + 1}`,
        label:
          typeof a.label === "string" && a.label.trim()
            ? a.label.trim().slice(0, 48)
            : `Actor ${idx + 1}`,
        archetype,
        speciesOrVariant:
          typeof a.speciesOrVariant === "string"
            ? a.speciesOrVariant.trim().slice(0, 32)
            : undefined,
        primaryColor: sanitizeHexColor(a.primaryColor, idx === 0 ? "#d97736" : "#475569"),
        secondaryColor: sanitizeHexColor(a.secondaryColor, "#e2e8f0"),
        accentColor: sanitizeHexColor(a.accentColor, "#38bdf8"),
        scale: clampNum(a.scale, 0.5, 2.2, 1),
        customParts: customParts && customParts.length > 0 ? customParts : undefined,
        keyframes,
      };
    });

  const finalActors = actors.length > 0 ? actors : fallback.actors;

  const rawProps = Array.isArray(src.props) ? src.props.slice(0, 14) : [];
  const props: VideoPropSpec[] = rawProps
    .filter((p: any) => p && typeof p === "object")
    .map((p: any, idx: number): VideoPropSpec => ({
      id: `prop-${idx + 1}`,
      kind: ALLOWED_PROP_KINDS.has(p.kind) ? p.kind : "rock",
      position: sanitizeVec3(p.position, -9, 9, [idx * 1.5 - 3, 0, -3]),
      scale: clampNum(p.scale, 0.4, 2.2, 1),
      color: p.color ? sanitizeHexColor(p.color, "#64748b") : undefined,
    }));

  const rawFx = Array.isArray(src.effects) ? src.effects.slice(0, 12) : [];
  const effects: VideoImpactFx[] = rawFx
    .filter((fx: any) => fx && typeof fx === "object")
    .map((fx: any): VideoImpactFx => ({
      t: clampNum(fx.t, 0.1, VIDEO_DURATION_SEC - 0.1, 2.5),
      position: sanitizeVec3(fx.position, -6, 6, [0, 0.8, 0]),
      color: sanitizeHexColor(fx.color, "#fbbf24"),
      kind: ALLOWED_FX_KINDS.has(fx.kind) ? fx.kind : "sparks",
    }))
    .sort((a, b) => a.t - b.t);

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
    environment,
    skyColor: sanitizeHexColor(src.skyColor, fallback.skyColor),
    groundColor: sanitizeHexColor(src.groundColor, fallback.groundColor),
    keyLightColor: sanitizeHexColor(src.keyLightColor, fallback.keyLightColor),
    cameraStyle,
    cameraDistance: clampNum(src.cameraDistance, 4.5, 13, fallback.cameraDistance),
    cameraHeight: clampNum(src.cameraHeight, 1.5, 6.5, fallback.cameraHeight),
    actors: finalActors,
    props: props.length > 0 ? props : fallback.props,
    effects: effects.length > 0 ? effects : fallback.effects,
  };
}

function hexToRgbTuple(hex: string): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return `(${r.toFixed(3)}, ${g.toFixed(3)}, ${b.toFixed(3)}, 1.0)`;
}

export function compileBlenderPythonScript(spec: VideoSceneSpec): string {
  const fps = 30;
  const totalFrames = spec.durationSec * fps;

  const actorsJson = JSON.stringify(
    spec.actors.map((actor) => ({
      id: actor.id,
      label: actor.label,
      archetype: actor.archetype,
      primary: hexToRgbTuple(actor.primaryColor),
      secondary: hexToRgbTuple(actor.secondaryColor),
      scale: actor.scale || 1,
      keyframes: actor.keyframes.map((kf) => ({
        frame: Math.max(1, Math.min(totalFrames, Math.round(kf.t * fps) + 1)),
        pos: kf.position,
        rotY: kf.rotationY,
        scale: kf.scale || 1,
      })),
    })),
    null,
    2
  );

  return `"""
Imbris Intelligence — Generated Blender 3D Animation Script (${spec.durationSec}s @ ${fps}fps)
Scene: ${spec.title}
Environment: ${spec.environment}
Run inside Blender Scripting tab or via: blender --background --python scene.py --render-anim
"""

import math
import bpy

SCENE_FPS = ${fps}
TOTAL_FRAMES = ${totalFrames}

# 1. Reset scene
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)

scene = bpy.context.scene
scene.render.engine = 'CYCLES' if 'CYCLES' in bpy.context.preferences.addons else 'BLENDER_EEVEE_NEXT'
scene.render.fps = SCENE_FPS
scene.frame_start = 1
scene.frame_end = TOTAL_FRAMES
scene.render.resolution_x = 1280
scene.render.resolution_y = 720
scene.render.image_settings.file_format = 'FFMPEG'
scene.render.ffmpeg.format = 'MPEG4'
scene.render.ffmpeg.codec = 'H264'

def make_material(name, rgba, roughness=0.55, metalness=0.1):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = rgba
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metalness
    return mat

# 2. World & Arena Ground
if scene.world and scene.world.use_nodes:
    bg = scene.world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = ${hexToRgbTuple(spec.skyColor)}

bpy.ops.mesh.primitive_plane_add(size=24, location=(0, 0, 0))
ground = bpy.context.active_object
ground.name = "ArenaGround"
ground.data.materials.append(make_material("GroundMat", ${hexToRgbTuple(spec.groundColor)}, roughness=0.85))

# 3. Studio Three-Point Lighting
bpy.ops.object.light_add(type='SUN', location=(6, -6, 9))
key_light = bpy.context.active_object
key_light.data.energy = 3.5
key_light.data.color = ${hexToRgbTuple(spec.keyLightColor)}[:3]

bpy.ops.object.light_add(type='AREA', location=(-5, 4, 5))
fill_light = bpy.context.active_object
fill_light.data.energy = 120.0

# 4. Composite Procedural Actors & Keyframe Choreography
ACTORS_DATA = ${actorsJson}

def build_actor(actor):
    root = bpy.data.objects.new(actor["label"], None)
    bpy.context.collection.objects.link(root)
    primary_rgba = eval(actor["primary"])
    secondary_rgba = eval(actor["secondary"])
    mat_primary = make_material(f"{actor['id']}_Primary", primary_rgba, roughness=0.6)
    mat_secondary = make_material(f"{actor['id']}_Secondary", secondary_rgba, roughness=0.4)

    # Torso
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.45, location=(0, 0, 0.55))
    torso = bpy.context.active_object
    torso.scale = (0.85, 1.35, 0.78)
    torso.data.materials.append(mat_primary)
    torso.parent = root

    # Head + Ears/Visor
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.3, location=(0, 0.68, 0.85))
    head = bpy.context.active_object
    head.data.materials.append(mat_primary)
    head.parent = root

    if actor["archetype"] == "quadruped":
        for side in (-1, 1):
            bpy.ops.mesh.primitive_cone_add(radius1=0.09, depth=0.22, location=(side * 0.14, 0.66, 1.15))
            ear = bpy.context.active_object
            ear.data.materials.append(mat_secondary)
            ear.parent = root

    for kf in actor["keyframes"]:
        f = kf["frame"]
        x, y, z = kf["pos"]
        # Convert Three.js (X, Y-up, Z) -> Blender (X, Z-depth, Y-up)
        root.location = (x, -z, y)
        root.rotation_euler = (0, 0, kf["rotY"])
        s = kf["scale"] * actor["scale"]
        root.scale = (s, s, s)
        root.keyframe_insert(data_path="location", frame=f)
        root.keyframe_insert(data_path="rotation_euler", frame=f)
        root.keyframe_insert(data_path="scale", frame=f)
    return root

for actor_cfg in ACTORS_DATA:
    build_actor(actor_cfg)

# 5. Cinematic Camera
bpy.ops.object.camera_add(location=(0, -${spec.cameraDistance}, ${spec.cameraHeight}))
cam = bpy.context.active_object
cam.name = "ImbrisCamera"
scene.camera = cam

for frame in (1, int(TOTAL_FRAMES * 0.5), TOTAL_FRAMES):
    angle = (frame / TOTAL_FRAMES) * 0.65 - 0.32
    cam.location = (
        math.sin(angle) * ${spec.cameraDistance},
        -math.cos(angle) * ${spec.cameraDistance},
        ${spec.cameraHeight},
    )
    cam.keyframe_insert(data_path="location", frame=frame)
`;
}

export async function generateVideoPlanWithAI(params: {
  prompt: string;
  spaceInstructionContext?: string;
  signal?: AbortSignal;
}) {
  const prompt = (params.prompt || "").trim();

  const videoResponseSchema = {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING },
      summary: { type: Type.STRING },
      environment: { type: Type.STRING },
      skyColor: { type: Type.STRING },
      groundColor: { type: Type.STRING },
      keyLightColor: { type: Type.STRING },
      cameraStyle: { type: Type.STRING },
      cameraDistance: { type: Type.NUMBER },
      cameraHeight: { type: Type.NUMBER },
      actors: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING },
            label: { type: Type.STRING },
            archetype: { type: Type.STRING },
            speciesOrVariant: { type: Type.STRING },
            primaryColor: { type: Type.STRING },
            secondaryColor: { type: Type.STRING },
            accentColor: { type: Type.STRING },
            scale: { type: Type.NUMBER },
            keyframes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  t: { type: Type.NUMBER },
                  position: { type: Type.ARRAY, items: { type: Type.NUMBER } },
                  rotationY: { type: Type.NUMBER },
                  pose: { type: Type.STRING },
                  scale: { type: Type.NUMBER },
                },
                required: ["t", "position", "rotationY", "pose"],
              },
            },
          },
          required: [
            "id",
            "label",
            "archetype",
            "primaryColor",
            "secondaryColor",
            "accentColor",
            "keyframes",
          ],
        },
      },
      props: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING },
            kind: { type: Type.STRING },
            position: { type: Type.ARRAY, items: { type: Type.NUMBER } },
            scale: { type: Type.NUMBER },
          },
          required: ["id", "kind", "position"],
        },
      },
      effects: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            t: { type: Type.NUMBER },
            position: { type: Type.ARRAY, items: { type: Type.NUMBER } },
            color: { type: Type.STRING },
            kind: { type: Type.STRING },
          },
          required: ["t", "position", "color", "kind"],
        },
      },
    },
    required: [
      "title",
      "summary",
      "environment",
      "skyColor",
      "groundColor",
      "keyLightColor",
      "cameraStyle",
      "cameraDistance",
      "cameraHeight",
      "actors",
    ],
  };

  const systemInstruction = `You are Imbris 3D Choreography Director. Convert the user's video request into a rich, dynamic 8.0-second 3D animation choreography spec (JSON strictly matching schema).
RULES:
- Duration is ALWAYS 8.0 seconds (t goes from 0.0 to 8.0).
- Choose realistic coordinates in a compact arena: X in [-5, 5], Y >= 0 (0 is ground level; jump/pounce up to 1.5; spacecraft/celestial Y in [0.5, 3.5]), Z in [-4, 4].
- Archetypes allowed: "quadruped" (for cats, dogs, lions, horses, animals — specify speciesOrVariant like "cat", "dog", "tiger"), "biped" (for humans, ninjas, robots, astronauts), "vehicle" (cars, rovers), "spacecraft" (rockets, spaceships), "celestial" (planets, moons), "custom".
- Poses allowed: "idle", "walk", "run", "pounce", "swipe", "dodge", "jump", "spin", "recoil", "celebrate".
- Environments allowed: "moonlit_alley", "dojo_arena", "outdoor_park", "neon_city", "deep_space", "studio_stage".
- Camera styles allowed: "orbit", "tracking", "dramatic_pan", "action_cuts".
- Prop kinds allowed: "crate", "pillar", "tree", "rock", "fence", "lamp", "ring", "asteroid".
- Effect kinds allowed: "sparks", "shockwave", "dust".
- Use 6-digit hex colors (e.g. "#d97736", "#1e293b").
- For fighting/action prompts (like two cats fighting), give EACH actor 6-8 lively keyframes from t=0 to t=8 showing approach, pounce, swipe, dodge, recoil, second clash, and standoff, plus impact "sparks"/"shockwave" effects at exact clash timestamps!
- Match the user's language in "title" and "summary" (or concise English/Hinglish).${
    params.spaceInstructionContext
      ? `\n\nWORKSPACE CONTEXT:\n${params.spaceInstructionContext.slice(0, 1200)}`
      : ""
  }`;

  try {
    const result = await generateUnifiedContent({
      contents: [
        {
          role: "user",
          parts: [{ text: `Create an 8-second 3D video choreography for: "${prompt}"` }],
        },
      ],
      systemInstruction,
      responseSchema: videoResponseSchema,
      useSearch: false,
      turboMode: false,
      thinkingDepth: "medium",
      signal: params.signal,
      timeoutMs: 30000,
    });

    const parsed = extractJsonFromText<Record<string, any>>(result.text, {});
    const sceneSpec = sanitizeVideoSceneSpec(parsed, prompt);
    const blenderScript = compileBlenderPythonScript(sceneSpec);

    return {
      sceneSpec,
      blenderScript,
      provider: result.provider,
      model: result.model,
      fallbackUsed: result.fallbackUsed,
      fallbackFrom: result.fallbackFrom,
      durationMs: result.durationMs,
      usage: result.usage,
    };
  } catch (err) {
    // Graceful deterministic fallback only if AI JSON synthesis fails unexpectedly (never mask missing key if unconfigured)
    throw err;
  }
}
