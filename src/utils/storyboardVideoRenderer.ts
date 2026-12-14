/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import type {
  ImageMotionKeyframe,
  ImageMotionSpec,
  StoryboardBeat,
  VideoAtmosphereFx,
  VideoGenerationMode,
  VideoStoryboardSpec,
} from "../types";

export interface StoryboardVideoRenderOptions {
  engineMode?: VideoGenerationMode;
  storyboardSpec?: VideoStoryboardSpec;
  imageMotionSpec?: ImageMotionSpec;
  sourceImageUrl?: string;
  onProgress?: (progressPct: number, elapsedSec: number) => void;
  onCanvasMount?: (canvas: HTMLCanvasElement) => void;
  signal?: AbortSignal;
}

export interface StoryboardVideoRenderResult {
  videoUrl: string;
  mimeType: string;
  durationSec: number;
}

interface RasterizedBeatLayers {
  beat: StoryboardBeat;
  bg?: HTMLImageElement;
  mid?: HTMLImageElement;
  subject?: HTMLImageElement;
  fx?: HTMLImageElement;
}

interface ParticleSeed {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  phase: number;
  hue: string;
}

const WIDTH = 1280;
const HEIGHT = 720;
const FPS = 30;
const DURATION_SEC = 8;
const TOTAL_FRAMES = FPS * DURATION_SEC;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function waitPaintOrTick(): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = window.setTimeout(finish, 36);
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        clearTimeout(timer);
        finish();
      });
    }
  });
}

function pickSupportedRecorderMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "video/mp4;codecs=avc1.42E01E",
    "video/mp4;codecs=avc1",
    "video/mp4",
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "";
}

async function findSupportedH264Config(
  width: number,
  height: number,
  fps: number
): Promise<VideoEncoderConfig | null> {
  if (
    typeof VideoEncoder === "undefined" ||
    typeof VideoFrame === "undefined" ||
    typeof VideoEncoder.isConfigSupported !== "function"
  ) {
    return null;
  }

  const codecs = [
    "avc1.4d001f",
    "avc1.64001f",
    "avc1.42001f",
    "avc1.640028",
    "avc1.42E01E",
  ];

  for (const codec of codecs) {
    const candidate: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate: 4_500_000,
      framerate: fps,
      latencyMode: "quality",
      avc: { format: "avc" },
    };
    try {
      const support = await VideoEncoder.isConfigSupported(candidate);
      if (support?.supported) {
        return support.config || candidate;
      }
    } catch {
      // try next codec
    }
  }
  return null;
}

function loadSvgImage(
  svgString: string,
  revokeQueue: string[]
): Promise<HTMLImageElement | undefined> {
  return new Promise((resolve) => {
    if (!svgString || !svgString.trim()) {
      resolve(undefined);
      return;
    }
    const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    revokeQueue.push(url);

    const img = new Image();
    let settled = false;
    const done = (result?: HTMLImageElement) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const timer = window.setTimeout(() => done(undefined), 3500);
    img.onload = async () => {
      clearTimeout(timer);
      try {
        if (typeof img.decode === "function") {
          await img.decode();
        }
      } catch {
        // drawImage still works after onload even if decode rejects
      }
      done(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      done(undefined);
    };
    img.src = url;
  });
}

function loadRasterImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (/^https?:\/\//i.test(src)) {
      img.crossOrigin = "anonymous";
    }
    const timer = window.setTimeout(() => {
      reject(new Error("Timed out while loading source image."));
    }, 8000);

    img.onload = async () => {
      clearTimeout(timer);
      try {
        if (typeof img.decode === "function") {
          await img.decode();
        }
      } catch {
        // proceed with loaded image
      }
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error("Could not decode source image for animation."));
    };
    img.src = src;
  });
}

