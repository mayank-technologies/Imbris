/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as XLSX from "xlsx";
import mammoth from "mammoth";
import JSZip from "jszip";
import { sanitizeDisplayFilename } from "./workspaceStore.js";

export interface ExtractedDocumentSegment {
  citationLabel: string;
  text: string;
}

export interface ParsedUploadedDocument {
  title: string;
  fileType: "xlsx" | "csv" | "pptx" | "docx" | "ipynb" | "pdf" | "markdown" | "text" | "code";
  segments: ExtractedDocumentSegment[];
  fullText: string;
  pageOrUnitCount: number;
  workspacePayload?: Record<string, any>;
}

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_EXTENSIONS = new Set([
  ".xlsx",
  ".xls",
  ".csv",
  ".tsv",
  ".pptx",
  ".docx",
  ".ipynb",
  ".pdf",
  ".md",
  ".markdown",
  ".txt",
  ".json",
  ".yaml",
  ".yml",
  ".js",
  ".ts",
  ".tsx",
  ".jsx",
  ".py",
  ".sql",
  ".html",
  ".css",
  ".xml",
]);

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
}

function stripTags(raw: string): string {
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function getExtension(filename: string): string {
  const lower = filename.toLowerCase().trim();
  const idx = lower.lastIndexOf(".");
  return idx >= 0 ? lower.slice(idx) : "";
}

function hasZipMagic(buffer: Buffer): boolean {
  return (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07)
  );
}

