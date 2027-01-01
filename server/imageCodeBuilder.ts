/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Type } from "@google/genai";
import type {
  CodeCardConfig,
  CodeCardTheme,
  DiagramChartConfig,
  DiagramChartKind,
  DiagramChartSeriesPoint,
  DiagramEdge,
  DiagramNode,
  HtmlCardConfig,
  HtmlCardFeatureItem,
  ImageCanvasEffects,
  ImageGenerationAspectRatio,
  ImageGenerationSpec,
  ImageFormatHint,
  ImageParticleStyle,
  ImageRenderKind,
} from "../src/types.js";
import { extractJsonFromText, generateUnifiedContent } from "./aiProvider.js";
import { extractFencedCodeBlock, inferLanguageFromCode } from "./programmaticVideoBuilder.js";

const ASPECT_DIMENSIONS: Record<ImageGenerationAspectRatio, { width: number; height: number }> = {
  "1:1": { width: 1024, height: 1024 },
  "16:9": { width: 1280, height: 720 },
  "4:3": { width: 1200, height: 900 },
  "3:4": { width: 900, height: 1200 },
};

const ALLOWED_PARTICLES = new Set<ImageParticleStyle>([
  "stars",
  "dust",
  "embers",
  "bokeh",
  "rain",
  "none",
]);

const ALLOWED_CODE_THEMES = new Set<CodeCardTheme>([
  "sunset",
  "midnight",
  "ocean",
  "forest",
  "mono",
]);

const ALLOWED_CHART_KINDS = new Set<DiagramChartKind>(["flowchart", "bar", "line", "donut"]);

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== "number" || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function sanitizeHexColor(val: unknown, fallback: string): string {
  if (typeof val === "string" && /^#[0-9a-f]{3,8}$/i.test(val.trim())) {
    return val.trim();
  }
  return fallback;
}

export function inferAspectRatioFromPrompt(prompt: string): ImageGenerationAspectRatio {
  const lower = (prompt || "").toLowerCase();
  if (/\b(16:9|landscape|widescreen|wallpaper|banner|cover|header|horizon|panorama|architecture|flowchart|chart|dashboard)\b/i.test(lower)) {
    return "16:9";
  }
  if (/\b(3:4|portrait|poster|vertical|book cover|phone|story)\b/i.test(lower)) {
    return "3:4";
  }
  if (/\b(4:3|classic|album|frame|snippet|code\s*card|screenshot)\b/i.test(lower)) {
    return "4:3";
  }
  return "1:1";
}

export function detectImageGenerationIntent(prompt: string, explicitMode?: string): boolean {
  const clean = (prompt || "").trim();
  if (!clean) return false;
  if (explicitMode === "image") return true;
  if (explicitMode && explicitMode !== "general") return false;

  const lower = clean.toLowerCase();

  // Do not hijack video/animation prompts
  if (/\b(video|mp4|webm|movie|reel|animate|animation|walkthrough\s+video)\b/i.test(lower)) {
    return false;
  }

  // Reject conceptual/explanation queries
  if (
    /\b(how does|what is|explain|why does|difference between|compare|tutorial|guide|kya hota|kaise kaam|samjhao)\b/i.test(
      lower
    ) &&
    !/\b(code to image|convert.*to image|image banao|tasveer banao|screenshot|flowchart|architecture diagram|bar chart)\b/i.test(
      lower
    )
  ) {
    return false;
  }

  // Explicit code-to-image & text-to-image conversion prompts in general chat
  if (
    /\b(code to image|code-to-image|text to image|text-to-image|text\s*(?:se|ko)\s*(?:code\s*(?:and|&|me|to)?\s*)?image|convert\s+(?:this\s+)?text\s+(?:into|to)\s+(?:code\s*(?:and|&)?\s*)?(?:an?\s+)?(?:image|diagram|flowchart|chart|card|svg)|ray\.so|codesnap|carbon\s+(?:code|snippet|style)|code\s+(?:screenshot|card)|html\s+to\s+image|render\s+(?:this\s+)?(?:svg|html|mermaid)|mermaid\s+diagram)\b/i.test(
      lower
    )
  ) {
    return true;
  }

  // Reject pure programming requests unless user explicitly asks for a visual/diagram/screenshot
  if (
    /\b(sirf code|only code|give me code|react code|python code|javascript|typescript|sql|algorithm|debug|fix error|component)\b/i.test(
      lower
    ) &&
    !/\b(code to image|code-to-image|screenshot|diagram|flowchart|chart|card|render|visual|image)\b/i.test(
      lower
    )
  ) {
    return false;
  }

  // Do not hijack full website, web app, portfolio, dashboard, or walk-in build prompts
  // just because they mention "logo", "photo", "lightbox", or "gallery" as page sections.
  const isFullWebBuild =
    /\b(website|web\s*site|webpage|web\s*page|landing\s*page|home\s*page|homepage|portfolio|web\s*app|webapp|dashboard|admin\s*panel|storefront|e-?commerce|walk[- ]?in|scroll[- ]?world|cinematic\s*scroll|scrollytelling|flagship\s+site)\b|वेबसाइट|पोर्टफोलियो|डैशबोर्ड/i.test(
      lower
    );
  const isStandaloneAssetForSite =
    /\b(?:for|ke\s+liye|ki\s+liye)\s+(?:my\s+|the\s+|a\s+|meri\s+|mere\s+)?(?:website|web\s*site|site|landing\s*page|app|brand|store|shop)\b|\b(?:website|web\s*site|site|landing\s*page)\s+(?:ka|ki|ke)\s+(?:liye\s+)?(?:logo|banner|poster|favicon|cover|hero\s+image|thumbnail|icon|image|photo)\b/i.test(
      lower
    );
  if (isFullWebBuild && !isStandaloneAssetForSite) {
    return false;
  }

  const hasVisualNoun =
    /\b(image|images|picture|pic|photo|poster|logo|banner|wallpaper|illustration|artwork|art|portrait|landscape|diagram|flowchart|architecture|bar chart|line chart|donut chart|pie chart|infographic|icon|badge|tasveer|chitra|scene|painting|sketch|screenshot)\b/i.test(
      lower
    );

  const hasCreateVerb =
    /\b(create|generate|make|draw|paint|sketch|design|render|illustrate|convert|turn|plot|visualize|banao|banana|banado|bna|bnado|dikhao|likho|do)\b/i.test(
      lower
    );

  if (hasVisualNoun && hasCreateVerb) return true;
  if (/^(?:draw|sketch|paint|illustrate|plot|visualize)\s+[a-z0-9]/i.test(lower)) return true;

  return false;
}

