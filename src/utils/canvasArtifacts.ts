/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { CanvasArtifact, CanvasLanguage, Message } from "../types";

export interface ParsedCodeBlock {
  blockIndex: number;
  rawLanguage: string;
  language: CanvasLanguage | null;
  code: string;
}

const PREVIEWABLE_LANGUAGE_MAP: Record<string, CanvasLanguage> = {
  html: "html",
  htm: "html",
  xhtml: "html",
  jsx: "react",
  tsx: "react",
  react: "react",
  svg: "svg",
  mermaid: "mermaid",
  js: "javascript",
  javascript: "javascript",
  mjs: "javascript",
  css: "css",
  scss: "css",
  md: "markdown",
  markdown: "markdown",
  sheet: "sheet",
  spreadsheet: "sheet",
  xlsx: "sheet",
  slides: "slides",
  deck: "slides",
  pptx: "slides",
  doc: "doc",
  docx: "doc",
  whiteboard: "whiteboard",
  board: "whiteboard",
  notebook: "notebook",
  ipynb: "notebook",
};

export function normalizeCanvasLanguage(
  rawLang: string,
  code?: string
): CanvasLanguage | null {
  const cleaned = (rawLang || "").trim().toLowerCase();
  if (cleaned && PREVIEWABLE_LANGUAGE_MAP[cleaned]) {
    return PREVIEWABLE_LANGUAGE_MAP[cleaned];
  }

  const snippet = (code || "").trim();
  if (!snippet) return null;

  if ((cleaned === "xml" || !cleaned) && /^<svg[\s>]/i.test(snippet)) {
    return "svg";
  }

  if (
    !cleaned &&
    (/<!doctype\s+html/i.test(snippet) || /^<html[\s>]/i.test(snippet))
  ) {
    return "html";
  }

  return null;
}

export function isPreviewableLanguage(rawLang: string, code?: string): boolean {
  return normalizeCanvasLanguage(rawLang, code) !== null;
}

