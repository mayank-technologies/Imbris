/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";

export interface SharedPdfRecord {
  id: string;
  title: string;
  layout: "executive" | "study";
  html: string;
  pdfSizeBytes: number;
  createdAt: string;
}

const PDF_DB_PATH = path.join(process.cwd(), "shared_pdfs_db.json");
const PDF_FILES_DIR = path.join(process.cwd(), "shared_pdfs");
const MAX_HTML_BYTES = 512 * 1024; // 512 KB cap per viewer HTML
const MAX_PDF_BYTES = 3 * 1024 * 1024; // 3 MB cap per real .pdf binary
const MAX_STORED_PDFS = 100;
const VALID_ID_RE = /^[a-f0-9]{16}$/;

function ensurePdfDir(): void {
  if (!fs.existsSync(PDF_FILES_DIR)) {
    fs.mkdirSync(PDF_FILES_DIR, { recursive: true });
  }
}

function readPdfDb(): Record<string, SharedPdfRecord> {
  try {
    if (!fs.existsSync(PDF_DB_PATH)) {
      return {};
    }
    const raw = fs.readFileSync(PDF_DB_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writePdfDb(db: Record<string, SharedPdfRecord>): void {
  try {
    fs.writeFileSync(PDF_DB_PATH, JSON.stringify(db), "utf-8");
  } catch (err) {
    console.error("[Imbris PDF Share] Failed to write PDF index:", err);
  }
}

function escapeHtml(value: string): string {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function isValidSharedPdfId(id: string): boolean {
  return VALID_ID_RE.test(id || "");
}

export function sanitizePdfDownloadName(title: string): string {
  const slug = (title || "imbris-document")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${slug || "imbris-document"}.pdf`;
}

export function createSharedPdf(input: {
  title?: unknown;
  layout?: unknown;
  html?: unknown;
  pdfBase64?: unknown;
}):
  | { ok: true; record: SharedPdfRecord }
  | { ok: false; status: number; error: string } {
  const rawHtml = typeof input.html === "string" ? input.html : "";
  if (!rawHtml.trim()) {
    return { ok: false, status: 400, error: "Document preview HTML is required." };
  }
  if (Buffer.byteLength(rawHtml, "utf-8") > MAX_HTML_BYTES) {
    return { ok: false, status: 413, error: "Document HTML exceeds the 512 KB share limit." };
  }

  const rawBase64 = typeof input.pdfBase64 === "string" ? input.pdfBase64.trim() : "";
  const cleanedBase64 = rawBase64.includes(",") ? rawBase64.split(",")[1] : rawBase64;
  if (!cleanedBase64) {
    return { ok: false, status: 400, error: "PDF binary payload is required." };
  }

  let pdfBuffer: Buffer;
  try {
    pdfBuffer = Buffer.from(cleanedBase64, "base64");
  } catch {
    return { ok: false, status: 400, error: "Invalid PDF encoding." };
  }
  if (pdfBuffer.length < 16) {
    return { ok: false, status: 400, error: "Invalid or empty PDF file." };
  }
  if (pdfBuffer.length > MAX_PDF_BYTES) {
    return {
      ok: false,
      status: 413,
      error: "PDF exceeds the 3 MB share limit. Please download the .pdf directly.",
    };
  }
  // Confirm PDF magic header (%PDF-)
  if (pdfBuffer.subarray(0, 5).toString("ascii") !== "%PDF-") {
    return { ok: false, status: 400, error: "Uploaded file is not a valid PDF document." };
  }

  const rawTitle = typeof input.title === "string" ? input.title.trim() : "";
  const safeTitle = (rawTitle || "Imbris Document").replace(/[\r\n]+/g, " ").slice(0, 90);
  const layout: "executive" | "study" = input.layout === "study" ? "study" : "executive";

  const id = crypto.randomBytes(8).toString("hex");
  ensurePdfDir();
  const pdfPath = path.join(PDF_FILES_DIR, `${id}.pdf`);
  fs.writeFileSync(pdfPath, pdfBuffer);

  const record: SharedPdfRecord = {
    id,
    title: safeTitle,
    layout,
    html: rawHtml,
    pdfSizeBytes: pdfBuffer.length,
    createdAt: new Date().toISOString(),
  };

  const db = readPdfDb();
  db[id] = record;

  const entries = Object.values(db);
  if (entries.length > MAX_STORED_PDFS) {
    entries.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const toRemove = entries.slice(0, entries.length - MAX_STORED_PDFS);
    for (const item of toRemove) {
      delete db[item.id];
      const oldPath = path.join(PDF_FILES_DIR, `${item.id}.pdf`);
      try {
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      } catch {
        // ignore prune error
      }
    }
  }

  writePdfDb(db);
  return { ok: true, record };
}

export function getSharedPdfById(id: string): SharedPdfRecord | null {
  if (!isValidSharedPdfId(id)) return null;
  const db = readPdfDb();
  const rec = db[id];
  if (!rec || typeof rec.html !== "string") return null;
  return rec;
}

export function getSharedPdfFilePath(id: string): string | null {
  if (!isValidSharedPdfId(id)) return null;
  const candidate = path.join(PDF_FILES_DIR, `${id}.pdf`);
  if (!fs.existsSync(candidate)) return null;
  return candidate;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function renderSharedPdfViewerHtml(record: SharedPdfRecord): string {
  const safeTitle = escapeHtml(record.title);
  const safeSrcDoc = escapeHtml(record.html);
  const downloadHref = `/api/pdf/share/${record.id}/download`;
  const kindLabel = record.layout === "study" ? "Study Notes" : "Executive Report";
  const sizeLabel = formatBytes(record.pdfSizeBytes);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle} — Imbris PDF</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      height: 100dvh;
      overflow: hidden;
      background: #0f172a;
      color: #f8fafc;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .shell { display: flex; flex-direction: column; width: 100%; height: 100%; }
    .topbar {
      height: 52px;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 0 16px;
      background: #11192e;
      border-bottom: 1px solid rgba(255,255,255,0.08);
    }
    .title-group { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .dot { width: 8px; height: 8px; border-radius: 9999px; background: #C96A3D; flex-shrink: 0; }
    .doc-title {
      font-size: 13px;
      font-weight: 600;
      color: #f1f5f9;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .doc-meta {
      font-size: 12px;
      color: #94a3b8;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 34px;
      padding: 0 13px;
      border-radius: 8px;
      font-size: 12px;
      font-weight: 600;
      text-decoration: none;
      white-space: nowrap;
      cursor: pointer;
    }
    .btn-primary { background: #C96A3D; color: #ffffff; }
    .btn-primary:hover { background: #b55c32; }
    .btn-ghost {
      background: rgba(255,255,255,0.06);
      color: #e2e8f0;
      border: 1px solid rgba(255,255,255,0.1);
    }
    .btn-ghost:hover { background: rgba(255,255,255,0.12); }
    .frame { flex: 1; width: 100%; border: 0; background: #e5e7eb; display: block; }
    @media (max-width: 600px) { .doc-meta { display: none; } }
  </style>
</head>
<body>
  <div class="shell">
    <header class="topbar">
      <div class="title-group">
        <span class="dot" aria-hidden="true"></span>
        <span class="doc-title">${safeTitle}</span>
        <span class="doc-meta">· ${kindLabel} · ${sizeLabel}</span>
      </div>
      <div class="actions">
        <a class="btn btn-primary" href="${downloadHref}" download>Download .pdf</a>
        <a class="btn btn-ghost" href="/">Open Imbris</a>
      </div>
    </header>
    <iframe
      class="frame"
      title="${safeTitle}"
      sandbox="allow-scripts"
      referrerpolicy="no-referrer"
      srcdoc="${safeSrcDoc}"
    ></iframe>
  </div>
</body>
</html>`;
}
