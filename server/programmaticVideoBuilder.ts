/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Type } from "@google/genai";
import type {
  CodeWalkthroughSpec,
  CodeWalkthroughStep,
  TemplateVideoLayout,
  TemplateVideoMetric,
  TemplateVideoSlide,
  TemplateVideoSpec,
  VideoFormatHint,
} from "../src/types.js";
import { extractJsonFromText, generateUnifiedContent } from "./aiProvider.js";

export type VideoSubMode = "image_to_video" | "code_walkthrough" | "template_motion" | "storyboard";

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== "number" || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function sanitizeHexColor(raw: unknown, fallback: string): string {
  if (typeof raw === "string") {
    const cleaned = raw.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) return cleaned;
    if (/^#[0-9a-fA-F]{3}$/.test(cleaned)) {
      return `#${cleaned[1]}${cleaned[1]}${cleaned[2]}${cleaned[2]}${cleaned[3]}${cleaned[3]}`;
    }
  }
  return fallback;
}

function normalizeLanguageTag(raw: string): string {
  const lower = raw.trim().toLowerCase();
  const map: Record<string, string> = {
    py: "python",
    ts: "typescript",
    tsx: "typescript",
    js: "javascript",
    jsx: "javascript",
    rs: "rust",
    yml: "yaml",
    sh: "bash",
  };
  return map[lower] || lower;
}

export function extractFencedCodeBlock(prompt: string): {
  code: string;
  language: string;
  surroundingText: string;
} | null {
  const fenceMatch = prompt.match(/```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/);
  if (fenceMatch && fenceMatch[2]?.trim()) {
    const code = fenceMatch[2].trim();
    const rawLang = (fenceMatch[1] || "").trim();
    const lang = rawLang ? normalizeLanguageTag(rawLang) : inferLanguageFromCode(code);
    const surroundingText = prompt.replace(fenceMatch[0], "").trim();
    return { code, language: lang, surroundingText };
  }

  // Detect raw multi-line pasted code without backticks
  const lines = prompt.split(/\r?\n/);
  if (lines.length >= 3) {
    const codeSignalCount = lines.filter((l) =>
      /^\s*(?:import\s+|export\s+|const\s+|let\s+|var\s+|function\s+|async\s+function|def\s+|class\s+|return\s+|if\s*\(|for\s*\(|SELECT\s+|CREATE\s+|public\s+|private\s+|console\.log|print\(|<div|<svg|=>|\{|\})/i.test(
        l
      )
    ).length;
    if (codeSignalCount >= 2) {
      return {
        code: prompt.trim(),
        language: inferLanguageFromCode(prompt),
        surroundingText: "",
      };
    }
  }

  return null;
}

export function inferLanguageFromCode(code: string): string {
  const lower = code.toLowerCase();
  if (/\bdef\s+\w+\s*\(|import\s+\w+\s+as\s+|print\(/.test(code)) return "python";
  if (/\binterface\s+\w+|:\s*(?:string|number|boolean)\b|import\s+type\b/.test(code)) return "typescript";
  if (/\bconst\s+|\bfunction\s+|=>/.test(code)) return "javascript";
  if (/\bselect\s+[\s\S]*?\bfrom\b|\bcreate\s+table\b/i.test(lower)) return "sql";
  if (/^\s*<svg[\s>]/i.test(code)) return "svg";
  if (/^\s*<(?:div|section|html|style|button|header)\b/i.test(code)) return "html";
  if (/\bfn\s+main\s*\(|\blet\s+mut\b/.test(code)) return "rust";
  if (/\bfunc\s+main\s*\(|\bpackage\s+main\b/.test(code)) return "go";
  return "typescript";
}

export function classifyVideoSubMode(
  prompt: string,
  hasImage: boolean,
  videoFormatHint?: VideoFormatHint
): VideoSubMode {
  if (hasImage) return "image_to_video";

  if (
    videoFormatHint === "code_walkthrough" ||
    videoFormatHint === "template_motion" ||
    videoFormatHint === "storyboard"
  ) {
    return videoFormatHint;
  }

  const text = (prompt || "").trim();
  const lower = text.toLowerCase();

  if (extractFencedCodeBlock(text)) {
    return "code_walkthrough";
  }

  if (
    /\b(code\s*walkthrough|coding\s*walkthrough|code\s*to\s*video|code\s*animation|animate\s+(?:this\s+)?code|terminal\s+reel|typing\s+code|syntax\s+video|code\s+reel|walkthrough\s+video|manim|remotion|code\s+se\s+video|coding\s+video|code\s+likh\s*(?:kar|ke)\s*video|text\s*(?:to|ko)\s*code\s*(?:and|&|to|me)?\s*video)\b/i.test(
      lower
    )
  ) {
    return "code_walkthrough";
  }

  if (
    /\b(template|json\s*(?:to|se)\s*video|kinetic\s*(?:text|typography|stats)|kpi\s*video|metrics\s*video|stats\s*video|data\s*chart\s*video|bar\s*chart\s*video|product\s*launch\s*video|release\s*notes|changelog\s*video|explainer\s*slides|infographic\s*video|data\s*driven\s*video|promo\s*template|slides\s*video)\b/i.test(
      lower
    )
  ) {
    return "template_motion";
  }

  return "storyboard";
}

export function buildTemplateProgrammaticCode(spec: Omit<TemplateVideoSpec, "programmaticCode">): string {
  const { variables, layout, metrics, slides } = spec;
  return `// Imbris Programmatic Video Scene (Remotion-compatible declarative composition)
export const VideoConfig = {
  id: "${spec.title.replace(/"/g, '\\"')}",
  layout: "${layout}",
  fps: ${variables.fps},
  durationInFrames: ${Math.round((spec.durationSec || 8) * variables.fps)},
  width: 1280,
  height: 720,
};