export function isAutoOpenableArtifact(
  language: CanvasLanguage,
  code: string
): boolean {
  const trimmed = (code || "").trim();
  if (!trimmed || trimmed.length < 40) return false;

  switch (language) {
    case "html":
      return (
        /<!doctype\s+html/i.test(trimmed) ||
        /<html[\s>]/i.test(trimmed) ||
        /<body[\s>]/i.test(trimmed) ||
        (/<(div|section|main|header|form|canvas|table)[\s>]/i.test(trimmed) &&
          trimmed.split("\n").length >= 8)
      );
    case "react":
      return (
        /export\s+default\s+/i.test(trimmed) ||
        /function\s+[A-Z][A-Za-z0-9_]*/.test(trimmed) ||
        /const\s+[A-Z][A-Za-z0-9_]*\s*=/.test(trimmed)
      ) && /return\s*\(?[\s\S]*</.test(trimmed);
    case "svg":
      return /<svg[\s>]/i.test(trimmed) && trimmed.includes("</svg>");
    case "mermaid":
      return /^(graph|flowchart|sequenceDiagram|classDiagram|stateDiagram|erDiagram|journey|gantt|pie|mindmap|timeline|gitGraph)\b/im.test(
        trimmed
      );
    case "markdown":
      return (
        trimmed.length >= 280 &&
        trimmed.split(/\r?\n/).length >= 10 &&
        /^#{1,3}\s+\S+/m.test(trimmed)
      );
    case "sheet":
    case "slides":
    case "doc":
    case "whiteboard":
    case "notebook":
      return trimmed.startsWith("{") && trimmed.length >= 30;
    default:
      return false;
  }
}

export function getCanvasLanguageLabel(language: CanvasLanguage): string {
  switch (language) {
    case "html":
      return "HTML";
    case "react":
      return "React";
    case "svg":
      return "SVG";
    case "mermaid":
      return "Mermaid";
    case "javascript":
      return "JavaScript";
    case "css":
      return "CSS";
    case "markdown":
      return "Markdown";
    case "sheet":
      return "Sheet";
    case "slides":
      return "Slides";
    case "doc":
      return "Doc";
    case "whiteboard":
      return "Whiteboard";
    case "notebook":
      return "Notebook";
  }
}

export function getArtifactFileExtension(language: CanvasLanguage): string {
  switch (language) {
    case "html":
      return "html";
    case "react":
      return "tsx";
    case "svg":
      return "svg";
    case "mermaid":
      return "mmd";
    case "javascript":
      return "js";
    case "css":
      return "css";
    case "markdown":
      return "md";
    case "sheet":
      return "xlsx";
    case "slides":
      return "pptx";
    case "doc":
      return "docx";
    case "whiteboard":
      return "svg";
    case "notebook":
      return "ipynb";
  }
}

export function extractArtifactTitle(
  code: string,
  language: CanvasLanguage,
  fallbackNumber: number
): string {
  const trimmed = (code || "").trim();

  if (
    language === "sheet" ||
    language === "slides" ||
    language === "doc" ||
    language === "whiteboard" ||
    language === "notebook"
  ) {
    try {
      const parsed = JSON.parse(trimmed);
      const t = parsed?.title || parsed?.deckTitle || parsed?.notebookTitle;
      if (typeof t === "string" && t.trim()) return t.trim().slice(0, 60);
    } catch {
      // ignore malformed draft JSON
    }
    return `${getCanvasLanguageLabel(language)} ${fallbackNumber}`;
  }

  if (language === "html") {
    const titleMatch = trimmed.match(/<title[^>]*>([^<\n]{1,60})<\/title>/i);
    if (titleMatch?.[1]?.trim()) return titleMatch[1].trim();
    const h1Match = trimmed.match(/<h1[^>]*>([^<\n]{1,60})<\/h1>/i);
    if (h1Match?.[1]?.trim()) return h1Match[1].trim();
  }

  if (language === "react") {
    const fnMatch = trimmed.match(
      /(?:export\s+default\s+)?function\s+([A-Z][A-Za-z0-9_]*)/
    );
    if (fnMatch?.[1]) return fnMatch[1];
    const constMatch = trimmed.match(/const\s+([A-Z][A-Za-z0-9_]*)\s*=/);
    if (constMatch?.[1]) return constMatch[1];
  }

  if (language === "svg") {
    const svgTitleMatch = trimmed.match(/<title[^>]*>([^<\n]{1,50})<\/title>/i);
    if (svgTitleMatch?.[1]?.trim()) return svgTitleMatch[1].trim();
    const ariaMatch = trimmed.match(/aria-label=["']([^"']{1,50})["']/i);
    if (ariaMatch?.[1]?.trim()) return ariaMatch[1].trim();
    return `Vector Graphic ${fallbackNumber}`;
  }

  if (language === "mermaid") {
    const titleLine = trimmed.match(/^\s*title\s+(.{1,50})$/im);
    if (titleLine?.[1]?.trim()) return titleLine[1].trim();
    return `Architecture Diagram ${fallbackNumber}`;
  }

  if (language === "markdown") {
    const h1Line = trimmed.match(/^#\s+(.{1,60})$/m);
    if (h1Line?.[1]?.trim()) return h1Line[1].trim();
  }

  const label = getCanvasLanguageLabel(language);
  return `${label} Preview ${fallbackNumber}`;
}

export function sanitizeArtifactFilename(
  title: string,
  language: CanvasLanguage
): string {
  const ext = getArtifactFileExtension(language);
  const slug = (title || "imbris-artifact")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${slug || "imbris-artifact"}.${ext}`;
}

/**
 * Parses fenced code blocks in the exact order ReactMarkdown encounters block code nodes
 * (language-tagged fences or multi-line fenced blocks).
 */
export function parseMarkdownCodeBlocks(content: string): ParsedCodeBlock[] {
  if (!content) return [];
  const lines = content.split(/\r?\n/);
  const blocks: ParsedCodeBlock[] = [];

  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let rawLang = "";
  let buffer: string[] = [];
  let blockIndex = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (!inFence) {
      const openMatch = line.match(/^\s{0,3}(`{3,}|~{3,})([^\s`~]*)/);
      if (openMatch) {
        inFence = true;
        fenceChar = openMatch[1][0];
        fenceLen = openMatch[1].length;
        rawLang = (openMatch[2] || "").trim();
        buffer = [];
      }
      continue;
    }

    const closePattern = new RegExp(`^\\s{0,3}${fenceChar}{${fenceLen},}\\s*$`);
    if (closePattern.test(line)) {
      const code = buffer.join("\n");
      const hasNewline = buffer.length > 1;
      if (rawLang || hasNewline) {
        blocks.push({
          blockIndex,
          rawLanguage: rawLang,
          language: normalizeCanvasLanguage(rawLang, code),
          code,
        });
        blockIndex += 1;
      }
      inFence = false;
      fenceChar = "";
      fenceLen = 0;
      rawLang = "";
      buffer = [];
    } else {
      buffer.push(line);
    }
  }

  // Support trailing unclosed fence during live token streaming
  if (inFence && buffer.length > 0) {
    const code = buffer.join("\n");
    if (rawLang || buffer.length > 1) {
      blocks.push({
        blockIndex,
        rawLanguage: rawLang,
        language: normalizeCanvasLanguage(rawLang, code),
        code,
      });
    }
  }

  // Fallback: detect a complete raw HTML document emitted without an opening ```html fence
  if (!blocks.some((b) => b.language === "html")) {
    const rawHtmlMatch = content.match(
      /(<!doctype\s+html[\s\S]*?<\/html>|<html\b[^>]*>[\s\S]*?<\/html>)/i
    );
    if (rawHtmlMatch?.[1] && rawHtmlMatch[1].trim().length >= 80) {
      blocks.unshift({
        blockIndex: 0,
        rawLanguage: "html",
        language: "html",
        code: rawHtmlMatch[1].trim(),
      });
    }
  }

  return blocks;
}

export function buildArtifactId(messageId: string, blockIndex: number): string {
  return `${messageId}::${blockIndex}`;
}

export function stripBrokenLocalReferences(html: string): string {
  return html
    .replace(
      /<link\b[^>]*rel\s*=\s*["']stylesheet["'][^>]*href\s*=\s*["'](?!https?:\/\/|\/\/|data:|blob:)[^"']+["'][^>]*>\s*/gi,
      ""
    )
    .replace(
      /<link\b[^>]*href\s*=\s*["'](?!https?:\/\/|\/\/|data:|blob:)[^"']+["'][^>]*rel\s*=\s*["']stylesheet["'][^>]*>\s*/gi,
      ""
    )
    .replace(
      /<script\b[^>]*src\s*=\s*["'](?!https?:\/\/|\/\/|data:|blob:)[^"']+["'][^>]*>\s*<\/script>\s*/gi,
      ""
    );
}

export function mergeHtmlCssJsBundle(
  htmlCode: string,
  cssBlocks: string[],
  jsBlocks: string[]
): string {
  let merged = stripBrokenLocalReferences(htmlCode);

  const combinedCss = cssBlocks
    .map((c) => c.trim())
    .filter(Boolean)
    .join("\n\n")
    .replace(/<\/style/gi, "<\\/style");

  const combinedJs = jsBlocks
    .map((j) => j.trim())
    .filter(Boolean)
    .join("\n\n")
    .replace(/<\/script/gi, "<\\/script");

  if (combinedCss) {
    const styleTag = `<style data-imbris-bundled="css">\n${combinedCss}\n</style>`;
    if (/<\/head>/i.test(merged)) {
      merged = merged.replace(/<\/head>/i, `${styleTag}\n</head>`);
    } else if (/<head[^>]*>/i.test(merged)) {
      merged = merged.replace(/<head[^>]*>/i, (m) => `${m}\n${styleTag}`);
    } else if (/<body[^>]*>/i.test(merged)) {
      merged = merged.replace(/<body[^>]*>/i, (m) => `${styleTag}\n${m}`);
    } else {
      merged = `${styleTag}\n${merged}`;
    }
  }

  if (combinedJs) {
    const scriptTag = `<script data-imbris-bundled="js">\n${combinedJs}\n</script>`;
    if (/<\/body>/i.test(merged)) {
      merged = merged.replace(/<\/body>/i, `${scriptTag}\n</body>`);
    } else if (/<\/html>/i.test(merged)) {
      merged = merged.replace(/<\/html>/i, `${scriptTag}\n</html>`);
    } else {
      merged = `${merged}\n${scriptTag}`;
    }
  }

  return merged;
}

export function extractArtifactsFromMessages(
  sessionId: string,
  messages: Message[],
  drafts: Record<string, string> = {}
): CanvasArtifact[] {
  const artifacts: CanvasArtifact[] = [];
  let versionCounter = 1;

  for (const msg of messages) {
    if (msg.role !== "assistant" || !msg.content) continue;
    const blocks = parseMarkdownCodeBlocks(msg.content);

    const hasHtmlBlock = blocks.some((b) => b.language === "html");
    const siblingCss = hasHtmlBlock
      ? blocks.filter((b) => b.language === "css").map((b) => b.code)
      : [];
    const siblingJs = hasHtmlBlock
      ? blocks.filter((b) => b.language === "javascript").map((b) => b.code)
      : [];

    for (const block of blocks) {
      if (!block.language) continue;
      const id = buildArtifactId(msg.id, block.blockIndex);
      const bundledOriginal =
        block.language === "html" &&
        (siblingCss.length > 0 || siblingJs.length > 0)
          ? mergeHtmlCssJsBundle(block.code, siblingCss, siblingJs)
          : block.code;

      const effectiveCode =
        typeof drafts[id] === "string" ? drafts[id] : bundledOriginal;

      artifacts.push({
        id,
        sessionId,
        messageId: msg.id,
        blockIndex: block.blockIndex,
        version: versionCounter,
        title: extractArtifactTitle(
          effectiveCode,
          block.language,
          versionCounter
        ),
        language: block.language,
        rawLanguage: block.rawLanguage || block.language,
        originalCode: bundledOriginal,
        code: effectiveCode,
        createdAt: msg.timestamp || "",
      });
      versionCounter += 1;
    }
  }

  return artifacts;
}

function escapeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function buildBridgeScript(instanceId: string): string {
  return `<script data-imbris-bridge="true">
(function() {
  var INSTANCE_ID = ${escapeJsonForScript(instanceId)};
  function postToHost(type, payload) {
    try {
      window.parent.postMessage(Object.assign({
        source: "imbris-canvas-preview",
        instanceId: INSTANCE_ID,
        type: type
      }, payload || {}), "*");
    } catch (_) {}
  }

  // Safe per-frame in-memory storage polyfill for opaque sandboxed iframes
  function createMemoryStorage() {
    var store = new Map();
    return {
      getItem: function(key) {
        var k = String(key);
        return store.has(k) ? store.get(k) : null;
      },
      setItem: function(key, value) {
        store.set(String(key), String(value));
      },
      removeItem: function(key) {
        store.delete(String(key));
      },
      clear: function() {
        store.clear();
      },
      key: function(index) {
        var keys = Array.from(store.keys());
        return index >= 0 && index < keys.length ? keys[index] : null;
      },
      get length() {
        return store.size;
      }
    };
  }

  ["localStorage", "sessionStorage"].forEach(function(prop) {
    var needsPolyfill = false;
    try {
      var testStore = window[prop];
      if (!testStore) {
        needsPolyfill = true;
      } else {
        testStore.setItem("__imbris_probe__", "1");
        testStore.removeItem("__imbris_probe__");
      }
    } catch (_) {
      needsPolyfill = true;
    }
    if (needsPolyfill) {
      var mem = createMemoryStorage();
      try {
        Object.defineProperty(window, prop, {
          configurable: true,
          enumerable: true,
          get: function() { return mem; }
        });
      } catch (_) {
        try {
          Object.defineProperty(Window.prototype, prop, {
            configurable: true,
            enumerable: true,
            get: function() { return mem; }
          });
        } catch (_) {}
      }
    }
  });

  // Safe non-blocking modal fallbacks inside sandboxed frames
  try {
    var nativeAlert = window.alert;
    window.alert = function(msg) {
      try { console.log("[Preview Alert]", msg); } catch (_) {}
      try { if (nativeAlert && false) nativeAlert(msg); } catch (_) {}
    };
    window.confirm = function(msg) {
      try { console.log("[Preview Confirm]", msg); } catch (_) {}
      return true;
    };
    window.prompt = function(_msg, defVal) {
      return defVal !== undefined ? String(defVal) : "";
    };
  } catch (_) {}

  function formatErrorArg(arg) {
    if (arg instanceof Error) return arg.message || String(arg);
    if (arg && typeof arg === "object" && typeof arg.message === "string") {
      return arg.message || String(arg);
    }
    if (typeof arg === "string") return arg;
    try { return JSON.stringify(arg); } catch (_) { return String(arg); }
  }

  try {
    var origConsoleError = console.error;
    console.error = function() {
      try {
        var args = Array.prototype.slice.call(arguments);
        var text = args.map(formatErrorArg).join(" ").trim();
        if (text) {
          postToHost("error", { message: text.slice(0, 320) });
        }
      } catch (_) {}
      if (origConsoleError) {
        origConsoleError.apply(console, arguments);
      }
    };
  } catch (_) {}

  window.addEventListener("error", function(event) {
    var msg = event && event.message ? String(event.message) : "Runtime error in preview";
    var line = event && event.lineno ? Number(event.lineno) : undefined;
    postToHost("error", { message: msg, line: line });
  });
  window.addEventListener("unhandledrejection", function(event) {
    var reason = event && event.reason ? (event.reason.message || String(event.reason)) : "Unhandled promise rejection";
    postToHost("error", { message: reason });
  });
  window.__IMBRIS_POST__ = postToHost;
  window.addEventListener("DOMContentLoaded", function() {
    postToHost("ready", {});
  });
})();
</script>`;
}

function resolveBackdropColors(
  theme: "light" | "dark",
  backdrop: "auto" | "light" | "dark"
): { isDark: boolean; bg: string; fg: string; muted: string; border: string } {
  const isDark = backdrop === "auto" ? theme === "dark" : backdrop === "dark";
  return isDark
    ? {
        isDark: true,
        bg: "#0e1628",
        fg: "#e2e8f0",
        muted: "#94a3b8",
        border: "#1e293b",
      }
    : {
        isDark: false,
        bg: "#ffffff",
        fg: "#0f172a",
        muted: "#64748b",
        border: "#e2e8f0",
      };
}

function sanitizeSvgMarkup(rawSvg: string): string {
  return rawSvg
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript:/gi, "");
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInlineMarkdownSafe(raw: string): string {
  const escaped = escapeHtml(raw);
  // Protect inline code spans first
  const codeSpans: string[] = [];
  const withPlaceholders = escaped.replace(/`([^`]+)`/g, (_m, code) => {
    const idx = codeSpans.push(`<code>${code}</code>`) - 1;
    return `@@CODE_${idx}@@`;
  });

  const formatted = withPlaceholders
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
    )
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_]+)__/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/~~([^~]+)~~/g, "<del>$1</del>");

  return formatted.replace(/@@CODE_(\d+)@@/g, (_m, idx) => codeSpans[Number(idx)] || "");
}

function splitMarkdownTableRow(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

function renderMarkdownSafeHtml(md: string): string {
  const lines = md.split(/\r?\n/);
  const out: string[] = [];
  let inCode = false;
  let codeLang = "";
  let codeLines: string[] = [];
  let listType: "ul" | "ol" | null = null;

  const closeList = () => {
    if (listType) {
      out.push(`</${listType}>`);
      listType = null;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.trim().startsWith("```")) {
      closeList();
      if (!inCode) {
        inCode = true;
        codeLang = line.trim().slice(3).trim();
        codeLines = [];
      } else {
        const langAttr = codeLang ? ` data-lang="${escapeHtml(codeLang)}"` : "";
        out.push(
          `<pre${langAttr}><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`
        );
        inCode = false;
        codeLang = "";
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      closeList();
      continue;
    }

    // GFM table detection
    if (
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])
    ) {
      closeList();
      const headers = splitMarkdownTableRow(trimmed);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
        rows.push(splitMarkdownTableRow(lines[i]));
        i += 1;
      }
      i -= 1;

      const ths = headers
        .map((h) => `<th>${formatInlineMarkdownSafe(h)}</th>`)
        .join("");
      const trs = rows
        .map(
          (r) =>
            `<tr>${headers
              .map((_h, idx) => `<td>${formatInlineMarkdownSafe(r[idx] || "")}</td>`)
              .join("")}</tr>`
        )
        .join("");
      out.push(`<div class="table-wrap"><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`);
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      closeList();
      out.push("<hr />");
      continue;
    }

    if (/^####\s+/.test(trimmed)) {
      closeList();
      out.push(`<h4>${formatInlineMarkdownSafe(trimmed.replace(/^####\s+/, ""))}</h4>`);
    } else if (/^###\s+/.test(trimmed)) {
      closeList();
      out.push(`<h3>${formatInlineMarkdownSafe(trimmed.replace(/^###\s+/, ""))}</h3>`);
    } else if (/^##\s+/.test(trimmed)) {
      closeList();
      out.push(`<h2>${formatInlineMarkdownSafe(trimmed.replace(/^##\s+/, ""))}</h2>`);
    } else if (/^#\s+/.test(trimmed)) {
      closeList();
      out.push(`<h1>${formatInlineMarkdownSafe(trimmed.replace(/^#\s+/, ""))}</h1>`);
    } else if (/^[-*]\s+\[([ xX])\]\s+/.test(trimmed)) {
      const m = trimmed.match(/^[-*]\s+\[([ xX])\]\s+(.*)$/);
      const checked = m?.[1]?.toLowerCase() === "x";
      if (listType !== "ul") {
        closeList();
        listType = "ul";
        out.push('<ul class="checklist">');
      }
      out.push(
        `<li class="check-item${checked ? " checked" : ""}"><span class="check-box">${checked ? "&#10003;" : ""}</span><span>${formatInlineMarkdownSafe(m?.[2] || "")}</span></li>`
      );
    } else if (/^[-*]\s+/.test(trimmed)) {
      if (listType !== "ul") {
        closeList();
        listType = "ul";
        out.push("<ul>");
      }
      out.push(`<li>${formatInlineMarkdownSafe(trimmed.replace(/^[-*]\s+/, ""))}</li>`);
    } else if (/^\d+\.\s+/.test(trimmed)) {
      if (listType !== "ol") {
        closeList();
        listType = "ol";
        out.push("<ol>");
      }
      out.push(`<li>${formatInlineMarkdownSafe(trimmed.replace(/^\d+\.\s+/, ""))}</li>`);
    } else if (/^>\s?/.test(trimmed)) {
      closeList();
      out.push(`<blockquote>${formatInlineMarkdownSafe(trimmed.replace(/^>\s?/, ""))}</blockquote>`);
    } else {
      closeList();
      out.push(`<p>${formatInlineMarkdownSafe(trimmed)}</p>`);
    }
  }

  closeList();
  if (inCode && codeLines.length > 0) {
    out.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
  }

  return out.join("\n");
}

