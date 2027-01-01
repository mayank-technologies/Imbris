/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { getPreviewAssetById } from "./scenePhotoPipeline.js";

export interface SharedPreviewRecord {
  id: string;
  title: string;
  html: string;
  createdAt: string;
}

const PREVIEW_DB_PATH = path.join(process.cwd(), "shared_previews_db.json");
const MAX_HTML_BYTES = 512 * 1024; // 512 KB cap per shared app
const MAX_STORED_PREVIEWS = 200;
const VALID_ID_RE = /^[a-f0-9]{16}$/;

function readPreviewDb(): Record<string, SharedPreviewRecord> {
  try {
    if (!fs.existsSync(PREVIEW_DB_PATH)) {
      return {};
    }
    const raw = fs.readFileSync(PREVIEW_DB_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writePreviewDb(db: Record<string, SharedPreviewRecord>): void {
  try {
    fs.writeFileSync(PREVIEW_DB_PATH, JSON.stringify(db), "utf-8");
  } catch (err) {
    console.error("[Imbris Preview Share] Failed to write preview store:", err);
  }
}

export function isValidPreviewId(id: string): boolean {
  return VALID_ID_RE.test(id || "");
}

export function sanitizeDownloadFilename(title: string): string {
  const slug = (title || "imbris-app")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${slug || "imbris-app"}.html`;
}

export function escapeHtml(value: string): string {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function createSharedPreview(input: {
  title?: unknown;
  html?: unknown;
}): { ok: true; record: SharedPreviewRecord } | { ok: false; status: number; error: string } {
  const rawHtml = typeof input.html === "string" ? input.html : "";
  if (!rawHtml.trim()) {
    return { ok: false, status: 400, error: "Preview HTML is required." };
  }
  const byteLength = Buffer.byteLength(rawHtml, "utf-8");
  if (byteLength > MAX_HTML_BYTES) {
    return {
      ok: false,
      status: 413,
      error: "Preview app exceeds the 512 KB share limit. Please download the .html file instead.",
    };
  }

  const rawTitle = typeof input.title === "string" ? input.title.trim() : "";
  const safeTitle = (rawTitle || "Imbris App").replace(/[\r\n]+/g, " ").slice(0, 80);

  const id = crypto.randomBytes(8).toString("hex");
  const record: SharedPreviewRecord = {
    id,
    title: safeTitle,
    html: rawHtml,
    createdAt: new Date().toISOString(),
  };

  const db = readPreviewDb();
  db[id] = record;

  // Prune oldest records if exceeding MAX_STORED_PREVIEWS
  const entries = Object.values(db);
  if (entries.length > MAX_STORED_PREVIEWS) {
    entries.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const toRemove = entries.slice(0, entries.length - MAX_STORED_PREVIEWS);
    for (const item of toRemove) {
      delete db[item.id];
    }
  }

  writePreviewDb(db);
  return { ok: true, record };
}

export function getSharedPreviewById(id: string): SharedPreviewRecord | null {
  if (!isValidPreviewId(id)) return null;
  const db = readPreviewDb();
  const rec = db[id];
  if (!rec || typeof rec.html !== "string") return null;
  return rec;
}

const PREVIEW_ASSET_PATH_RE =
  /\/api\/preview-assets\/(scn_[a-f0-9]{16}\.(?:png|jpg|webp))/gi;

/**
 * Replaces `/api/preview-assets/scn_*.<ext>` references with inline base64 data URIs
 * read directly from verified local disk assets so sandboxed share viewers and
 * downloaded HTML files display photos without relying on proxy session cookies.
 */
export function inlinePreviewAssetsFromDisk(html: string): string {
  if (!html || !html.includes("/api/preview-assets/")) return html;
  const cache = new Map<string, string>();
  return html.replace(PREVIEW_ASSET_PATH_RE, (fullMatch, id: string) => {
    const key = id.toLowerCase();
    if (cache.has(key)) {
      return cache.get(key) as string;
    }
    const asset = getPreviewAssetById(key);
    if (!asset) {
      cache.set(key, fullMatch);
      return fullMatch;
    }
    const dataUri = `data:${asset.mime};base64,${asset.buf.toString("base64")}`;
    cache.set(key, dataUri);
    return dataUri;
  });
}

/**
 * Renders the host wrapper HTML for `/preview/:id`.
 * The user/AI HTML runs inside an isolated `sandbox="allow-scripts"` iframe with NO
 * `allow-same-origin` so untrusted preview scripts cannot access parent cookies,
 * localStorage, or app state.
 */
export function renderSharedPreviewViewerHtml(
  record: SharedPreviewRecord,
  origin?: string
): string {
  const safeTitle = escapeHtml(record.title);
  const inlinedHtml = inlinePreviewAssetsFromDisk(record.html);
  const resolvedHtml = origin
    ? inlinedHtml.replace(
        /(["'(])(\/api\/preview-assets\/)/g,
        `$1${origin.replace(/\/$/, "")}$2`
      )
    : inlinedHtml;
  const safeSrcDoc = escapeHtml(resolvedHtml);
  const downloadHref = `/api/preview/share/${record.id}/download`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle} — Imbris Preview</title>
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
    .viewer-shell {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
    }
    .viewer-bar {
      height: 48px;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 0 16px;
      background: #11192e;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
    .viewer-title-group {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .brand-dot {
      width: 8px;
      height: 8px;
      border-radius: 9999px;
      background: #C96A3D;
      flex-shrink: 0;
    }
    .viewer-title {
      font-size: 13px;
      font-weight: 600;
      color: #f1f5f9;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .viewer-brand {
      font-size: 12px;
      color: #94a3b8;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .viewer-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 32px;
      padding: 0 12px;
      border-radius: 8px;
      font-size: 12px;
      font-weight: 600;
      text-decoration: none;
      white-space: nowrap;
      cursor: pointer;
      transition: background 150ms ease;
    }
    .btn-primary {
      background: #C96A3D;
      color: #ffffff;
    }
    .btn-primary:hover {
      background: #b55c32;
    }
    .btn-ghost {
      background: rgba(255, 255, 255, 0.06);
      color: #e2e8f0;
      border: 1px solid rgba(255, 255, 255, 0.1);
    }
    .btn-ghost:hover {
      background: rgba(255, 255, 255, 0.12);
    }
    .viewer-frame {
      flex: 1;
      width: 100%;
      border: 0;
      background: #ffffff;
      display: block;
    }
    @media (max-width: 520px) {
      .viewer-brand { display: none; }
    }
  </style>
</head>
<body>
  <div class="viewer-shell">
    <header class="viewer-bar">
      <div class="viewer-title-group">
        <span class="brand-dot" aria-hidden="true"></span>
        <span class="viewer-title">${safeTitle}</span>
        <span class="viewer-brand">· Built with Imbris</span>
      </div>
      <div class="viewer-actions">
        <a class="btn btn-primary" href="${downloadHref}" download>Download .html</a>
        <a class="btn btn-ghost" href="/">Open Imbris</a>
      </div>
    </header>
    <iframe
      class="viewer-frame"
      title="${safeTitle}"
      sandbox="allow-scripts"
      referrerpolicy="no-referrer"
      srcdoc="${safeSrcDoc}"
    ></iframe>
  </div>
</body>
</html>`;
}
