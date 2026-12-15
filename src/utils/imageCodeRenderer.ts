/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  CodeCardConfig,
  DiagramChartConfig,
  HtmlCardConfig,
  ImageGenerationSpec,
} from "../types";
import { CODE_THEMES, escapeXml, tokenizeCodeLine } from "./codeSyntaxHighlighter";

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
  const clean = (hex || "#f59e0b").replace("#", "").trim();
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

function renderCodeCardToCanvasAndSvg(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cfg: CodeCardConfig
): string {
  const palette = CODE_THEMES[cfg.theme] || CODE_THEMES.sunset;
  const pad = Math.max(28, Math.min(110, cfg.padding || 64));
  const fontSize = Math.max(12, Math.min(22, cfg.fontSize || 16));
  const lines = (cfg.code || "").split(/\r?\n/).slice(0, 26);

  // Gradient backdrop
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, palette.backdropStart);
  grad.addColorStop(1, palette.backdropEnd);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle decorative glow orb
  const orb = ctx.createRadialGradient(width * 0.78, height * 0.18, 20, width * 0.78, height * 0.18, width * 0.5);
  orb.addColorStop(0, "rgba(255,255,255,0.16)");
  orb.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = orb;
  ctx.fillRect(0, 0, width, height);

  const winX = pad;
  const winY = pad;
  const winW = width - pad * 2;
  const winH = height - pad * 2;

  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = 44;
  ctx.shadowOffsetY = 20;
  ctx.fillStyle = palette.windowBg;
  drawRoundedRect(ctx, winX, winY, winW, winH, 20);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, winX, winY, winW, winH, 20);
  ctx.stroke();

  // Window header
  const headerH = 48;
  ctx.fillStyle = palette.headerBg;
  drawRoundedRect(ctx, winX, winY, winW, headerH, 20);
  ctx.fill();
  ctx.fillRect(winX, winY + 24, winW, 24);

  const dots = ["#ff5f56", "#ffbd2e", "#27c93f"];
  dots.forEach((c, idx) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(winX + 26 + idx * 20, winY + 24, 6.5, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.fillStyle = palette.muted;
  ctx.font = '500 14px "JetBrains Mono", monospace';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(`${cfg.filename || "snippet.ts"} · ${cfg.language}`, winX + winW / 2, winY + 24);

  // Code lines
  const lineH = Math.round(fontSize * 1.65);
  const startY = winY + headerH + 34;
  const gutterW = cfg.showLineNumbers ? 56 : 24;

  const svgLines: string[] = [];

  lines.forEach((line, idx) => {
    const y = startY + idx * lineH;
    if (y > winY + winH - 20) return;

    if (cfg.showLineNumbers) {
      ctx.fillStyle = palette.muted;
      ctx.font = `500 ${fontSize - 2}px "JetBrains Mono", monospace`;
      ctx.textAlign = "right";
      ctx.fillText(String(idx + 1), winX + 40, y);
      svgLines.push(
        `<text x="${winX + 40}" y="${y}" text-anchor="end" fill="${palette.muted}" font-family="monospace" font-size="${fontSize - 2}">${idx + 1}</text>`
      );
    }

    const tokens = tokenizeCodeLine(line, palette);
    let cx = winX + gutterW;
    ctx.textAlign = "left";
    ctx.font = `500 ${fontSize}px "JetBrains Mono", monospace`;

    let tspanMarkup = "";
    for (const tok of tokens) {
      ctx.fillStyle = tok.color;
      ctx.fillText(tok.text, cx, y);
      cx += ctx.measureText(tok.text).width;
      tspanMarkup += `<tspan fill="${tok.color}">${escapeXml(tok.text)}</tspan>`;
    }

    svgLines.push(
      `<text x="${winX + gutterW}" y="${y}" xml:space="preserve" font-family="monospace" font-size="${fontSize}">${tspanMarkup}</text>`
    );
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <defs>
    <linearGradient id="codeBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${palette.backdropStart}"/>
      <stop offset="100%" stop-color="${palette.backdropEnd}"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#codeBg)"/>
  <rect x="${winX}" y="${winY}" width="${winW}" height="${winH}" rx="20" fill="${palette.windowBg}" stroke="${palette.border}"/>
  <rect x="${winX}" y="${winY}" width="${winW}" height="${headerH}" rx="20" fill="${palette.headerBg}"/>
  <circle cx="${winX + 26}" cy="${winY + 24}" r="6.5" fill="#ff5f56"/>
  <circle cx="${winX + 46}" cy="${winY + 24}" r="6.5" fill="#ffbd2e"/>
  <circle cx="${winX + 66}" cy="${winY + 24}" r="6.5" fill="#27c93f"/>
  <text x="${winX + winW / 2}" y="${winY + 28}" text-anchor="middle" fill="${palette.muted}" font-family="monospace" font-size="14">${escapeXml(cfg.filename || "snippet.ts")} · ${escapeXml(cfg.language)}</text>
  ${svgLines.join("\n  ")}
</svg>`;
}

function renderDiagramChartToCanvasAndSvg(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cfg: DiagramChartConfig
): string {
  const bg = "#090f1d";
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Subtle architectural grid
  ctx.strokeStyle = "rgba(148,163,184,0.07)";
  ctx.lineWidth = 1;
  for (let x = 48; x < width; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 48; y < height; y += 48) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Title header
  ctx.fillStyle = "#f8fafc";
  ctx.font = '700 28px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText((cfg.title || "Programmatic Diagram").slice(0, 56), 56, 44);

  if (cfg.subtitle) {
    ctx.fillStyle = "#94a3b8";
    ctx.font = '400 15px "DM Sans", system-ui, sans-serif';
    ctx.fillText(cfg.subtitle.slice(0, 88), 56, 82);
  }

  const svgElems: string[] = [
    `<rect width="${width}" height="${height}" fill="${bg}"/>`,
    `<text x="56" y="68" fill="#f8fafc" font-family="sans-serif" font-weight="700" font-size="28">${escapeXml(cfg.title || "Programmatic Diagram")}</text>`,
    cfg.subtitle
      ? `<text x="56" y="98" fill="#94a3b8" font-family="sans-serif" font-size="15">${escapeXml(cfg.subtitle)}</text>`
      : "",
  ];

  const palette = cfg.palette || ["#C96A3D", "#0284c7", "#059669", "#d97706"];

  if (cfg.kind === "flowchart") {
    const nodes = cfg.nodes && cfg.nodes.length > 0
      ? cfg.nodes
      : [
          { id: "A", label: "Start", shape: "rounded" as const },
          { id: "B", label: "Process", shape: "rect" as const },
          { id: "C", label: "Output", shape: "rounded" as const },
        ];
    const edges = cfg.edges || [];

    // Compute topological tiers
    const tierMap = new Map<string, number>();
    nodes.forEach((n) => tierMap.set(n.id, 0));
    for (let pass = 0; pass < nodes.length; pass++) {
      for (const e of edges) {
        const fromTier = tierMap.get(e.from) ?? 0;
        const curTo = tierMap.get(e.to) ?? 0;
        if (curTo <= fromTier) {
          tierMap.set(e.to, fromTier + 1);
        }
      }
    }

    const tiers = new Map<number, typeof nodes>();
    let maxTier = 0;
    nodes.forEach((n) => {
      const t = tierMap.get(n.id) ?? 0;
      maxTier = Math.max(maxTier, t);
      const list = tiers.get(t) || [];
      list.push(n);
      tiers.set(t, list);
    });

    const isLR = cfg.direction !== "TD";
    const areaX = 72;
    const areaY = 140;
    const areaW = width - 144;
    const areaH = height - 200;

    const coords = new Map<string, { cx: number; cy: number; w: number; h: number }>();
    const tierCount = Math.max(1, maxTier + 1);

    tiers.forEach((group, tierIdx) => {
      group.forEach((node, idx) => {
        const w = isLR ? Math.min(200, (areaW / tierCount) * 0.72) : 220;
        const h = isLR ? 76 : Math.min(72, (areaH / tierCount) * 0.65);

        const cx = isLR
          ? areaX + ((tierIdx + 0.5) / tierCount) * areaW
          : areaX + ((idx + 0.5) / group.length) * areaW;
        const cy = isLR
          ? areaY + ((idx + 0.5) / group.length) * areaH
          : areaY + ((tierIdx + 0.5) / tierCount) * areaH;

        coords.set(node.id, { cx, cy, w, h });
      });
    });

    // Draw edges with arrowheads
    edges.forEach((edge, idx) => {
      const from = coords.get(edge.from);
      const to = coords.get(edge.to);
      if (!from || !to) return;

      const x1 = isLR ? from.cx + from.w / 2 : from.cx;
      const y1 = isLR ? from.cy : from.cy + from.h / 2;
      const x2 = isLR ? to.cx - to.w / 2 - 6 : to.cx;
      const y2 = isLR ? to.cy : to.cy - to.h / 2 - 6;

      const c1x = isLR ? (x1 + x2) / 2 : x1;
      const c1y = isLR ? y1 : (y1 + y2) / 2;
      const c2x = isLR ? (x1 + x2) / 2 : x2;
      const c2y = isLR ? y2 : (y1 + y2) / 2;

      const stroke = palette[idx % palette.length];
      ctx.save();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.bezierCurveTo(c1x, c1y, c2x, c2y, x2, y2);
      ctx.stroke();

      // Arrowhead
      const angle = Math.atan2(y2 - c2y, x2 - c2x);
      ctx.fillStyle = stroke;
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - 11 * Math.cos(angle - 0.45), y2 - 11 * Math.sin(angle - 0.45));
      ctx.lineTo(x2 - 11 * Math.cos(angle + 0.45), y2 - 11 * Math.sin(angle + 0.45));
      ctx.closePath();
      ctx.fill();

      svgElems.push(
        `<path d="M${x1} ${y1} C${c1x} ${c1y} ${c2x} ${c2y} ${x2} ${y2}" fill="none" stroke="${stroke}" stroke-width="2.6"/>`
      );

      if (edge.label) {
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2 - 10;
        ctx.fillStyle = "#0f172a";
        drawRoundedRect(ctx, mx - 34, my - 11, 68, 22, 6);
        ctx.fill();
        ctx.fillStyle = "#e2e8f0";
        ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(edge.label.slice(0, 14), mx, my);
        svgElems.push(
          `<text x="${mx}" y="${my + 4}" text-anchor="middle" fill="#e2e8f0" font-family="sans-serif" font-size="12">${escapeXml(edge.label)}</text>`
        );
      }
      ctx.restore();
    });

    // Draw nodes
    nodes.forEach((node, idx) => {
      const box = coords.get(node.id);
      if (!box) return;
      const color = palette[idx % palette.length];
      const left = box.cx - box.w / 2;
      const top = box.cy - box.h / 2;

      ctx.save();
      ctx.fillStyle = "#11192e";
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.2;

      if (node.shape === "diamond") {
        ctx.beginPath();
        ctx.moveTo(box.cx, top - 6);
        ctx.lineTo(left + box.w + 8, box.cy);
        ctx.lineTo(box.cx, top + box.h + 6);
        ctx.lineTo(left - 8, box.cy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        svgElems.push(
          `<polygon points="${box.cx},${top - 6} ${left + box.w + 8},${box.cy} ${box.cx},${top + box.h + 6} ${left - 8},${box.cy}" fill="#11192e" stroke="${color}" stroke-width="2.2"/>`
        );
      } else {
        const radius = node.shape === "rect" ? 8 : 18;
        drawRoundedRect(ctx, left, top, box.w, box.h, radius);
        ctx.fill();
        ctx.stroke();
        svgElems.push(
          `<rect x="${left}" y="${top}" width="${box.w}" height="${box.h}" rx="${radius}" fill="#11192e" stroke="${color}" stroke-width="2.2"/>`
        );
      }

      ctx.fillStyle = "#f8fafc";
      ctx.font = '600 15px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(node.label.slice(0, 22), box.cx, box.cy);
      svgElems.push(
        `<text x="${box.cx}" y="${box.cy + 5}" text-anchor="middle" fill="#f8fafc" font-family="sans-serif" font-weight="600" font-size="15">${escapeXml(node.label.slice(0, 22))}</text>`
      );
      ctx.restore();
    });
  } else {
    const points =
      cfg.dataPoints && cfg.dataPoints.length > 0
        ? cfg.dataPoints
        : [
            { label: "A", value: 45, color: palette[0] },
            { label: "B", value: 80, color: palette[1] },
            { label: "C", value: 62, color: palette[2] },
          ];
    const maxVal = Math.max(1, ...points.map((p) => p.value));
    const unit = cfg.unit || "";

    if (cfg.kind === "donut") {
      const total = Math.max(1, points.reduce((s, p) => s + Math.max(0, p.value), 0));
      const cx = width * 0.36;
      const cy = height * 0.56;
      const radius = 175;
      const innerR = 96;
      let startAngle = -Math.PI / 2;

      points.forEach((pt, idx) => {
        const sliceAngle = (Math.max(0, pt.value) / total) * Math.PI * 2;
        const endAngle = startAngle + sliceAngle;
        const col = pt.color || palette[idx % palette.length];

        ctx.beginPath();
        ctx.arc(cx, cy, radius, startAngle, endAngle);
        ctx.arc(cx, cy, innerR, endAngle, startAngle, true);
        ctx.closePath();
        ctx.fillStyle = col;
        ctx.fill();

        const x1 = cx + Math.cos(startAngle) * radius;
        const y1 = cy + Math.sin(startAngle) * radius;
        const x2 = cx + Math.cos(endAngle) * radius;
        const y2 = cy + Math.sin(endAngle) * radius;
        const ix2 = cx + Math.cos(endAngle) * innerR;
        const iy2 = cy + Math.sin(endAngle) * innerR;
        const ix1 = cx + Math.cos(startAngle) * innerR;
        const iy1 = cy + Math.sin(startAngle) * innerR;
        const largeArc = sliceAngle > Math.PI ? 1 : 0;

        svgElems.push(
          `<path d="M${x1} ${y1} A${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} L${ix2} ${iy2} A${innerR} ${innerR} 0 ${largeArc} 0 ${ix1} ${iy1} Z" fill="${col}"/>`
        );

        startAngle = endAngle;
      });

      // Center total readout
      ctx.fillStyle = "#f8fafc";
      ctx.font = '700 32px "JetBrains Mono", monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`${total}${unit}`, cx, cy);
      svgElems.push(
        `<text x="${cx}" y="${cy + 10}" text-anchor="middle" fill="#f8fafc" font-family="monospace" font-weight="700" font-size="32">${total}${escapeXml(unit)}</text>`
      );

      // Right Legend
      points.forEach((pt, idx) => {
        const lx = width * 0.64;
        const ly = 220 + idx * 62;
        const col = pt.color || palette[idx % palette.length];
        ctx.fillStyle = col;
        drawRoundedRect(ctx, lx, ly, 18, 18, 5);
        ctx.fill();
        ctx.fillStyle = "#f8fafc";
        ctx.font = '600 18px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(`${pt.label} (${pt.value}${unit})`, lx + 30, ly + 9);
        svgElems.push(
          `<rect x="${lx}" y="${ly}" width="18" height="18" rx="5" fill="${col}"/>`,
          `<text x="${lx + 30}" y="${ly + 14}" fill="#f8fafc" font-family="sans-serif" font-weight="600" font-size="18">${escapeXml(pt.label)} (${pt.value}${escapeXml(unit)})</text>`
        );
      });
    } else if (cfg.kind === "line") {
      const plotX = 110;
      const plotY = 160;
      const plotW = width - 190;
      const plotH = height - 260;

      // Baseline axes
      ctx.strokeStyle = "rgba(148,163,184,0.3)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(plotX, plotY);
      ctx.lineTo(plotX, plotY + plotH);
      ctx.lineTo(plotX + plotW, plotY + plotH);
      ctx.stroke();

      const coords = points.map((pt, idx) => {
        const px = plotX + (points.length === 1 ? plotW / 2 : (idx / (points.length - 1)) * plotW);
        const py = plotY + plotH - (pt.value / maxVal) * (plotH - 30);
        return { px, py, pt };
      });

      const accent = palette[0];
      // Area fill
      ctx.beginPath();
      coords.forEach((c, idx) => {
        if (idx === 0) ctx.moveTo(c.px, c.py);
        else ctx.lineTo(c.px, c.py);
      });
      ctx.lineTo(coords[coords.length - 1].px, plotY + plotH);
      ctx.lineTo(coords[0].px, plotY + plotH);
      ctx.closePath();
      ctx.fillStyle = hexToRgba(accent, 0.22);
      ctx.fill();

      // Polyline
      ctx.strokeStyle = accent;
      ctx.lineWidth = 4;
      ctx.beginPath();
      coords.forEach((c, idx) => {
        if (idx === 0) ctx.moveTo(c.px, c.py);
        else ctx.lineTo(c.px, c.py);
      });
      ctx.stroke();

      const linePts = coords.map((c) => `${c.px},${c.py}`).join(" ");
      svgElems.push(
        `<polyline fill="none" stroke="${accent}" stroke-width="4" points="${linePts}"/>`
      );

      coords.forEach((c) => {
        ctx.fillStyle = "#f8fafc";
        ctx.beginPath();
        ctx.arc(c.px, c.py, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 3;
        ctx.stroke();

        ctx.fillStyle = "#f8fafc";
        ctx.font = '600 15px "JetBrains Mono", monospace';
        ctx.textAlign = "center";
        ctx.fillText(`${c.pt.value}${unit}`, c.px, c.py - 24);

        ctx.fillStyle = "#94a3b8";
        ctx.font = '600 15px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(c.pt.label, c.px, plotY + plotH + 22);

        svgElems.push(
          `<circle cx="${c.px}" cy="${c.py}" r="7" fill="#f8fafc" stroke="${accent}" stroke-width="3"/>`,
          `<text x="${c.px}" y="${c.py - 16}" text-anchor="middle" fill="#f8fafc" font-family="monospace" font-size="15">${c.pt.value}${escapeXml(unit)}</text>`,
          `<text x="${c.px}" y="${plotY + plotH + 28}" text-anchor="middle" fill="#94a3b8" font-family="sans-serif" font-size="15">${escapeXml(c.pt.label)}</text>`
        );
      });
    } else {
      // Bar Chart
      const plotX = 100;
      const plotY = 160;
      const plotW = width - 180;
      const plotH = height - 260;
      const slotW = plotW / points.length;
      const barW = Math.min(110, slotW * 0.56);

      ctx.strokeStyle = "rgba(148,163,184,0.3)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(plotX, plotY + plotH);
      ctx.lineTo(plotX + plotW, plotY + plotH);
      ctx.stroke();

      points.forEach((pt, idx) => {
        const col = pt.color || palette[idx % palette.length];
        const barH = Math.max(18, (pt.value / maxVal) * (plotH - 36));
        const bx = plotX + idx * slotW + (slotW - barW) / 2;
        const by = plotY + plotH - barH;

        ctx.fillStyle = col;
        drawRoundedRect(ctx, bx, by, barW, barH, 10);
        ctx.fill();

        ctx.fillStyle = "#f8fafc";
        ctx.font = '700 18px "JetBrains Mono", monospace';
        ctx.textAlign = "center";
        ctx.fillText(`${pt.value}${unit}`, bx + barW / 2, by - 26);

        ctx.fillStyle = "#cbd5e1";
        ctx.font = '600 16px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(pt.label.slice(0, 14), bx + barW / 2, plotY + plotH + 20);

        svgElems.push(
          `<rect x="${bx}" y="${by}" width="${barW}" height="${barH}" rx="10" fill="${col}"/>`,
          `<text x="${bx + barW / 2}" y="${by - 12}" text-anchor="middle" fill="#f8fafc" font-family="monospace" font-weight="700" font-size="18">${pt.value}${escapeXml(unit)}</text>`,
          `<text x="${bx + barW / 2}" y="${plotY + plotH + 28}" text-anchor="middle" fill="#cbd5e1" font-family="sans-serif" font-weight="600" font-size="16">${escapeXml(pt.label)}</text>`
        );
      });
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  ${svgElems.filter(Boolean).join("\n  ")}
</svg>`;
}

function renderHtmlCardToCanvasAndSvg(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cfg: HtmlCardConfig
): string {
  const bg = cfg.backgroundColor || "#090f1d";
  const surface = cfg.surfaceColor || "#11192e";
  const textCol = cfg.textColor || "#f8fafc";
  const accent = cfg.accentColor || "#C96A3D";

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  const glow = ctx.createRadialGradient(width * 0.25, height * 0.2, 20, width * 0.25, height * 0.2, width * 0.65);
  glow.addColorStop(0, hexToRgba(accent, 0.22));
  glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  const cardX = 88;
  const cardY = 82;
  const cardW = width - 176;
  const cardH = height - 164;

  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 18;
  ctx.fillStyle = surface;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 24);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = "rgba(148,163,184,0.22)";
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 24);
  ctx.stroke();

  let cursorY = cardY + 60;
  if (cfg.eyebrow) {
    ctx.fillStyle = accent;
    ctx.font = '600 15px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(cfg.eyebrow.slice(0, 40), cardX + 56, cursorY);
    cursorY += 36;
  }

  ctx.fillStyle = textCol;
  ctx.font = '700 40px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText((cfg.heading || "Web UI Preview").slice(0, 42), cardX + 56, cursorY);
  cursorY += 62;

  ctx.fillStyle = "#94a3b8";
  ctx.font = '400 20px "DM Sans", system-ui, sans-serif';
  ctx.fillText((cfg.subheading || "").slice(0, 74), cardX + 56, cursorY);
  cursorY += 64;

  const items = (cfg.items || []).slice(0, 4);
  const svgRows: string[] = [];

  items.forEach((item, idx) => {
    const ry = cursorY + idx * 72;
    ctx.fillStyle = "rgba(15,23,42,0.55)";
    drawRoundedRect(ctx, cardX + 56, ry, cardW - 112, 56, 12);
    ctx.fill();
    ctx.strokeStyle = "rgba(148,163,184,0.16)";
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.font = '600 14px "JetBrains Mono", monospace';
    ctx.textBaseline = "middle";
    ctx.fillText(item.label.slice(0, 18), cardX + 78, ry + 28);

    ctx.fillStyle = textCol;
    ctx.font = '500 17px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(item.value.slice(0, 48), cardX + 240, ry + 28);

    svgRows.push(
      `<rect x="${cardX + 56}" y="${ry}" width="${cardW - 112}" height="56" rx="12" fill="rgba(15,23,42,0.55)" stroke="rgba(148,163,184,0.16)"/>`,
      `<text x="${cardX + 78}" y="${ry + 33}" fill="${accent}" font-family="monospace" font-weight="600" font-size="14">${escapeXml(item.label)}</text>`,
      `<text x="${cardX + 240}" y="${ry + 33}" fill="${textCol}" font-family="sans-serif" font-weight="500" font-size="17">${escapeXml(item.value)}</text>`
    );
  });

  if (cfg.ctaText) {
    const btnY = cardY + cardH - 96;
    ctx.fillStyle = accent;
    drawRoundedRect(ctx, cardX + 56, btnY, 220, 48, 12);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = '600 16px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(cfg.ctaText.slice(0, 22), cardX + 166, btnY + 24);
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect width="${width}" height="${height}" fill="${bg}"/>
  <rect x="${cardX}" y="${cardY}" width="${cardW}" height="${cardH}" rx="24" fill="${surface}" stroke="rgba(148,163,184,0.22)"/>
  <text x="${cardX + 56}" y="${cardY + 124}" fill="${textCol}" font-family="sans-serif" font-weight="700" font-size="40">${escapeXml(cfg.heading || "Web UI Preview")}</text>
  <text x="${cardX + 56}" y="${cardY + 174}" fill="#94a3b8" font-family="sans-serif" font-size="20">${escapeXml(cfg.subheading || "")}</text>
  ${svgRows.join("\n  ")}
</svg>`;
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
    let exportedSvg = spec.svgCode;

    if (spec.renderKind === "code_card" && spec.codeCard) {
      exportedSvg = renderCodeCardToCanvasAndSvg(ctx, width, height, spec.codeCard);
    } else if (spec.renderKind === "diagram_chart" && spec.diagramChart) {
      exportedSvg = renderDiagramChartToCanvasAndSvg(ctx, width, height, spec.diagramChart);
    } else if (spec.renderKind === "html_card" && spec.htmlCard) {
      exportedSvg = renderHtmlCardToCanvasAndSvg(ctx, width, height, spec.htmlCard);
    } else {
      // Standard SVG + Canvas Art Engine
      ctx.fillStyle = spec.backgroundColor || "#0b1224";
      ctx.fillRect(0, 0, width, height);

      const svgImg = await loadSvgToImage(spec.svgCode, revokeQueue);
      if (signal?.aborted) {
        const err: any = new Error("Image rendering cancelled");
        err.name = "AbortError";
        throw err;
      }
      ctx.drawImage(svgImg, 0, 0, width, height);

      const fx = spec.canvasEffects;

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
            ctx.fillStyle = `rgba(254, 243, 199, ${0.22 + r3 * 0.35})`;
            ctx.beginPath();
            ctx.arc(px, py, 1.4 + r3 * 2.4, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }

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
    }

    const pngDataUrl = canvas.toDataURL("image/png");
    const jpegDataUrl = canvas.toDataURL("image/jpeg", 0.92);

    return {
      pngDataUrl,
      jpegDataUrl,
      svgCode: exportedSvg,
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
