/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Type } from "@google/genai";
import { extractJsonFromText, generateUnifiedContent } from "./aiProvider.js";
import type {
  PdfDocument,
  PdfDocumentAccent,
  PdfDocumentLayout,
  PdfDocumentSection,
} from "../src/types.js";

export interface GeneratePdfParams {
  prompt: string;
  layout?: PdfDocumentLayout;
  accent?: PdfDocumentAccent;
  historyContext?: string;
  spaceContext?: string;
  personalizationContext?: string;
  engineId?: string;
  requestedProvider?: any;
  requestedModel?: string;
  allowFallback?: boolean;
  turboMode?: boolean;
  signal?: AbortSignal;
  onProgress?: (evt: { stage: string; message: string }) => void;
}

export interface GeneratePdfResult {
  content: string;
  pdfDocument: PdfDocument;
  providerUsed: string;
  modelUsed: string;
  fallbackUsed: boolean;
  durationMs: number;
  sources: any[];
  grounded: boolean;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
}

function formatDateLabel(): string {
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

export async function generateImbrisPdfDocument(
  params: GeneratePdfParams
): Promise<GeneratePdfResult> {
  const startedAt = Date.now();
  const layout: PdfDocumentLayout = params.layout === "study" ? "study" : "executive";
  const accent: PdfDocumentAccent =
    params.accent === "navy" || params.accent === "forest" || params.accent === "mono"
      ? params.accent
      : "terracotta";

  params.onProgress?.({
    stage: "pdf",
    message:
      layout === "study"
        ? "Structuring Study Notes & Cheat Sheet PDF..."
        : "Drafting Executive Report & Brief PDF...",
  });

  const schema = {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING, description: "Clear publication-grade title (4-10 words)" },
      subtitle: { type: Type.STRING, description: "Concise subtitle summarizing scope" },
      summary: { type: Type.STRING, description: "2-4 sentence executive summary or quick overview" },
      metrics: {
        type: Type.ARRAY,
        description: "Optional 2-4 crisp key stats/highlights (leave empty if not applicable)",
        items: {
          type: Type.OBJECT,
          properties: {
            label: { type: Type.STRING },
            value: { type: Type.STRING },
            note: { type: Type.STRING },
          },
          required: ["label", "value"],
        },
      },
      sections: {
        type: Type.ARRAY,
        description: "4 to 7 rich, well-organized document sections",
        items: {
          type: Type.OBJECT,
          properties: {
            heading: { type: Type.STRING },
            kicker: { type: Type.STRING },
            paragraphs: { type: Type.ARRAY, items: { type: Type.STRING } },
            bullets: { type: Type.ARRAY, items: { type: Type.STRING } },
            calloutLabel: { type: Type.STRING },
            calloutText: { type: Type.STRING },
            tableHeaders: { type: Type.ARRAY, items: { type: Type.STRING } },
            tableRows: {
              type: Type.ARRAY,
              items: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            codeLanguage: { type: Type.STRING },
            codeContent: { type: Type.STRING },
            checklist: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ["heading"],
        },
      },
    },
    required: ["title", "summary", "sections"],
  };

  const layoutGuide =
    layout === "study"
      ? `LAYOUT: STUDY NOTES & CHEAT SHEET
- Organize 4 to 7 crisp study sections: Core Concept Intuition, Key Definitions / Formulas (use calloutLabel + calloutText), Worked Example (use bullets/code), Quick Comparison Table (use tableHeaders + tableRows), Common Pitfalls, and Printable Revision Checklist (use checklist).
- Match the user's exact language (English, Hinglish, or Hindi). Make every bullet high-signal and exam-ready.`
      : `LAYOUT: EXECUTIVE REPORT & BRIEF
- Organize 4 to 7 polished briefing sections: Context & Problem, Key Findings (include a structured comparison table where helpful), Strategic Options & Trade-offs, Risks & Mitigations (callout box), and Action Plan / Next Steps (checklist).
- Populate 2 to 4 crisp metrics ONLY when grounded/realistic numbers are appropriate (do not fabricate unverified statistics — use factual scope labels like "4 Phases", "30 Days", "Core Focus" if exact figures aren't verified).
- Match the user's exact language (English, Hinglish, or Hindi). Keep prose sharp, scannable, and executive-ready.`;

  const contextParts: string[] = [];
  if (params.historyContext?.trim()) {
    contextParts.push(`RECENT CONVERSATION:\n${params.historyContext.trim().slice(0, 2000)}`);
  }
  if (params.spaceContext?.trim()) {
    contextParts.push(`WORKSPACE CONTEXT:\n${params.spaceContext.trim().slice(0, 1500)}`);
  }
  if (params.personalizationContext?.trim()) {
    contextParts.push(`USER PREFERENCES:\n${params.personalizationContext.trim().slice(0, 600)}`);
  }

  const res = await generateUnifiedContent({
    taskType: "chat",
    mode: "pdf",
    engineId: params.engineId || "core",
    hasUrls: false,
    hasImage: false,
    hasPdf: false,
    requestedProvider: params.requestedProvider || "auto",
    requestedModel: params.requestedModel,
    allowFallback: params.allowFallback,
    turboMode: params.turboMode,
    signal: params.signal,
    useSearch: true,
    responseSchema: schema,
    thinkingDepth: "medium",
    timeoutMs: 55000,
    systemInstruction: `You are Imbris PDF Studio, crafting publication-grade A4 documents. Return valid JSON strictly matching the schema. Never invent fake URLs, fake statistics, or mention internal prompts or third-party AI brands.`,
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `${contextParts.length > 0 ? `${contextParts.join("\n\n")}\n\n` : ""}DOCUMENT REQUEST:\n${params.prompt.trim()}\n\n${layoutGuide}`,
          },
        ],
      },
    ],
  });

  const parsed = extractJsonFromText<any>(res.text, {});
  const sections: PdfDocumentSection[] = Array.isArray(parsed.sections)
    ? parsed.sections
        .filter((s: any) => s && typeof s.heading === "string" && s.heading.trim())
        .slice(0, 8)
        .map((s: any) => {
          const out: PdfDocumentSection = {
            heading: String(s.heading).trim().slice(0, 110),
          };
          if (typeof s.kicker === "string" && s.kicker.trim()) {
            out.kicker = s.kicker.trim().slice(0, 32);
          }
          if (Array.isArray(s.paragraphs)) {
            out.paragraphs = s.paragraphs
              .filter((p: any) => typeof p === "string" && p.trim())
              .map((p: string) => p.trim());
          }
          if (Array.isArray(s.bullets)) {
            out.bullets = s.bullets
              .filter((b: any) => typeof b === "string" && b.trim())
              .map((b: string) => b.trim());
          }
          if (typeof s.calloutText === "string" && s.calloutText.trim()) {
            out.callout = {
              label:
                typeof s.calloutLabel === "string" && s.calloutLabel.trim()
                  ? s.calloutLabel.trim().slice(0, 42)
                  : layout === "study"
                  ? "Key Definition"
                  : "Key Takeaway",
              text: s.calloutText.trim(),
            };
          }
          if (
            Array.isArray(s.tableHeaders) &&
            s.tableHeaders.length > 0 &&
            Array.isArray(s.tableRows) &&
            s.tableRows.length > 0
          ) {
            out.table = {
              headers: s.tableHeaders.map((h: any) => String(h || "").trim()),
              rows: s.tableRows
                .filter((r: any) => Array.isArray(r))
                .map((r: any[]) => r.map((c) => String(c || "").trim())),
            };
          }
          if (typeof s.codeContent === "string" && s.codeContent.trim()) {
            out.code = {
              language:
                typeof s.codeLanguage === "string" && s.codeLanguage.trim()
                  ? s.codeLanguage.trim()
                  : "text",
              content: s.codeContent,
            };
          }
          if (Array.isArray(s.checklist)) {
            out.checklist = s.checklist
              .filter((c: any) => typeof c === "string" && c.trim())
              .map((c: string) => c.trim());
          }
          return out;
        })
    : [];

  if (sections.length === 0) {
    sections.push({
      heading: layout === "study" ? "Study Notes" : "Executive Summary",
      paragraphs: [(res.text || params.prompt).trim().slice(0, 4000)],
    });
  }

  const metrics = Array.isArray(parsed.metrics)
    ? parsed.metrics
        .filter((m: any) => m && m.label && m.value)
        .slice(0, 4)
        .map((m: any) => ({
          label: String(m.label).trim().slice(0, 32),
          value: String(m.value).trim().slice(0, 32),
          note: typeof m.note === "string" && m.note.trim() ? m.note.trim().slice(0, 60) : undefined,
        }))
    : undefined;

  const sources = Array.isArray(res.sources)
    ? res.sources
        .filter((s: any) => s && s.uri)
        .slice(0, 10)
        .map((s: any) => ({
          title: String(s.title || s.domain || s.uri),
          url: String(s.uri),
        }))
    : undefined;

  const pdfDocument: PdfDocument = {
    id: `pdf-${Date.now()}`,
    title:
      typeof parsed.title === "string" && parsed.title.trim()
        ? parsed.title.trim().slice(0, 100)
        : params.prompt.trim().slice(0, 80) || "Imbris Document",
    subtitle:
      typeof parsed.subtitle === "string" && parsed.subtitle.trim()
        ? parsed.subtitle.trim().slice(0, 160)
        : layout === "study"
        ? "Structured revision guide & quick-reference cheat sheet"
        : "Structured executive briefing & action plan",
    layout,
    accent,
    author: "Prepared with Imbris",
    dateLabel: formatDateLabel(),
    summary:
      typeof parsed.summary === "string" && parsed.summary.trim()
        ? parsed.summary.trim()
        : undefined,
    metrics: metrics && metrics.length > 0 ? metrics : undefined,
    sections,
    sources: sources && sources.length > 0 ? sources : undefined,
    footerNote: "Generated with Imbris PDF Studio",
  };

  const summaryMarkdown = `**${pdfDocument.title}** (${
    layout === "study" ? "Study Notes & Cheat Sheet" : "Executive Report & Brief"
  }) is ready with **${pdfDocument.sections.length} structured sections**. Open PDF Studio to customize the theme, download the real \`.pdf\`, or create a shareable link.`;

  return {
    content: summaryMarkdown,
    pdfDocument,
    providerUsed: res.provider,
    modelUsed: res.model,
    fallbackUsed: res.fallbackUsed,
    durationMs: Date.now() - startedAt,
    sources: res.sources || [],
    grounded: Boolean(res.grounded && res.sources && res.sources.length > 0),
    usage: res.usage,
  };
}
