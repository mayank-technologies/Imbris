/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ImageGenerationSpec } from "../types";

export interface RenderedCodeImageResult {
  pngDataUrl: string;
  jpegDataUrl: string;
  svgCode: string;
  width: number;
  height: number;
}

function loadSvgToImage(svgCode: string, revokeQueue: string[]): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const blob = new Blob([svgCode], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    revokeQueue.push(url);

    const img = new Image();
    let settled = false;
    const finish = (ok: boolean, err?: Error) => {
      if (settled) return;
      settled = true;
      if (ok) resolve(img);
      else reject(err || new Error("Failed to rasterize generated SVG artwork."));
    };

    const timer = window.setTimeout(() => {
      finish(false, new Error("Timed out while rendering SVG artwork."));
    }, 5000);

    img.onload = async () => {
      clearTimeout(timer);
      try {
        if (typeof img.decode === "function") {
          await img.decode();
        }
      } catch {
        // drawImage still succeeds after onload
      }
      finish(true);
    };

    img.onerror = () => {
      clearTimeout(timer);
      finish(false, new Error("Invalid SVG geometry returned by art generator."));
    };

    img.src = url;
  });
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return `rgba(245, 158, 11, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export async function renderCodeToImageAssets(
  spec: ImageGenerationSpec,
  signal?: AbortSignal
): Promise<RenderedCodeImageResult> {
  if (signal?.aborted) {
    const err: any = new Error("Image rendering cancelled");
    err.name = "AbortError";
    throw err;
  }

  const width = Math.max(256, Math.min(2048, spec.width || 1024));
  const height = Math.max(256, Math.min(2048, spec.height || 1024));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("HTML5 2D canvas context unavailable.");
  }

  const revokeQueue: string[] = [];

  try {
    // 1. Opaque backdrop so PNG & JPEG exports are always crisp
    ctx.fillStyle = spec.backgroundColor || "#0b1224";
    ctx.fillRect(0, 0, width, height);

    // 2. Rasterize sanitized SVG layer
    const svgImg = await loadSvgToImage(spec.svgCode, revokeQueue);
    if (signal?.aborted) {
      const err: any = new Error("Image rendering cancelled");
      err.name = "AbortError";
      throw err;
    }
    ctx.drawImage(svgImg, 0, 0, width, height);

    const fx = spec.canvasEffects;

    // 3. Optional subtle technical/cyber perspective grid
    if (fx?.gridOverlay) {
      ctx.save();
      ctx.strokeStyle = hexToRgba(fx.palette?.[1] || "#38bdf8", 0.14);
      ctx.lineWidth = 1;
      const step = 48;
      for (let x = step; x < width; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }
      for (let y = step; y < height; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 4. Ambient Canvas radial glow pass
    if (fx?.ambientGlow) {
      ctx.save();
      ctx.globalCompositeOperation = "screen";
      const gx = width * 0.52;
      const gy = height * 0.42;
      const rad = Math.max(width, height) * 0.55;
      const glow = ctx.createRadialGradient(gx, gy, rad * 0.04, gx, gy, rad);
      glow.addColorStop(0, hexToRgba(fx.glowColor || "#f59e0b", 0.22));
      glow.addColorStop(0.55, hexToRgba(fx.palette?.[1] || fx.glowColor || "#38bdf8", 0.08));
      glow.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    // 5. Diagonal atmospheric light rays
    if (fx?.lightRays) {
      ctx.save();
      ctx.globalCompositeOperation = "screen";
      const ray = ctx.createLinearGradient(0, 0, width * 0.85, height * 0.85);
      ray.addColorStop(0, "rgba(255, 250, 235, 0.11)");
      ray.addColorStop(0.42, "rgba(255, 250, 235, 0.03)");
      ray.addColorStop(1, "rgba(255, 250, 235, 0)");
      ctx.fillStyle = ray;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(width * 0.48, 0);
      ctx.lineTo(width, height * 0.72);
      ctx.lineTo(width * 0.36, height);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 6. Deterministic Canvas 2D particles (stars, bokeh, embers, dust, rain)
    const particleStyle = fx?.particles || "none";
    if (particleStyle !== "none") {
      ctx.save();
      const count = particleStyle === "stars" ? 90 : particleStyle === "rain" ? 75 : 44;
      for (let i = 0; i < count; i++) {
        const r1 = ((i * 2654435761) % 997) / 997;
        const r2 = ((i * 1597334677) % 991) / 991;
        const r3 = ((i * 2246822519) % 983) / 983;
        const px = r1 * width;
        const py = r2 * height;

        if (particleStyle === "rain") {
          ctx.strokeStyle = "rgba(186, 230, 253, 0.35)";
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px - 8, py + 22 + r3 * 18);
          ctx.stroke();
        } else if (particleStyle === "bokeh") {
          const rad = 10 + r3 * 24;
          ctx.fillStyle = hexToRgba(fx.palette?.[i % 2] || "#fb923c", 0.12 + r3 * 0.12);
          ctx.beginPath();
          ctx.arc(px, py, rad, 0, Math.PI * 2);
          ctx.fill();
        } else if (particleStyle === "embers") {
          ctx.fillStyle = hexToRgba(i % 2 === 0 ? "#fb923c" : "#fde047", 0.45 + r3 * 0.4);
          ctx.beginPath();
          ctx.arc(px, py, 1.8 + r3 * 3.2, 0, Math.PI * 2);
          ctx.fill();
        } else if (particleStyle === "stars") {
          ctx.fillStyle = `rgba(248, 250, 252, ${0.35 + r3 * 0.6})`;
          ctx.beginPath();
          ctx.arc(px, py, 0.9 + r3 * 1.9, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // dust
          ctx.fillStyle = `rgba(254, 243, 199, ${0.22 + r3 * 0.35})`;
          ctx.beginPath();
          ctx.arc(px, py, 1.4 + r3 * 2.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // 7. Subtle edge vignette
    const vigStrength = fx?.vignetteStrength ?? 0.32;
    if (vigStrength > 0.01) {
      ctx.save();
      const vig = ctx.createRadialGradient(
        width * 0.5,
        height * 0.48,
        Math.min(width, height) * 0.25,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.72
      );
      vig.addColorStop(0, "rgba(0, 0, 0, 0)");
      vig.addColorStop(1, `rgba(2, 6, 23, ${Math.min(0.65, vigStrength)})`);
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    // 8. Lightweight deterministic film grain
    const grain = fx?.grainStrength ?? 0;
    if (grain > 0.005) {
      ctx.save();
      const specks = Math.round(grain * 18000);
      for (let i = 0; i < specks; i++) {
        const gx = ((i * 7919) % 1009) / 1009;
        const gy = ((i * 6271) % 997) / 997;
        ctx.fillStyle = i % 2 === 0 ? "rgba(255,255,255,0.035)" : "rgba(0,0,0,0.04)";
        ctx.fillRect(gx * width, gy * height, 1.5, 1.5);
      }
      ctx.restore();
    }

    const pngDataUrl = canvas.toDataURL("image/png");
    const jpegDataUrl = canvas.toDataURL("image/jpeg", 0.92);

    return {
      pngDataUrl,
      jpegDataUrl,
      svgCode: spec.svgCode,
      width,
      height,
    };
  } finally {
    for (const url of revokeQueue) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
  }
}

export function downloadGeneratedImageAsset(params: {
  format: "png" | "jpeg" | "svg";
  title: string;
  pngDataUrl?: string;
  jpegDataUrl?: string;
  svgCode: string;
}): void {
  const safeBase =
    (params.title || "imbris-code-image")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "imbris-code-image";

  const a = document.createElement("a");
  let tempBlobUrl = "";

  if (params.format === "svg") {
    const blob = new Blob([params.svgCode], { type: "image/svg+xml;charset=utf-8" });
    tempBlobUrl = URL.createObjectURL(blob);
    a.href = tempBlobUrl;
    a.download = `${safeBase}.svg`;
  } else if (params.format === "jpeg" && params.jpegDataUrl) {
    a.href = params.jpegDataUrl;
    a.download = `${safeBase}.jpg`;
  } else if (params.pngDataUrl) {
    a.href = params.pngDataUrl;
    a.download = `${safeBase}.png`;
  } else {
    return;
  }

  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);

  if (tempBlobUrl) {
    setTimeout(() => URL.revokeObjectURL(tempBlobUrl), 1000);
  }
}