const PREVIEW_ASSET_MATCH_RE =
  /\/api\/preview-assets\/(scn_[a-f0-9]{16}\.(?:png|jpg|webp))/gi;

/**
 * Returns unique `/api/preview-assets/scn_*.<ext>` paths referenced in preview HTML.
 */
export function extractPreviewAssetPaths(html: string): string[] {
  if (!html || !html.includes("/api/preview-assets/")) return [];
  const seen = new Set<string>();
  const matches = html.matchAll(PREVIEW_ASSET_MATCH_RE);
  for (const m of matches) {
    const id = (m[1] || "").toLowerCase();
    if (id) seen.add(`/api/preview-assets/${id}`);
  }
  return Array.from(seen);
}

/**
 * Replaces `/api/preview-assets/scn_*.<ext>` references with parent-fetched inline
 * `data:image/...;base64,...` URIs so `<iframe sandbox="allow-scripts">` renders
 * photos even behind session-cookie auth proxies. Unresolved paths fall back to
 * `previewOrigin`-prefixed URLs.
 */
export function applyResolvedPreviewAssets(
  html: string,
  resolved?: Record<string, string>,
  previewOrigin?: string
): string {
  if (!html || !html.includes("/api/preview-assets/")) return html;
  const origin = previewOrigin ? previewOrigin.replace(/\/$/, "") : "";
  const replaced = html.replace(
    PREVIEW_ASSET_MATCH_RE,
    (fullMatch, id: string) => {
      const canonical = `/api/preview-assets/${id.toLowerCase()}`;
      const dataUrl = resolved?.[canonical];
      if (dataUrl && dataUrl.startsWith("data:image/")) {
        return dataUrl;
      }
      return origin ? `${origin}${canonical}` : fullMatch;
    }
  );
  // If an existing HTML snippet already prefixed a same-origin URL before /api/preview-assets/
  // and we now have a data URL, collapse origin+data:image back to just the data URL.
  if (origin) {
    const escapedOrigin = origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return replaced.replace(
      new RegExp(`${escapedOrigin}(data:image\\/)`, "g"),
      "$1"
    );
  }
  return replaced;
}