function createParticleSeeds(atmosphere: VideoAtmosphereFx): ParticleSeed[] {
  if (atmosphere === "none") return [];
  const count =
    atmosphere === "rain"
      ? 110
      : atmosphere === "stars"
      ? 75
      : atmosphere === "sparks" || atmosphere === "embers"
      ? 55
      : 48;

  const seeds: ParticleSeed[] = [];
  for (let i = 0; i < count; i++) {
    const r1 = ((i * 2654435761) % 997) / 997;
    const r2 = ((i * 1597334677) % 991) / 991;
    const r3 = ((i * 2246822519) % 983) / 983;
    const r4 = ((i * 3266489917) % 977) / 977;

    let vx = (r3 - 0.5) * 45;
    let vy = -35 - r4 * 70;
    let size = 2.5 + r3 * 4.5;
    let hue = "#fde047";

    if (atmosphere === "embers") {
      hue = i % 3 === 0 ? "#fb923c" : i % 3 === 1 ? "#facc15" : "#f97316";
      vy = -55 - r4 * 85;
      vx = (r3 - 0.5) * 55;
    } else if (atmosphere === "sparks") {
      hue = i % 2 === 0 ? "#fef08a" : "#38bdf8";
      vy = (r4 - 0.5) * 140;
      vx = (r3 - 0.5) * 160;
      size = 2 + r3 * 3.2;
    } else if (atmosphere === "rain") {
      hue = "rgba(186, 230, 253, 0.65)";
      vx = -95;
      vy = 540 + r4 * 260;
      size = 14 + r3 * 16;
    } else if (atmosphere === "snow") {
      hue = "#f8fafc";
      vx = (r3 - 0.5) * 35;
      vy = 45 + r4 * 60;
      size = 2.2 + r3 * 3.8;
    } else if (atmosphere === "petals") {
      hue = i % 2 === 0 ? "#fbcfe8" : "#fda4af";
      vx = 45 + r3 * 45;
      vy = 40 + r4 * 45;
      size = 5 + r3 * 5;
    } else if (atmosphere === "stars") {
      hue = i % 3 === 0 ? "#bae6fd" : "#fef9c3";
      vx = 0;
      vy = 0;
      size = 1.6 + r3 * 2.5;
    } else {
      // dust
      hue = "rgba(253, 230, 138, 0.55)";
      vx = 18 + (r3 - 0.5) * 28;
      vy = -12 + (r4 - 0.5) * 24;
      size = 2 + r3 * 3.2;
    }

    seeds.push({
      x: r1 * WIDTH,
      y: r2 * HEIGHT,
      vx,
      vy,
      size,
      alpha: 0.35 + r4 * 0.55,
      phase: r1 * Math.PI * 2,
      hue,
    });
  }
  return seeds;
}

