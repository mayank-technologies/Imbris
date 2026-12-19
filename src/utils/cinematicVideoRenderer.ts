/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import type {
  CinematicAtmosphereType,
  CinematicCameraMove,
  CinematicVideoBeat,
  CinematicVideoSpec,
  CinematicVisualBible,
} from "../types";
import { synthesizeCinematicAudioBuffer } from "./cinematicAudioEngine";

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load scene keyframe image."));
    img.src = src;
  });
}

function easeInOutSine(t: number): number {
  return -(Math.cos(Math.PI * Math.max(0, Math.min(1, t))) - 1) / 2;
}

interface Particle {
  x: number;
  y: number;
  size: number;
  speedX: number;
  speedY: number;
  alpha: number;
}

function seedParticles(count: number, kind: CinematicAtmosphereType): Particle[] {
  const out: Particle[] = [];
  for (let i = 0; i < count; i++) {
    if (kind === "rain") {
      out.push({
        x: Math.random(),
        y: Math.random(),
        size: 14 + Math.random() * 18,
        speedX: -0.05,
        speedY: 0.9 + Math.random() * 0.45,
        alpha: 0.14 + Math.random() * 0.2,
      });
    } else if (kind === "embers") {
      out.push({
        x: Math.random(),
        y: Math.random(),
        size: 1.8 + Math.random() * 3.2,
        speedX: (Math.random() - 0.5) * 0.04,
        speedY: -0.08 - Math.random() * 0.08,
        alpha: 0.35 + Math.random() * 0.45,
      });
    } else if (kind === "mist") {
      out.push({
        x: Math.random(),
        y: 0.35 + Math.random() * 0.65,
        size: 0.22 + Math.random() * 0.28,
        speedX: 0.015 + Math.random() * 0.015,
        speedY: 0,
        alpha: 0.06 + Math.random() * 0.07,
      });
    } else {
      out.push({
        x: Math.random(),
        y: Math.random(),
        size: 1.2 + Math.random() * 2.4,
        speedX: (Math.random() - 0.5) * 0.02,
        speedY: -0.015 - Math.random() * 0.02,
        alpha: 0.18 + Math.random() * 0.28,
      });
    }
  }
  return out;
}

function drawCoverImageWithCamera(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  w: number,
  h: number,
  move: CinematicCameraMove,
  localT: number,
  alpha: number,
  zoomBoost = 0
) {
  const eased = easeInOutSine(localT);
  let scale = 1.04 + zoomBoost;
  let panX = 0;
  let panY = 0;

  switch (move) {
    case "push_in":
      scale += eased * 0.14;
      break;
    case "dolly_out":
      scale += (1 - eased) * 0.14;
      break;
    case "pan_left":
      scale += 0.09;
      panX = (0.5 - eased) * w * 0.07;
      break;
    case "pan_right":
      scale += 0.09;
      panX = (eased - 0.5) * w * 0.07;
      break;
    case "crane_up":
      scale += 0.09;
      panY = (0.5 - eased) * h * 0.065;
      break;
    case "drift":
    default:
      scale += 0.06 + Math.sin(eased * Math.PI) * 0.04;
      panX = (eased - 0.5) * w * 0.04;
      panY = Math.sin(eased * Math.PI) * h * 0.025;
      break;
  }

  const iw = img.naturalWidth || img.width || w;
  const ih = img.naturalHeight || img.height || h;
  const imgAspect = iw / Math.max(1, ih);
  const canvasAspect = w / Math.max(1, h);

  let drawW = w;
  let drawH = h;
  if (imgAspect > canvasAspect) {
    drawH = h;
    drawW = h * imgAspect;
  } else {
    drawW = w;
    drawH = w / imgAspect;
  }

  drawW *= scale;
  drawH *= scale;

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.translate(w / 2 + panX, h / 2 + panY);
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
}