export const variables = ${JSON.stringify(variables, null, 2)};

export const slides = ${JSON.stringify(slides, null, 2)};

export const metrics = ${JSON.stringify(metrics, null, 2)};

export function renderFrame(frame: number) {
  const t = frame / VideoConfig.fps;
  const activeSlide = Math.min(slides.length - 1, Math.floor((t / 8) * slides.length));
  return { t, activeSlide, headline: variables.headline, accent: variables.accentColor };
}`;
}

export function buildWalkthroughProgrammaticCode(
  spec: Omit<CodeWalkthroughSpec, "programmaticCode">
): string {
  return `// Imbris Code Walkthrough Scene (${spec.filename} · ${spec.language})
export const WalkthroughConfig = {
  title: "${spec.title.replace(/"/g, '\\"')}",
  filename: "${spec.filename}",
  language: "${spec.language}",
  theme: "${spec.theme}",
  fps: 30,
  durationInFrames: 240,
};

export const steps = ${JSON.stringify(spec.steps, null, 2)};

export function getActiveStep(tSec: number) {
  return steps.find((s) => tSec >= s.tStart && tSec <= s.tEnd) || steps[steps.length - 1];
}`;
}

function buildFallbackTemplateVideoSpec(prompt: string): TemplateVideoSpec {
  const lower = prompt.toLowerCase();
  let layout: TemplateVideoLayout = "product_launch";
  if (/\b(chart|bar|graph|data|growth|revenue|analytics)\b/.test(lower)) {
    layout = "data_chart";
  } else if (/\b(stat|kpi|metric|number|benchmark)\b/.test(lower)) {
    layout = "kinetic_stats";
  } else if (/\b(slide|explainer|step|how|guide|changelog)\b/.test(lower)) {
    layout = "explainer_slides";
  }

  // Try extracting raw JSON object if user pasted JSON variables directly
  const jsonMatch = prompt.match(/\{[\s\S]*\}/);
  let customHeadline = "";
  let customSubtitle = "";
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      if (typeof parsed.headline === "string") customHeadline = parsed.headline;
      if (typeof parsed.title === "string" && !customHeadline) customHeadline = parsed.title;
      if (typeof parsed.subtitle === "string") customSubtitle = parsed.subtitle;
    } catch {
      // ignore invalid JSON
    }
  }

  const cleanTopic = prompt
    .replace(/\{[\s\S]*\}/g, "")
    .replace(/\b(create|generate|make|video|banao|template|json)\b/gi, "")
    .trim();
  const topicTitle = customHeadline || (cleanTopic ? cleanTopic.slice(0, 48) : "Programmatic Launch Reel");

  const base: Omit<TemplateVideoSpec, "programmaticCode"> = {
    title: topicTitle,
    summary: `Data-driven 8s ${layout.replace(/_/g, " ")} composition generated from editable JSON variables.`,
    durationSec: 8,
    layout,
    variables: {
      headline: topicTitle,
      subtitle: customSubtitle || "Editable JSON variables & declarative frame timing",
      badgeText: "PROGRAMMATIC MOTION",
      footerText: "Rendered at 1280×720 · 30 fps",
      primaryColor: "#f8fafc",
      accentColor: "#C96A3D",
      backgroundColor: "#090f1d",
      fps: 30,
    },
    slides: [
      {
        kicker: "01 · Declarative Hook",
        heading: topicTitle,
        body: "Frame timing, typography, and motion curves compile directly from JSON data.",
        highlight: "0.0s — 2.7s",
      },
      {
        kicker: "02 · Live Metrics & Proof",
        heading: "Automated Data Storytelling",
        body: "Swap headlines, numbers, or colors in the drawer to spin up instant variations.",
        highlight: "2.7s — 5.4s",
      },
      {
        kicker: "03 · Ready to Export",
        heading: "Zero Manual Timeline Editing",
        body: "Deterministic 30 fps H.264 MP4 output saved directly to your Media Library.",
        highlight: "5.4s — 8.0s",
      },
    ],
    metrics: [
      { label: "Render Speed", value: 94, unit: "%", displayValue: "94%", color: "#C96A3D" },
      { label: "Frame Accuracy", value: 100, unit: "%", displayValue: "100%", color: "#38bdf8" },
      { label: "Setup Time", value: 78, unit: "%", displayValue: "-78%", color: "#34d399" },
      { label: "Reusability", value: 88, unit: "%", displayValue: "88%", color: "#fbbf24" },
    ],
  };

  return {
    ...base,
    programmaticCode: buildTemplateProgrammaticCode(base),
  };
}

function buildFallbackCodeWalkthroughSpec(prompt: string): CodeWalkthroughSpec {
  const extracted = extractFencedCodeBlock(prompt);
  const defaultCode = `async function renderScene(vars: SceneVars) {
  const timeline = createTimeline({ fps: 30, duration: 8 });
  const eased = easeOutCubic(timeline.progress);

  drawBackground(vars.bgColor, vars.accent);
  drawHeadline(vars.title, { y: 120 * (1 - eased) });

  return exportMp4Frame(timeline.frame);
}`;

  const code = (extracted?.code || defaultCode).slice(0, 1600);
  const language = extracted?.language || "typescript";
  const lineCount = Math.max(4, code.split(/\r?\n/).length);
  const midLine = Math.max(2, Math.ceil(lineCount * 0.45));
  const endLine = lineCount;

  const base: Omit<CodeWalkthroughSpec, "programmaticCode"> = {
    title: extracted?.surroundingText
      ? extracted.surroundingText.slice(0, 52)
      : `${language.toUpperCase()} Code Walkthrough`,
    summary: `Animated 8s ${language} code walkthrough with line-by-line highlights and live terminal output.`,
    durationSec: 8,
    filename:
      language === "python"
        ? "pipeline.py"
        : language === "sql"
        ? "query.sql"
        : language === "html"
        ? "card.html"
        : "scene.ts",
    language,
    theme: "midnight",
    accentColor: "#C96A3D",
    code,
    steps: [
      {
        tStart: 0,
        tEnd: 2.7,
        highlightLines: [1, Math.min(3, lineCount)],
        caption: "Initialize inputs, configuration, and typed scene variables.",
      },
      {
        tStart: 2.7,
        tEnd: 5.5,
        highlightLines: [Math.min(4, lineCount), midLine],
        caption: "Compute core logic and animate state transitions across frames.",
        terminalOutput: "› Compiling frame sequence [240/240 frames ready]",
      },
      {
        tStart: 5.5,
        tEnd: 8,
        highlightLines: [Math.max(1, midLine), endLine],
        caption: "Return deterministic output and export final result cleanly.",
        terminalOutput: "✓ Build succeeded in 18ms · 1280×720 MP4 exported",
      },
    ],
  };

  return {
    ...base,
    programmaticCode: buildWalkthroughProgrammaticCode(base),
  };
}

export function sanitizeTemplateVideoSpec(raw: unknown, prompt: string): TemplateVideoSpec {
  const fb = buildFallbackTemplateVideoSpec(prompt);
  if (!raw || typeof raw !== "object") return fb;
  const obj = raw as Record<string, any>;

  const allowedLayouts = new Set<TemplateVideoLayout>([
    "product_launch",
    "kinetic_stats",
    "explainer_slides",
    "data_chart",
  ]);
  const layout: TemplateVideoLayout = allowedLayouts.has(obj.layout) ? obj.layout : fb.layout;

  const rawVars = (obj.variables && typeof obj.variables === "object" ? obj.variables : {}) as Record<string, any>;
  const variables = {
    headline:
      typeof rawVars.headline === "string" && rawVars.headline.trim()
        ? rawVars.headline.trim().slice(0, 80)
        : fb.variables.headline,
    subtitle:
      typeof rawVars.subtitle === "string" && rawVars.subtitle.trim()
        ? rawVars.subtitle.trim().slice(0, 140)
        : fb.variables.subtitle,
    badgeText:
      typeof rawVars.badgeText === "string" && rawVars.badgeText.trim()
        ? rawVars.badgeText.trim().slice(0, 32)
        : fb.variables.badgeText,
    footerText:
      typeof rawVars.footerText === "string" && rawVars.footerText.trim()
        ? rawVars.footerText.trim().slice(0, 64)
        : fb.variables.footerText,
    primaryColor: sanitizeHexColor(rawVars.primaryColor, fb.variables.primaryColor),
    accentColor: sanitizeHexColor(rawVars.accentColor, fb.variables.accentColor),
    backgroundColor: sanitizeHexColor(rawVars.backgroundColor, fb.variables.backgroundColor),
    fps: 30,
  };

  const slides: TemplateVideoSlide[] =
    Array.isArray(obj.slides) && obj.slides.length >= 2
      ? obj.slides.slice(0, 4).map((s: any, idx: number) => ({
          kicker:
            typeof s?.kicker === "string" && s.kicker.trim()
              ? s.kicker.trim().slice(0, 42)
              : `0${idx + 1} · Scene`,
          heading:
            typeof s?.heading === "string" && s.heading.trim()
              ? s.heading.trim().slice(0, 72)
              : fb.slides[idx % fb.slides.length].heading,
          body:
            typeof s?.body === "string" && s.body.trim()
              ? s.body.trim().slice(0, 160)
              : fb.slides[idx % fb.slides.length].body,
          highlight:
            typeof s?.highlight === "string" && s.highlight.trim()
              ? s.highlight.trim().slice(0, 36)
              : undefined,
        }))
      : fb.slides;

  const metrics: TemplateVideoMetric[] =
    Array.isArray(obj.metrics) && obj.metrics.length >= 2
      ? obj.metrics.slice(0, 5).map((m: any, idx: number) => {
          const val = clampNum(m?.value, 0, 100000, fb.metrics[idx % fb.metrics.length].value);
          return {
            label:
              typeof m?.label === "string" && m.label.trim()
                ? m.label.trim().slice(0, 28)
                : `Metric ${idx + 1}`,
            value: val,
            unit: typeof m?.unit === "string" ? m.unit.slice(0, 8) : "",
            displayValue:
              typeof m?.displayValue === "string" && m.displayValue.trim()
                ? m.displayValue.trim().slice(0, 18)
                : `${val}`,
            color: sanitizeHexColor(m?.color, fb.metrics[idx % fb.metrics.length].color || "#C96A3D"),
          };
        })
      : fb.metrics;

  const base: Omit<TemplateVideoSpec, "programmaticCode"> = {
    title:
      typeof obj.title === "string" && obj.title.trim()
        ? obj.title.trim().slice(0, 80)
        : variables.headline,
    summary:
      typeof obj.summary === "string" && obj.summary.trim()
        ? obj.summary.trim().slice(0, 200)
        : fb.summary,
    durationSec: 8,
    layout,
    variables,
    slides,
    metrics,
  };

  return {
    ...base,
    programmaticCode: buildTemplateProgrammaticCode(base),
  };
}

export function sanitizeCodeWalkthroughSpec(raw: unknown, prompt: string): CodeWalkthroughSpec {
  const fb = buildFallbackCodeWalkthroughSpec(prompt);
  if (!raw || typeof raw !== "object") return fb;
  const obj = raw as Record<string, any>;

  const extracted = extractFencedCodeBlock(prompt);
  const code =
    extracted?.code ||
    (typeof obj.code === "string" && obj.code.trim() ? obj.code.trim().slice(0, 2200) : fb.code);

  const lineCount = Math.max(1, code.split(/\r?\n/).length);
  const allowedThemes = new Set(["midnight", "nord", "sunset", "monokai"]);
  const theme = allowedThemes.has(obj.theme) ? obj.theme : fb.theme;

  const steps: CodeWalkthroughStep[] =
    Array.isArray(obj.steps) && obj.steps.length >= 2
      ? obj.steps.slice(0, 5).map((st: any, idx: number, arr: any[]) => {
          const sliceDur = 8 / arr.length;
          const tStart = clampNum(st?.tStart, 0, 7.5, Number((idx * sliceDur).toFixed(2)));
          const tEnd = clampNum(st?.tEnd, tStart + 0.5, 8, Number(((idx + 1) * sliceDur).toFixed(2)));
          const rStart = Array.isArray(st?.highlightLines)
            ? clampNum(st.highlightLines[0], 1, lineCount, 1)
            : 1;
          const rEnd = Array.isArray(st?.highlightLines)
            ? clampNum(st.highlightLines[1], rStart, lineCount, Math.min(lineCount, rStart + 2))
            : Math.min(lineCount, rStart + 2);
          return {
            tStart,
            tEnd,
            highlightLines: [rStart, rEnd],
            caption:
              typeof st?.caption === "string" && st.caption.trim()
                ? st.caption.trim().slice(0, 140)
                : `Step ${idx + 1}: Walkthrough highlight`,
            terminalOutput:
              typeof st?.terminalOutput === "string" && st.terminalOutput.trim()
                ? st.terminalOutput.trim().slice(0, 120)
                : undefined,
          };
        })
      : fb.steps;

  if (steps.length > 0) {
    steps[0].tStart = 0;
    steps[steps.length - 1].tEnd = 8;
  }

  const base: Omit<CodeWalkthroughSpec, "programmaticCode"> = {
    title:
      typeof obj.title === "string" && obj.title.trim()
        ? obj.title.trim().slice(0, 80)
        : fb.title,
    summary:
      typeof obj.summary === "string" && obj.summary.trim()
        ? obj.summary.trim().slice(0, 200)
        : fb.summary,
    durationSec: 8,
    filename:
      typeof obj.filename === "string" && obj.filename.trim()
        ? obj.filename.trim().slice(0, 40)
        : fb.filename,
    language:
      extracted?.language ||
      (typeof obj.language === "string" && obj.language.trim()
        ? obj.language.trim().toLowerCase().slice(0, 24)
        : fb.language),
    theme,
    accentColor: sanitizeHexColor(obj.accentColor, fb.accentColor),
    code,
    steps,
  };

  return {
    ...base,
    programmaticCode: buildWalkthroughProgrammaticCode(base),
  };
}

export async function generateTemplateVideoWithAI(params: {
  prompt: string;
  spaceInstructionContext?: string;
  signal?: AbortSignal;
}): Promise<{
  templateSpec: TemplateVideoSpec;
  provider: "gemini" | "anthropic" | "groq" | "openrouter";
  model: string;
  fallbackUsed: boolean;
  fallbackFrom?: any;
  durationMs: number;
  usage?: any;
}> {
  const schema = {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING },
      summary: { type: Type.STRING },
      layout: { type: Type.STRING },
      variables: {
        type: Type.OBJECT,
        properties: {
          headline: { type: Type.STRING },
          subtitle: { type: Type.STRING },
          badgeText: { type: Type.STRING },
          footerText: { type: Type.STRING },
          primaryColor: { type: Type.STRING },
          accentColor: { type: Type.STRING },
          backgroundColor: { type: Type.STRING },
        },
        required: ["headline", "subtitle", "accentColor", "backgroundColor"],
      },
      slides: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            kicker: { type: Type.STRING },
            heading: { type: Type.STRING },
            body: { type: Type.STRING },
            highlight: { type: Type.STRING },
          },
          required: ["kicker", "heading", "body"],
        },
      },
      metrics: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            label: { type: Type.STRING },
            value: { type: Type.NUMBER },
            unit: { type: Type.STRING },
            displayValue: { type: Type.STRING },
            color: { type: Type.STRING },
          },
          required: ["label", "value", "displayValue"],
        },
      },
    },
    required: ["title", "summary", "layout", "variables", "slides", "metrics"],
  };

  const systemInstruction =
    "You are Imbris's Programmatic Video Architect (Remotion / JSON-to-Video template engine).\n" +
    "Convert the user's request or structured data into an 8-second data-driven video specification.\n" +
    "Rules:\n" +
    "- layout must be one of: product_launch, kinetic_stats, explainer_slides, data_chart.\n" +
    "- Create 3 punchy slides spanning the 8-second narrative.\n" +
    "- Create 3 to 4 clean quantitative metrics with realistic numeric values (0-1000) and displayValue labels.\n" +
    "- Use crisp 6-digit hex colors with high contrast (dark background like #090f1d, bright primaryColor #f8fafc, vibrant accentColor).\n" +
    (params.spaceInstructionContext ? `\nWorkspace Context:\n${params.spaceInstructionContext}` : "");

  try {
    const res = await generateUnifiedContent({
      taskType: "chat",
      requestedProvider: "gemini",
      requestedModel: "gemini-4-hydrogen",
      allowFallback: true,
      useSearch: false,
      thinkingDepth: "medium",
      systemInstruction,
      contents: [
        {
          role: "user",
          parts: [{ text: `Build a structured 8-second programmatic template video JSON for: ${params.prompt}` }],
        },
      ],
      responseSchema: schema,
      signal: params.signal,
      timeoutMs: 25000,
    });

    const parsed = extractJsonFromText(res.text || "", {});
    return {
      templateSpec: sanitizeTemplateVideoSpec(parsed, params.prompt),
      provider: res.provider,
      model: res.model,
      fallbackUsed: Boolean(res.fallbackUsed),
      fallbackFrom: res.fallbackFrom,
      durationMs: res.durationMs,
      usage: res.usage,
    };
  } catch {
    return {
      templateSpec: buildFallbackTemplateVideoSpec(params.prompt),
      provider: "gemini",
      model: "gemini-4-hydrogen",
      fallbackUsed: false,
      durationMs: 0,
    };
  }
}

export async function generateCodeWalkthroughVideoWithAI(params: {
  prompt: string;
  spaceInstructionContext?: string;
  signal?: AbortSignal;
}): Promise<{
  codeWalkthroughSpec: CodeWalkthroughSpec;
  provider: "gemini" | "anthropic" | "groq" | "openrouter";
  model: string;
  fallbackUsed: boolean;
  fallbackFrom?: any;
  durationMs: number;
  usage?: any;
}> {
  const extracted = extractFencedCodeBlock(params.prompt);

  const schema = {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING },
      summary: { type: Type.STRING },
      filename: { type: Type.STRING },
      language: { type: Type.STRING },
      theme: { type: Type.STRING },
      accentColor: { type: Type.STRING },
      code: { type: Type.STRING },
      steps: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            tStart: { type: Type.NUMBER },
            tEnd: { type: Type.NUMBER },
            highlightLines: { type: Type.ARRAY, items: { type: Type.INTEGER } },
            caption: { type: Type.STRING },
            terminalOutput: { type: Type.STRING },
          },
          required: ["tStart", "tEnd", "highlightLines", "caption"],
        },
      },
    },
    required: ["title", "summary", "filename", "language", "code", "steps"],
  };

  const systemInstruction =
    "You are Imbris's Code Walkthrough Video Director.\n" +
    "Create a crisp 8-second coding walkthrough script (8 to 14 readable lines of code + 3 timed highlight steps from 0s to 8s).\n" +
    "Rules:\n" +
    "- If the user provided code, preserve their exact code verbatim and create accurate 1-indexed highlightLines [start, end] steps for it.\n" +
    "- theme must be one of: midnight, nord, sunset, monokai.\n" +
    "- Include concise terminalOutput on step 2 or 3.\n" +
    (params.spaceInstructionContext ? `\nWorkspace Context:\n${params.spaceInstructionContext}` : "");

  try {
    const res = await generateUnifiedContent({
      taskType: "chat",
      requestedProvider: "gemini",
      requestedModel: "gemini-4-hydrogen",
      allowFallback: true,
      useSearch: false,
      thinkingDepth: "medium",
      systemInstruction,
      contents: [
        {
          role: "user",
          parts: [
            {
              text: extracted
                ? `Create a 3-step 8s walkthrough timeline for this ${extracted.language} code:\n\`\`\`${extracted.language}\n${extracted.code}\n\`\`\`\nContext: ${extracted.surroundingText || "Code walkthrough"}`
                : `Write clean code and a 3-step 8s walkthrough video script for: ${params.prompt}`,
            },
          ],
        },
      ],
      responseSchema: schema,
      signal: params.signal,
      timeoutMs: 25000,
    });

    const parsed = extractJsonFromText(res.text || "", {});
    return {
      codeWalkthroughSpec: sanitizeCodeWalkthroughSpec(parsed, params.prompt),
      provider: res.provider,
      model: res.model,
      fallbackUsed: Boolean(res.fallbackUsed),
      fallbackFrom: res.fallbackFrom,
      durationMs: res.durationMs,
      usage: res.usage,
    };
  } catch {
    return {
      codeWalkthroughSpec: buildFallbackCodeWalkthroughSpec(params.prompt),
      provider: "gemini",
      model: "gemini-4-hydrogen",
      fallbackUsed: false,
      durationMs: 0,
    };
  }
}