export function isMermaidSyntax(text: string): boolean {
  const clean = text.trim();
  return (
    /^(?:```mermaid\s*)?(?:graph|flowchart)\s+(?:TD|TB|BT|RL|LR)\b/im.test(clean) ||
    (/\b[A-Za-z0-9_]+(?:\[[^\]]+\]|\([^)]+\)|\{[^}]+\})?\s*(?:-->|==>|-.->|---)\s*[A-Za-z0-9_]+/m.test(clean) &&
      !/^\s*</.test(clean))
  );
}

export function isRawHtmlInput(text: string): boolean {
  const clean = text.trim();
  return (
    /```html\b/i.test(clean) ||
    (/^\s*<(?:!doctype\s+html|html|div|section|article|main|header|card|style)\b/i.test(clean) &&
      !/^\s*<svg\b/i.test(clean))
  );
}

export function isRawSvgInput(text: string): boolean {
  const clean = text.trim();
  return /```svg\b/i.test(clean) || /^\s*<svg[\s>]/i.test(clean);
}

export function classifyImageRenderKind(
  prompt: string,
  imageFormatHint?: ImageFormatHint
): ImageRenderKind {
  if (
    imageFormatHint === "code_card" ||
    imageFormatHint === "diagram_chart" ||
    imageFormatHint === "html_card" ||
    imageFormatHint === "svg_art"
  ) {
    return imageFormatHint;
  }

  const clean = (prompt || "").trim();
  const lower = clean.toLowerCase();

  if (isRawSvgInput(clean)) return "svg_art";
  if (isMermaidSyntax(clean)) return "diagram_chart";
  if (isRawHtmlInput(clean)) return "html_card";

  if (
    /\b(mermaid|flowchart|flow\s*chart|system\s+architecture|architecture\s+diagram|sequence\s+diagram|bar\s+chart|line\s+chart|donut\s+chart|pie\s+chart|data\s+chart|matplotlib|histogram|graph\s+of)\b/i.test(
      lower
    )
  ) {
    return "diagram_chart";
  }

  if (
    /\b(ray\.so|carbon|codesnap|code\s*screenshot|code\s*snippet\s*(?:image|card|photo)|syntax\s*highlight(?:ed)?\s*(?:image|card)|pretty\s+code\s+image|code\s+card)\b/i.test(
      lower
    )
  ) {
    return "code_card";
  }

  if (
    /\b(html\s*(?:to|into)\s*image|web\s*(?:to|into)\s*image|ui\s*(?:card|mockup|screen)|pricing\s+card|landing\s+card|css\s+card|html\s+preview)\b/i.test(
      lower
    )
  ) {
    return "html_card";
  }

  // Raw code snippet pasted directly in Image mode -> default to Code Snippet Screenshot card!
  if (extractFencedCodeBlock(clean)) {
    return "code_card";
  }

  return "svg_art";
}

export function sanitizeArtworkSvg(
  rawSvg: unknown,
  width: number,
  height: number,
  fallbackInner: string
): string {
  let raw = typeof rawSvg === "string" ? rawSvg.trim() : "";

  raw = raw
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
    .replace(
      /<(?:iframe|object|embed|link|meta|style)[\s\S]*?(?:<\/(?:iframe|object|embed|link|meta|style)>|\/>)/gi,
      ""
    )
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(
      /(?:href|xlink:href|src)\s*=\s*(?:"\s*(?:https?:|javascript:|data:text\/html)[^"]*"|'\s*(?:https?:|javascript:|data:text\/html)[^']*')/gi,
      ""
    )
    .replace(/url\(\s*['"]?\s*https?:\/\/[^)]+\)/gi, "none");

  const hasShapes = /<(?:path|circle|ellipse|rect|polygon|polyline|line|g|text)\b/i.test(raw);
  if (!hasShapes || raw.length < 28) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${fallbackInner}</svg>`;
  }

  const openMatch = raw.match(/<svg[^>]*>/i);
  const closeIdx = raw.lastIndexOf("</svg>");
  let inner = raw;
  if (openMatch && closeIdx > openMatch.index!) {
    inner = raw.slice((openMatch.index || 0) + openMatch[0].length, closeIdx);
  } else {
    inner = raw.replace(/<\/?svg[^>]*>/gi, "");
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${inner}</svg>`;
}

export function sanitizeHtmlMarkup(rawHtml: string): string {
  return (rawHtml || "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<(?:iframe|object|embed|link|meta|base)[\s\S]*?(?:<\/(?:iframe|object|embed|link|meta|base)>|\/>)/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript:/gi, "")
    .trim();
}

export function parseMermaidFlowchart(source: string): {
  direction: "TD" | "LR";
  nodes: DiagramNode[];
  edges: DiagramEdge[];
} {
  const clean = source
    .replace(/```mermaid/gi, "")
    .replace(/```/g, "")
    .trim();

  const dirMatch = clean.match(/^(?:graph|flowchart)\s+(TD|TB|BT|RL|LR)/im);
  const direction: "TD" | "LR" = dirMatch && /LR|RL/i.test(dirMatch[1]) ? "LR" : "TD";

  const nodeMap = new Map<string, DiagramNode>();
  const edges: DiagramEdge[] = [];

  const parseNodeToken = (token: string): string => {
    const trimmed = token.trim();
    const diamondMatch = trimmed.match(/^([A-Za-z0-9_]+)\s*\{([^}]+)\}$/);
    if (diamondMatch) {
      nodeMap.set(diamondMatch[1], {
        id: diamondMatch[1],
        label: diamondMatch[2].replace(/["']/g, "").trim(),
        shape: "diamond",
      });
      return diamondMatch[1];
    }
    const circleMatch = trimmed.match(/^([A-Za-z0-9_]+)\s*\(\(([^)]+)\)\)$/);
    if (circleMatch) {
      nodeMap.set(circleMatch[1], {
        id: circleMatch[1],
        label: circleMatch[2].replace(/["']/g, "").trim(),
        shape: "circle",
      });
      return circleMatch[1];
    }
    const roundMatch = trimmed.match(/^([A-Za-z0-9_]+)\s*\(([^)]+)\)$/);
    if (roundMatch) {
      nodeMap.set(roundMatch[1], {
        id: roundMatch[1],
        label: roundMatch[2].replace(/["']/g, "").trim(),
        shape: "rounded",
      });
      return roundMatch[1];
    }
    const rectMatch = trimmed.match(/^([A-Za-z0-9_]+)\s*\[([^\]]+)\]$/);
    if (rectMatch) {
      nodeMap.set(rectMatch[1], {
        id: rectMatch[1],
        label: rectMatch[2].replace(/["']/g, "").trim(),
        shape: "rect",
      });
      return rectMatch[1];
    }
    const bareId = trimmed.replace(/[^A-Za-z0-9_]/g, "");
    if (bareId && !nodeMap.has(bareId)) {
      nodeMap.set(bareId, { id: bareId, label: bareId, shape: "rounded" });
    }
    return bareId;
  };

  for (const rawLine of clean.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/;$/, "");
    if (!line || /^(?:graph|flowchart|subgraph|end|%%)/i.test(line)) continue;

    // Match A -- label --> B or A -->|label| B or A --> B
    const edgeMatch = line.match(
      /^(.+?)\s*(?:--\s*([^->]+?)\s*-->|-->\|([^|]+)\||-->|==>|-.->|---)\s*(.+)$/
    );
    if (edgeMatch) {
      const fromId = parseNodeToken(edgeMatch[1]);
      const edgeLabel = (edgeMatch[2] || edgeMatch[3] || "").trim() || undefined;
      const toId = parseNodeToken(edgeMatch[4]);
      if (fromId && toId) {
        edges.push({ from: fromId, to: toId, label: edgeLabel });
      }
    } else {
      parseNodeToken(line);
    }
  }

  return {
    direction,
    nodes: Array.from(nodeMap.values()),
    edges,
  };
}

function buildSourceCodePreview(
  width: number,
  height: number,
  backgroundColor: string,
  canvasEffects: ImageCanvasEffects,
  svgCode: string
): string {
  return `// Imbris Code-to-Image (HTML5 Canvas + Vector SVG)
const canvas = document.createElement("canvas");
canvas.width = ${width};
canvas.height = ${height};
const ctx = canvas.getContext("2d");

ctx.fillStyle = "${backgroundColor}";
ctx.fillRect(0, 0, ${width}, ${height});

// Ambient Canvas 2D Lighting & Effects
// palette: ${JSON.stringify(canvasEffects.palette)}
// particles: "${canvasEffects.particles}", lightRays: ${canvasEffects.lightRays}, vignette: ${canvasEffects.vignetteStrength}

const svgMarkup = \`
${svgCode}
\`;`;
}

export function buildFallbackCodeCardSpec(prompt: string): ImageGenerationSpec {
  const extracted = extractFencedCodeBlock(prompt);
  const sampleCode = `export async function generateVisual(prompt: string) {
  const scene = await ai.compileScene({ prompt, model: "gemini-4-hydrogen" });
  const canvas = renderVectorLayers(scene.nodes, { dpi: 2 });

  return {
    png: canvas.toDataURL("image/png"),
    svg: scene.toSvgString(),
  };
}`;

  const code = (extracted?.code || sampleCode).slice(0, 2600);
  const language = extracted?.language || inferLanguageFromCode(code);
  const ext =
    language === "python"
      ? "py"
      : language === "sql"
      ? "sql"
      : language === "javascript"
      ? "js"
      : language === "html"
      ? "html"
      : "ts";

  const lower = prompt.toLowerCase();
  let theme: CodeCardTheme = "sunset";
  if (/\b(midnight|dark|slate|night)\b/.test(lower)) theme = "midnight";
  else if (/\b(ocean|blue|cyan|water)\b/.test(lower)) theme = "ocean";
  else if (/\b(forest|green|emerald|mint)\b/.test(lower)) theme = "forest";
  else if (/\b(mono|minimal|clean|white|grey|gray)\b/.test(lower)) theme = "mono";

  const codeCard: CodeCardConfig = {
    code,
    language,
    filename: `snippet.${ext}`,
    theme,
    showLineNumbers: true,
    fontSize: 16,
    padding: 64,
  };

  const width = 1200;
  const height = 900;
  const canvasEffects: ImageCanvasEffects = {
    ambientGlow: false,
    glowColor: "#C96A3D",
    particles: "none",
    gridOverlay: false,
    lightRays: false,
    grainStrength: 0,
    vignetteStrength: 0,
    palette: ["#f97316", "#0f172a", "#38bdf8"],
  };

  return {
    title: extracted?.surroundingText
      ? extracted.surroundingText.slice(0, 64)
      : `${language.toUpperCase()} Snippet Card`,
    summary: `Ray.so-style syntax-highlighted ${language} code screenshot ready for PNG/JPEG/SVG export.`,
    renderKind: "code_card",
    aspectRatio: "4:3",
    width,
    height,
    backgroundColor: "#0f172a",
    svgCode: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"></svg>`,
    canvasEffects,
    sourceCodePreview: code,
    codeCard,
  };
}

export function buildFallbackDiagramChartSpec(prompt: string): ImageGenerationSpec {
  const lower = prompt.toLowerCase();
  const width = 1280;
  const height = 720;

  const isMermaid = isMermaidSyntax(prompt);
  let diagramChart: DiagramChartConfig;

  if (isMermaid) {
    const parsed = parseMermaidFlowchart(prompt);
    diagramChart = {
      kind: "flowchart",
      direction: parsed.direction,
      title: "Mermaid Architecture Flowchart",
      subtitle: "Programmatic vector layout from Mermaid definition",
      mermaidSource: prompt.replace(/```mermaid/gi, "").replace(/```/g, "").trim(),
      nodes:
        parsed.nodes.length > 0
          ? parsed.nodes
          : [
              { id: "A", label: "Input Code", shape: "rounded" },
              { id: "B", label: "Parser", shape: "rect" },
              { id: "C", label: "SVG / PNG", shape: "rounded" },
            ],
      edges:
        parsed.edges.length > 0
          ? parsed.edges
          : [
              { from: "A", to: "B" },
              { from: "B", to: "C" },
            ],
      palette: ["#C96A3D", "#0284c7", "#059669", "#7c3aed"],
    };
  } else if (/\b(donut|pie)\b/.test(lower)) {
    diagramChart = {
      kind: "donut",
      direction: "LR",
      title: prompt.slice(0, 60) || "Distribution Breakdown",
      subtitle: "Editable data series rendered via Imbris Programmatic Charts",
      unit: "%",
      dataPoints: [
        { label: "Core Engine", value: 42, color: "#C96A3D" },
        { label: "Render Pipeline", value: 28, color: "#0284c7" },
        { label: "Storage Sync", value: 18, color: "#059669" },
        { label: "Edge Cache", value: 12, color: "#d97706" },
      ],
      palette: ["#C96A3D", "#0284c7", "#059669", "#d97706"],
    };
  } else if (/\b(line|trend|growth|series)\b/.test(lower)) {
    diagramChart = {
      kind: "line",
      direction: "LR",
      title: prompt.slice(0, 60) || "Monthly Growth Trend",
      subtitle: "Editable quantitative time-series plot",
      unit: "k",
      dataPoints: [
        { label: "Jan", value: 24 },
        { label: "Feb", value: 38 },
        { label: "Mar", value: 52 },
        { label: "Apr", value: 49 },
        { label: "May", value: 76 },
        { label: "Jun", value: 94 },
      ],
      palette: ["#C96A3D", "#0284c7", "#059669", "#d97706"],
    };
  } else if (/\b(bar|chart|revenue|sales|comparison|metrics|histogram)\b/.test(lower)) {
    diagramChart = {
      kind: "bar",
      direction: "LR",
      title: prompt.slice(0, 60) || "Quarterly Performance Metrics",
      subtitle: "Programmatic bar chart rendered cleanly to PNG & SVG",
      unit: "",
      dataPoints: [
        { label: "Q1", value: 140, color: "#0284c7" },
        { label: "Q2", value: 215, color: "#0ea5e9" },
        { label: "Q3", value: 290, color: "#C96A3D" },
        { label: "Q4", value: 385, color: "#ea580c" },
      ],
      palette: ["#C96A3D", "#0284c7", "#059669", "#d97706"],
    };
  } else {
    diagramChart = {
      kind: "flowchart",
      direction: "LR",
      title: prompt.slice(0, 60) || "System Architecture Flowchart",
      subtitle: "Programmatic node-edge layout rendered to PNG & SVG",
      mermaidSource: `flowchart LR\n  Client[Web Client] --> Gateway[API Gateway]\n  Gateway --> Auth{Auth Check}\n  Auth -->|Valid| Engine[Render Engine]\n  Engine --> Store[(Media Library)]`,
      nodes: [
        { id: "Client", label: "Web Client", shape: "rounded" },
        { id: "Gateway", label: "API Gateway", shape: "rect" },
        { id: "Auth", label: "Auth Check", shape: "diamond" },
        { id: "Engine", label: "Render Engine", shape: "rect" },
        { id: "Store", label: "Media Library", shape: "rounded" },
      ],
      edges: [
        { from: "Client", to: "Gateway" },
        { from: "Gateway", to: "Auth" },
        { from: "Auth", to: "Engine", label: "Valid" },
        { from: "Engine", to: "Store" },
      ],
      palette: ["#C96A3D", "#0284c7", "#059669", "#d97706"],
    };
  }

  return {
    title: diagramChart.title,
    summary: `Programmatic ${diagramChart.kind} diagram generated from structured nodes & data.`,
    renderKind: "diagram_chart",
    aspectRatio: "16:9",
    width,
    height,
    backgroundColor: "#0b1224",
    svgCode: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"></svg>`,
    canvasEffects: {
      ambientGlow: false,
      glowColor: "#C96A3D",
      particles: "none",
      gridOverlay: false,
      lightRays: false,
      grainStrength: 0,
      vignetteStrength: 0,
      palette: ["#C96A3D", "#0284c7", "#0b1224"],
    },
    sourceCodePreview:
      diagramChart.mermaidSource || JSON.stringify(diagramChart.dataPoints || diagramChart.nodes, null, 2),
    diagramChart,
  };
}

export function buildFallbackHtmlCardSpec(prompt: string): ImageGenerationSpec {
  const extracted = extractFencedCodeBlock(prompt);
  const rawMarkup = sanitizeHtmlMarkup(extracted?.code || (isRawHtmlInput(prompt) ? prompt : ""));

  const h1Match = rawMarkup.match(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/i);
  const pMatch = rawMarkup.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
  const btnMatch = rawMarkup.match(/<(?:button|a)[^>]*>([\s\S]*?)<\/(?:button|a)>/i);
  const stripTags = (s: string) => s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

  const heading = h1Match ? stripTags(h1Match[1]).slice(0, 72) : prompt.slice(0, 60) || "Web UI Card";
  const subheading = pMatch
    ? stripTags(pMatch[1]).slice(0, 150)
    : "Live HTML/CSS layout rendered cleanly into crisp PNG, JPEG, and scalable SVG assets.";

  const liMatches = Array.from(rawMarkup.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi));
  const items: HtmlCardFeatureItem[] =
    liMatches.length > 0
      ? liMatches.slice(0, 4).map((m, idx) => ({
          label: `0${idx + 1}`,
          value: stripTags(m[1]).slice(0, 64),
        }))
      : [
          { label: "Layout", value: "Responsive CSS Grid Card" },
          { label: "Export", value: "Crisp 2× PNG, JPEG & SVG" },
          { label: "Editing", value: "Live Variables & HTML Source" },
        ];

  const htmlCode =
    rawMarkup ||
    `<section class="card">
  <span class="eyebrow">UI Preview</span>
  <h1>${heading}</h1>
  <p>${subheading}</p>
  <ul>
    ${items.map((i) => `<li><strong>${i.label}:</strong> ${i.value}</li>`).join("\n    ")}
  </ul>
  <button>${btnMatch ? stripTags(btnMatch[1]) : "Launch Studio"}</button>
</section>`;

  const htmlCard: HtmlCardConfig = {
    htmlCode,
    heading,
    subheading,
    eyebrow: "HTML & CSS Visual Card",
    ctaText: btnMatch ? stripTags(btnMatch[1]).slice(0, 28) : "Export Asset",
    accentColor: "#C96A3D",
    backgroundColor: "#090f1d",
    surfaceColor: "#11192e",
    textColor: "#f8fafc",
    items,
  };

  const width = 1200;
  const height = 900;

  return {
    title: heading,
    summary: "Web-to-Image HTML/CSS component visual rendered cleanly for preview & download.",
    renderKind: "html_card",
    aspectRatio: "4:3",
    width,
    height,
    backgroundColor: htmlCard.backgroundColor,
    svgCode: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"></svg>`,
    canvasEffects: {
      ambientGlow: false,
      glowColor: htmlCard.accentColor,
      particles: "none",
      gridOverlay: false,
      lightRays: false,
      grainStrength: 0,
      vignetteStrength: 0,
      palette: [htmlCard.accentColor, "#38bdf8", htmlCard.backgroundColor],
    },
    sourceCodePreview: htmlCode,
    htmlCard,
  };
}