function colIndexToLetter(index: number): string {
  let n = index;
  let result = "";
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

export function isSupportedUploadExtension(filename: string): boolean {
  return ALLOWED_EXTENSIONS.has(getExtension(filename));
}

async function parsePdfBuffer(buffer: Buffer, title: string): Promise<ParsedUploadedDocument> {
  const segments: ExtractedDocumentSegment[] = [];
  let pageCount = 0;

  if (buffer.subarray(0, 5).toString("ascii") !== "%PDF-") {
    throw new Error("File does not have a valid PDF header.");
  }

  try {
    // Dynamic import so pdfjs-dist legacy/node entry works reliably inside tsx/cjs bundle
    const pdfjsLib: any = await import("pdfjs-dist/legacy/build/pdf.mjs").catch(() =>
      import("pdfjs-dist")
    );
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
      disableFontFace: true,
      verbosity: 0,
    });
    const pdfDoc = await loadingTask.promise;
    pageCount = Math.min(pdfDoc.numPages || 0, 200);

    for (let p = 1; p <= pageCount; p++) {
      const page = await pdfDoc.getPage(p);
      const textContent = await page.getTextContent();
      const pageText = (textContent.items || [])
        .map((item: any) => (typeof item?.str === "string" ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (pageText) {
        segments.push({ citationLabel: `${title} · Page ${p}`, text: pageText });
      }
    }
  } catch (err) {
    console.warn("[Imbris Office Parser] PDF.js fallback triggered:", (err as Error)?.message);
    // Conservative printable text fallback if PDF font tables fail
    const fallbackText = buffer
      .toString("latin1")
      .match(/\(([^()\\]{4,})\)\s*Tj/g)
      ?.map((m) => m.slice(1, m.lastIndexOf(")")))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (fallbackText) {
      segments.push({ citationLabel: `${title} · Extracted Text`, text: fallbackText });
      pageCount = 1;
    }
  }

  if (segments.length === 0) {
    throw new Error("Could not extract readable text from this PDF (it may be scanned or encrypted).");
  }

  return {
    title,
    fileType: "pdf",
    segments,
    fullText: segments.map((s) => s.text).join("\n\n"),
    pageOrUnitCount: pageCount || segments.length,
  };
}

function parseSpreadsheetBuffer(
  buffer: Buffer,
  title: string,
  ext: string
): ParsedUploadedDocument {
  const workbook = XLSX.read(buffer, { type: "buffer", cellFormula: true, cellDates: true });
  const segments: ExtractedDocumentSegment[] = [];
  const sheetsPayload: Array<{
    name: string;
    rows: string[][];
  }> = [];

  for (const sheetName of workbook.SheetNames.slice(0, 12)) {
    const ws = workbook.Sheets[sheetName];
    if (!ws) continue;
    const rawRows: any[][] = XLSX.utils.sheet_to_json(ws, {
      header: 1,
      defval: "",
      blankrows: false,
      raw: false,
    });
    const cappedRows = rawRows.slice(0, 500).map((row) =>
      row.slice(0, 40).map((cell) => String(cell ?? ""))
    );

    // Preserve formulas when present on cells
    if (ws["!ref"]) {
      const range = XLSX.utils.decode_range(ws["!ref"]);
      const maxR = Math.min(range.e.r, 499);
      const maxC = Math.min(range.e.c, 39);
      for (let r = range.s.r; r <= maxR; r++) {
        for (let c = range.s.c; c <= maxC; c++) {
          const ref = `${colIndexToLetter(c)}${r + 1}`;
          const cellObj = ws[ref];
          if (cellObj && cellObj.f && cappedRows[r]) {
            cappedRows[r][c] = `=${cellObj.f}`;
          }
        }
      }
    }

    sheetsPayload.push({
      name: sheetName,
      rows: cappedRows.length > 0 ? cappedRows : [["", "", ""]],
    });

    // Build chunk-friendly text segments of ~25 rows per segment
    const headerRow = rawRows[0] ? rawRows[0].map((v) => String(v ?? "")).join(" | ") : "";
    for (let i = 0; i < Math.min(rawRows.length, 500); i += 25) {
      const slice = rawRows.slice(i, i + 25);
      const text = slice
        .map((r) => r.map((v) => String(v ?? "")).join(" | "))
        .join("\n")
        .trim();
      if (text) {
        const endRow = Math.min(i + slice.length, rawRows.length);
        segments.push({
          citationLabel: `${title} · ${sheetName} rows ${i + 1}-${endRow}`,
          text: i > 0 && headerRow ? `Columns: ${headerRow}\n${text}` : text,
        });
      }
    }
  }

  return {
    title,
    fileType: ext === ".csv" || ext === ".tsv" ? "csv" : "xlsx",
    segments: segments.length > 0 ? segments : [{ citationLabel: `${title} · Empty sheet`, text: "" }],
    fullText: segments.map((s) => s.text).join("\n\n"),
    pageOrUnitCount: Math.max(1, sheetsPayload.length),
    workspacePayload: {
      activeSheetIndex: 0,
      sheets: sheetsPayload.length > 0 ? sheetsPayload : [{ name: "Sheet 1", rows: [["Item", "Value"]] }],
    },
  };
}

async function parseDocxBuffer(buffer: Buffer, title: string): Promise<ParsedUploadedDocument> {
  if (!hasZipMagic(buffer)) {
    throw new Error("File is not a valid .docx archive.");
  }
  const htmlResult = await mammoth.convertToHtml({ buffer });
  const textResult = await mammoth.extractRawText({ buffer });
  const rawText = (textResult.value || stripTags(htmlResult.value || "")).trim();
  const safeHtml = (htmlResult.value || "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/\son\w+="[^"]*"/gi, "")
    .replace(/\son\w+='[^']*'/gi, "")
    .replace(/javascript:/gi, "");

  const paragraphs = rawText.split(/\n{2,}/).filter((p) => p.trim().length > 0);
  const segments: ExtractedDocumentSegment[] = [];
  let sectionIdx = 1;
  let buf = "";

  for (const para of paragraphs) {
    if ((buf + "\n\n" + para).length > 1400 && buf.trim()) {
      segments.push({ citationLabel: `${title} · Section ${sectionIdx}`, text: buf.trim() });
      sectionIdx++;
      buf = para;
    } else {
      buf = buf ? `${buf}\n\n${para}` : para;
    }
  }
  if (buf.trim()) {
    segments.push({ citationLabel: `${title} · Section ${sectionIdx}`, text: buf.trim() });
  }

  return {
    title,
    fileType: "docx",
    segments,
    fullText: rawText,
    pageOrUnitCount: Math.max(1, segments.length),
    workspacePayload: {
      title: title.replace(/\.docx$/i, ""),
      html: safeHtml || `<p>${rawText.replace(/\n/g, "</p><p>")}</p>`,
      markdown: rawText,
    },
  };
}

async function parsePptxBuffer(buffer: Buffer, title: string): Promise<ParsedUploadedDocument> {
  if (!hasZipMagic(buffer)) {
    throw new Error("File is not a valid .pptx presentation archive.");
  }
  const zip = await JSZip.loadAsync(buffer);
  const slidePaths = Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
    .sort((a, b) => {
      const na = parseInt(a.match(/slide(\d+)/i)?.[1] || "0", 10);
      const nb = parseInt(b.match(/slide(\d+)/i)?.[1] || "0", 10);
      return na - nb;
    })
    .slice(0, 60);

  const segments: ExtractedDocumentSegment[] = [];
  const slidesPayload: Array<{
    id: string;
    layout: "title" | "content" | "two-column" | "quote";
    title: string;
    subtitle?: string;
    bullets: string[];
    notes: string;
  }> = [];

  for (let i = 0; i < slidePaths.length; i++) {
    const slideFile = zip.files[slidePaths[i]];
    const xml = await slideFile.async("string");
    const slideNum = i + 1;

    // Extract text paragraphs safely from <a:p> blocks
    const paraMatches = xml.match(/<a:p\b[\s\S]*?<\/a:p>/g) || [];
    const lines: string[] = [];
    for (const pXml of paraMatches) {
      const textRuns = pXml.match(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g) || [];
      const joined = textRuns
        .map((r) => decodeXmlEntities(r.replace(/<[^>]+>/g, "")))
        .join("")
        .trim();
      if (joined) lines.push(joined);
    }

    // Attempt matching speaker notes
    let notes = "";
    const notePath = `ppt/notesSlides/notesSlide${slideNum}.xml`;
    if (zip.files[notePath]) {
      const noteXml = await zip.files[notePath].async("string");
      const noteRuns = noteXml.match(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g) || [];
      notes = noteRuns
        .map((r) => decodeXmlEntities(r.replace(/<[^>]+>/g, "")))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
    }

    const slideTitle = lines[0] || `Slide ${slideNum}`;
    const bullets = lines.slice(1).slice(0, 8);
    const segmentText = [slideTitle, ...bullets, notes ? `Notes: ${notes}` : ""]
      .filter(Boolean)
      .join("\n");

    if (segmentText.trim()) {
      segments.push({ citationLabel: `${title} · Slide ${slideNum}`, text: segmentText });
    }

    slidesPayload.push({
      id: `slide_${slideNum}_${Date.now().toString(36)}`,
      layout: i === 0 ? "title" : "content",
      title: slideTitle,
      subtitle: i === 0 ? bullets[0] || "" : undefined,
      bullets: i === 0 ? bullets.slice(1) : bullets,
      notes,
    });
  }

  return {
    title,
    fileType: "pptx",
    segments,
    fullText: segments.map((s) => s.text).join("\n\n"),
    pageOrUnitCount: Math.max(1, slidesPayload.length),
    workspacePayload: {
      deckTitle: title.replace(/\.pptx$/i, ""),
      theme: "paper",
      slides:
        slidesPayload.length > 0
          ? slidesPayload
          : [{ id: "slide_1", layout: "title", title: "Untitled Deck", bullets: [], notes: "" }],
    },
  };
}

function parseNotebookBuffer(buffer: Buffer, title: string): ParsedUploadedDocument {
  const raw = buffer.toString("utf-8");
  const parsed = JSON.parse(raw);
  const rawCells: any[] = Array.isArray(parsed?.cells) ? parsed.cells : [];

  const cellsPayload = rawCells.slice(0, 120).map((cell, idx) => {
    const sourceText = Array.isArray(cell?.source)
      ? cell.source.join("")
      : String(cell?.source || "");
    const outputs: Array<{ type: "text" | "error" | "html"; content: string }> = [];
    if (Array.isArray(cell?.outputs)) {
      for (const out of cell.outputs.slice(0, 10)) {
        if (out?.output_type === "stream") {
          const text = Array.isArray(out.text) ? out.text.join("") : String(out.text || "");
          outputs.push({ type: "text", content: text.slice(0, 4000) });
        } else if (out?.output_type === "error") {
          outputs.push({
            type: "error",
            content: `${out.ename || "Error"}: ${out.evalue || ""}`.slice(0, 1500),
          });
        } else if (out?.data?.["text/plain"]) {
          const text = Array.isArray(out.data["text/plain"])
            ? out.data["text/plain"].join("")
            : String(out.data["text/plain"] || "");
          outputs.push({ type: "text", content: text.slice(0, 4000) });
        } else if (out?.data?.["text/html"]) {
          const html = Array.isArray(out.data["text/html"])
            ? out.data["text/html"].join("")
            : String(out.data["text/html"] || "");
          outputs.push({
            type: "text",
            content: stripTags(html).slice(0, 4000),
          });
        }
      }
    }

    return {
      id: cell?.id || `cell_${idx + 1}`,
      type: cell?.cell_type === "markdown" ? "markdown" : "code",
      language:
        cell?.cell_type === "markdown"
          ? "markdown"
          : String(parsed?.metadata?.kernelspec?.language || "python").toLowerCase(),
      source: sourceText,
      outputs,
    };
  });

  const segments: ExtractedDocumentSegment[] = cellsPayload
    .filter((c) => c.source.trim().length > 0)
    .map((c, idx) => ({
      citationLabel: `${title} · Cell ${idx + 1} (${c.type})`,
      text: c.source.slice(0, 2500),
    }));

  return {
    title,
    fileType: "ipynb",
    segments,
    fullText: segments.map((s) => s.text).join("\n\n"),
    pageOrUnitCount: Math.max(1, cellsPayload.length),
    workspacePayload: {
      notebookTitle: title.replace(/\.ipynb$/i, ""),
      kernel: String(parsed?.metadata?.kernelspec?.display_name || "Python 3 / JS Sandbox"),
      cells:
        cellsPayload.length > 0
          ? cellsPayload
          : [{ id: "cell_1", type: "markdown", language: "markdown", source: "# New Notebook", outputs: [] }],
    },
  };
}

function parsePlainTextBuffer(
  buffer: Buffer,
  title: string,
  ext: string
): ParsedUploadedDocument {
  const raw = buffer.toString("utf-8");
  const isMarkdown = ext === ".md" || ext === ".markdown";
  const isText = ext === ".txt";
  const fileType: ParsedUploadedDocument["fileType"] = isMarkdown
    ? "markdown"
    : isText
      ? "text"
      : "code";

  const lines = raw.split(/\r?\n/);
  const segments: ExtractedDocumentSegment[] = [];
  const step = 60;
  for (let i = 0; i < lines.length; i += step) {
    const chunk = lines.slice(i, i + step).join("\n").trim();
    if (chunk) {
      segments.push({
        citationLabel: `${title} · Lines ${i + 1}-${Math.min(i + step, lines.length)}`,
        text: chunk,
      });
    }
  }

  return {
    title,
    fileType,
    segments,
    fullText: raw,
    pageOrUnitCount: Math.max(1, segments.length),
    workspacePayload: isMarkdown
      ? { title: title.replace(/\.(md|markdown)$/i, ""), markdown: raw, html: "" }
      : undefined,
  };
}

export async function parseUploadedDocument(params: {
  filename: string;
  buffer: Buffer;
}): Promise<ParsedUploadedDocument> {
  const safeTitle = sanitizeDisplayFilename(params.filename);
  const ext = getExtension(safeTitle);

  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error(
      `Unsupported file format (${ext || "unknown"}). Supported: .xlsx, .csv, .pptx, .docx, .ipynb, .pdf, .md, .txt, and code files.`
    );
  }
  if (!params.buffer || params.buffer.length === 0) {
    throw new Error("Uploaded file is empty.");
  }
  if (params.buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error("File exceeds the 10 MB upload limit.");
  }

  if (ext === ".pdf") {
    return parsePdfBuffer(params.buffer, safeTitle);
  }
  if (ext === ".xlsx" || ext === ".xls" || ext === ".csv" || ext === ".tsv") {
    return parseSpreadsheetBuffer(params.buffer, safeTitle, ext);
  }
  if (ext === ".docx") {
    return parseDocxBuffer(params.buffer, safeTitle);
  }
  if (ext === ".pptx") {
    return parsePptxBuffer(params.buffer, safeTitle);
  }
  if (ext === ".ipynb") {
    return parseNotebookBuffer(params.buffer, safeTitle);
  }
  return parsePlainTextBuffer(params.buffer, safeTitle, ext);
}
