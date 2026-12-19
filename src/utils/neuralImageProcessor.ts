/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ImageQualityTier } from "../types";

export interface AlphaMattingOptions {
  /** Color-distance tolerance (8–110). Higher removes more near-background pixels. */
  tolerance: number;
  /** Softens semi-transparent silhouette halo by gently desaturating background tint. */
  despill: boolean;
}

export interface ProcessNeuralImageOptions {
  targetWidth?: number;
  targetHeight?: number;
  quality?: ImageQualityTier;
  removeBackground?: boolean;
  alphaOptions?: AlphaMattingOptions;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode generated image."));
    img.src = src;
  });
}

function colorDist(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  // Perceptually weighted Euclidean distance
  return Math.sqrt(0.299 * dr * dr + 0.587 * dg * dg + 0.114 * db * db);
}

/**
 * Samples the 4 corners & edge midpoints to robustly estimate the dominant solid backdrop RGB.
 */
function estimateBackdropColor(
  data: Uint8ClampedArray,
  width: number,
  height: number
): [number, number, number] {
  const sampleCoords: Array<[number, number]> = [
    [2, 2],
    [width - 3, 2],
    [2, height - 3],
    [width - 3, height - 3],
    [Math.floor(width / 2), 2],
    [Math.floor(width / 2), height - 3],
    [2, Math.floor(height / 2)],
    [width - 3, Math.floor(height / 2)],
  ];

  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];

  for (const [cx, cy] of sampleCoords) {
    const x = Math.max(0, Math.min(width - 1, cx));
    const y = Math.max(0, Math.min(height - 1, cy));
    const idx = (y * width + x) * 4;
    rs.push(data[idx]);
    gs.push(data[idx + 1]);
    bs.push(data[idx + 2]);
  }

  const median = (arr: number[]) => {
    const sorted = [...arr].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  return [median(rs), median(gs), median(bs)];
}

/**
 * Border-connected flood-fill alpha matting with soft edge feathering and optional despill.
 * Preserves bright interior subject details (like white eyes, teeth, highlights) because
 * only pixels reachable from the image edges are cleared!
 */
export function applyAlphaBackgroundRemoval(
  imageData: ImageData,
  options: AlphaMattingOptions
): ImageData {
  const { width, height, data } = imageData;
  const total = width * height;
  const tol = Math.max(8, Math.min(110, options.tolerance));
  const softBand = tol * 0.48;
  const [bgR, bgG, bgB] = estimateBackdropColor(data, width, height);

  // Track edge-connected background mask (0 = unknown/fg, 1 = solid bg, 2 = soft feather)
  const visited = new Uint8Array(total);
  const bgMask = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const tryEnqueue = (x: number, y: number) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const p = y * width + x;
    if (visited[p]) return;
    const idx = p * 4;
    const d = colorDist(data[idx], data[idx + 1], data[idx + 2], bgR, bgG, bgB);
    if (d <= tol) {
      visited[p] = 1;
      bgMask[p] = 1;
      queue[tail++] = p;
    } else if (d <= tol + softBand) {
      visited[p] = 1;
      bgMask[p] = 2;
    }
  };

  // Seed flood fill from all 4 outer borders
  for (let x = 0; x < width; x++) {
    tryEnqueue(x, 0);
    tryEnqueue(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    tryEnqueue(0, y);
    tryEnqueue(width - 1, y);
  }

  // BFS expansion strictly through connected background pixels
  while (head < tail) {
    const p = queue[head++];
    const x = p % width;
    const y = (p - x) / width;
    tryEnqueue(x + 1, y);
    tryEnqueue(x - 1, y);
    tryEnqueue(x, y + 1);
    tryEnqueue(x, y - 1);
  }

  // Apply crisp alpha transparency & soft halo feathering + optional edge despill
  for (let p = 0; p < total; p++) {
    const idx = p * 4;
    if (bgMask[p] === 1) {
      data[idx + 3] = 0;
    } else if (bgMask[p] === 2) {
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const d = colorDist(r, g, b, bgR, bgG, bgB);
      const t = Math.max(0, Math.min(1, (d - tol) / Math.max(1, softBand)));
      data[idx + 3] = Math.round(t * 255);

      if (options.despill && t > 0 && t < 1) {
        // Pull fringe pixel away from backdrop color to eliminate white/colored halo
        const inv = 1 / Math.max(0.28, t);
        data[idx] = Math.max(0, Math.min(255, Math.round(bgR + (r - bgR) * inv)));
        data[idx + 1] = Math.max(0, Math.min(255, Math.round(bgG + (g - bgG) * inv)));
        data[idx + 2] = Math.max(0, Math.min(255, Math.round(bgB + (b - bgB) * inv)));
      }
    }
  }

  return imageData;
}