export function buildFallbackImageSpec(prompt: string): ImageGenerationSpec {
  const aspectRatio = inferAspectRatioFromPrompt(prompt);
  const { width, height } = ASPECT_DIMENSIONS[aspectRatio];
  const lower = (prompt || "").toLowerCase();

  let backgroundColor = "#0b1224";
  let glowColor = "#f59e0b";
  let palette: [string, string, string] = ["#f59e0b", "#38bdf8", "#0f172a"];
  let particles: ImageParticleStyle = "dust";
  let gridOverlay = false;
  let lightRays = true;
  let inner = "";

  if (/\b(space|galaxy|planet|cosmos|astronaut|moon|nebula|star|shader|glsl)\b/i.test(lower)) {
    backgroundColor = "#040714";
    glowColor = "#38bdf8";
    palette = ["#38bdf8", "#a855f7", "#fef08a"];
    particles = "stars";
    inner = `
      <defs>
        <radialGradient id="spNeb" cx="0.62" cy="0.38" r="0.55">
          <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.45"/>
          <stop offset="48%" stop-color="#7c3aed" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="#040714" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="spPlanet" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#7dd3fc"/>
          <stop offset="45%" stop-color="#1d4ed8"/>
          <stop offset="100%" stop-color="#090d1f"/>
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="#040714"/>
      <ellipse cx="${width * 0.56}" cy="${height * 0.44}" rx="${width * 0.45}" ry="${height * 0.35}" fill="url(#spNeb)"/>
      <circle cx="${width * 0.52}" cy="${height * 0.48}" r="${Math.min(width, height) * 0.22}" fill="url(#spPlanet)" stroke="#bae6fd" stroke-opacity="0.35" stroke-width="2"/>
      <ellipse cx="${width * 0.52}" cy="${height * 0.49}" rx="${Math.min(width, height) * 0.38}" ry="${Math.min(width, height) * 0.08}" transform="rotate(-18 ${width * 0.52} ${height * 0.49})" fill="none" stroke="#e0f2fe" stroke-width="6" stroke-opacity="0.55"/>
      <circle cx="${width * 0.22}" cy="${height * 0.25}" r="${Math.min(width, height) * 0.045}" fill="#fde68a"/>
    `;
  } else if (/\b(cyber|neon|city|futuristic|synth|retro)\b/i.test(lower)) {
    backgroundColor = "#070b19";
    glowColor = "#f97316";
    palette = ["#f97316", "#06b6d4", "#1e1b4b"];
    particles = "bokeh";
    gridOverlay = true;
    inner = `
      <defs>
        <linearGradient id="cySky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#090d1f"/>
          <stop offset="55%" stop-color="#1e1b4b"/>
          <stop offset="100%" stop-color="#311042"/>
        </linearGradient>
        <linearGradient id="cySun" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fde047"/>
          <stop offset="55%" stop-color="#fb923c"/>
          <stop offset="100%" stop-color="#e11d48"/>
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#cySky)"/>
      <circle cx="${width * 0.5}" cy="${height * 0.45}" r="${Math.min(width, height) * 0.21}" fill="url(#cySun)"/>
      <path d="M0 ${height * 0.68} L${width * 0.14} ${height * 0.46} L${width * 0.22} ${height * 0.46} L${width * 0.22} ${height * 0.68} L${width * 0.32} ${height * 0.36} L${width * 0.42} ${height * 0.36} L${width * 0.42} ${height * 0.68} L${width * 0.58} ${height * 0.32} L${width * 0.69} ${height * 0.32} L${width * 0.69} ${height * 0.68} L${width * 0.8} ${height * 0.43} L${width * 0.91} ${height * 0.43} L${width} ${height * 0.68} L${width} ${height} L0 ${height} Z" fill="#090d1c"/>
      <path d="M0 ${height * 0.68} L${width} ${height * 0.68}" stroke="#22d3ee" stroke-width="3" stroke-opacity="0.85"/>
    `;
  } else if (/\b(cat|kitten|billi|tiger|lion|dog|fox|animal)\b/i.test(lower)) {
    backgroundColor = "#0f172a";
    glowColor = "#fb923c";
    palette = ["#fb923c", "#fde047", "#1e293b"];
    particles = "embers";
    inner = `
      <defs>
        <radialGradient id="catHalo" cx="0.5" cy="0.45" r="0.5">
          <stop offset="0%" stop-color="#fb923c" stop-opacity="0.55"/>
          <stop offset="100%" stop-color="#0f172a" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="catCoat" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#fdba74"/>
          <stop offset="55%" stop-color="#ea580c"/>
          <stop offset="100%" stop-color="#7c2d12"/>
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="#0f172a"/>
      <circle cx="${width * 0.5}" cy="${height * 0.46}" r="${Math.min(width, height) * 0.44}" fill="url(#catHalo)"/>
      <path d="M${width * 0.32} ${height * 0.86} Q${width * 0.35} ${height * 0.56} ${width * 0.5} ${height * 0.54} Q${width * 0.65} ${height * 0.56} ${width * 0.68} ${height * 0.86} Z" fill="url(#catCoat)"/>
      <polygon points="${width * 0.34},${height * 0.39} ${width * 0.36},${height * 0.2} ${width * 0.46},${height * 0.33}" fill="#ea580c"/>
      <polygon points="${width * 0.66},${height * 0.39} ${width * 0.64},${height * 0.2} ${width * 0.54},${height * 0.33}" fill="#ea580c"/>
      <circle cx="${width * 0.5}" cy="${height * 0.44}" r="${Math.min(width, height) * 0.16}" fill="url(#catCoat)" stroke="#fed7aa" stroke-opacity="0.5" stroke-width="2.5"/>
      <ellipse cx="${width * 0.44}" cy="${height * 0.43}" rx="${width * 0.024}" ry="${height * 0.018}" fill="#fef08a"/>
      <ellipse cx="${width * 0.56}" cy="${height * 0.43}" rx="${width * 0.024}" ry="${height * 0.018}" fill="#fef08a"/>
      <ellipse cx="${width * 0.44}" cy="${height * 0.43}" rx="${width * 0.008}" ry="${height * 0.016}" fill="#090d16"/>
      <ellipse cx="${width * 0.56}" cy="${height * 0.43}" rx="${width * 0.008}" ry="${height * 0.016}" fill="#090d16"/>
      <polygon points="${width * 0.485},${height * 0.475} ${width * 0.515},${height * 0.475} ${width * 0.5},${height * 0.495}" fill="#fda4af"/>
    `;
  } else {
    backgroundColor = "#111827";
    glowColor = "#f59e0b";
    palette = ["#fb923c", "#facc15", "#1e293b"];
    particles = "dust";
    inner = `
      <defs>
        <linearGradient id="edSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#0f172a"/>
          <stop offset="48%" stop-color="#431407"/>
          <stop offset="100%" stop-color="#9a3412"/>
        </linearGradient>
        <radialGradient id="edSun" cx="0.5" cy="0.46" r="0.35">
          <stop offset="0%" stop-color="#fef9c3"/>
          <stop offset="45%" stop-color="#fb923c" stop-opacity="0.8"/>
          <stop offset="100%" stop-color="#fb923c" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="edPeak" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#1e293b"/>
          <stop offset="100%" stop-color="#090d16"/>
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#edSky)"/>
      <circle cx="${width * 0.5}" cy="${height * 0.44}" r="${Math.min(width, height) * 0.34}" fill="url(#edSun)"/>
      <circle cx="${width * 0.5}" cy="${height * 0.44}" r="${Math.min(width, height) * 0.13}" fill="#fef3c7"/>
      <path d="M0 ${height * 0.72} L${width * 0.24} ${height * 0.48} L${width * 0.46} ${height * 0.66} L${width * 0.7} ${height * 0.42} L${width} ${height * 0.68} L${width} ${height} L0 ${height} Z" fill="#1e293b" opacity="0.85"/>
      <path d="M0 ${height * 0.8} Q${width * 0.32} ${height * 0.64} ${width * 0.6} ${height * 0.76} T${width} ${height * 0.72} L${width} ${height} L0 ${height} Z" fill="url(#edPeak)"/>
    `;
  }

  const canvasEffects: ImageCanvasEffects = {
    ambientGlow: true,
    glowColor,
    particles,
    gridOverlay,
    lightRays,
    grainStrength: 0.04,
    vignetteStrength: 0.38,
    palette,
  };

  const svgCode = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${inner}</svg>`;

  return {
    title: prompt.trim().slice(0, 64) || "Imbris Generated Illustration",
    summary: "Rendered via Imbris SVG + HTML5 Canvas Art Engine.",
    renderKind: "svg_art",
    aspectRatio,
    width,
    height,
    backgroundColor,
    svgCode,
    canvasEffects,
    sourceCodePreview: buildSourceCodePreview(
      width,
      height,
      backgroundColor,
      canvasEffects,
      svgCode
    ),
  };
}

export function sanitizeImageGenerationSpec(
  raw: unknown,
  prompt: string
): ImageGenerationSpec {
  const fallback = buildFallbackImageSpec(prompt);
  if (!raw || typeof raw !== "object") return fallback;
  const src = raw as Record<string, any>;

  const aspectRatio: ImageGenerationAspectRatio =
    src.aspectRatio === "1:1" ||
    src.aspectRatio === "16:9" ||
    src.aspectRatio === "4:3" ||
    src.aspectRatio === "3:4"
      ? src.aspectRatio
      : fallback.aspectRatio;

  const dims = ASPECT_DIMENSIONS[aspectRatio];
  const backgroundColor = sanitizeHexColor(src.backgroundColor, fallback.backgroundColor);

  const fxRaw = src.canvasEffects && typeof src.canvasEffects === "object" ? src.canvasEffects : {};
  const rawPalette = Array.isArray(fxRaw.palette) ? fxRaw.palette : fallback.canvasEffects.palette;
  const palette: [string, string, string] = [
    sanitizeHexColor(rawPalette[0], fallback.canvasEffects.palette[0]),
    sanitizeHexColor(rawPalette[1], fallback.canvasEffects.palette[1]),
    sanitizeHexColor(rawPalette[2], fallback.canvasEffects.palette[2]),
  ];

  const canvasEffects: ImageCanvasEffects = {
    ambientGlow:
      typeof fxRaw.ambientGlow === "boolean"
        ? fxRaw.ambientGlow
        : fallback.canvasEffects.ambientGlow,
    glowColor: sanitizeHexColor(fxRaw.glowColor, fallback.canvasEffects.glowColor),
    particles: ALLOWED_PARTICLES.has(fxRaw.particles)
      ? fxRaw.particles
      : fallback.canvasEffects.particles,
    gridOverlay:
      typeof fxRaw.gridOverlay === "boolean"
        ? fxRaw.gridOverlay
        : fallback.canvasEffects.gridOverlay,
    lightRays:
      typeof fxRaw.lightRays === "boolean"
        ? fxRaw.lightRays
        : fallback.canvasEffects.lightRays,
    grainStrength: clampNum(fxRaw.grainStrength, 0, 0.12, fallback.canvasEffects.grainStrength),
    vignetteStrength: clampNum(
      fxRaw.vignetteStrength,
      0,
      0.65,
      fallback.canvasEffects.vignetteStrength
    ),
    palette,
  };

  const fallbackInner = fallback.svgCode
    .replace(/^<svg[^>]*>/i, "")
    .replace(/<\/svg>$/i, "");

  const svgCode = sanitizeArtworkSvg(src.svgCode, dims.width, dims.height, fallbackInner);

  return {
    title:
      typeof src.title === "string" && src.title.trim()
        ? src.title.trim().slice(0, 80)
        : fallback.title,
    summary:
      typeof src.summary === "string" && src.summary.trim()
        ? src.summary.trim().slice(0, 220)
        : fallback.summary,
    renderKind: "svg_art",
    aspectRatio,
    width: dims.width,
    height: dims.height,
    backgroundColor,
    svgCode,
    canvasEffects,
    sourceCodePreview: buildSourceCodePreview(
      dims.width,
      dims.height,
      backgroundColor,
      canvasEffects,
      svgCode
    ),
  };
}

export async function generateCodeToImageWithAI(params: {
  prompt: string;
  imageFormatHint?: ImageFormatHint;
  spaceInstructionContext?: string;
  signal?: AbortSignal;
}) {
  const prompt = (params.prompt || "").trim();
  const kind = classifyImageRenderKind(prompt, params.imageFormatHint);

  // Fast direct path when user pasted raw SVG markup
  if (isRawSvgInput(prompt)) {
    const cleanSvg = sanitizeArtworkSvg(
      prompt.replace(/```svg/gi, "").replace(/```/g, "").trim(),
      1024,
      1024,
      ""
    );
    const fx: ImageCanvasEffects = {
      ambientGlow: false,
      glowColor: "#C96A3D",
      particles: "none",
      gridOverlay: false,
      lightRays: false,
      grainStrength: 0,
      vignetteStrength: 0,
      palette: ["#C96A3D", "#38bdf8", "#0f172a"],
    };
    return {
      spec: {
        title: "Rendered SVG Vector Artwork",
        summary: "Sanitized SVG markup rendered directly to PNG, JPEG & SVG.",
        renderKind: "svg_art" as const,
        aspectRatio: "1:1" as const,
        width: 1024,
        height: 1024,
        backgroundColor: "#0f172a",
        svgCode: cleanSvg,
        canvasEffects: fx,
        sourceCodePreview: cleanSvg,
      },
      provider: "gemini" as const,
      model: "gemini-4-hydrogen",
      fallbackUsed: false,
      durationMs: 0,
    };
  }

  // Fast direct path when user pasted raw Mermaid syntax
  if (kind === "diagram_chart" && isMermaidSyntax(prompt)) {
    return {
      spec: buildFallbackDiagramChartSpec(prompt),
      provider: "gemini" as const,
      model: "gemini-4-hydrogen",
      fallbackUsed: false,
      durationMs: 0,
    };
  }

  // 1. CODE SNIPPET SCREENSHOT (Carbon / Ray.so)
  if (kind === "code_card") {
    const extracted = extractFencedCodeBlock(prompt);
    if (extracted) {
      return {
        spec: buildFallbackCodeCardSpec(prompt),
        provider: "gemini" as const,
        model: "gemini-4-hydrogen",
        fallbackUsed: false,
        durationMs: 0,
      };
    }

    const fb = buildFallbackCodeCardSpec(prompt);
    const schema = {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        summary: { type: Type.STRING },
        filename: { type: Type.STRING },
        language: { type: Type.STRING },
        theme: { type: Type.STRING },
        code: { type: Type.STRING },
      },
      required: ["title", "filename", "language", "code"],
    };

    try {
      const result = await generateUnifiedContent({
        contents: [
          {
            role: "user",
            parts: [{ text: `Create a clean, idiomatic 8-14 line code snippet card for: "${prompt}"` }],
          },
        ],
        systemInstruction:
          "You are Imbris Code Snippet Card Designer (like Ray.so / Carbon). Generate concise, realistic code, a filename, language, and theme (sunset, midnight, ocean, forest, or mono).",
        responseSchema: schema,
        useSearch: false,
        turboMode: false,
        thinkingDepth: "low",
        signal: params.signal,
        timeoutMs: 25000,
      });

      const parsed = extractJsonFromText<Record<string, any>>(result.text, {});
      const theme: CodeCardTheme = ALLOWED_CODE_THEMES.has(parsed.theme)
        ? parsed.theme
        : fb.codeCard!.theme;
      const code =
        typeof parsed.code === "string" && parsed.code.trim()
          ? parsed.code.trim().slice(0, 2600)
          : fb.codeCard!.code;
      const language =
        typeof parsed.language === "string" && parsed.language.trim()
          ? parsed.language.trim().toLowerCase()
          : fb.codeCard!.language;
      const filename =
        typeof parsed.filename === "string" && parsed.filename.trim()
          ? parsed.filename.trim().slice(0, 42)
          : fb.codeCard!.filename;

      const spec: ImageGenerationSpec = {
        ...fb,
        title:
          typeof parsed.title === "string" && parsed.title.trim()
            ? parsed.title.trim().slice(0, 80)
            : fb.title,
        summary:
          typeof parsed.summary === "string" && parsed.summary.trim()
            ? parsed.summary.trim().slice(0, 200)
            : fb.summary,
        sourceCodePreview: code,
        codeCard: {
          ...fb.codeCard!,
          code,
          language,
          filename,
          theme,
        },
      };

      return {
        spec,
        provider: result.provider,
        model: result.model,
        fallbackUsed: result.fallbackUsed,
        fallbackFrom: result.fallbackFrom,
        durationMs: result.durationMs,
        usage: result.usage,
      };
    } catch {
      return {
        spec: fb,
        provider: "gemini" as const,
        model: "gemini-4-hydrogen",
        fallbackUsed: false,
        durationMs: 0,
      };
    }
  }

  // 2. PROGRAMMATIC DIAGRAMS & DATA CHARTS (Mermaid Flowcharts, Bar/Line/Donut Charts)
  if (kind === "diagram_chart") {
    const fb = buildFallbackDiagramChartSpec(prompt);
    const schema = {
      type: Type.OBJECT,
      properties: {
        kind: { type: Type.STRING },
        direction: { type: Type.STRING },
        title: { type: Type.STRING },
        subtitle: { type: Type.STRING },
        mermaidSource: { type: Type.STRING },
        unit: { type: Type.STRING },
        nodes: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              label: { type: Type.STRING },
              shape: { type: Type.STRING },
            },
            required: ["id", "label"],
          },
        },
        edges: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              from: { type: Type.STRING },
              to: { type: Type.STRING },
              label: { type: Type.STRING },
            },
            required: ["from", "to"],
          },
        },
        dataPoints: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              label: { type: Type.STRING },
              value: { type: Type.NUMBER },
              color: { type: Type.STRING },
            },
            required: ["label", "value"],
          },
        },
      },
      required: ["kind", "title"],
    };

    try {
      const result = await generateUnifiedContent({
        contents: [
          {
            role: "user",
            parts: [{ text: `Design a structured diagram or data chart specification for: "${prompt}"` }],
          },
        ],
        systemInstruction:
          "You are Imbris Programmatic Diagram & Data Chart Architect.\n" +
          "Choose kind from: flowchart, bar, line, donut.\n" +
          "- For flowchart/architecture diagrams: output 4 to 8 nodes (id, concise label, shape: rect/rounded/diamond/circle) and edges (from, to, optional short label) plus valid mermaidSource.\n" +
          "- For bar/line/donut charts: output 4 to 7 dataPoints (label, numeric value, optional hex color) and optional unit.",
        responseSchema: schema,
        useSearch: false,
        turboMode: false,
        thinkingDepth: "medium",
        signal: params.signal,
        timeoutMs: 25000,
      });

      const parsed = extractJsonFromText<Record<string, any>>(result.text, {});
      const chartKind: DiagramChartKind = ALLOWED_CHART_KINDS.has(parsed.kind)
        ? parsed.kind
        : fb.diagramChart!.kind;
      const direction: "TD" | "LR" = parsed.direction === "TD" ? "TD" : "LR";

      const nodes: DiagramNode[] = Array.isArray(parsed.nodes)
        ? parsed.nodes
            .filter((n: any) => n && typeof n.id === "string" && typeof n.label === "string")
            .slice(0, 10)
            .map((n: any) => ({
              id: n.id.trim().slice(0, 24),
              label: n.label.trim().slice(0, 36),
              shape:
                n.shape === "diamond" || n.shape === "circle" || n.shape === "rect"
                  ? n.shape
                  : "rounded",
            }))
        : fb.diagramChart!.nodes || [];

      const edges: DiagramEdge[] = Array.isArray(parsed.edges)
        ? parsed.edges
            .filter((e: any) => e && typeof e.from === "string" && typeof e.to === "string")
            .slice(0, 14)
            .map((e: any) => ({
              from: e.from.trim().slice(0, 24),
              to: e.to.trim().slice(0, 24),
              label: typeof e.label === "string" ? e.label.trim().slice(0, 24) : undefined,
            }))
        : fb.diagramChart!.edges || [];

      const dataPoints: DiagramChartSeriesPoint[] = Array.isArray(parsed.dataPoints)
        ? parsed.dataPoints
            .filter((d: any) => d && typeof d.label === "string" && typeof d.value === "number")
            .slice(0, 10)
            .map((d: any, idx: number) => ({
              label: d.label.trim().slice(0, 24),
              value: clampNum(d.value, 0, 1000000, 10),
              color: sanitizeHexColor(d.color, fb.diagramChart!.palette[idx % 4]),
            }))
        : fb.diagramChart!.dataPoints || [];

      const mermaidSource =
        typeof parsed.mermaidSource === "string" && parsed.mermaidSource.trim()
          ? parsed.mermaidSource.trim()
          : chartKind === "flowchart" && nodes.length > 0
          ? `flowchart ${direction}\n` +
            edges
              .map((e) => {
                const fn = nodes.find((n) => n.id === e.from)?.label || e.from;
                const tn = nodes.find((n) => n.id === e.to)?.label || e.to;
                return `  ${e.from}[${fn}] -->${e.label ? `|${e.label}|` : ""} ${e.to}[${tn}]`;
              })
              .join("\n")
          : undefined;

      const diagramChart: DiagramChartConfig = {
        kind: chartKind,
        direction,
        title:
          typeof parsed.title === "string" && parsed.title.trim()
            ? parsed.title.trim().slice(0, 72)
            : fb.title,
        subtitle:
          typeof parsed.subtitle === "string" && parsed.subtitle.trim()
            ? parsed.subtitle.trim().slice(0, 120)
            : fb.diagramChart!.subtitle,
        mermaidSource,
        nodes: chartKind === "flowchart" ? (nodes.length > 0 ? nodes : fb.diagramChart!.nodes) : undefined,
        edges: chartKind === "flowchart" ? (edges.length > 0 ? edges : fb.diagramChart!.edges) : undefined,
        dataPoints:
          chartKind !== "flowchart"
            ? dataPoints.length > 0
              ? dataPoints
              : fb.diagramChart!.dataPoints
            : undefined,
        unit: typeof parsed.unit === "string" ? parsed.unit.slice(0, 8) : fb.diagramChart!.unit,
        palette: fb.diagramChart!.palette,
      };

      return {
        spec: {
          ...fb,
          title: diagramChart.title,
          summary: `Programmatic ${chartKind} generated cleanly for PNG, JPEG & SVG export.`,
          sourceCodePreview: mermaidSource || JSON.stringify(diagramChart.dataPoints, null, 2),
          diagramChart,
        },
        provider: result.provider,
        model: result.model,
        fallbackUsed: result.fallbackUsed,
        fallbackFrom: result.fallbackFrom,
        durationMs: result.durationMs,
        usage: result.usage,
      };
    } catch {
      return {
        spec: fb,
        provider: "gemini" as const,
        model: "gemini-4-hydrogen",
        fallbackUsed: false,
        durationMs: 0,
      };
    }
  }

  // 3. WEB-TO-IMAGE / HTML & CSS UI CARD
  if (kind === "html_card") {
    if (isRawHtmlInput(prompt)) {
      return {
        spec: buildFallbackHtmlCardSpec(prompt),
        provider: "gemini" as const,
        model: "gemini-4-hydrogen",
        fallbackUsed: false,
        durationMs: 0,
      };
    }

    const fb = buildFallbackHtmlCardSpec(prompt);
    const schema = {
      type: Type.OBJECT,
      properties: {
        heading: { type: Type.STRING },
        subheading: { type: Type.STRING },
        eyebrow: { type: Type.STRING },
        ctaText: { type: Type.STRING },
        accentColor: { type: Type.STRING },
        backgroundColor: { type: Type.STRING },
        surfaceColor: { type: Type.STRING },
        textColor: { type: Type.STRING },
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              label: { type: Type.STRING },
              value: { type: Type.STRING },
            },
            required: ["label", "value"],
          },
        },
      },
      required: ["heading", "subheading", "accentColor", "items"],
    };

    try {
      const result = await generateUnifiedContent({
        contents: [
          {
            role: "user",
            parts: [{ text: `Design a crisp HTML/CSS UI visual card layout for: "${prompt}"` }],
          },
        ],
        systemInstruction:
          "You are Imbris Web-to-Image UI Card Designer. Output structured UI card copy, high-contrast hex colors, and 3-4 concise key-value feature rows.",
        responseSchema: schema,
        useSearch: false,
        turboMode: false,
        thinkingDepth: "low",
        signal: params.signal,
        timeoutMs: 25000,
      });

      const parsed = extractJsonFromText<Record<string, any>>(result.text, {});
      const heading =
        typeof parsed.heading === "string" && parsed.heading.trim()
          ? parsed.heading.trim().slice(0, 72)
          : fb.htmlCard!.heading;
      const subheading =
        typeof parsed.subheading === "string" && parsed.subheading.trim()
          ? parsed.subheading.trim().slice(0, 150)
          : fb.htmlCard!.subheading;
      const items: HtmlCardFeatureItem[] =
        Array.isArray(parsed.items) && parsed.items.length > 0
          ? parsed.items.slice(0, 4).map((i: any, idx: number) => ({
              label: typeof i?.label === "string" ? i.label.trim().slice(0, 24) : `Item ${idx + 1}`,
              value: typeof i?.value === "string" ? i.value.trim().slice(0, 64) : "",
            }))
          : fb.htmlCard!.items;

      const accentColor = sanitizeHexColor(parsed.accentColor, fb.htmlCard!.accentColor);
      const backgroundColor = sanitizeHexColor(parsed.backgroundColor, fb.htmlCard!.backgroundColor);
      const surfaceColor = sanitizeHexColor(parsed.surfaceColor, fb.htmlCard!.surfaceColor);
      const textColor = sanitizeHexColor(parsed.textColor, fb.htmlCard!.textColor);
      const eyebrow = typeof parsed.eyebrow === "string" ? parsed.eyebrow.slice(0, 36) : fb.htmlCard!.eyebrow || "UI Showcase";
      const ctaText = typeof parsed.ctaText === "string" ? parsed.ctaText.slice(0, 28) : fb.htmlCard!.ctaText || "Get Started";

      const htmlCode = `<style>
  .ui-card { background: ${surfaceColor}; color: ${textColor}; border-radius: 24px; padding: 40px; }
  .ui-card .eyebrow { color: ${accentColor}; font-weight: 600; font-size: 14px; }
  .ui-card button { background: ${accentColor}; color: #ffffff; border-radius: 12px; padding: 12px 24px; }
</style>
<section class="ui-card" data-bg="${backgroundColor}">
  <span class="eyebrow">${eyebrow}</span>
  <h1>${heading}</h1>
  <p>${subheading}</p>
  <ul>
    ${items.map((it) => `<li><strong>${it.label}:</strong> ${it.value}</li>`).join("\n    ")}
  </ul>
  <button>${ctaText}</button>
</section>`;

      const htmlCard: HtmlCardConfig = {
        htmlCode,
        heading,
        subheading,
        eyebrow,
        ctaText,
        accentColor,
        backgroundColor,
        surfaceColor,
        textColor,
        items,
      };

      return {
        spec: {
          ...fb,
          title: heading,
          summary: "Web-to-Image HTML/CSS component visual rendered cleanly for PNG, JPEG & SVG export.",
          backgroundColor: htmlCard.backgroundColor,
          sourceCodePreview: htmlCode,
          htmlCard,
        },
        provider: result.provider,
        model: result.model,
        fallbackUsed: result.fallbackUsed,
        fallbackFrom: result.fallbackFrom,
        durationMs: result.durationMs,
        usage: result.usage,
      };
    } catch {
      return {
        spec: fb,
        provider: "gemini" as const,
        model: "gemini-4-hydrogen",
        fallbackUsed: false,
        durationMs: 0,
      };
    }
  }

  // 4. GENERATIVE AI VECTOR ART & SHADER CANVAS (default creative path)
  const schema = {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING },
      summary: { type: Type.STRING },
      aspectRatio: { type: Type.STRING },
      backgroundColor: { type: Type.STRING },
      svgCode: { type: Type.STRING },
      canvasEffects: {
        type: Type.OBJECT,
        properties: {
          ambientGlow: { type: Type.BOOLEAN },
          glowColor: { type: Type.STRING },
          particles: { type: Type.STRING },
          gridOverlay: { type: Type.BOOLEAN },
          lightRays: { type: Type.BOOLEAN },
          grainStrength: { type: Type.NUMBER },
          vignetteStrength: { type: Type.NUMBER },
          palette: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ["ambientGlow", "glowColor", "particles", "lightRays"],
      },
    },
    required: ["title", "summary", "aspectRatio", "backgroundColor", "svgCode", "canvasEffects"],
  };

  const preferredAspect = inferAspectRatioFromPrompt(prompt);
  const { width, height } = ASPECT_DIMENSIONS[preferredAspect];

  const systemInstruction = `You are Imbris Visual Code Artist & Vector Graphics Engineer.
Convert the user's text prompt into a detailed, studio-grade standalone SVG illustration paired with HTML5 Canvas lighting parameters.

STRICT ARTWORK RULES:
- Target canvas dimensions: ${width}x${height} (aspectRatio "${preferredAspect}", or pick from "1:1", "16:9", "4:3", "3:4" matching the prompt).
- "svgCode": MUST be valid standalone SVG using viewBox="0 0 ${width} ${height}". Craft rich layered artwork with <defs> linearGradient/radialGradient shading, organic Bezier <path> silhouettes, focal highlights, shadows, textures, and crisp stylized typography ONLY if the prompt requests poster/logo text.
- NEVER draw lazy plain bare circles/boxes on empty solid fills. Compose rich multi-plane foreground, subject, midground, and background depth!
- NEVER include <script>, <foreignObject>, on*= event attributes, or external http/https URLs inside SVG.
- "canvasEffects.particles" MUST be one of: "stars", "dust", "embers", "bokeh", "rain", "none".
- "canvasEffects.grainStrength": 0..0.10, "canvasEffects.vignetteStrength": 0..0.55.
- "canvasEffects.palette": array of 3 hex colors harmonizing with the scene.
- Match the user's language/intent in "title" and "summary".${
    params.spaceInstructionContext
      ? `\n\nWORKSPACE CONTEXT:\n${params.spaceInstructionContext.slice(0, 1000)}`
      : ""
  }`;

  try {
    const result = await generateUnifiedContent({
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `Convert this prompt into rich SVG + Canvas visual art code: "${prompt}"`,
            },
          ],
        },
      ],
      systemInstruction,
      responseSchema: schema,
      useSearch: false,
      turboMode: false,
      thinkingDepth: "medium",
      signal: params.signal,
      timeoutMs: 30000,
    });

    const parsed = extractJsonFromText<Record<string, any>>(result.text, {});
    const spec = sanitizeImageGenerationSpec(parsed, prompt);

    return {
      spec,
      provider: result.provider,
      model: result.model,
      fallbackUsed: result.fallbackUsed,
      fallbackFrom: result.fallbackFrom,
      durationMs: result.durationMs,
      usage: result.usage,
    };
  } catch {
    return {
      spec: buildFallbackImageSpec(prompt),
      provider: "gemini" as const,
      model: "gemini-4-hydrogen",
      fallbackUsed: false,
      durationMs: 0,
    };
  }
}
