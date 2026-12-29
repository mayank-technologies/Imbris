/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as XLSX from "xlsx";
import PptxGenJS from "pptxgenjs";
import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import type {
  DocEditorData,
  NotebookData,
  SheetWorkbookData,
  SlideDeckData,
  WhiteboardData,
} from "../types";
import { evaluateSheetCell } from "./sheetFormula";

function slugify(name: string, fallback: string): string {
  const s = (name || fallback)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return s || fallback;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      resolve(result.includes(",") ? result.split(",")[1] : result);
    };
    reader.onerror = () => reject(new Error("Could not read selected file."));
    reader.readAsDataURL(file);
  });
}

// ---------------------------------------------------------------------------
// SHEETS (.xlsx / .csv)
// ---------------------------------------------------------------------------

export function exportWorkbookToXlsx(data: SheetWorkbookData, title: string): void {
  const wb = XLSX.utils.book_new();
  for (const sheet of data.sheets) {
    const aoa: any[][] = sheet.rows.map((row) =>
      row.map((cell) => {
        const raw = String(cell ?? "");
        if (raw.startsWith("=")) {
          return { f: raw.slice(1) };
        }
        const trimmed = raw.trim();
        if (trimmed !== "" && !Number.isNaN(Number(trimmed)) && /^[-+]?\d*\.?\d+$/.test(trimmed)) {
          return Number(trimmed);
        }
        return raw;
      })
    );
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const safeSheetName = (sheet.name || "Sheet").replace(/[\\/*?:\[\]]/g, " ").slice(0, 31);
    XLSX.utils.book_append_sheet(wb, ws, safeSheetName || "Sheet");
  }
  XLSX.writeFile(wb, `${slugify(title, "imbris-sheet")}.xlsx`);
}

export function exportActiveSheetToCsv(data: SheetWorkbookData, title: string): void {
  const sheet = data.sheets[data.activeSheetIndex] || data.sheets[0];
  if (!sheet) return;
  const csvLines = sheet.rows.map((row, rIdx) =>
    row
      .map((cell, cIdx) => {
        const evaluated = evaluateSheetCell(cell, sheet.rows, new Set(), `${rIdx}:${cIdx}`);
        const escaped = evaluated.replace(/"/g, '""');
        return /[",\n]/.test(escaped) ? `"${escaped}"` : escaped;
      })
      .join(",")
  );
  const blob = new Blob([csvLines.join("\n")], { type: "text/csv;charset=utf-8" });
  triggerBlobDownload(blob, `${slugify(title, "imbris-sheet")}.csv`);
}

// ---------------------------------------------------------------------------
// SLIDES (.pptx)
// ---------------------------------------------------------------------------

const PPTX_THEMES: Record<
  SlideDeckData["theme"],
  { bg: string; title: string; body: string; accent: string; muted: string }
> = {
  paper: { bg: "FAF9F5", title: "1C1B18", body: "3F3D37", accent: "C96A3D", muted: "757068" },
  charcoal: { bg: "1A1918", title: "F4F2EC", body: "D9D5CC", accent: "C96A3D", muted: "9C968B" },
  slate: { bg: "1E242B", title: "F8FAFC", body: "CBD5E1", accent: "5B8DEF", muted: "94A3B8" },
  sand: { bg: "F2ECE2", title: "2A2520", body: "4D443B", accent: "9E5A3C", muted: "7C7064" },
};

export async function exportDeckToPptx(data: SlideDeckData, title: string): Promise<void> {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_16x9";
  pptx.title = data.deckTitle || title || "Imbris Presentation";
  pptx.author = "Imbris";

  const theme = PPTX_THEMES[data.theme] || PPTX_THEMES.paper;

  for (const slideData of data.slides) {
    const slide = pptx.addSlide();
    slide.background = { color: theme.bg };

    if (slideData.layout === "title") {
      slide.addShape(pptx.ShapeType.rect, {
        x: 0.7,
        y: 2.05,
        w: 1.0,
        h: 0.06,
        fill: { color: theme.accent },
      });
      slide.addText(slideData.title || "Untitled", {
        x: 0.7,
        y: 2.25,
        w: 8.6,
        h: 1.35,
        fontSize: 36,
        bold: true,
        color: theme.title,
        fontFace: "Georgia",
      });
      if (slideData.subtitle) {
        slide.addText(slideData.subtitle, {
          x: 0.7,
          y: 3.65,
          w: 8.2,
          h: 0.8,
          fontSize: 18,
          color: theme.muted,
          fontFace: "Calibri",
        });
      }
    } else if (slideData.layout === "quote") {
      slide.addText(`“${slideData.title}”`, {
        x: 0.9,
        y: 1.75,
        w: 8.2,
        h: 2.2,
        fontSize: 28,
        italic: true,
        color: theme.title,
        align: "center",
        fontFace: "Georgia",
      });
      if (slideData.bullets[0]) {
        slide.addText(`— ${slideData.bullets[0]}`, {
          x: 0.9,
          y: 4.1,
          w: 8.2,
          h: 0.5,
          fontSize: 14,
          color: theme.accent,
          align: "center",
        });
      }
    } else if (slideData.layout === "two-column") {
      slide.addText(slideData.title || "Slide", {
        x: 0.65,
        y: 0.5,
        w: 8.7,
        h: 0.7,
        fontSize: 24,
        bold: true,
        color: theme.title,
        fontFace: "Georgia",
      });
      const mid = Math.ceil(slideData.bullets.length / 2);
      const left = slideData.bullets.slice(0, mid);
      const right = slideData.bullets.slice(mid);
      if (left.length > 0) {
        slide.addText(
          left.map((b) => ({ text: b, options: { bullet: true, breakLine: true } })),
          { x: 0.65, y: 1.45, w: 4.1, h: 3.5, fontSize: 16, color: theme.body, valign: "top" }
        );
      }
      if (right.length > 0) {
        slide.addText(
          right.map((b) => ({ text: b, options: { bullet: true, breakLine: true } })),
          { x: 5.2, y: 1.45, w: 4.1, h: 3.5, fontSize: 16, color: theme.body, valign: "top" }
        );
      }
    } else {
      slide.addText(slideData.title || "Slide", {
        x: 0.65,
        y: 0.5,
        w: 8.7,
        h: 0.75,
        fontSize: 24,
        bold: true,
        color: theme.title,
        fontFace: "Georgia",
      });
      slide.addShape(pptx.ShapeType.rect, {
        x: 0.65,
        y: 1.25,
        w: 8.7,
        h: 0.015,
        fill: { color: theme.muted, transparency: 65 },
      });
      if (slideData.bullets.length > 0) {
        slide.addText(
          slideData.bullets.map((b) => ({
            text: b,
            options: { bullet: true, breakLine: true, paraSpaceAfter: 10 },
          })),
          { x: 0.65, y: 1.55, w: 8.7, h: 3.5, fontSize: 17, color: theme.body, valign: "top" }
        );
      }
    }

    if (slideData.notes) {
      slide.addNotes(slideData.notes);
    }
  }

  await pptx.writeFile({ fileName: `${slugify(data.deckTitle || title, "imbris-deck")}.pptx` });
}

// ---------------------------------------------------------------------------
// DOCS (.docx)
// ---------------------------------------------------------------------------

function extractTextRuns(el: Node): TextRun[] {
  const runs: TextRun[] = [];
  el.childNodes.forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent || "";
      if (t) runs.push(new TextRun({ text: t }));
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const elem = node as HTMLElement;
      const tag = elem.tagName.toLowerCase();
      const text = elem.textContent || "";
      if (!text) return;
      runs.push(
        new TextRun({
          text,
          bold: tag === "strong" || tag === "b",
          italics: tag === "em" || tag === "i",
          underline: tag === "u" ? {} : undefined,
        })
      );
    }
  });
  return runs.length > 0 ? runs : [new TextRun("")];
}

export async function exportDocToDocx(data: DocEditorData, title: string): Promise<void> {
  const parser = new DOMParser();
  const parsed = parser.parseFromString(data.html || `<p>${data.markdown || ""}</p>`, "text/html");
  const children: Array<Paragraph | Table> = [];

  Array.from(parsed.body.children).forEach((el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === "h1") {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_1,
          children: extractTextRuns(el),
          spacing: { after: 180 },
        })
      );
    } else if (tag === "h2") {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_2,
          children: extractTextRuns(el),
          spacing: { before: 220, after: 120 },
        })
      );
    } else if (tag === "h3") {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_3,
          children: extractTextRuns(el),
          spacing: { before: 160, after: 80 },
        })
      );
    } else if (tag === "blockquote") {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: el.textContent || "", italics: true, color: "555555" })],
          indent: { left: 480 },
          spacing: { before: 120, after: 120 },
        })
      );
    } else if (tag === "ul" || tag === "ol") {
      el.querySelectorAll("li").forEach((li, idx) => {
        children.push(
          new Paragraph({
            children:
              tag === "ol"
                ? [new TextRun(`${idx + 1}. ${li.textContent || ""}`)]
                : extractTextRuns(li),
            bullet: tag === "ul" ? { level: 0 } : undefined,
            spacing: { after: 60 },
          })
        );
      });
    } else if (tag === "table") {
      const trNodes = Array.from(el.querySelectorAll("tr"));
      if (trNodes.length > 0) {
        const rows = trNodes.map(
          (tr) =>
            new TableRow({
              children: Array.from(tr.querySelectorAll("th, td")).map(
                (cell) =>
                  new TableCell({
                    children: [
                      new Paragraph({
                        alignment: AlignmentType.LEFT,
                        children: [
                          new TextRun({
                            text: (cell.textContent || "").trim(),
                            bold: cell.tagName.toLowerCase() === "th",
                          }),
                        ],
                      }),
                    ],
                  })
              ),
            })
        );
        children.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows,
          })
        );
      }
    } else if (tag === "hr") {
      children.push(new Paragraph({ text: "──────────────────────────", spacing: { after: 140 } }));
    } else {
      children.push(
        new Paragraph({
          children: extractTextRuns(el),
          spacing: { after: 120 },
        })
      );
    }
  });

  const doc = new Document({
    sections: [
      {
        properties: {},
        children:
          children.length > 0
            ? children
            : [new Paragraph({ children: [new TextRun(data.title || title || "Document")] })],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  triggerBlobDownload(blob, `${slugify(data.title || title, "imbris-doc")}.docx`);
}

// ---------------------------------------------------------------------------
// NOTEBOOK (.ipynb)
// ---------------------------------------------------------------------------

export function exportNotebookToIpynb(data: NotebookData, title: string): void {
  const nb = {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {
      kernelspec: {
        display_name: data.kernel || "Python 3",
        language: data.cells.some((c) => c.type === "code" && c.language === "python")
          ? "python"
          : "javascript",
        name: "python3",
      },
      language_info: { name: "python", version: "3.11" },
    },
    cells: data.cells.map((cell) => {
      const sourceLines = cell.source.split("\n").map((line, i, arr) =>
        i < arr.length - 1 ? `${line}\n` : line
      );
      if (cell.type === "markdown") {
        return {
          cell_type: "markdown",
          id: cell.id,
          metadata: {},
          source: sourceLines,
        };
      }
      return {
        cell_type: "code",
        id: cell.id,
        execution_count: null,
        metadata: {},
        outputs: (cell.outputs || []).map((out) =>
          out.type === "error"
            ? { output_type: "error", ename: "Error", evalue: out.content, traceback: [out.content] }
            : { output_type: "stream", name: "stdout", text: [out.content] }
        ),
        source: sourceLines,
      };
    }),
  };

  const blob = new Blob([JSON.stringify(nb, null, 2)], {
    type: "application/x-ipynb+json;charset=utf-8",
  });
  triggerBlobDownload(blob, `${slugify(data.notebookTitle || title, "imbris-notebook")}.ipynb`);
}

// ---------------------------------------------------------------------------
// WHITEBOARD (.svg / .png / .json)
// ---------------------------------------------------------------------------

function escapeXml(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildWhiteboardSvgString(data: WhiteboardData, dark: boolean = false): string {
  const bg = dark ? "#1A1918" : "#FAF9F5";
  const stroke = dark ? "#9C968B" : "#57534E";
  const textInk = dark ? "#ECEAE4" : "#1C1B18";
  const nodeMap = new Map(data.nodes.map((n) => [n.id, n]));

  const edgesSvg = data.edges
    .map((e) => {
      const a = nodeMap.get(e.from);
      const b = nodeMap.get(e.to);
      if (!a || !b) return "";
      const x1 = a.x + a.w / 2;
      const y1 = a.y + a.h / 2;
      const x2 = b.x + b.w / 2;
      const y2 = b.y + b.h / 2;
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="1.8" marker-end="url(#arrow)" />${
        e.label
          ? `<text x="${mx}" y="${my - 6}" font-size="11" fill="${stroke}" text-anchor="middle" font-family="sans-serif">${escapeXml(e.label)}</text>`
          : ""
      }`;
    })
    .join("");

  const pathsSvg = (data.paths || [])
    .map((p) => {
      if (p.points.length < 2) return "";
      const d = p.points
        .map((pt, i) => `${i === 0 ? "M" : "L"} ${pt.x} ${pt.y}`)
        .join(" ");
      return `<path d="${d}" fill="none" stroke="${p.color || "#C96A3D"}" stroke-width="${p.width || 2.5}" stroke-linecap="round" stroke-linejoin="round" />`;
    })
    .join("");

  const nodesSvg = data.nodes
    .map((n) => {
      const fill = n.color || "#F6E7B4";
      if (n.type === "diamond") {
        const cx = n.x + n.w / 2;
        const cy = n.y + n.h / 2;
        const pts = `${cx},${n.y} ${n.x + n.w},${cy} ${cx},${n.y + n.h} ${n.x},${cy}`;
        return `<polygon points="${pts}" fill="${fill}" stroke="#3A3835" stroke-width="1.2" /><text x="${cx}" y="${cy + 4}" font-size="13" fill="#1C1B18" text-anchor="middle" font-family="sans-serif">${escapeXml(n.text)}</text>`;
      }
      if (n.type === "text") {
        return `<text x="${n.x + 8}" y="${n.y + 24}" font-size="15" font-weight="600" fill="${textInk}" font-family="Georgia, serif">${escapeXml(n.text)}</text>`;
      }
      const rx = n.type === "sticky" ? 4 : 10;
      return `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${rx}" fill="${fill}" stroke="#57534E" stroke-opacity="0.35" stroke-width="1.2" /><text x="${n.x + n.w / 2}" y="${n.y + n.h / 2 + 4}" font-size="13" fill="#1C1B18" text-anchor="middle" font-family="sans-serif">${escapeXml(n.text)}</text>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1100 680" width="1100" height="680"><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="${stroke}" /></marker></defs><rect width="100%" height="100%" fill="${bg}" />${edgesSvg}${pathsSvg}${nodesSvg}</svg>`;
}

export function exportWhiteboardToSvg(data: WhiteboardData, title: string, dark = false): void {
  const svg = buildWhiteboardSvgString(data, dark);
  triggerBlobDownload(new Blob([svg], { type: "image/svg+xml" }), `${slugify(title, "whiteboard")}.svg`);
}

export function exportWhiteboardToJson(data: WhiteboardData, title: string): void {
  triggerBlobDownload(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
    `${slugify(title, "whiteboard")}.json`
  );
}

export function exportWhiteboardToPng(data: WhiteboardData, title: string, dark = false): void {
  const svg = buildWhiteboardSvgString(data, dark);
  const img = new Image();
  const svgBlob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(svgBlob);
  img.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = 1650;
    canvas.height = 1020;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.scale(1.5, 1.5);
      ctx.drawImage(img, 0, 0);
      canvas.toBlob((pngBlob) => {
        if (pngBlob) triggerBlobDownload(pngBlob, `${slugify(title, "whiteboard")}.png`);
        URL.revokeObjectURL(url);
      }, "image/png");
    } else {
      URL.revokeObjectURL(url);
    }
  };
  img.onerror = () => URL.revokeObjectURL(url);
  img.src = url;
}