/**
 * Lightweight 3x3 unsharp sharpening kernel used strictly for HD upscale polish.
 */
function applySubtleUnsharpMask(imageData: ImageData, amount = 0.28): ImageData {
  const { width, height, data } = imageData;
  const copy = new Uint8ClampedArray(data);
  const w = width;

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = (y * w + x) * 4;
      if (copy[i + 3] === 0) continue;

      const up = ((y - 1) * w + x) * 4;
      const dn = ((y + 1) * w + x) * 4;
      const lt = (y * w + (x - 1)) * 4;
      const rt = (y * w + (x + 1)) * 4;

      for (let c = 0; c < 3; c++) {
        const blur = (copy[i + c] * 4 + copy[up + c] + copy[dn + c] + copy[lt + c] + copy[rt + c]) / 8;
        const sharpened = copy[i + c] + (copy[i + c] - blur) * amount;
        data[i + c] = Math.max(0, Math.min(255, Math.round(sharpened)));
      }
    }
  }
  return imageData;
}

/**
 * Processes an opaque neural image in-browser:
 * - Optionally upscales to crisp HD dimensions with subtle sharpening
 * - Optionally removes solid backdrop into a genuine transparent PNG
 */
export async function processNeuralImageDataUrl(
  sourceDataUrl: string,
  options: ProcessNeuralImageOptions
): Promise<{ pngDataUrl: string; width: number; height: number }> {
  const img = await loadImageElement(sourceDataUrl);
  const srcW = img.naturalWidth || img.width || 1024;
  const srcH = img.naturalHeight || img.height || 1024;

  const isHdUpscale =
    options.quality === "hd" &&
    Boolean(options.targetWidth && options.targetHeight) &&
    ((options.targetWidth || 0) > srcW || (options.targetHeight || 0) > srcH);

  const outW = isHdUpscale ? Math.min(1600, options.targetWidth || srcW) : srcW;
  const outH = isHdUpscale ? Math.min(1600, options.targetHeight || srcH) : srcH;

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable.");
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, outW, outH);

  if (options.removeBackground || isHdUpscale) {
    let imgData = ctx.getImageData(0, 0, outW, outH);
    if (isHdUpscale) {
      imgData = applySubtleUnsharpMask(imgData, 0.25);
    }
    if (options.removeBackground) {
      imgData = applyAlphaBackgroundRemoval(imgData, options.alphaOptions || {
        tolerance: 36,
        despill: true,
      });
    }
    ctx.putImageData(imgData, 0, 0);
  }

  return {
    pngDataUrl: canvas.toDataURL("image/png"),
    width: outW,
    height: outH,
  };
}

/**
 * Exports a neural image as PNG (preserving alpha), JPEG (composited onto clean white), or WebP.
 */
export async function downloadNeuralImageAsset(params: {
  dataUrl: string;
  title: string;
  format: "png" | "jpeg" | "webp";
}): Promise<void> {
  const safeBase =
    (params.title || "imbris-image")
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "imbris-image";

  let downloadUrl = params.dataUrl;
  let ext = params.format;

  if (params.format !== "png") {
    const img = await loadImageElement(params.dataUrl);
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth || img.width || 1024;
    canvas.height = img.naturalHeight || img.height || 1024;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      if (params.format === "jpeg") {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      ctx.drawImage(img, 0, 0);
      downloadUrl = canvas.toDataURL(
        params.format === "jpeg" ? "image/jpeg" : "image/webp",
        0.93
      );
    } else {
      ext = "png";
    }
  }

  const link = document.createElement("a");
  link.href = downloadUrl;
  link.download = `${safeBase}.${ext === "jpeg" ? "jpg" : ext}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
