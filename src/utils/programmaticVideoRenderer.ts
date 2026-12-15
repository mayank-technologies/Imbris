/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import type {
  CodeWalkthroughSpec,
  TemplateVideoSpec,
  VideoGenerationMode,
} from "../types";
import { CODE_THEMES, tokenizeCodeLine } from "./codeSyntaxHighlighter";

export interface ProgrammaticVideoRenderOptions {
  engineMode: Extract<VideoGenerationMode, "template_motion" | "code_walkthrough">;
  templateSpec?: TemplateVideoSpec;
  codeWalkthroughSpec?: CodeWalkthroughSpec;
  onProgress?: (progressPct: number, elapsedSec: number) => void;
  onCanvasMount?: (canvas: HTMLCanvasElement) => void;
  signal?: AbortSignal;
}

export interface ProgrammaticVideoRenderResult {
  videoUrl: string;
  mimeType: string;
  durationSec: number;
}

const WIDTH = 1280;
const HEIGHT = 720;
const FPS = 30;
const DURATION_SEC = 8;
const TOTAL_FRAMES = FPS * DURATION_SEC;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function easeOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = (text || "").split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";

  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = w;
      if (lines.length >= maxLines) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = (hex || "#C96A3D").replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return `rgba(201, 106, 61, ${alpha})`;
  return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${alpha})`;
}

function renderTemplateFrame(
  ctx: CanvasRenderingContext2D,
  spec: TemplateVideoSpec,
  tSec: number
) {
  const { variables, slides, metrics, layout } = spec;
  const bg = variables.backgroundColor || "#090f1d";
  const accent = variables.accentColor || "#C96A3D";
  const primary = variables.primaryColor || "#f8fafc";

  // 1. Background + soft animated radial glow
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  const driftX = WIDTH * (0.28 + 0.44 * (0.5 + 0.5 * Math.sin(tSec * 0.65)));
  const glow = ctx.createRadialGradient(driftX, HEIGHT * 0.25, 20, driftX, HEIGHT * 0.25, 580);
  glow.addColorStop(0, hexToRgba(accent, 0.24));
  glow.addColorStop(0.55, hexToRgba("#38bdf8", 0.08));
  glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Subtle architectural grid
  ctx.save();
  ctx.strokeStyle = "rgba(148, 163, 184, 0.06)";
  ctx.lineWidth = 1;
  for (let x = 64; x < WIDTH; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, HEIGHT);
    ctx.stroke();
  }
  for (let y = 64; y < HEIGHT; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(WIDTH, y);
    ctx.stroke();
  }
  ctx.restore();

  // Top Header Bar
  ctx.save();
  ctx.fillStyle = hexToRgba(accent, 0.16);
  drawRoundedRect(ctx, 64, 48, 260, 34, 8);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(accent, 0.45);
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = accent;
  ctx.font = '600 13px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textBaseline = "middle";
  ctx.fillText((variables.badgeText || "PROGRAMMATIC VIDEO").slice(0, 28), 80, 65);

  ctx.fillStyle = "rgba(148, 163, 184, 0.85)";
  ctx.font = '500 13px "JetBrains Mono", monospace';
  ctx.textAlign = "right";
  ctx.fillText(`t = ${tSec.toFixed(2)}s / 8.00s`, WIDTH - 64, 65);
  ctx.restore();

  // Determine active slide (0..slides.length-1)
  const safeSlides = slides.length > 0 ? slides : [
    { kicker: "01 · Scene", heading: variables.headline, body: variables.subtitle },
  ];
  const slideDur = DURATION_SEC / safeSlides.length;
  const slideIdx = Math.min(safeSlides.length - 1, Math.floor(tSec / slideDur));
  const localT = clamp((tSec - slideIdx * slideDur) / 0.55, 0, 1);
  const enterEase = easeOutCubic(localT);
  const slide = safeSlides[slideIdx];

  const isChartLayout = layout === "data_chart" || layout === "kinetic_stats";
  const leftColWidth = isChartLayout ? 560 : 740;

  // Left Column: Active Slide Headline & Narrative
  ctx.save();
  ctx.globalAlpha = clamp(enterEase * 1.15, 0.1, 1);
  const yOffset = (1 - enterEase) * 26;

  ctx.fillStyle = accent;
  ctx.font = '600 16px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(slide.kicker, 64, 152 + yOffset);

  ctx.fillStyle = primary;
  ctx.font = '700 46px "Plus Jakarta Sans", system-ui, sans-serif';
  const headingLines = wrapLines(ctx, slideIdx === 0 ? variables.headline : slide.heading, leftColWidth, 3);
  headingLines.forEach((line, i) => {
    ctx.fillText(line, 64, 212 + yOffset + i * 56);
  });

  const bodyStartY = 212 + headingLines.length * 56 + 24 + yOffset;
  ctx.fillStyle = "rgba(203, 213, 225, 0.9)";
  ctx.font = '400 22px "DM Sans", system-ui, sans-serif';
  const bodyLines = wrapLines(ctx, slideIdx === 0 ? variables.subtitle : slide.body, leftColWidth, 4);
  bodyLines.forEach((line, i) => {
    ctx.fillText(line, 64, bodyStartY + i * 34);
  });

  if (slide.highlight) {
    ctx.fillStyle = "rgba(15, 23, 42, 0.8)";
    drawRoundedRect(ctx, 64, bodyStartY + bodyLines.length * 34 + 26, 220, 40, 10);
    ctx.fill();
    ctx.strokeStyle = "rgba(148, 163, 184, 0.25)";
    ctx.stroke();
    ctx.fillStyle = primary;
    ctx.font = '600 14px "JetBrains Mono", monospace';
    ctx.textBaseline = "middle";
    ctx.fillText(slide.highlight, 82, bodyStartY + bodyLines.length * 34 + 46);
  }
  ctx.restore();

  // Right Panel: Animated Data Bars / KPI Cards
  const panelX = isChartLayout ? 670 : 840;
  const panelW = WIDTH - panelX - 64;
  const panelY = 128;
  const panelH = 480;

  ctx.save();
  ctx.fillStyle = "rgba(17, 25, 46, 0.82)";
  drawRoundedRect(ctx, panelX, panelY, panelW, panelH, 20);
  ctx.fill();
  ctx.strokeStyle = "rgba(148, 163, 184, 0.2)";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = "rgba(148, 163, 184, 0.9)";
  ctx.font = '600 13px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(isChartLayout ? "LIVE METRICS" : "SCENE VARIABLES", panelX + 26, panelY + 34);

  const safeMetrics = metrics.slice(0, 4);
  const maxVal = Math.max(1, ...safeMetrics.map((m) => m.value || 1));

  safeMetrics.forEach((m, idx) => {
    const rowY = panelY + 72 + idx * 96;
    const barProgress = easeOutCubic(clamp((tSec - idx * 0.35) / 1.4, 0, 1));
    const barColor = m.color || accent;

    ctx.fillStyle = "#e2e8f0";
    ctx.font = '600 16px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(m.label.slice(0, 24), panelX + 26, rowY + 14);

    ctx.fillStyle = barColor;
    ctx.font = '700 18px "JetBrains Mono", monospace';
    ctx.textAlign = "right";
    ctx.fillText(m.displayValue, panelX + panelW - 26, rowY + 14);
    ctx.textAlign = "left";

    // Bar track
    const trackW = panelW - 52;
    ctx.fillStyle = "rgba(30, 41, 59, 0.9)";
    drawRoundedRect(ctx, panelX + 26, rowY + 36, trackW, 18, 9);
    ctx.fill();

    // Animated fill
    const fillW = Math.max(12, trackW * (clamp(m.value / maxVal, 0.08, 1) * barProgress));
    ctx.fillStyle = barColor;
    drawRoundedRect(ctx, panelX + 26, rowY + 36, fillW, 18, 9);
    ctx.fill();
  });
  ctx.restore();

  // Bottom Timeline Strip
  ctx.save();
  ctx.fillStyle = "rgba(148, 163, 184, 0.7)";
  ctx.font = '500 13px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(variables.footerText || spec.title, 64, HEIGHT - 48);

  const barX = 64;
  const barY = HEIGHT - 28;
  const barW = WIDTH - 128;
  ctx.fillStyle = "rgba(30, 41, 59, 0.9)";
  drawRoundedRect(ctx, barX, barY, barW, 6, 3);
  ctx.fill();

  ctx.fillStyle = accent;
  drawRoundedRect(ctx, barX, barY, Math.max(8, barW * (tSec / DURATION_SEC)), 6, 3);
  ctx.fill();
  ctx.restore();
}

function renderCodeWalkthroughFrame(
  ctx: CanvasRenderingContext2D,
  spec: CodeWalkthroughSpec,
  tSec: number
) {
  const palette = CODE_THEMES[spec.theme] || CODE_THEMES.midnight;
  const accent = spec.accentColor || "#C96A3D";

  // 1. Gradient Studio Backdrop
  const grad = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
  grad.addColorStop(0, palette.backdropStart);
  grad.addColorStop(1, palette.backdropEnd);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Active walkthrough step
  const steps = spec.steps.length > 0 ? spec.steps : [
    { tStart: 0, tEnd: 8, highlightLines: [1, 4] as [number, number], caption: spec.summary },
  ];
  const activeStep =
    steps.find((s) => tSec >= s.tStart && tSec <= s.tEnd) || steps[steps.length - 1];

  // 2. macOS Editor Window
  const winX = 72;
  const winY = 52;
  const winW = WIDTH - 144;
  const winH = 490;

  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
  ctx.shadowBlur = 42;
  ctx.shadowOffsetY = 20;
  ctx.fillStyle = palette.windowBg;
  drawRoundedRect(ctx, winX, winY, winW, winH, 18);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, winX, winY, winW, winH, 18);
  ctx.stroke();

  // Window Title Bar
  ctx.save();
  ctx.fillStyle = palette.headerBg;
  drawRoundedRect(ctx, winX, winY, winW, 46, 18);
  ctx.fill();
  ctx.fillRect(winX, winY + 26, winW, 20);

  // macOS dots
  const dotColors = ["#ff5f56", "#ffbd2e", "#27c93f"];
  dotColors.forEach((c, idx) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(winX + 26 + idx * 20, winY + 23, 6.5, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.fillStyle = palette.muted;
  ctx.font = '500 14px "JetBrains Mono", monospace';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(`${spec.filename} · ${spec.language}`, winX + winW / 2, winY + 23);
  ctx.restore();

  // 3. Animated Code Lines (progressive reveal over first 2.2s + active step spotlight)
  const lines = (spec.code || "").split(/\r?\n/).slice(0, 14);
  const totalChars = lines.reduce((acc, l) => acc + l.length, 0);
  const typingRevealRatio = clamp(tSec / 2.2, 0.12, 1);
  let remainingChars = Math.floor(totalChars * typingRevealRatio);

  const lineHeight = 29;
  const codeStartY = winY + 72;
  const [hlStart, hlEnd] = activeStep.highlightLines;

  lines.forEach((rawLine, idx) => {
    const lineNum = idx + 1;
    const y = codeStartY + idx * lineHeight;
    const isHighlighted = lineNum >= hlStart && lineNum <= hlEnd;

    // Spotlight active highlight lines after initial typing wave
    if (isHighlighted && tSec >= 0.4) {
      ctx.save();
      ctx.fillStyle = hexToRgba(accent, 0.18);
      ctx.fillRect(winX + 2, y - 14, winW - 4, lineHeight);
      ctx.fillStyle = accent;
      ctx.fillRect(winX + 2, y - 14, 4, lineHeight);
      ctx.restore();
    }

    ctx.save();
    ctx.globalAlpha = tSec < 0.6 || isHighlighted ? 1 : 0.48;

    // Line number
    ctx.fillStyle = isHighlighted ? accent : palette.muted;
    ctx.font = '500 14px "JetBrains Mono", monospace';
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText(String(lineNum), winX + 44, y);

    // Typed substring of this line
    const visibleText =
      remainingChars >= rawLine.length
        ? rawLine
        : rawLine.slice(0, Math.max(0, remainingChars));
    remainingChars = Math.max(0, remainingChars - rawLine.length);

    let cursorX = winX + 66;
    ctx.textAlign = "left";
    ctx.font = '500 15.5px "JetBrains Mono", monospace';
    const tokens = tokenizeCodeLine(visibleText, palette);
    for (const tok of tokens) {
      ctx.fillStyle = tok.color;
      ctx.fillText(tok.text, cursorX, y);
      cursorX += ctx.measureText(tok.text).width;
    }

    // Blinking cursor on active typing edge
    if (typingRevealRatio < 0.99 && remainingChars === 0 && visibleText.length < rawLine.length) {
      if (Math.floor(tSec * 6) % 2 === 0) {
        ctx.fillStyle = accent;
        ctx.fillRect(cursorX + 2, y - 9, 9, 18);
      }
    }

    ctx.restore();
  });

  // 4. Terminal Output Drawer (when step has terminalOutput)
  if (activeStep.terminalOutput) {
    const termY = winY + winH - 58;
    ctx.save();
    ctx.fillStyle = "rgba(2, 6, 23, 0.85)";
    ctx.fillRect(winX + 1, termY, winW - 2, 56);
    ctx.strokeStyle = palette.border;
    ctx.beginPath();
    ctx.moveTo(winX, termY);
    ctx.lineTo(winX + winW, termY);
    ctx.stroke();

    ctx.fillStyle = "#34d399";
    ctx.font = '600 14px "JetBrains Mono", monospace';
    ctx.textBaseline = "middle";
    ctx.fillText(activeStep.terminalOutput.slice(0, 88), winX + 24, termY + 28);
    ctx.restore();
  }

  // 5. Narration Caption Card Below Editor
  const capY = 564;
  ctx.save();
  ctx.fillStyle = "rgba(9, 15, 29, 0.88)";
  drawRoundedRect(ctx, winX, capY, winW, 108, 16);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(accent, 0.45);
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = accent;
  ctx.font = '600 13px "JetBrains Mono", monospace';
  ctx.fillText(
    `LINES ${hlStart}–${hlEnd} · ${tSec.toFixed(1)}s / 8.0s`,
    winX + 24,
    capY + 28
  );

  ctx.fillStyle = "#f8fafc";
  ctx.font = '600 22px "Plus Jakarta Sans", system-ui, sans-serif';
  const capLines = wrapLines(ctx, activeStep.caption, winW - 48, 2);
  capLines.forEach((line, i) => {
    ctx.fillText(line, winX + 24, capY + 60 + i * 28);
  });
  ctx.restore();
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

  const codecs = ["avc1.4d002a", "avc1.42E01F", "avc1.640028", "avc1.42001E"];
  for (const codec of codecs) {
    try {
      const cfg: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate: 4_500_000,
        framerate: fps,
      };
      const support = await VideoEncoder.isConfigSupported(cfg);
      if (support.supported) return support.config || cfg;
    } catch {
      // try next
    }
  }
  return null;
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

export async function renderProgrammaticVideoTo8sMp4(
  options: ProgrammaticVideoRenderOptions
): Promise<ProgrammaticVideoRenderResult> {
  const { engineMode, templateSpec, codeWalkthroughSpec, onProgress, onCanvasMount, signal } =
    options;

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
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.display = "block";
  onCanvasMount?.(canvas);

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("HTML5 2D canvas context unavailable.");

  const renderFrameAtTime = (tSec: number) => {
    if (engineMode === "code_walkthrough" && codeWalkthroughSpec) {
      renderCodeWalkthroughFrame(ctx, codeWalkthroughSpec, tSec);
    } else if (templateSpec) {
      renderTemplateFrame(ctx, templateSpec, tSec);
    }
  };

  onProgress?.(10, 0);

  const encoderConfig = await findSupportedH264Config(WIDTH, HEIGHT, FPS);
  if (encoderConfig) {
    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: { codec: "avc", width: WIDTH, height: HEIGHT },
      fastStart: "in-memory",
    });

    let encoderError: Error | null = null;
    const encoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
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

        const videoFrame = new VideoFrame(canvas, {
          timestamp: Math.round((frameIdx * 1_000_000) / FPS),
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

        if (frameIdx % 4 === 0 || frameIdx === TOTAL_FRAMES - 1) {
          const pct = Math.min(99, Math.round(12 + ((frameIdx + 1) / TOTAL_FRAMES) * 87));
          onProgress?.(pct, Math.min(DURATION_SEC, tSec));
          await waitPaintOrTick();
        }
      }

      await encoder.flush();
      if (encoderError) throw encoderError;
      muxer.finalize();

      const blob = new Blob([target.buffer], { type: "video/mp4" });
      onProgress?.(100, DURATION_SEC);
      return {
        videoUrl: URL.createObjectURL(blob),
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
  }

  // Fallback to MediaRecorder
  const mimeType = pickSupportedRecorderMimeType();
  const stream = typeof canvas.captureStream === "function" ? canvas.captureStream(FPS) : null;
  if (!stream || typeof MediaRecorder === "undefined") {
    throw new Error("Browser video encoding is unavailable.");
  }

  const recorder = mimeType
    ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4_000_000 })
    : new MediaRecorder(stream);

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  return new Promise<ProgrammaticVideoRenderResult>((resolve, reject) => {
    let rafId = 0;
    let finished = false;
    const startMs = performance.now();
    const totalMs = DURATION_SEC * 1000;

    recorder.onstop = () => {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(rafId);
      stream.getTracks().forEach((tr) => tr.stop());
      const resolvedType = recorder.mimeType || mimeType || "video/webm";
      const blob = new Blob(chunks, { type: resolvedType });
      onProgress?.(100, DURATION_SEC);
      resolve({
        videoUrl: URL.createObjectURL(blob),
        mimeType: resolvedType,
        durationSec: DURATION_SEC,
      });
    };

    recorder.onerror = () => {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(rafId);
      stream.getTracks().forEach((tr) => tr.stop());
      reject(new Error("MediaRecorder failed while encoding programmatic video."));
    };

    recorder.start(250);
    const tick = () => {
      if (finished) return;
      if (signal?.aborted) {
        finished = true;
        cancelAnimationFrame(rafId);
        if (recorder.state !== "inactive") recorder.stop();
        stream.getTracks().forEach((tr) => tr.stop());
        const err: any = new Error("Video rendering cancelled");
        err.name = "AbortError";
        reject(err);
        return;
      }

      const elapsedMs = performance.now() - startMs;
      const elapsedSec = Math.min(DURATION_SEC, elapsedMs / 1000);
      renderFrameAtTime(elapsedSec);
      onProgress?.(Math.min(99, Math.round(12 + (elapsedMs / totalMs) * 87)), elapsedSec);

      if (elapsedMs >= totalMs) {
        if (recorder.state !== "inactive") recorder.stop();
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
  });
}