function drawAtmosphere(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  kind: CinematicAtmosphereType,
  particles: Particle[],
  tSec: number
) {
  if (kind === "none") return;

  ctx.save();
  if (kind === "sunbeams") {
    const shift = Math.sin(tSec * 0.35) * w * 0.04;
    const grad = ctx.createLinearGradient(w * 0.1 + shift, 0, w * 0.65 + shift, h);
    grad.addColorStop(0, "rgba(255, 224, 160, 0.14)");
    grad.addColorStop(0.5, "rgba(255, 210, 140, 0.05)");
    grad.addColorStop(1, "rgba(255, 210, 140, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
    return;
  }

  if (kind === "mist") {
    for (const p of particles) {
      const px = ((p.x + p.speedX * tSec) % 1.4) - 0.2;
      const rad = w * p.size;
      const grad = ctx.createRadialGradient(px * w, p.y * h, 0, px * w, p.y * h, rad);
      grad.addColorStop(0, `rgba(241, 245, 249, ${p.alpha})`);
      grad.addColorStop(1, "rgba(241, 245, 249, 0)");
      ctx.fillStyle = grad;
      ctx.fillRect(px * w - rad, p.y * h - rad, rad * 2, rad * 2);
    }
    ctx.restore();
    return;
  }

  if (kind === "rain") {
    ctx.strokeStyle = "rgba(226, 232, 240, 0.32)";
    ctx.lineWidth = Math.max(1, w / 900);
    for (const p of particles) {
      const px = ((p.x + p.speedX * tSec) % 1 + 1) % 1;
      const py = ((p.y + p.speedY * tSec) % 1 + 1) % 1;
      ctx.globalAlpha = p.alpha;
      ctx.beginPath();
      ctx.moveTo(px * w, py * h);
      ctx.lineTo(px * w - 4, py * h + p.size);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  // embers or dust
  ctx.fillStyle = kind === "embers" ? "#fb923c" : "#fde68a";
  for (const p of particles) {
    const px = ((p.x + p.speedX * tSec) % 1 + 1) % 1;
    const py = ((p.y + p.speedY * tSec) % 1 + 1) % 1;
    ctx.globalAlpha = p.alpha * (0.65 + 0.35 * Math.sin(tSec * 2 + p.x * 12));
    ctx.beginPath();
    ctx.arc(px * w, py * h, p.size * (w / 1000), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawColorGradeAndVignette(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  grade: CinematicVisualBible["colorGrade"]
) {
  ctx.save();
  if (grade === "golden_hour" || grade === "warm_cinema") {
    ctx.fillStyle = "rgba(245, 158, 11, 0.045)";
    ctx.fillRect(0, 0, w, h);
  } else if (grade === "moonlit_teal") {
    ctx.fillStyle = "rgba(14, 165, 233, 0.05)";
    ctx.fillRect(0, 0, w, h);
  } else if (grade === "neon_dusk") {
    ctx.fillStyle = "rgba(139, 92, 246, 0.05)";
    ctx.fillRect(0, 0, w, h);
  }

  const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.34, w / 2, h / 2, Math.max(w, h) * 0.72);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, "rgba(2,6,23,0.34)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

function drawCaption(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  text: string,
  localT: number
) {
  if (!text) return;
  const fade = localT < 0.12 ? localT / 0.12 : localT > 0.88 ? (1 - localT) / 0.12 : 1;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, fade));
  const fontSize = Math.round(Math.max(18, Math.min(44, h * 0.042)));
  ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  const y = h - Math.round(h * 0.075);

  ctx.shadowColor = "rgba(0, 0, 0, 0.72)";
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = "#ffffff";
  ctx.fillText(text, w / 2, y, w * 0.84);
  ctx.restore();
}

export interface RenderedCinematicVideo {
  blob: Blob;
  mimeType: string;
  extension: "mp4" | "webm";
  hasAudio: boolean;
}

/**
 * Renders a CinematicVideoSpec into a real downloadable MP4 (H.264 + AAC audio when supported
 * by WebCodecs) with seamless fallback to WebM (with live audio track) when needed.
 */
export async function renderCinematicVideoToBlob(params: {
  spec: CinematicVideoSpec;
  signal?: AbortSignal;
  onProgress?: (pct: number, stageText: string) => void;
}): Promise<RenderedCinematicVideo> {
  const { spec, signal, onProgress } = params;
  const readyBeats: CinematicVideoBeat[] = spec.beats.filter(
    (b) => b.status === "ready" && Boolean(b.imageDataUrl)
  );
  if (readyBeats.length === 0) {
    throw new Error("No ready scene frames available to render.");
  }

  onProgress?.(5, "Loading scene keyframes...");
  const loadedImages = await Promise.all(readyBeats.map((b) => loadImage(b.imageDataUrl!)));

  // Normalize timeline cleanly across whichever beats succeeded (seamless even on partial recovery)
  const durationSec = Math.max(3, spec.durationSec);
  const segLen = durationSec / readyBeats.length;
  const timeline = readyBeats.map((beat, idx) => ({
    beat,
    img: loadedImages[idx],
    tStart: idx * segLen,
    tEnd: idx === readyBeats.length - 1 ? durationSec : (idx + 1) * segLen,
    particles: seedParticles(beat.atmosphere === "mist" ? 8 : beat.atmosphere === "rain" ? 95 : 42, beat.atmosphere),
  }));

  // Stage 4: Synthesize synced stereo audio buffer (if enabled)
  let audioBuffer: AudioBuffer | null = null;
  if (spec.audioPlan.enabled && spec.audioPlan.mood !== "silence") {
    onProgress?.(12, "Synthesizing synced ambient audio & SFX...");
    try {
      audioBuffer = await synthesizeCinematicAudioBuffer(spec.audioPlan, durationSec);
    } catch {
      audioBuffer = null;
    }
  }

  const w = spec.width;
  const h = spec.height;
  const fps = spec.fps || 24;
  const totalFrames = Math.ceil(durationSec * fps);

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable.");
  }

  const renderFrameAt = (tSec: number) => {
    ctx.fillStyle = "#020617";
    ctx.fillRect(0, 0, w, h);

    // Find current active beat
    let curIdx = timeline.findIndex((seg) => tSec >= seg.tStart && tSec < seg.tEnd);
    if (curIdx === -1) curIdx = timeline.length - 1;
    const cur = timeline[curIdx];
    const segDur = Math.max(0.5, cur.tEnd - cur.tStart);
    const localT = (tSec - cur.tStart) / segDur;

    const transDur = Math.min(0.85, segDur * 0.25);
    const inTransition = curIdx > 0 && tSec - cur.tStart < transDur;

    if (inTransition) {
      const prev = timeline[curIdx - 1];
      const u = (tSec - cur.tStart) / transDur;
      if (cur.beat.transition === "dip_black") {
        if (u < 0.5) {
          drawCoverImageWithCamera(ctx, prev.img, w, h, prev.beat.cameraMove, 1, 1 - u * 2);
        } else {
          drawCoverImageWithCamera(ctx, cur.img, w, h, cur.beat.cameraMove, localT, (u - 0.5) * 2);
        }
      } else {
        const zoomBoost = cur.beat.transition === "zoom_blur" ? (1 - u) * 0.08 : 0;
        drawCoverImageWithCamera(ctx, prev.img, w, h, prev.beat.cameraMove, 1, 1 - u, zoomBoost * 0.6);
        drawCoverImageWithCamera(ctx, cur.img, w, h, cur.beat.cameraMove, localT, u, zoomBoost);
      }
    } else {
      drawCoverImageWithCamera(ctx, cur.img, w, h, cur.beat.cameraMove, localT, 1);
    }

    drawAtmosphere(ctx, w, h, cur.beat.atmosphere, cur.particles, tSec);
    drawColorGradeAndVignette(ctx, w, h, spec.visualBible.colorGrade);
    if (spec.captionsEnabled && cur.beat.caption) {
      drawCaption(ctx, w, h, cur.beat.caption, localT);
    }
  };

  // Tier 1: WebCodecs H.264 + AAC MP4 via mp4-muxer
  const hasWebCodecsVideo =
    typeof window !== "undefined" &&
    "VideoEncoder" in window &&
    "VideoFrame" in window;

  if (hasWebCodecsVideo) {
    try {
      const videoConfig: VideoEncoderConfig = {
        codec: w >= 1920 || h >= 1920 ? "avc1.640028" : "avc1.4d002a",
        width: w,
        height: h,
        bitrate: w >= 1920 || h >= 1920 ? 6_500_000 : 3_800_000,
        framerate: fps,
      };
      const vSupport = await VideoEncoder.isConfigSupported(videoConfig);
      if (vSupport.supported) {
        let canMuxAudio = false;
        let audioConfig: AudioEncoderConfig | null = null;
        if (audioBuffer && "AudioEncoder" in window && "AudioData" in window) {
          audioConfig = {
            codec: "mp4a.40.2",
            numberOfChannels: 2,
            sampleRate: audioBuffer.sampleRate,
            bitrate: 128_000,
          };
          const aSupport = await AudioEncoder.isConfigSupported(audioConfig);
          canMuxAudio = Boolean(aSupport.supported);
        }

        const target = new ArrayBufferTarget();
        const muxer = new Muxer({
          target,
          video: { codec: "avc", width: w, height: h },
          ...(canMuxAudio && audioConfig
            ? {
                audio: {
                  codec: "aac",
                  numberOfChannels: 2,
                  sampleRate: audioConfig.sampleRate,
                },
              }
            : {}),
          fastStart: "in-memory",
        });

        const videoEncoder = new VideoEncoder({
          output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
          error: (e) => console.error("[Imbris VideoEncoder]", e),
        });
        videoEncoder.configure(videoConfig);

        let audioEncoder: AudioEncoder | null = null;
        if (canMuxAudio && audioConfig && audioBuffer) {
          audioEncoder = new AudioEncoder({
            output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
            error: (e) => console.error("[Imbris AudioEncoder]", e),
          });
          audioEncoder.configure(audioConfig);

          // Feed planar f32 audio in ~2048-frame chunks
          const ch0 = audioBuffer.getChannelData(0);
          const ch1 = audioBuffer.getChannelData(1);
          const sr = audioBuffer.sampleRate;
          const chunkSize = 2048;
          for (let offset = 0; offset < audioBuffer.length; offset += chunkSize) {
            const count = Math.min(chunkSize, audioBuffer.length - offset);
            const planar = new Float32Array(count * 2);
            planar.set(ch0.subarray(offset, offset + count), 0);
            planar.set(ch1.subarray(offset, offset + count), count);
            const aData = new AudioData({
              format: "f32-planar",
              sampleRate: sr,
              numberOfFrames: count,
              numberOfChannels: 2,
              timestamp: Math.round((offset / sr) * 1_000_000),
              data: planar,
            });
            audioEncoder.encode(aData);
            aData.close();
          }
          await audioEncoder.flush();
          audioEncoder.close();
        }

        const frameDurUs = Math.round(1_000_000 / fps);
        for (let f = 0; f < totalFrames; f++) {
          if (signal?.aborted) {
            videoEncoder.close();
            throw Object.assign(new Error("Render canceled."), { name: "AbortError" });
          }
          const tSec = f / fps;
          renderFrameAt(tSec);

          const frame = new VideoFrame(canvas, {
            timestamp: f * frameDurUs,
            duration: frameDurUs,
          });
          videoEncoder.encode(frame, { keyFrame: f % (fps * 2) === 0 });
          frame.close();

          if (f % 6 === 0 || f === totalFrames - 1) {
            const pct = 18 + Math.round(((f + 1) / totalFrames) * 78);
            onProgress?.(pct, `Encoding MP4 frame ${f + 1}/${totalFrames}...`);
            await new Promise((r) => setTimeout(r, 0));
          }
        }

        await videoEncoder.flush();
        videoEncoder.close();
        muxer.finalize();
        onProgress?.(100, "Video ready");

        return {
          blob: new Blob([target.buffer], { type: "video/mp4" }),
          mimeType: "video/mp4",
          extension: "mp4",
          hasAudio: canMuxAudio,
        };
      }
    } catch (err: any) {
      if (err?.name === "AbortError") throw err;
      console.warn("[Imbris Video] WebCodecs MP4 fallback to WebM:", err?.message || err);
    }
  }

  // Tier 2: MediaRecorder WebM fallback (with live Web Audio track when audioBuffer exists)
  onProgress?.(20, "Encoding WebM video...");
  const stream = canvas.captureStream(fps);
  let liveAudioCtx: AudioContext | null = null;
  let hasAudio = false;

  if (audioBuffer) {
    try {
      liveAudioCtx = new AudioContext();
      const dest = liveAudioCtx.createMediaStreamDestination();
      const src = liveAudioCtx.createBufferSource();
      src.buffer = audioBuffer;
      src.connect(dest);
      dest.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));
      src.start(0);
      hasAudio = true;
    } catch {
      hasAudio = false;
    }
  }

  const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
    ? "video/webm;codecs=vp9,opus"
    : "video/webm";
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 3_000_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const donePromise = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
    recorder.onerror = () => reject(new Error("WebM recording failed."));
  });

  recorder.start();
  const startWall = performance.now();
  while (true) {
    if (signal?.aborted) {
      recorder.stop();
      liveAudioCtx?.close().catch(() => {});
      throw Object.assign(new Error("Render canceled."), { name: "AbortError" });
    }
    const elapsed = (performance.now() - startWall) / 1000;
    if (elapsed >= durationSec) break;
    renderFrameAt(elapsed);
    onProgress?.(
      20 + Math.round((elapsed / durationSec) * 78),
      `Recording video ${Math.round(elapsed)}s / ${durationSec}s...`
    );
    await new Promise((r) => setTimeout(r, 1000 / fps));
  }

  recorder.stop();
  const blob = await donePromise;
  liveAudioCtx?.close().catch(() => {});
  onProgress?.(100, "Video ready");

  return {
    blob,
    mimeType: "video/webm",
    extension: "webm",
    hasAudio,
  };
}
