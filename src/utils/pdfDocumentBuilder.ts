/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  GroundingSource,
  PdfDocument,
  PdfDocumentAccent,
  PdfDocumentLayout,
  PdfDocumentSection,
  PdfDocumentSource,
} from "../types";
import { stripFollowUpMarker } from "./followUpParser";

export interface PdfAccentPalette {
  id: PdfDocumentAccent;
  label: string;
  primary: string;
  primaryDark: string;
  softBg: string;
  border: string;
  ink: string;
  muted: string;
}

// Explicit hex-only print-safe tokens (avoids Tailwind v4 oklch() rendering crashes in html2canvas)
export const PDF_ACCENT_PALETTES: Record<PdfDocumentAccent, PdfAccentPalette> = {
  terracotta: {
    id: "terracotta",
    label: "Terracotta",
    primary: "#C96A3D",
    primaryDark: "#9E4E28",
    softBg: "#FDF5F0",
    border: "#F0D3C4",
    ink: "#14213D",
    muted: "#5A6577",
  },
  navy: {
    id: "navy",
    label: "Navy Slate",
    primary: "#1E3A5F",
    primaryDark: "#14213D",
    softBg: "#F3F6FA",
    border: "#CBD6E4",
    ink: "#0F172A",
    muted: "#526075",
  },
  forest: {
    id: "forest",
    label: "Forest",
    primary: "#1F5F4A",
    primaryDark: "#164435",
    softBg: "#F2F8F5",
    border: "#C4DCD2",
    ink: "#12211C",
    muted: "#4F665D",
  },
  mono: {
    id: "mono",
    label: "Monochrome",
    primary: "#18181B",
    primaryDark: "#09090B",
    softBg: "#F4F4F5",
    border: "#D4D4D8",
    ink: "#18181B",
    muted: "#52525B",
  },
};