export interface BuildPreviewOptions {
  code: string;
  language: CanvasLanguage;
  theme: "light" | "dark";
  backdrop: "auto" | "light" | "dark";
  instanceId: string;
  resolvedPreviewAssets?: Record<string, string>;
}

/**
 * Generates an isolated HTML document intended strictly for
 * `<iframe sandbox="allow-scripts">` (never paired with `allow-same-origin`).
 */
export function buildSandboxedPreviewHtml({
  code,
  language,
  theme,
  backdrop,
  instanceId,
  resolvedPreviewAssets,
}: BuildPreviewOptions): string {
  const palette = resolveBackdropColors(theme, backdrop);
  const bridgeScript = buildBridgeScript(instanceId);

  if (language === "html") {
    const rawCleanedHtml = stripBrokenLocalReferences(code);
    const previewOrigin =
      typeof window !== "undefined" && window.location?.origin
        ? window.location.origin.replace(/\/$/, "")
        : "";
    const cleanedHtml = applyResolvedPreviewAssets(
      rawCleanedHtml,
      resolvedPreviewAssets,
      previewOrigin
    );
    const trimmed = cleanedHtml.trim();
    const isFullDoc =
      /<!doctype\s+html/i.test(trimmed) || /<html[\s>]/i.test(trimmed);

    const hasOwnStyling =
      /<style[\s>]/i.test(cleanedHtml) ||
      /rel\s*=\s*["']stylesheet["']/i.test(cleanedHtml) ||
      /cdn\.tailwindcss\.com/i.test(cleanedHtml);

    const minimalFallbackStyle = !hasOwnStyling
      ? `<style data-imbris-fallback="true">
  *, *::before, *::after { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    line-height: 1.6;
    background: ${palette.bg};
    color: ${palette.fg};
  }
  a { color: #c96a3d; text-decoration: none; }
  a:hover { text-decoration: underline; }
  button {
    font: inherit;
    padding: 8px 16px;
    border-radius: 8px;
    border: 1px solid ${palette.border};
    background: #c96a3d;
    color: #fff;
    cursor: pointer;
  }
</style>`
      : "";

    if (isFullDoc) {
      const headInject = `${bridgeScript}${minimalFallbackStyle ? `\n${minimalFallbackStyle}` : ""}`;
      if (/<head[^>]*>/i.test(cleanedHtml)) {
        return cleanedHtml.replace(/<head[^>]*>/i, (m) => `${m}\n${headInject}`);
      }
      if (/<html[^>]*>/i.test(cleanedHtml)) {
        return cleanedHtml.replace(
          /<html[^>]*>/i,
          (m) => `${m}\n<head>${headInject}</head>`
        );
      }
      return `${headInject}\n${cleanedHtml}`;
    }

    const usesTailwindClasses =
      /\bclass(Name)?=["'][^"']*(flex|grid|bg-|text-|p-|px-|py-|m-|rounded|border)/i.test(
        code
      );

    return `<!doctype html>
<html lang="en"${palette.isDark ? ' class="dark"' : ""}>
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${bridgeScript}
  ${
    usesTailwindClasses
      ? '<script src="https://cdn.tailwindcss.com"></script><script>tailwind.config={darkMode:"class"};</script>'
      : ""
  }
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px;
      min-height: 100vh;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: ${palette.bg};
      color: ${palette.fg};
      line-height: 1.5;
    }
  </style>
</head>
<body>
${code}
</body>
</html>`;
  }

  if (language === "svg") {
    const safeSvg = sanitizeSvgMarkup(code);
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${bridgeScript}
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      width: 100%;
      min-height: 100vh;
      background: ${palette.bg};
      background-image: radial-gradient(${palette.border} 1px, transparent 1px);
      background-size: 16px 16px;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .svg-stage {
      display: flex;
      align-items: center;
      justify-content: center;
      max-width: 100%;
      max-height: calc(100vh - 48px);
    }
    svg {
      max-width: 100%;
      max-height: calc(100vh - 48px);
      height: auto;
      display: block;
    }
  </style>
</head>
<body>
  <div class="svg-stage">${safeSvg}</div>
</body>
</html>`;
  }

  if (language === "css") {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${bridgeScript}
  <style id="__user_css"></style>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      margin: 0;
      padding: 24px;
      background: ${palette.bg};
      color: ${palette.fg};
    }
    .demo-shell { max-width: 720px; margin: 0 auto; display: grid; gap: 16px; }
    .demo-row { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
    .demo-card { padding: 18px; border: 1px solid ${palette.border}; border-radius: 12px; }
  </style>
</head>
<body>
  <div class="demo-shell">
    <header class="header demo-card">
      <h1>CSS Live Style Preview</h1>
      <p>Sample heading, paragraph, buttons, cards, and inputs rendered with your stylesheet.</p>
    </header>
    <div class="demo-row">
      <button class="btn button primary" type="button">Primary Button</button>
      <button class="btn button secondary" type="button">Secondary Action</button>
      <a href="#preview" class="link">Sample Link</a>
    </div>
    <div class="card demo-card">
      <h2>Card Component</h2>
      <p>Body text inside a container with semantic classes like <code>.card</code>, <code>.btn</code>, and <code>.badge</code>.</p>
      <span class="badge tag">Status Tag</span>
    </div>
    <form class="form demo-card" onsubmit="event.preventDefault()">
      <label for="demo-input">Input Field</label><br/>
      <input id="demo-input" class="input" type="text" value="Imbris Preview" style="margin-top:6px;padding:8px 10px;" />
    </form>
  </div>
  <script id="__imbris_css_payload" type="application/json">${escapeJsonForScript(code)}</script>
  <script>
    document.getElementById("__user_css").textContent = JSON.parse(document.getElementById("__imbris_css_payload").textContent);
  </script>
</body>
</html>`;
  }

  if (language === "javascript") {
    const looksLikeReactJsx =
      /\b(useState|useEffect|useRef|useMemo|useCallback)\s*\(/.test(code) ||
      (/return\s*\(\s*</.test(code) && /className=/.test(code));
    const safeInlineJs = code.replace(/<\/script/gi, "<\\/script");
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${bridgeScript}
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: ${palette.bg};
      color: ${palette.fg};
      display: grid;
      gap: 16px;
    }
    #app:empty { display: none; }
    .console-panel {
      border: 1px solid ${palette.border};
      border-radius: 10px;
      overflow: hidden;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
    }
    .console-head {
      padding: 8px 12px;
      border-bottom: 1px solid ${palette.border};
      color: ${palette.muted};
      font-weight: 600;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .console-log {
      padding: 10px 12px;
      margin: 0;
      white-space: pre-wrap;
      word-break: break-word;
      display: grid;
      gap: 6px;
    }
    .log-row {
      padding: 4px 8px;
      border-radius: 6px;
      border: 1px solid ${palette.border};
    }
    .log-err { color: #dc2626; border-color: rgba(220, 38, 38, 0.35); }
  </style>
</head>
<body>
  <div id="app"></div>
  <div class="console-panel">
    <div class="console-head">Console Output</div>
    <div id="__console_out" class="console-log"></div>
  </div>
  <script>
    (function() {
      var out = document.getElementById("__console_out");
      function appendRow(kind, args) {
        var row = document.createElement("div");
        row.className = "log-row" + (kind === "error" ? " log-err" : "");
        row.textContent = Array.prototype.slice.call(args).map(function(a) {
          if (typeof a === "string") return a;
          try { return JSON.stringify(a, null, 2); } catch (_) { return String(a); }
        }).join(" ");
        out.appendChild(row);
      }
      window.__imbrisAppendRow = appendRow;
      var origLog = console.log;
      var origWarn = console.warn;
      var origError = console.error;
      console.log = function() { appendRow("log", arguments); origLog.apply(console, arguments); };
      console.warn = function() { appendRow("warn", arguments); origWarn.apply(console, arguments); };
      console.error = function() { appendRow("error", arguments); origError.apply(console, arguments); };
      window.addEventListener("error", function(ev) {
        var msg = (ev && ev.message) ? ev.message : "Runtime script error.";
        appendRow("error", [msg]);
        if (window.__IMBRIS_POST__) {
          window.__IMBRIS_POST__("error", { message: msg, line: ev && ev.lineno ? ev.lineno : 0 });
        }
      });
    })();
  </script>
  ${
    looksLikeReactJsx
      ? `<script>
    window.__imbrisAppendRow("log", ["This snippet contains React/JSX hooks (code-only excerpt). Switch to the Code tab to inspect or ask Imbris to build the full standalone HTML page."]);
  </script>`
      : `<script>
    try {
${safeInlineJs}
    } catch (err) {
      var msg = err && err.message ? err.message : String(err);
      if (window.__imbrisAppendRow) window.__imbrisAppendRow("error", [msg]);
      if (window.__IMBRIS_POST__) window.__IMBRIS_POST__("error", { message: msg });
    }
    (function() {
      var out = document.getElementById("__console_out");
      if (out && out.children.length === 0 && !document.getElementById("app").innerHTML.trim()) {
        window.__imbrisAppendRow("log", ["Script executed successfully (no console output)."]);
      }
    })();
  </script>`
  }
</body>
</html>`;
  }

  if (language === "mermaid") {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${bridgeScript}
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      width: 100%;
      min-height: 100vh;
      background: ${palette.bg};
      color: ${palette.fg};
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    #diagram-stage {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: auto;
    }
    #diagram-stage svg {
      max-width: 100%;
      height: auto;
    }
    .status-note {
      font-size: 13px;
      color: ${palette.muted};
      text-align: center;
      max-width: 420px;
      line-height: 1.5;
    }
  </style>
</head>
<body>
  <div id="diagram-stage"><div class="status-note">Rendering Mermaid diagram...</div></div>
  <script id="__imbris_mermaid_payload" type="application/json">${escapeJsonForScript(code)}</script>
  <script type="module">
    var stage = document.getElementById("diagram-stage");
    var source = JSON.parse(document.getElementById("__imbris_mermaid_payload").textContent);
    var timeoutId = setTimeout(function() {
      if (stage && stage.textContent.indexOf("Rendering Mermaid diagram") !== -1) {
        var msg = "Mermaid renderer could not load (check internet connection).";
        stage.innerHTML = '<div class="status-note">' + msg + '</div>';
        if (window.__IMBRIS_POST__) window.__IMBRIS_POST__("error", { message: msg });
      }
    }, 8000);
    try {
      const mod = await import("https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs");
      clearTimeout(timeoutId);
      const mermaid = mod.default;
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: ${palette.isDark ? '"dark"' : '"default"'},
      });
      const out = await mermaid.render("imbris-mmd-" + Date.now(), source);
      stage.innerHTML = out.svg;
      if (window.__IMBRIS_POST__) window.__IMBRIS_POST__("ready", {});
    } catch (err) {
      clearTimeout(timeoutId);
      var msg = (err && err.message) ? err.message : "Failed to render Mermaid diagram.";
      stage.innerHTML = '<div class="status-note">Diagram error: ' + String(msg).replace(/</g, "&lt;") + '</div>';
      if (window.__IMBRIS_POST__) window.__IMBRIS_POST__("error", { message: msg });
    }
  </script>
</body>
</html>`;
  }

  if (language === "react") {
    return `<!doctype html>
<html lang="en"${palette.isDark ? ' class="dark"' : ""}>
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${bridgeScript}
  <script src="https://cdn.tailwindcss.com"></script>
  <script>tailwind.config = { darkMode: "class" };</script>
  <script crossorigin src="https://unpkg.com/react@18/umd/react.production.min.js"></script>
  <script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script>
  <script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: ${palette.bg};
      color: ${palette.fg};
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .runtime-msg {
      padding: 20px;
      font-size: 13px;
      color: ${palette.muted};
      line-height: 1.5;
    }
  </style>
</head>
<body>
  <div id="root"><div class="runtime-msg">Loading React preview runtime...</div></div>
  <script id="__imbris_react_payload" type="application/json">${escapeJsonForScript(code)}</script>
  <script>
    (function() {
      var rootEl = document.getElementById("root");
      function fail(msg) {
        rootEl.innerHTML = '<div class="runtime-msg" style="color:#dc2626;">' + String(msg).replace(/</g, "&lt;") + '</div>';
        if (window.__IMBRIS_POST__) window.__IMBRIS_POST__("error", { message: String(msg) });
      }
      if (!window.React || !window.ReactDOM || !window.Babel) {
        fail("React/JSX preview runtime requires internet access to load browser libraries. Standard HTML, CSS, JavaScript, and SVG work offline.");
        return;
      }

      var raw = JSON.parse(document.getElementById("__imbris_react_payload").textContent);

      // Lightweight proxy creating clean inline vector icons if code imports from lucide-react
      var iconProxy = new Proxy({}, {
        get: function(_, prop) {
          return function FallbackIcon(props) {
            var cls = (props && props.className) ? props.className : "w-4 h-4 inline-block";
            return React.createElement("svg", {
              viewBox: "0 0 24 24",
              fill: "none",
              stroke: "currentColor",
              strokeWidth: 2,
              strokeLinecap: "round",
              strokeLinejoin: "round",
              className: cls,
              width: (props && props.size) || 16,
              height: (props && props.size) || 16,
              "aria-label": String(prop)
            }, React.createElement("circle", { cx: 12, cy: 12, r: 9 }), React.createElement("path", { d: "M12 8v4l2.5 2.5" }));
          };
        }
      });

      // Normalize ES module imports/exports into browser-runnable snippet
      var prepared = raw
        .replace(/^\\s*import\\s+[^;]*?from\\s+['"]lucide-react['"];?\\s*$/gm, function(line) {
          var named = line.match(/\\{([^}]+)\\}/);
          if (!named) return "";
          var parts = named[1].split(",").map(function(p) { return p.trim(); }).filter(Boolean);
          return parts.map(function(p) {
            var segs = p.split(/\\s+as\\s+/);
            var local = (segs[1] || segs[0]).trim();
            return "const " + local + " = __imbrisIcons[" + JSON.stringify(segs[0].trim()) + "];";
          }).join("\\n");
        })
        .replace(/^\\s*import\\s+[^;]*?from\\s+['"][^'"]+['"];?\\s*$/gm, "")
        .replace(/^\\s*import\\s+['"][^'"]+['"];?\\s*$/gm, "");

      var exportDefaultFn = prepared.match(/export\\s+default\\s+function\\s+([A-Za-z0-9_]+)/);
      var exportDefaultIdent = prepared.match(/export\\s+default\\s+([A-Za-z0-9_]+)\\s*;?/);

      prepared = prepared
        .replace(/export\\s+default\\s+function\\s*\\(/g, "const __ImbrisDefaultExport = function(")
        .replace(/export\\s+default\\s+function\\s+([A-Za-z0-9_]+)/g, "function $1")
        .replace(/export\\s+default\\s+class\\s+([A-Za-z0-9_]+)/g, "class $1")
        .replace(/export\\s+default\\s+([A-Za-z0-9_]+)\\s*;?/g, "const __ImbrisDefaultExport = $1;")
        .replace(/export\\s+default\\s+/g, "const __ImbrisDefaultExport = ")
        .replace(/^\\s*export\\s+(?=(?:const|let|var|function|class)\\s)/gm, "");

      var componentCandidates = [];
      if (exportDefaultFn && exportDefaultFn[1]) componentCandidates.push(exportDefaultFn[1]);
      if (exportDefaultIdent && exportDefaultIdent[1]) componentCandidates.push(exportDefaultIdent[1]);
      var declMatches = prepared.match(/(?:function|const|class)\\s+([A-Z][A-Za-z0-9_]*)/g) || [];
      declMatches.forEach(function(m) {
        var name = m.replace(/^(?:function|const|class)\\s+/, "").trim();
        if (componentCandidates.indexOf(name) === -1) componentCandidates.push(name);
      });

      var resolutionFooter = "\\nvar __Target = (typeof __ImbrisDefaultExport !== 'undefined' && __ImbrisDefaultExport) || " +
        (componentCandidates.length > 0
          ? componentCandidates.map(function(n) { return "(typeof " + n + " !== 'undefined' ? " + n + " : null)"; }).join(" || ")
          : "(typeof App !== 'undefined' ? App : null)") +
        ";\\nreturn __Target;";

      try {
        var transformed = window.Babel.transform(prepared + resolutionFooter, {
          presets: ["react", "typescript"],
          filename: "ImbrisArtifact.tsx"
        }).code;

        window.__imbrisFactory = null;
        window.__imbrisFactoryErr = null;
        var execScript = document.createElement("script");
        execScript.textContent =
          "try { window.__imbrisFactory = function(React, useState, useEffect, useMemo, useCallback, useRef, useReducer, useContext, Fragment, __imbrisIcons) {\\n" +
          transformed.replace(/<\\/script/gi, "<\\\\/script") +
          "\\n}; } catch (e) { window.__imbrisFactoryErr = e; }";
        document.body.appendChild(execScript);
        if (window.__imbrisFactoryErr) {
          throw window.__imbrisFactoryErr;
        }
        var factory = window.__imbrisFactory;
        if (typeof factory !== "function") {
          throw new Error("Could not compile React component preview.");
        }

        var TargetComponent = factory(
          React,
          React.useState,
          React.useEffect,
          React.useMemo,
          React.useCallback,
          React.useRef,
          React.useReducer,
          React.useContext,
          React.Fragment,
          iconProxy
        );

        if (!TargetComponent) {
          fail("Could not find a React component to render. Export a component as default or name it App.");
          return;
        }

        class PreviewErrorBoundary extends React.Component {
          constructor(props) { super(props); this.state = { err: null }; }
          static getDerivedStateFromError(err) { return { err: err }; }
          componentDidCatch(err) {
            if (window.__IMBRIS_POST__) {
              window.__IMBRIS_POST__("error", { message: err && err.message ? err.message : String(err) });
            }
          }
          render() {
            if (this.state.err) {
              return React.createElement("div", { className: "runtime-msg", style: { color: "#dc2626" } },
                "Component error: " + (this.state.err.message || String(this.state.err))
              );
            }
            return this.props.children;
          }
        }

        var root = ReactDOM.createRoot(rootEl);
        root.render(
          React.createElement(PreviewErrorBoundary, null,
            typeof TargetComponent === "function"
              ? React.createElement(TargetComponent)
              : TargetComponent
          )
        );
        if (window.__IMBRIS_POST__) window.__IMBRIS_POST__("ready", {});
      } catch (err) {
        fail(err && err.message ? err.message : String(err));
      }
    })();
  </script>
</body>
</html>`;
  }

  // Markdown rendered safely inside sandbox with editorial typography
  const mdHtml = renderMarkdownSafeHtml(code);
  const surfaceBg = palette.isDark ? "#0b1120" : "#f8f9fb";
  const paperBg = palette.isDark ? "#0f172a" : "#ffffff";
  const softBg = palette.isDark ? "rgba(255,255,255,0.03)" : "#f3f4f6";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${bridgeScript}
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 28px 18px 48px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: ${surfaceBg};
      color: ${palette.fg};
      line-height: 1.7;
      font-size: 14.5px;
      font-variant-numeric: tabular-nums;
      -webkit-font-smoothing: antialiased;
    }
    article.doc {
      max-width: 760px;
      margin: 0 auto;
      padding: 36px 40px;
      background: ${paperBg};
      border: 1px solid ${palette.border};
      border-radius: 14px;
    }
    @media (max-width: 640px) {
      body { padding: 12px 10px 28px; }
      article.doc { padding: 22px 18px; border-radius: 10px; }
    }
    h1, h2, h3, h4 {
      letter-spacing: -0.02em;
      line-height: 1.28;
      margin-top: 1.65em;
      margin-bottom: 0.55em;
      color: ${palette.fg};
      text-wrap: balance;
    }
    h1 { font-size: 1.75rem; font-weight: 800; margin-top: 0; padding-bottom: 0.45em; border-bottom: 1px solid ${palette.border}; }
    h2 { font-size: 1.2rem; font-weight: 700; }
    h3 { font-size: 1.02rem; font-weight: 650; }
    h4 { font-size: 0.94rem; font-weight: 650; color: ${palette.muted}; }
    p { margin: 0 0 0.95em; }
    a { color: #c96a3d; text-decoration: none; border-bottom: 1px solid rgba(201,106,61,0.35); }
    a:hover { border-bottom-color: #c96a3d; }
    ul, ol { margin: 0.4em 0 1.05em; padding-left: 1.45em; }
    li { margin-bottom: 0.35em; }
    ul.checklist { list-style: none; padding-left: 0; }
    li.check-item { display: flex; align-items: flex-start; gap: 9px; padding: 3px 0; }
    li.check-item.checked span:last-child { color: ${palette.muted}; text-decoration: line-through; }
    .check-box {
      width: 16px; height: 16px; margin-top: 4px; flex-shrink: 0;
      border-radius: 4px; border: 1px solid ${palette.border};
      display: inline-flex; align-items: center; justify-content: center;
      font-size: 10px; font-weight: 700; color: #fff;
      background: ${paperBg};
    }
    li.check-item.checked .check-box { background: #c96a3d; border-color: #c96a3d; }
    hr { border: none; border-top: 1px solid ${palette.border}; margin: 1.8em 0; }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.84em;
      padding: 2px 5px;
      border-radius: 5px;
      background: ${softBg};
      border: 1px solid ${palette.border};
    }
    pre {
      padding: 14px 16px;
      border-radius: 10px;
      border: 1px solid ${palette.border};
      background: ${softBg};
      overflow-x: auto;
      line-height: 1.55;
      margin: 1em 0 1.2em;
    }
    pre code { border: none; background: transparent; padding: 0; font-size: 12.5px; }
    blockquote {
      margin: 1.1em 0;
      padding: 12px 16px;
      border-radius: 10px;
      border: 1px solid ${palette.border};
      background: ${softBg};
      color: ${palette.muted};
      font-style: normal;
    }
    .table-wrap {
      overflow-x: auto;
      margin: 1.1em 0 1.3em;
      border: 1px solid ${palette.border};
      border-radius: 10px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
      text-align: left;
    }
    th {
      background: ${softBg};
      font-weight: 700;
      padding: 9px 12px;
      border-bottom: 1px solid ${palette.border};
      white-space: nowrap;
    }
    td {
      padding: 8px 12px;
      border-bottom: 1px solid ${palette.border};
      vertical-align: top;
    }
    tr:last-child td { border-bottom: none; }
  </style>
</head>
<body>
  <article class="doc">
${mdHtml}
  </article>
</body>
</html>`;
}

export interface StandaloneBundleOptions {
  code: string;
  language: CanvasLanguage;
  theme: "light" | "dark";
  title?: string;
  renderedMermaidSvg?: string;
}

/**
 * Packages any Canvas artifact into a clean, ready-to-open standalone .html file
 * (stripping the internal host postMessage bridge script so it runs cleanly anywhere).
 */
export function buildStandaloneHtmlBundle({
  code,
  language,
  theme,
  title,
  renderedMermaidSvg,
}: StandaloneBundleOptions): string {
  const safeTitle = escapeHtmlText((title || "Imbris App").trim().slice(0, 80));

  if (language === "mermaid" && renderedMermaidSvg) {
    const isDark = theme === "dark";
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <style>
    html, body { margin: 0; min-height: 100%; background: ${isDark ? "#0b1120" : "#f8fafc"}; display: grid; place-items: center; padding: 24px; box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    svg { max-width: 100%; height: auto; }
  </style>
</head>
<body>
${renderedMermaidSvg}
</body>
</html>`;
  }

  const built = buildSandboxedPreviewHtml({
    code,
    language,
    theme,
    backdrop: "auto",
    instanceId: "standalone",
  });

  // Remove the internal preview postMessage bridge script
  const withoutBridge = built.replace(
    /<script\s+data-imbris-bridge="true">[\s\S]*?<\/script>\s*/i,
    ""
  );

  // Ensure document has a readable <title>
  if (!/<title[^>]*>[\s\S]*?<\/title>/i.test(withoutBridge)) {
    if (/<head[^>]*>/i.test(withoutBridge)) {
      return withoutBridge.replace(
        /<head[^>]*>/i,
        (m) => `${m}\n  <title>${safeTitle}</title>`
      );
    }
  }

  return withoutBridge;
}

function escapeHtmlText(value: string): string {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