function drawAtmosphereParticles(
  ctx: CanvasRenderingContext2D,
  atmosphere: VideoAtmosphereFx,
  seeds: ParticleSeed[],
  tSec: number
) {
  if (atmosphere === "none" || seeds.length === 0) return;

  ctx.save();
  for (let i = 0; i < seeds.length; i++) {
    const p = seeds[i];
    const px = (((p.x + p.vx * tSec + Math.sin(tSec * 2.1 + p.phase) * 14) % WIDTH) + WIDTH) % WIDTH;
    const py = (((p.y + p.vy * tSec) % HEIGHT) + HEIGHT) % HEIGHT;

    if (atmosphere === "rain") {
      ctx.strokeStyle = p.hue;
      ctx.lineWidth = 1.5;
      ctx.globalAlpha = p.alpha * 0.7;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px - 6, py + p.size);
      ctx.stroke();
    } else if (atmosphere === "petals") {
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(tSec * 1.8 + p.phase);
      ctx.fillStyle = p.hue;
      ctx.globalAlpha = p.alpha * 0.85;
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size, p.size * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (atmosphere === "stars") {
      const twinkle = 0.35 + 0.65 * Math.abs(Math.sin(tSec * 2.4 + p.phase));
      ctx.fillStyle = p.hue;
      ctx.globalAlpha = p.alpha * twinkle;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = p.hue;
      ctx.globalAlpha = p.alpha * (0.65 + 0.35 * Math.sin(tSec * 4 + p.phase));
      ctx.beginPath();
      ctx.arc(px, py, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function applyColorGradeAndVignette(
  ctx: CanvasRenderingContext2D,
  colorGrade: VideoStoryboardSpec["colorGrade"]
) {
  ctx.save();
  if (colorGrade === "moonlit_teal") {
    ctx.globalCompositeOperation = "soft-light";
    ctx.fillStyle = "rgba(56, 189, 248, 0.14)";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
  } else if (colorGrade === "warm_cinema" || colorGrade === "golden_hour") {
    ctx.globalCompositeOperation = "soft-light";
    ctx.fillStyle =
      colorGrade === "golden_hour"
        ? "rgba(251, 146, 60, 0.18)"
        : "rgba(245, 158, 11, 0.12)";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
  } else if (colorGrade === "neon_dusk") {
    ctx.globalCompositeOperation = "screen";
    const g = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
    g.addColorStop(0, "rgba(168, 85, 247, 0.10)");
    g.addColorStop(1, "rgba(14, 165, 233, 0.10)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
  } else if (colorGrade === "vivid_anime") {
    ctx.globalCompositeOperation = "overlay";
    ctx.fillStyle = "rgba(251, 191, 36, 0.08)";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
  }
  ctx.restore();

  // Subtle edge vignette for depth
  ctx.save();
  const vig = ctx.createRadialGradient(
    WIDTH * 0.5,
    HEIGHT * 0.48,
    WIDTH * 0.28,
    WIDTH * 0.5,
    HEIGHT * 0.5,
    WIDTH * 0.72
  );
  vig.addColorStop(0, "rgba(0, 0, 0, 0)");
  vig.addColorStop(1, "rgba(2, 6, 23, 0.46)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.restore();
}

function drawCaptionOverlay(
  ctx: CanvasRenderingContext2D,
  caption: string | undefined,
  alpha: number
) {
  if (!caption || alpha <= 0.02) return;
  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 0.92);
  ctx.font = '600 22px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textBaseline = "middle";
  const metrics = ctx.measureText(caption);
  const padX = 18;
  const boxW = Math.min(WIDTH - 80, metrics.width + padX * 2);
  const x = (WIDTH - boxW) / 2;
  const y = HEIGHT - 54;

  ctx.fillStyle = "rgba(6, 10, 22, 0.66)";
  ctx.beginPath();
  ctx.roundRect(x, y - 18, boxW, 36, 10);
  ctx.fill();

  ctx.fillStyle = "#f8fafc";
  ctx.textAlign = "center";
  ctx.fillText(caption, WIDTH / 2, y + 1, WIDTH - 112);
  ctx.restore();
}

function drawStoryboardBeatFrame(
  ctx: CanvasRenderingContext2D,
  layer: RasterizedBeatLayers,
  tSec: number,
  opacity: number,
  extraOffsetX = 0,
  extraZoom = 1
) {
  if (opacity <= 0.005) return;
  const beat = layer.beat;
  const span = Math.max(0.2, beat.tEnd - beat.tStart);
  const localT = clamp((tSec - beat.tStart) / span, 0, 1);
  const eased = easeInOutCubic(localT);

  let camZoom = 1.04;
  let camX = 0;
  let camY = 0;
  let camRotRad = 0;
  let flashAlpha = 0;

  switch (beat.cameraMotion) {
    case "zoom_in":
      camZoom = lerp(1.01, 1.13, eased);
      break;
    case "zoom_out":
      camZoom = lerp(1.13, 1.01, eased);
      break;
    case "pan_left":
      camZoom = 1.06;
      camX = lerp(26, -26, eased);
      break;
    case "pan_right":
      camZoom = 1.06;
      camX = lerp(-26, 26, eased);
      break;
    case "dutch_push":
      camZoom = lerp(1.02, 1.14, eased);
      camRotRad = lerp(-0.028, 0.022, eased);
      break;
    case "impact_shake": {
      camZoom = lerp(1.04, 1.12, eased);
      const shakeCenter =
        typeof beat.shakeAt === "number"
          ? beat.shakeAt
          : beat.tStart + span * 0.45;
      const dt = tSec - shakeCenter;
      if (dt >= -0.05 && dt <= 0.75) {
        const decay = Math.exp(-Math.max(0, dt) * 5.2);
        camX = Math.sin(tSec * 62) * 16 * decay;
        camY = Math.cos(tSec * 53) * 11 * decay;
        camRotRad = Math.sin(tSec * 41) * 0.014 * decay;
        if (dt >= 0 && dt < 0.28) {
          flashAlpha = (1 - dt / 0.28) * 0.26;
        }
      }
      break;
    }
  }

  const drawLayerImage = (
    img: HTMLImageElement | undefined,
    move: [number, number],
    scalePair: [number, number] | undefined,
    depthZoomMul: number
  ) => {
    if (!img) return;
    const dx = lerp(0, move[0], eased);
    const dy = lerp(0, move[1], eased);
    const layerScale = scalePair
      ? lerp(scalePair[0], scalePair[1], eased)
      : 1;
    const totalZoom = camZoom * extraZoom * layerScale * depthZoomMul;

    ctx.save();
    ctx.translate(WIDTH / 2 + camX + extraOffsetX + dx, HEIGHT / 2 + camY + dy);
    if (camRotRad !== 0) ctx.rotate(camRotRad);
    ctx.scale(totalZoom, totalZoom);
    ctx.drawImage(img, -WIDTH / 2, -HEIGHT / 2, WIDTH, HEIGHT);
    ctx.restore();
  };

  ctx.save();
  ctx.globalAlpha = clamp(opacity, 0, 1);

  drawLayerImage(layer.bg, beat.bgMove || [-14, 0], undefined, 1.0);
  drawLayerImage(layer.mid, beat.midMove || [-26, 0], undefined, 1.02);
  drawLayerImage(
    layer.subject,
    beat.subjectMove || [20, -6],
    beat.subjectScale || [1.0, 1.06],
    1.03
  );

  if (layer.fx) {
    const fxPulse = 0.78 + 0.22 * Math.sin(tSec * 9);
    ctx.save();
    ctx.globalAlpha = clamp(opacity * fxPulse, 0, 1);
    drawLayerImage(
      layer.fx,
      beat.subjectMove || [20, -6],
      beat.subjectScale || [1.0, 1.08],
      1.04
    );
    ctx.restore();
  }

  if (flashAlpha > 0.01) {
    ctx.fillStyle = `rgba(255, 250, 220, ${flashAlpha})`;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
  }

  ctx.restore();
}

function sampleImageKeyframes(
  keyframes: ImageMotionKeyframe[],
  tSec: number
): ImageMotionKeyframe {
  if (keyframes.length === 0) {
    return { t: tSec, zoom: 1.08, panX: 0, panY: 0, tiltDeg: 0, exposure: 1.0 };
  }
  if (tSec <= keyframes[0].t) return keyframes[0];
  if (tSec >= keyframes[keyframes.length - 1].t) {
    return keyframes[keyframes.length - 1];
  }

  for (let i = 0; i < keyframes.length - 1; i++) {
    const a = keyframes[i];
    const b = keyframes[i + 1];
    if (tSec >= a.t && tSec <= b.t) {
      const span = Math.max(0.001, b.t - a.t);
      const u = smoothstep((tSec - a.t) / span);
      return {
        t: tSec,
        zoom: lerp(a.zoom, b.zoom, u),
        panX: lerp(a.panX, b.panX, u),
        panY: lerp(a.panY, b.panY, u),
        tiltDeg: lerp(a.tiltDeg, b.tiltDeg, u),
        exposure: lerp(a.exposure, b.exposure, u),
      };
    }
  }
  return keyframes[keyframes.length - 1];
}

export async function renderStoryboardOrImageTo8sVideo(
  options: StoryboardVideoRenderOptions
): Promise<StoryboardVideoRenderResult> {
  const {
    engineMode,
    storyboardSpec,
    imageMotionSpec,
    sourceImageUrl,
    onProgress,
    onCanvasMount,
    signal,
  } = options;

  const throwIfAborted = () => {
    if (signal?.aborted) {
      const err: any = new Error("Video rendering cancelled");
      err.name = "AbortError";
      throw err;
    }
  };

  throwIfAborted();

  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  canvas.className = "w-full h-full object-cover block";
  onCanvasMount?.(canvas);

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("HTML5 2D canvas context unavailable.");
  }

  // Emit immediate initial progress so UI never hangs at 0%
  onProgress?.(4, 0);
  await waitPaintOrTick();
  throwIfAborted();

  const revokeUrls: string[] = [];
  const isImageToVideo =
    engineMode === "image_to_video" || (Boolean(imageMotionSpec) && !storyboardSpec);

  let rasterBeats: RasterizedBeatLayers[] = [];
  let sourceImage: HTMLImageElement | null = null;
  let particles: ParticleSeed[] = [];

  try {
    if (isImageToVideo && imageMotionSpec) {
      const resolvedSrc = sourceImageUrl || imageMotionSpec.sourceImageUrl;
      if (!resolvedSrc) {
        throw new Error("Source image is missing for image-to-video animation.");
      }
      sourceImage = await loadRasterImage(resolvedSrc);
      particles = createParticleSeeds(imageMotionSpec.atmosphere);
      onProgress?.(14, 0);
    } else if (storyboardSpec) {
      const totalBeats = Math.max(1, storyboardSpec.beats.length);
      for (let i = 0; i < storyboardSpec.beats.length; i++) {
        throwIfAborted();
        const beat = storyboardSpec.beats[i];
        const [bg, mid, subject, fx] = await Promise.all([
          loadSvgImage(beat.backgroundSvg, revokeUrls),
          loadSvgImage(beat.midgroundSvg, revokeUrls),
          loadSvgImage(beat.subjectSvg, revokeUrls),
          beat.fxSvg ? loadSvgImage(beat.fxSvg, revokeUrls) : Promise.resolve(undefined),
        ]);
        rasterBeats.push({ beat, bg, mid, subject, fx });
        const prepPct = Math.round(4 + ((i + 1) / totalBeats) * 10);
        onProgress?.(prepPct, 0);
      }
      particles = createParticleSeeds(storyboardSpec.atmosphere);
    } else {
      throw new Error("No storyboard or image motion specification provided.");
    }

    throwIfAborted();

    const renderFrameAtTime = (tSec: number) => {
      ctx.clearRect(0, 0, WIDTH, HEIGHT);
      ctx.fillStyle = "#060a14";
      ctx.fillRect(0, 0, WIDTH, HEIGHT);

      if (isImageToVideo && imageMotionSpec && sourceImage) {
        const kf = sampleImageKeyframes(imageMotionSpec.keyframes, tSec);
        const imgW = sourceImage.naturalWidth || WIDTH;
        const imgH = sourceImage.naturalHeight || HEIGHT;
        const coverScale = Math.max(WIDTH / imgW, HEIGHT / imgH);
        const drawW = imgW * coverScale;
        const drawH = imgH * coverScale;

        const [fx, fy] = imageMotionSpec.focalPoint || [0.5, 0.5];
        const anchorOffsetX = (0.5 - fx) * drawW * 0.24;
        const anchorOffsetY = (0.5 - fy) * drawH * 0.24;

        ctx.save();
        if (Math.abs(kf.exposure - 1) > 0.005) {
          ctx.filter = `brightness(${kf.exposure.toFixed(3)}) contrast(1.04) saturate(1.08)`;
        }
        ctx.translate(
          WIDTH / 2 + kf.panX * WIDTH + anchorOffsetX * (kf.zoom - 1),
          HEIGHT / 2 + kf.panY * HEIGHT + anchorOffsetY * (kf.zoom - 1)
        );
        ctx.rotate((kf.tiltDeg * Math.PI) / 180);
        ctx.scale(kf.zoom, kf.zoom);
        ctx.drawImage(sourceImage, -drawW / 2, -drawH / 2, drawW, drawH);
        ctx.restore();

        // Diagonal volumetric light sweep
        if (imageMotionSpec.lightingSweep) {
          const sweepX = lerp(-WIDTH * 0.45, WIDTH * 1.45, tSec / DURATION_SEC);
          ctx.save();
          ctx.globalCompositeOperation = "screen";
          const beam = ctx.createLinearGradient(sweepX - 240, 0, sweepX + 240, HEIGHT);
          beam.addColorStop(0, "rgba(255, 255, 255, 0)");
          beam.addColorStop(0.5, "rgba(254, 243, 199, 0.14)");
          beam.addColorStop(1, "rgba(255, 255, 255, 0)");
          ctx.fillStyle = beam;
          ctx.fillRect(0, 0, WIDTH, HEIGHT);
          ctx.restore();
        }

        drawAtmosphereParticles(ctx, imageMotionSpec.atmosphere, particles, tSec);
        applyColorGradeAndVignette(ctx, imageMotionSpec.colorGrade);

        const activeCaption = (imageMotionSpec.captions || []).find(
          (c) => tSec >= c.tStart && tSec <= c.tEnd
        );
        if (activeCaption) {
          drawCaptionOverlay(ctx, activeCaption.text, 0.9);
        }
        return;
      }

      if (storyboardSpec && rasterBeats.length > 0) {
        let activeIdx = rasterBeats.findIndex(
          (b) => tSec >= b.beat.tStart && tSec <= b.beat.tEnd
        );
        if (activeIdx === -1) {
          activeIdx = tSec <= rasterBeats[0].beat.tStart ? 0 : rasterBeats.length - 1;
        }

        const currentLayer = rasterBeats[activeIdx];
        const prevLayer = activeIdx > 0 ? rasterBeats[activeIdx - 1] : null;
        const transitionWindow = 0.42;
        const sinceStart = tSec - currentLayer.beat.tStart;

        if (prevLayer && sinceStart < transitionWindow) {
          const p = smoothstep(sinceStart / transitionWindow);
          const tr = currentLayer.beat.transition;

          if (tr === "whip_pan") {
            drawStoryboardBeatFrame(ctx, prevLayer, tSec, 1 - p, -p * 260, 1.03);
            drawStoryboardBeatFrame(ctx, currentLayer, tSec, p, (1 - p) * 260, 1.03);
          } else if (tr === "zoom_burst") {
            drawStoryboardBeatFrame(ctx, prevLayer, tSec, 1 - p, 0, 1 + p * 0.25);
            drawStoryboardBeatFrame(ctx, currentLayer, tSec, p, 0, 1.18 - p * 0.18);
          } else if (tr === "fade") {
            drawStoryboardBeatFrame(ctx, prevLayer, tSec, Math.max(0, 1 - p * 2), 0, 1);
            drawStoryboardBeatFrame(ctx, currentLayer, tSec, Math.max(0, (p - 0.35) / 0.65), 0, 1);
          } else {
            drawStoryboardBeatFrame(ctx, prevLayer, tSec, 1 - p, 0, 1);
            drawStoryboardBeatFrame(ctx, currentLayer, tSec, p, 0, 1);
          }
        } else {
          drawStoryboardBeatFrame(ctx, currentLayer, tSec, 1, 0, 1);
        }

        drawAtmosphereParticles(ctx, storyboardSpec.atmosphere, particles, tSec);
        applyColorGradeAndVignette(ctx, storyboardSpec.colorGrade);

        if (currentLayer.beat.caption) {
          const fadeIn = clamp((tSec - currentLayer.beat.tStart) / 0.35, 0, 1);
          const fadeOut = clamp((currentLayer.beat.tEnd - tSec) / 0.35, 0, 1);
          drawCaptionOverlay(ctx, currentLayer.beat.caption, Math.min(fadeIn, fadeOut));
        }
      }
    };

    const encodeWebCodecsMp4 = async (): Promise<StoryboardVideoRenderResult | null> => {
      const encoderConfig = await findSupportedH264Config(WIDTH, HEIGHT, FPS);
      if (!encoderConfig) return null;

      throwIfAborted();

      const target = new ArrayBufferTarget();
      const muxer = new Muxer({
        target,
        video: {
          codec: "avc",
          width: WIDTH,
          height: HEIGHT,
          frameRate: FPS,
        },
        fastStart: "in-memory",
      });

      let encoderError: Error | null = null;
      const encoder = new VideoEncoder({
        output: (chunk, meta) => {
          muxer.addVideoChunk(chunk, meta);
        },
        error: (err) => {
          encoderError = err instanceof Error ? err : new Error(String(err));
        },
      });

      encoder.configure(encoderConfig);

      try {
        const frameDurationUs = Math.round(1_000_000 / FPS);
        for (let frameIdx = 0; frameIdx < TOTAL_FRAMES; frameIdx++) {
          throwIfAborted();
          if (encoderError) throw encoderError;

          const tSec = (frameIdx / TOTAL_FRAMES) * DURATION_SEC;
          renderFrameAtTime(tSec);

          const timestampUs = Math.round((frameIdx * 1_000_000) / FPS);
          const videoFrame = new VideoFrame(canvas, {
            timestamp: timestampUs,
            duration: frameDurationUs,
          });
          try {
            encoder.encode(videoFrame, { keyFrame: frameIdx % 30 === 0 });
          } finally {
            videoFrame.close();
          }

          while (encoder.encodeQueueSize > 8) {
            await waitPaintOrTick();
            throwIfAborted();
          }

          if (frameIdx % 3 === 0 || frameIdx === TOTAL_FRAMES - 1) {
            const pct = Math.min(99, Math.round(15 + ((frameIdx + 1) / TOTAL_FRAMES) * 84));
            onProgress?.(pct, Math.min(DURATION_SEC, tSec));
            await waitPaintOrTick();
          }
        }

        await encoder.flush();
        if (encoderError) throw encoderError;
        muxer.finalize();

        const blob = new Blob([target.buffer], { type: "video/mp4" });
        const videoUrl = URL.createObjectURL(blob);
        onProgress?.(100, DURATION_SEC);
        return {
          videoUrl,
          mimeType: "video/mp4",
          durationSec: DURATION_SEC,
        };
      } finally {
        try {
          if (encoder.state !== "closed") encoder.close();
        } catch {
          // ignore
        }
      }
    };

    const recordWithMediaRecorder = (): Promise<StoryboardVideoRenderResult> => {
      const mimeType = pickSupportedRecorderMimeType();
      const stream =
        typeof canvas.captureStream === "function" ? canvas.captureStream(FPS) : null;
      if (!stream || typeof MediaRecorder === "undefined") {
        throw new Error("Browser MediaRecorder or canvas.captureStream is unavailable.");
      }

      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4_000_000 })
        : new MediaRecorder(stream);

      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };

      const cleanupFns: Array<() => void> = [];

      return new Promise<StoryboardVideoRenderResult>((resolve, reject) => {
        let rafId = 0;
        let finished = false;
        const startMs = performance.now();
        const totalMs = DURATION_SEC * 1000;

        const abortHandler = () => {
          if (finished) return;
          finished = true;
          cancelAnimationFrame(rafId);
          try {
            if (recorder.state !== "inactive") recorder.stop();
          } catch {
            // ignore
          }
          stream.getTracks().forEach((tr) => tr.stop());
          const err: any = new Error("Video rendering cancelled");
          err.name = "AbortError";
          reject(err);
        };

        if (signal) {
          if (signal.aborted) {
            abortHandler();
            return;
          }
          signal.addEventListener("abort", abortHandler, { once: true });
          cleanupFns.push(() => signal.removeEventListener("abort", abortHandler));
        }

        recorder.onerror = () => {
          if (finished) return;
          finished = true;
          cancelAnimationFrame(rafId);
          cleanupFns.forEach((fn) => fn());
          stream.getTracks().forEach((tr) => tr.stop());
          reject(new Error("MediaRecorder failed while encoding video."));
        };

        recorder.onstop = () => {
          if (finished) return;
          finished = true;
          cancelAnimationFrame(rafId);
          cleanupFns.forEach((fn) => fn());
          stream.getTracks().forEach((tr) => tr.stop());

          const resolvedType = recorder.mimeType || mimeType || "video/webm";
          const blob = new Blob(chunks, { type: resolvedType });
          const videoUrl = URL.createObjectURL(blob);
          onProgress?.(100, DURATION_SEC);
          resolve({
            videoUrl,
            mimeType: resolvedType,
            durationSec: DURATION_SEC,
          });
        };

        recorder.start(250);

        const tick = () => {
          if (finished) return;
          const elapsedMs = performance.now() - startMs;
          const elapsedSec = Math.min(DURATION_SEC, elapsedMs / 1000);
          renderFrameAtTime(elapsedSec);
          const pct = Math.min(99, Math.round(15 + (elapsedMs / totalMs) * 84));
          onProgress?.(pct, elapsedSec);

          if (elapsedMs >= totalMs) {
            try {
              if (recorder.state !== "inactive") recorder.stop();
            } catch (err) {
              if (!finished) {
                finished = true;
                cleanupFns.forEach((fn) => fn());
                stream.getTracks().forEach((tr) => tr.stop());
                reject(err);
              }
            }
            return;
          }
          rafId = requestAnimationFrame(tick);
        };

        rafId = requestAnimationFrame(tick);
      });
    };

    try {
      const mp4Result = await encodeWebCodecsMp4();
      if (mp4Result) return mp4Result;
    } catch (err: any) {
      if (err?.name === "AbortError" || signal?.aborted) throw err;
      console.warn(
        "[Imbris Storyboard Video] WebCodecs MP4 unavailable, falling back to MediaRecorder:",
        err
      );
    }

    throwIfAborted();
    return await recordWithMediaRecorder();
  } finally {
    for (const url of revokeUrls) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
  }
}