export function sanitizePdfFilename(title: string): string {
  const slug = (title || "imbris-document")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${slug || "imbris-document"}.pdf`;
}

function escapeHtml(value: string): string {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInlineMarkdown(raw: string): string {
  let text = escapeHtml(raw || "");
  text = text.replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>');
  text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, "<em>$1</em>");
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  return text;
}

function formatTodayLabel(): string {
  try {
    return new Date().toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "2026";
  }
}

/**
 * Deterministically converts any Markdown assistant reply into a clean,
 * structured `PdfDocument` with zero extra API wait.
 */
export function parseMarkdownToPdfDocument(
  rawContent: string,
  opts?: {
    title?: string;
    subtitle?: string;
    layout?: PdfDocumentLayout;
    accent?: PdfDocumentAccent;
    author?: string;
    sources?: GroundingSource[];
  }
): PdfDocument {
  const cleaned = stripFollowUpMarker(rawContent || "")
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, "")
    .replace(/<plan>[\s\S]*?<\/plan>/gi, "")
    .replace(/\[\/?TLDR\]/gi, "")
    .trim();

  const layout: PdfDocumentLayout = opts?.layout || "executive";
  const accent: PdfDocumentAccent = opts?.accent || "terracotta";
  const lines = cleaned.split(/\r?\n/);

  let derivedTitle = opts?.title?.trim() || "";
  let summary = "";
  const sections: PdfDocumentSection[] = [];
  let current: PdfDocumentSection | null = null;

  const pushCurrent = () => {
    if (!current) return;
    const hasContent =
      (current.paragraphs && current.paragraphs.length > 0) ||
      (current.bullets && current.bullets.length > 0) ||
      (current.checklist && current.checklist.length > 0) ||
      Boolean(current.table) ||
      Boolean(current.code) ||
      Boolean(current.callout);
    if (hasContent || current.heading) {
      sections.push(current);
    }
    current = null;
  };

  const ensureSection = (fallbackHeading: string): PdfDocumentSection => {
    if (!current) {
      current = { heading: fallbackHeading };
    }
    return current;
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim() || "text";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      const sec = ensureSection("Code / Technical Reference");
      sec.code = { language: lang, content: codeLines.join("\n") };
      continue;
    }

    // Markdown Heading
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const hText = headingMatch[2].replace(/\*\*/g, "").trim();
      if (level === 1 && !derivedTitle) {
        derivedTitle = hText;
        i += 1;
        continue;
      }
      pushCurrent();
      current = { heading: hText };
      i += 1;
      continue;
    }

    // Markdown Table
    if (
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]+\s*$/.test(lines[i + 1])
    ) {
      const parseRow = (r: string) =>
        r
          .trim()
          .replace(/^\||\|$/g, "")
          .split("|")
          .map((c) => c.trim());
      const headers = parseRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes("|")) {
        rows.push(parseRow(lines[i]));
        i += 1;
      }
      const sec = ensureSection("Summary Comparison");
      sec.table = { headers, rows };
      continue;
    }

    // Blockquote / callout
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      const sec = ensureSection("Key Takeaway");
      sec.callout = {
        label: layout === "study" ? "Key Concept" : "Executive Note",
        text: quoteLines.join(" ").trim(),
      };
      continue;
    }

    // Checklist item
    const checkMatch = trimmed.match(/^[-*]\s+\[[ xX]\]\s+(.*)$/);
    if (checkMatch) {
      const sec = ensureSection(layout === "study" ? "Revision Checklist" : "Action Items");
      sec.checklist = sec.checklist || [];
      sec.checklist.push(checkMatch[1].trim());
      i += 1;
      continue;
    }

    // Bullet or numbered item
    const bulletMatch = trimmed.match(/^(?:[-*•]|\d+\.)\s+(.*)$/);
    if (bulletMatch) {
      const sec = ensureSection("Key Points");
      sec.bullets = sec.bullets || [];
      sec.bullets.push(bulletMatch[1].trim());
      i += 1;
      continue;
    }

    // Horizontal rule -> start new logical break
    if (/^[-*_]{3,}$/.test(trimmed)) {
      i += 1;
      continue;
    }

    // Regular paragraph (combine adjacent prose lines)
    const paraLines: string[] = [trimmed];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("#") &&
      !lines[i].trim().startsWith("```") &&
      !lines[i].trim().startsWith(">") &&
      !/^(?:[-*•]|\d+\.)\s+/.test(lines[i].trim()) &&
      !(lines[i].trim().includes("|") && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    const paraText = paraLines.join(" ");
    if (!current && !summary) {
      summary = paraText.slice(0, 420);
      if (paraText.length > 420) {
        const sec = ensureSection("Overview");
        sec.paragraphs = sec.paragraphs || [];
        sec.paragraphs.push(paraText);
      }
    } else {
      const sec = ensureSection("Overview");
      sec.paragraphs = sec.paragraphs || [];
      sec.paragraphs.push(paraText);
    }
  }

  pushCurrent();

  if (!derivedTitle) {
    const firstHeading = sections[0]?.heading;
    if (firstHeading && sections.length > 1) {
      derivedTitle = firstHeading.slice(0, 80);
    } else {
      const words = (summary || cleaned).replace(/[#*_`]/g, "").split(/\s+/).slice(0, 8).join(" ");
      derivedTitle = words
        ? `${words}${words.length > 60 ? "…" : ""}`
        : layout === "study"
        ? "Study Notes & Cheat Sheet"
        : "Executive Brief";
    }
  }

  if (sections.length === 0) {
    sections.push({
      heading: "Summary",
      paragraphs: [summary || cleaned || "Document generated from Imbris."],
    });
  }

  const mappedSources: PdfDocumentSource[] = Array.isArray(opts?.sources)
    ? opts!.sources
        .filter((s) => s && s.uri)
        .slice(0, 12)
        .map((s) => ({
          title: s.title || s.siteName || s.uri,
          url: s.uri,
        }))
    : [];

  return {
    id: `pdf-${Date.now()}`,
    title: derivedTitle.slice(0, 100),
    subtitle:
      opts?.subtitle?.trim() ||
      (layout === "study"
        ? "Structured revision guide & quick-reference cheat sheet"
        : "Structured briefing, key findings & recommendations"),
    layout,
    accent,
    author: opts?.author?.trim() || "Prepared with Imbris",
    dateLabel: formatTodayLabel(),
    summary: summary || undefined,
    sections,
    sources: mappedSources.length > 0 ? mappedSources : undefined,
    footerNote: "Generated with Imbris PDF Studio",
  };
}

/**
 * Generates self-contained, print-safe A4 HTML (hex/RGB CSS only) for both
 * live iframe preview, real `.pdf` binary export, and `/pdf/:id` sharing.
 */
export function buildPdfDocumentHtml(
  doc: PdfDocument,
  options?: { mode?: "preview" | "export" }
): string {
  const palette = PDF_ACCENT_PALETTES[doc.accent] || PDF_ACCENT_PALETTES.terracotta;
  const isStudy = doc.layout === "study";
  const kicker = isStudy ? "STUDY NOTES & CHEAT SHEET" : "EXECUTIVE REPORT & BRIEF";
  const safeTitle = escapeHtml(doc.title || "Untitled Document");
  const safeSubtitle = doc.subtitle ? escapeHtml(doc.subtitle) : "";
  const safeAuthor = escapeHtml(doc.author || "Prepared with Imbris");
  const safeDate = escapeHtml(doc.dateLabel || formatTodayLabel());
  const isExport = options?.mode === "export";

  const metricsHtml =
    Array.isArray(doc.metrics) && doc.metrics.length > 0
      ? `<div class="metrics-grid">
          ${doc.metrics
            .slice(0, 4)
            .map(
              (m) => `
            <div class="metric-card">
              <div class="metric-label">${escapeHtml(m.label)}</div>
              <div class="metric-value">${escapeHtml(m.value)}</div>
              ${m.note ? `<div class="metric-note">${escapeHtml(m.note)}</div>` : ""}
            </div>`
            )
            .join("")}
        </div>`
      : "";

  const summaryHtml = doc.summary
    ? `<section class="summary-box">
        <div class="summary-label">${isStudy ? "QUICK OVERVIEW" : "EXECUTIVE SUMMARY"}</div>
        <p class="summary-text">${formatInlineMarkdown(doc.summary)}</p>
      </section>`
    : "";

  const sectionsHtml = (doc.sections || [])
    .map((sec, idx) => {
      const indexLabel = isStudy ? `Topic ${String(idx + 1).padStart(2, "0")}` : String(idx + 1).padStart(2, "0");
      const secKicker = sec.kicker ? escapeHtml(sec.kicker) : indexLabel;
      const paras = (sec.paragraphs || [])
        .map((p) => `<p class="body-p">${formatInlineMarkdown(p)}</p>`)
        .join("");

      const bullets =
        sec.bullets && sec.bullets.length > 0
          ? `<ul class="bullet-list">${sec.bullets
              .map((b) => `<li>${formatInlineMarkdown(b)}</li>`)
              .join("")}</ul>`
          : "";

      const callout = sec.callout
        ? `<div class="callout-box">
            <div class="callout-label">${escapeHtml(sec.callout.label || (isStudy ? "Key Definition / Formula" : "Key Insight"))}</div>
            <div class="callout-text">${formatInlineMarkdown(sec.callout.text)}</div>
          </div>`
        : "";

      const code = sec.code
        ? `<div class="code-wrap">
            <div class="code-lang">${escapeHtml(sec.code.language || "code")}</div>
            <pre><code>${escapeHtml(sec.code.content)}</code></pre>
          </div>`
        : "";

      const table =
        sec.table && sec.table.headers.length > 0
          ? `<div class="table-wrap">
              <table>
                <thead>
                  <tr>${sec.table.headers.map((h) => `<th>${formatInlineMarkdown(h)}</th>`).join("")}</tr>
                </thead>
                <tbody>
                  ${sec.table.rows
                    .map(
                      (row) =>
                        `<tr>${sec.table!.headers
                          .map((_, ci) => `<td>${formatInlineMarkdown(row[ci] || "")}</td>`)
                          .join("")}</tr>`
                    )
                    .join("")}
                </tbody>
              </table>
            </div>`
          : "";

      const checklist =
        sec.checklist && sec.checklist.length > 0
          ? `<ul class="checklist">${sec.checklist
              .map(
                (item) =>
                  `<li><span class="check-box" aria-hidden="true"></span><span>${formatInlineMarkdown(item)}</span></li>`
              )
              .join("")}</ul>`
          : "";

      return `
        <section class="doc-section ${isStudy ? "study-section" : ""}">
          <div class="section-head">
            <span class="section-num">${secKicker}</span>
            <h2>${escapeHtml(sec.heading)}</h2>
          </div>
          ${paras}
          ${callout}
          ${bullets}
          ${table}
          ${code}
          ${checklist}
        </section>`;
    })
    .join("\n");

  const sourcesHtml =
    Array.isArray(doc.sources) && doc.sources.length > 0
      ? `<section class="sources-section">
          <div class="sources-label">SOURCES &amp; REFERENCES</div>
          <ol class="sources-list">
            ${doc.sources
              .map(
                (s) =>
                  `<li><span class="src-title">${escapeHtml(s.title)}</span> — <a href="${escapeHtml(s.url)}" target="_blank" rel="noopener">${escapeHtml(s.url)}</a></li>`
              )
              .join("")}
          </ol>
        </section>`
      : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: ${isExport ? "#FFFFFF" : "#E5E7EB"};
      color: ${palette.ink};
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", "Noto Sans Devanagari", Roboto, Helvetica, Arial, sans-serif;
      -webkit-font-smoothing: antialiased;
      line-height: 1.55;
    }
    .sheet-outer {
      padding: ${isExport ? "0" : "24px 14px 40px"};
    }
    .a4-sheet {
      width: ${isExport ? "794px" : "min(794px, 100%)"};
      min-height: ${isExport ? "1123px" : "auto"};
      margin: 0 auto;
      background: #FFFFFF;
      ${isExport ? "" : "box-shadow: 0 12px 32px rgba(15, 23, 42, 0.14); border-radius: 4px;"}
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }
    .accent-bar {
      height: ${isStudy ? "6px" : "10px"};
      background: ${palette.primary};
      width: 100%;
    }
    .sheet-inner {
      padding: ${isStudy ? "36px 44px 32px" : "44px 50px 36px"};
      flex: 1;
    }
    .masthead {
      padding-bottom: 22px;
      margin-bottom: 24px;
      border-bottom: 1.5px solid #E2E8F0;
    }
    .kicker {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.14em;
      color: ${palette.primary};
      text-transform: uppercase;
      margin-bottom: 10px;
    }
    h1.doc-title {
      margin: 0;
      font-family: ${isStudy ? "inherit" : 'Georgia, "Times New Roman", "Noto Serif", serif'};
      font-size: ${isStudy ? "26px" : "30px"};
      line-height: 1.2;
      font-weight: 700;
      color: ${palette.ink};
      letter-spacing: -0.02em;
    }
    .doc-subtitle {
      margin: 8px 0 0;
      font-size: 13.5px;
      color: ${palette.muted};
      line-height: 1.45;
    }
    .meta-row {
      margin-top: 14px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      font-size: 11px;
      color: ${palette.muted};
    }
    .meta-sep {
      color: #CBD5E1;
    }
    .summary-box {
      background: ${palette.softBg};
      border-left: 3.5px solid ${palette.primary};
      border-radius: 0 8px 8px 0;
      padding: 15px 18px;
      margin-bottom: 22px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .summary-label {
      font-size: 9.5px;
      font-weight: 700;
      letter-spacing: 0.12em;
      color: ${palette.primaryDark};
      margin-bottom: 6px;
    }
    .summary-text {
      margin: 0;
      font-size: 12.5px;
      color: ${palette.ink};
      line-height: 1.6;
    }
    .metrics-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
      gap: 10px;
      margin-bottom: 24px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .metric-card {
      border: 1px solid ${palette.border};
      background: #FFFFFF;
      border-radius: 8px;
      padding: 11px 13px;
    }
    .metric-label {
      font-size: 9.5px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: ${palette.muted};
    }
    .metric-value {
      margin-top: 3px;
      font-size: 17px;
      font-weight: 700;
      color: ${palette.primaryDark};
      font-variant-numeric: tabular-nums;
    }
    .metric-note {
      margin-top: 2px;
      font-size: 10px;
      color: ${palette.muted};
    }
    .doc-section {
      margin-bottom: 22px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .study-section {
      padding: 14px 16px;
      border: 1px solid #E2E8F0;
      border-radius: 8px;
      background: #FCFDFF;
    }
    .section-head {
      display: flex;
      align-items: baseline;
      gap: 9px;
      margin-bottom: 9px;
      padding-bottom: 6px;
      border-bottom: 1px solid #EDF2F7;
    }
    .section-num {
      font-size: 10px;
      font-weight: 700;
      color: ${palette.primary};
      letter-spacing: 0.08em;
      text-transform: uppercase;
      flex-shrink: 0;
      font-variant-numeric: tabular-nums;
    }
    .section-head h2 {
      margin: 0;
      font-size: ${isStudy ? "14.5px" : "16px"};
      font-weight: 700;
      color: ${palette.ink};
      line-height: 1.3;
    }
    .body-p {
      margin: 0 0 9px;
      font-size: 12px;
      color: #243044;
      line-height: 1.62;
    }
    .bullet-list {
      margin: 0 0 10px;
      padding-left: 18px;
      font-size: 12px;
      color: #243044;
    }
    .bullet-list li {
      margin-bottom: 5px;
      line-height: 1.55;
    }
    .bullet-list li::marker {
      color: ${palette.primary};
    }
    .callout-box {
      margin: 10px 0 12px;
      padding: 11px 14px;
      border-radius: 6px;
      background: ${palette.softBg};
      border: 1px solid ${palette.border};
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .callout-label {
      font-size: 9.5px;
      font-weight: 700;
      letter-spacing: 0.09em;
      text-transform: uppercase;
      color: ${palette.primaryDark};
      margin-bottom: 4px;
    }
    .callout-text {
      font-size: 11.8px;
      color: ${palette.ink};
      line-height: 1.55;
    }
    .table-wrap {
      margin: 10px 0 12px;
      overflow-x: auto;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 11px;
    }
    thead th {
      text-align: left;
      padding: 8px 10px;
      background: ${palette.softBg};
      color: ${palette.primaryDark};
      font-weight: 700;
      border-top: 1.5px solid ${palette.primary};
      border-bottom: 1px solid ${palette.border};
    }
    tbody td {
      padding: 7px 10px;
      border-bottom: 1px solid #E2E8F0;
      color: #243044;
      vertical-align: top;
      line-height: 1.45;
    }
    .code-wrap {
      margin: 10px 0 12px;
      border-radius: 6px;
      overflow: hidden;
      border: 1px solid #CBD5E1;
      background: #0F172A;
      color: #F1F5F9;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .code-lang {
      padding: 4px 10px;
      font-size: 9.5px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #94A3B8;
      background: #1E293B;
      border-bottom: 1px solid #334155;
    }
    .code-wrap pre {
      margin: 0;
      padding: 10px 12px;
      font-size: 10.5px;
      line-height: 1.5;
      overflow-x: auto;
      white-space: pre-wrap;
      word-break: break-word;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .inline-code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.92em;
      padding: 1px 4px;
      border-radius: 3px;
      background: #F1F5F9;
      color: ${palette.primaryDark};
    }
    .checklist {
      list-style: none;
      margin: 6px 0 8px;
      padding: 0;
      font-size: 11.8px;
      color: #243044;
    }
    .checklist li {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      margin-bottom: 6px;
      line-height: 1.45;
    }
    .check-box {
      width: 12px;
      height: 12px;
      border: 1.4px solid ${palette.primary};
      border-radius: 3px;
      margin-top: 2px;
      flex-shrink: 0;
      display: inline-block;
    }
    .sources-section {
      margin-top: 22px;
      padding-top: 14px;
      border-top: 1px solid #E2E8F0;
      break-inside: avoid;
    }
    .sources-label {
      font-size: 9.5px;
      font-weight: 700;
      letter-spacing: 0.12em;
      color: ${palette.muted};
      margin-bottom: 6px;
    }
    .sources-list {
      margin: 0;
      padding-left: 16px;
      font-size: 10px;
      color: ${palette.muted};
    }
    .sources-list li {
      margin-bottom: 3px;
      word-break: break-all;
    }
    .sources-list a {
      color: ${palette.primary};
      text-decoration: none;
    }
    .doc-footer {
      padding: 12px ${isStudy ? "44px" : "50px"};
      border-top: 1px solid #E2E8F0;
      background: #FAFBFC;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 10px;
      color: #64748B;
    }
    a { color: ${palette.primary}; text-decoration: none; }
    @media print {
      html, body { background: #FFFFFF; }
      .sheet-outer { padding: 0; }
      .a4-sheet { width: 100%; box-shadow: none; border-radius: 0; }
    }
    @media (max-width: 640px) {
      .sheet-inner { padding: 24px 20px; }
      .doc-footer { padding: 12px 20px; }
      h1.doc-title { font-size: 22px; }
    }
  </style>
</head>
<body>
  <div class="sheet-outer">
    <article class="a4-sheet" id="imbris-pdf-root">
      <div class="accent-bar"></div>
      <div class="sheet-inner">
        <header class="masthead">
          <div class="kicker">${kicker}</div>
          <h1 class="doc-title">${safeTitle}</h1>
          ${safeSubtitle ? `<p class="doc-subtitle">${safeSubtitle}</p>` : ""}
          <div class="meta-row">
            <span>${safeAuthor}</span>
            <span class="meta-sep">·</span>
            <span>${safeDate}</span>
          </div>
        </header>
        ${summaryHtml}
        ${metricsHtml}
        ${sectionsHtml}
        ${sourcesHtml}
      </div>
      <footer class="doc-footer">
        <span>${escapeHtml(doc.footerNote || "Generated with Imbris PDF Studio")}</span>
        <span>${safeDate}</span>
      </footer>
    </article>
  </div>
</body>
</html>`;
}

/**
 * Renders the isolated hex-safe A4 HTML inside an offscreen iframe and slices
 * it cleanly into a real multi-page A4 `application/pdf` Blob.
 */
export async function renderPdfBlobFromDocument(
  doc: PdfDocument
): Promise<{ blob: Blob; filename: string; pageCount: number }> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import("html2canvas"),
    import("jspdf"),
  ]);

  const html = buildPdfDocumentHtml(doc, { mode: "export" });
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.position = "fixed";
  iframe.style.left = "-12000px";
  iframe.style.top = "0";
  iframe.style.width = "794px";
  iframe.style.height = "1200px";
  iframe.style.border = "0";
  iframe.style.visibility = "hidden";
  document.body.appendChild(iframe);

  try {
    await new Promise<void>((resolve) => {
      const done = () => setTimeout(resolve, 120);
      iframe.onload = done;
      iframe.srcdoc = html;
    });

    const iframeDoc = iframe.contentDocument;
    if (!iframeDoc) {
      throw new Error("Could not initialize PDF layout frame.");
    }
    const target = (iframeDoc.getElementById("imbris-pdf-root") ||
      iframeDoc.body) as HTMLElement;

    const fullHeight = Math.max(target.scrollHeight, iframeDoc.body.scrollHeight, 1123);
    iframe.style.height = `${fullHeight + 40}px`;

    const canvas = await html2canvas(target, {
      scale: 2,
      useCORS: true,
      backgroundColor: "#FFFFFF",
      logging: false,
      windowWidth: 794,
      windowHeight: fullHeight,
    });

    const pdf = new jsPDF({
      orientation: "portrait",
      unit: "mm",
      format: "a4",
      compress: true,
    });

    const pageWidthMm = 210;
    const pageHeightMm = 297;
    const footerReserveMm = 9;
    const usableHeightMm = pageHeightMm - footerReserveMm;

    const pxPerMm = canvas.width / pageWidthMm;
    const sliceHeightPx = Math.floor(usableHeightMm * pxPerMm);
    const totalPages = Math.max(1, Math.ceil(canvas.height / sliceHeightPx));
    const palette = PDF_ACCENT_PALETTES[doc.accent] || PDF_ACCENT_PALETTES.terracotta;

    for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
      if (pageIdx > 0) {
        pdf.addPage();
      }
      const sy = pageIdx * sliceHeightPx;
      const sh = Math.min(sliceHeightPx, canvas.height - sy);

      const pageCanvas = document.createElement("canvas");
      pageCanvas.width = canvas.width;
      pageCanvas.height = sh;
      const ctx = pageCanvas.getContext("2d");
      if (!ctx) {
        throw new Error("Canvas context unavailable for PDF export.");
      }
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
      ctx.drawImage(canvas, 0, sy, canvas.width, sh, 0, 0, canvas.width, sh);

      const imgData = pageCanvas.toDataURL("image/jpeg", 0.92);
      const renderedHeightMm = sh / pxPerMm;
      pdf.addImage(imgData, "JPEG", 0, 0, pageWidthMm, renderedHeightMm);

      // Subtle footer line & crisp page number on each page
      pdf.setDrawColor(226, 232, 240);
      pdf.setLineWidth(0.25);
      pdf.line(14, pageHeightMm - 7.5, pageWidthMm - 14, pageHeightMm - 7.5);
      pdf.setFontSize(8);
      pdf.setTextColor(100, 116, 139);
      pdf.text(doc.title.slice(0, 62), 14, pageHeightMm - 3.5);
      pdf.setTextColor(palette.primary);
      pdf.text(`Page ${pageIdx + 1} of ${totalPages}`, pageWidthMm - 14, pageHeightMm - 3.5, {
        align: "right",
      });
    }

    const blob = pdf.output("blob");
    return {
      blob,
      filename: sanitizePdfFilename(doc.title),
      pageCount: totalPages,
    };
  } finally {
    iframe.remove();
  }
}

export function triggerPdfBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const base64 = result.includes(",") ? result.split(",")[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error("Failed to encode PDF for sharing."));
    reader.readAsDataURL(blob);
  });
}
