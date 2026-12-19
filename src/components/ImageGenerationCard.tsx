/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  Image as ImageIcon,
  Loader2,
  RotateCw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type {
  CodeCardTheme,
  DiagramChartKind,
  ImageGenerationSpec,
  ImageParticleStyle,
  MessageImageGeneration,
} from "../types";
import {
  downloadGeneratedImageAsset,
  renderCodeToImageAssets,
} from "../utils/imageCodeRenderer";
import { CODE_THEMES, tokenizeCodeLine } from "../utils/codeSyntaxHighlighter";
import { copyToClipboard } from "../utils/storage";
import { NeuralImageStudioCard } from "./NeuralImageStudioCard";

const renderedImageCache = new Map<
  string,
  { pngDataUrl: string; jpegDataUrl: string; svgCode: string }
>();

export function getCachedCodeImage(
  id: string
): { pngDataUrl: string; jpegDataUrl: string; svgCode: string } | undefined {
  return renderedImageCache.get(id);
}

interface ImageGenerationCardProps {
  imageGeneration: MessageImageGeneration;
  onUpdateState?: (patch: Partial<MessageImageGeneration>) => void;
}

type ImageDrawerTab = "editor" | "source";

function parseSimpleMermaidClient(source: string) {
  const clean = source.replace(/```mermaid/gi, "").replace(/```/g, "").trim();
  const dirMatch = clean.match(/^(?:graph|flowchart)\s+(TD|TB|BT|RL|LR)/im);
  const direction: "TD" | "LR" = dirMatch && /LR|RL/i.test(dirMatch[1]) ? "LR" : "TD";
  const nodeMap = new Map<string, { id: string; label: string; shape: "rect" | "rounded" | "diamond" | "circle" }>();
  const edges: Array<{ from: string; to: string; label?: string }> = [];

  const parseTok = (tok: string): string => {
    const t = tok.trim();
    const d = t.match(/^([A-Za-z0-9_]+)\s*\{([^}]+)\}$/);
    if (d) {
      nodeMap.set(d[1], { id: d[1], label: d[2].replace(/["']/g, "").trim(), shape: "diamond" });
      return d[1];
    }
    const r = t.match(/^([A-Za-z0-9_]+)\s*\[([^\]]+)\]$/);
    if (r) {
      nodeMap.set(r[1], { id: r[1], label: r[2].replace(/["']/g, "").trim(), shape: "rect" });
      return r[1];
    }
    const p = t.match(/^([A-Za-z0-9_]+)\s*\(([^)]+)\)$/);
    if (p) {
      nodeMap.set(p[1], { id: p[1], label: p[2].replace(/["']/g, "").trim(), shape: "rounded" });
      return p[1];
    }
    const bare = t.replace(/[^A-Za-z0-9_]/g, "");
    if (bare && !nodeMap.has(bare)) {
      nodeMap.set(bare, { id: bare, label: bare, shape: "rounded" });
    }
    return bare;
  };

  for (const rawLine of clean.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/;$/, "");
    if (!line || /^(?:graph|flowchart|subgraph|end|%%)/i.test(line)) continue;
    const m = line.match(/^(.+?)\s*(?:--\s*([^->]+?)\s*-->|-->\|([^|]+)\||-->|==>|-.->|---)\s*(.+)$/);
    if (m) {
      const f = parseTok(m[1]);
      const lbl = (m[2] || m[3] || "").trim() || undefined;
      const to = parseTok(m[4]);
      if (f && to) edges.push({ from: f, to, label: lbl });
    } else {
      parseTok(line);
    }
  }
  return { direction, nodes: Array.from(nodeMap.values()), edges };
}

export function ImageGenerationCard(props: ImageGenerationCardProps) {
  if (props.imageGeneration.engineType === "neural") {
    return (
      <NeuralImageStudioCard
        imageGeneration={props.imageGeneration}
        onUpdateState={props.onUpdateState}
      />
    );
  }
  return <CodeImageGenerationCard {...props} />;
}

function CodeImageGenerationCard({
  imageGeneration,
  onUpdateState,
}: ImageGenerationCardProps) {
  const cached = renderedImageCache.get(imageGeneration.id);
  const initialPng = cached?.pngDataUrl || imageGeneration.renderedDataUrl || "";

  const [status, setStatus] = useState<MessageImageGeneration["status"]>(
    initialPng ? "ready" : imageGeneration.status || "pending"
  );
  const [pngUrl, setPngUrl] = useState<string>(initialPng);
  const [jpegUrl, setJpegUrl] = useState<string>(cached?.jpegDataUrl || "");
  const [exportedSvg, setExportedSvg] = useState<string>(
    cached?.svgCode || imageGeneration.spec.svgCode
  );
  const [errorMessage, setErrorMessage] = useState<string>(
    imageGeneration.errorMessage || ""
  );
  const [showDrawer, setShowDrawer] = useState<boolean>(false);
  const [drawerTab, setDrawerTab] = useState<ImageDrawerTab>("editor");
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [isLightboxOpen, setIsLightboxOpen] = useState<boolean>(false);

  // Editable draft controls inside expandable drawer
  const [activeSpec, setActiveSpec] = useState<ImageGenerationSpec>(imageGeneration.spec);
  const [draftCodeText, setDraftCodeText] = useState<string>(
    imageGeneration.spec.codeCard?.code || ""
  );
  const [draftCodeTheme, setDraftCodeTheme] = useState<CodeCardTheme>(
    imageGeneration.spec.codeCard?.theme || "sunset"
  );
  const [draftFilename, setDraftFilename] = useState<string>(
    imageGeneration.spec.codeCard?.filename || "snippet.ts"
  );
  const [draftShowLines, setDraftShowLines] = useState<boolean>(
    imageGeneration.spec.codeCard?.showLineNumbers ?? true
  );
  const [draftDiagramKind, setDraftDiagramKind] = useState<DiagramChartKind>(
    imageGeneration.spec.diagramChart?.kind || "flowchart"
  );
  const [draftDiagramTitle, setDraftDiagramTitle] = useState<string>(
    imageGeneration.spec.diagramChart?.title || imageGeneration.spec.title || ""
  );
  const [draftDiagramSource, setDraftDiagramSource] = useState<string>(
    imageGeneration.spec.diagramChart?.mermaidSource ||
      JSON.stringify(imageGeneration.spec.diagramChart?.dataPoints || [], null, 2)
  );
  const [draftHtmlHeading, setDraftHtmlHeading] = useState<string>(
    imageGeneration.spec.htmlCard?.heading || ""
  );
  const [draftHtmlSubheading, setDraftHtmlSubheading] = useState<string>(
    imageGeneration.spec.htmlCard?.subheading || ""
  );
  const [draftHtmlAccent, setDraftHtmlAccent] = useState<string>(
    imageGeneration.spec.htmlCard?.accentColor || "#C96A3D"
  );
  const [draftHtmlCode, setDraftHtmlCode] = useState<string>(
    imageGeneration.spec.htmlCard?.htmlCode || ""
  );
  const [draftSvgSource, setDraftSvgSource] = useState<string>(
    imageGeneration.spec.svgCode || ""
  );
  const [draftParticles, setDraftParticles] = useState<ImageParticleStyle>(
    imageGeneration.spec.canvasEffects?.particles || "dust"
  );

  const renderStartedRef = useRef<boolean>(false);
  const abortRef = useRef<AbortController | null>(null);

  const runRender = async (overrideSpec?: ImageGenerationSpec) => {
    const specToRender = overrideSpec || activeSpec;
    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    setStatus("rendering");
    setErrorMessage("");

    try {
      const rendered = await renderCodeToImageAssets(
        specToRender,
        controller.signal
      );
      if (controller.signal.aborted) return;

      renderedImageCache.set(imageGeneration.id, {
        pngDataUrl: rendered.pngDataUrl,
        jpegDataUrl: rendered.jpegDataUrl,
        svgCode: rendered.svgCode,
      });

      setPngUrl(rendered.pngDataUrl);
      setJpegUrl(rendered.jpegDataUrl);
      setExportedSvg(rendered.svgCode);
      setStatus("ready");

      onUpdateState?.({
        title: specToRender.title,
        spec: specToRender,
        status: "ready",
        renderedDataUrl: rendered.pngDataUrl,
        mimeType: "image/png",
        errorMessage: undefined,
      });
    } catch (err: any) {
      if (err?.name === "AbortError" || controller.signal.aborted) return;
      const msg = err?.message || "Failed to render image.";
      setStatus("error");
      setErrorMessage(msg);
      onUpdateState?.({ status: "error", errorMessage: msg });
    }
  };

  useEffect(() => {
    if (cached && cached.pngDataUrl && cached.jpegDataUrl) {
      setPngUrl(cached.pngDataUrl);
      setJpegUrl(cached.jpegDataUrl);
      setExportedSvg(cached.svgCode || imageGeneration.spec.svgCode);
      setStatus("ready");
      return;
    }

    if (!renderStartedRef.current && (!initialPng || !jpegUrl)) {
      renderStartedRef.current = true;
      void runRender(imageGeneration.spec);
    }

    return () => {
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageGeneration.id]);

  useEffect(() => {
    if (!isLightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsLightboxOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isLightboxOpen]);

  const handleApplyAndRerender = () => {
    let nextSpec: ImageGenerationSpec = { ...activeSpec };
    const kind = activeSpec.renderKind || "svg_art";

    if (kind === "code_card" && activeSpec.codeCard) {
      nextSpec = {
        ...activeSpec,
        sourceCodePreview: draftCodeText,
        codeCard: {
          ...activeSpec.codeCard,
          code: draftCodeText,
          theme: draftCodeTheme,
          filename: draftFilename.trim() || "snippet.ts",
          showLineNumbers: draftShowLines,
        },
      };
    } else if (kind === "diagram_chart" && activeSpec.diagramChart) {
      if (draftDiagramKind === "flowchart") {
        const parsed = parseSimpleMermaidClient(draftDiagramSource);
        const nextTitle = draftDiagramTitle.trim() || activeSpec.diagramChart.title;
        nextSpec = {
          ...activeSpec,
          title: nextTitle,
          sourceCodePreview: draftDiagramSource,
          diagramChart: {
            ...activeSpec.diagramChart,
            kind: "flowchart",
            title: nextTitle,
            direction: parsed.direction,
            mermaidSource: draftDiagramSource,
            nodes: parsed.nodes.length > 0 ? parsed.nodes : activeSpec.diagramChart.nodes,
            edges: parsed.edges.length > 0 ? parsed.edges : activeSpec.diagramChart.edges,
          },
        };
      } else {
        let nextPoints = activeSpec.diagramChart.dataPoints;
        try {
          const parsedPts = JSON.parse(draftDiagramSource);
          if (Array.isArray(parsedPts)) {
            nextPoints = parsedPts;
          }
        } catch {
          // keep existing points if text isn't valid JSON array
        }
        const nextTitle = draftDiagramTitle.trim() || activeSpec.diagramChart.title;
        nextSpec = {
          ...activeSpec,
          title: nextTitle,
          sourceCodePreview: draftDiagramSource,
          diagramChart: {
            ...activeSpec.diagramChart,
            kind: draftDiagramKind,
            title: nextTitle,
            dataPoints: nextPoints,
          },
        };
      }
    } else if (kind === "html_card" && activeSpec.htmlCard) {
      const stripTags = (s: string) => s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      const markup = draftHtmlCode.trim();
      const htmlChanged = markup && markup !== (activeSpec.htmlCard.htmlCode || "").trim();

      let nextHeading = draftHtmlHeading.trim() || activeSpec.htmlCard.heading;
      let nextSubheading = draftHtmlSubheading.trim() || activeSpec.htmlCard.subheading;
      let nextCta = activeSpec.htmlCard.ctaText;
      let nextItems = activeSpec.htmlCard.items;
      const nextAccent = /^#[0-9a-f]{6}$/i.test(draftHtmlAccent.trim())
        ? draftHtmlAccent.trim()
        : activeSpec.htmlCard.accentColor;

      if (htmlChanged) {
        const h1Match = markup.match(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/i);
        const pMatch = markup.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
        const btnMatch = markup.match(/<(?:button|a)[^>]*>([\s\S]*?)<\/(?:button|a)>/i);
        const liMatches = Array.from(markup.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi));
        if (h1Match) {
          nextHeading = stripTags(h1Match[1]).slice(0, 72) || nextHeading;
          setDraftHtmlHeading(nextHeading);
        }
        if (pMatch) {
          nextSubheading = stripTags(pMatch[1]).slice(0, 150) || nextSubheading;
          setDraftHtmlSubheading(nextSubheading);
        }
        if (btnMatch) {
          nextCta = stripTags(btnMatch[1]).slice(0, 28) || nextCta;
        }
        if (liMatches.length > 0) {
          nextItems = liMatches.slice(0, 4).map((m, idx) => {
            const txt = stripTags(m[1]);
            const colonIdx = txt.indexOf(":");
            if (colonIdx > 0 && colonIdx < 24) {
              return {
                label: txt.slice(0, colonIdx).trim(),
                value: txt.slice(colonIdx + 1).trim().slice(0, 64),
              };
            }
            return { label: `0${idx + 1}`, value: txt.slice(0, 64) };
          });
        }
      }

      const syncedHtml = htmlChanged
        ? markup
        : `<style>
  .ui-card { background: ${activeSpec.htmlCard.surfaceColor}; color: ${activeSpec.htmlCard.textColor}; border-radius: 24px; padding: 40px; }
  .ui-card .eyebrow { color: ${nextAccent}; font-weight: 600; font-size: 14px; }
  .ui-card button { background: ${nextAccent}; color: #ffffff; border-radius: 12px; padding: 12px 24px; }
</style>
<section class="ui-card" data-bg="${activeSpec.htmlCard.backgroundColor}">
  <span class="eyebrow">${activeSpec.htmlCard.eyebrow || "UI Showcase"}</span>
  <h1>${nextHeading}</h1>
  <p>${nextSubheading}</p>
  <ul>
    ${nextItems.map((it) => `<li><strong>${it.label}:</strong> ${it.value}</li>`).join("\n    ")}
  </ul>
  <button>${nextCta || "Get Started"}</button>
</section>`;

      setDraftHtmlCode(syncedHtml);

      nextSpec = {
        ...activeSpec,
        title: nextHeading,
        sourceCodePreview: syncedHtml,
        htmlCard: {
          ...activeSpec.htmlCard,
          htmlCode: syncedHtml,
          heading: nextHeading,
          subheading: nextSubheading,
          ctaText: nextCta,
          items: nextItems,
          accentColor: nextAccent,
        },
      };
    } else {
      nextSpec = {
        ...activeSpec,
        svgCode: draftSvgSource || activeSpec.svgCode,
        canvasEffects: {
          ...activeSpec.canvasEffects,
          particles: draftParticles,
        },
      };
    }

    setActiveSpec(nextSpec);
    void runRender(nextSpec);
  };

  const displaySource =
    activeSpec.renderKind === "code_card"
      ? activeSpec.codeCard?.code || ""
      : activeSpec.renderKind === "diagram_chart"
      ? activeSpec.diagramChart?.mermaidSource ||
        JSON.stringify(activeSpec.diagramChart?.dataPoints || [], null, 2)
      : activeSpec.renderKind === "html_card"
      ? activeSpec.htmlCard?.htmlCode || ""
      : activeSpec.sourceCodePreview || exportedSvg;

  const handleCopyCode = async () => {
    const ok = await copyToClipboard(displaySource);
    if (ok) {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    }
  };

  const getEngineLabel = () => {
    if (activeSpec.renderKind === "code_card") return "Code Screenshot";
    if (activeSpec.renderKind === "diagram_chart") return "Diagram / Chart";
    if (activeSpec.renderKind === "html_card") return "HTML / CSS Card";
    return "SVG + Canvas";
  };

  const { width, height, aspectRatio } = activeSpec;

  return (
    <>
      <div
        className="w-full max-w-xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e] overflow-hidden select-none"
        id={`image-generation-card-${imageGeneration.id}`}
      >
        {/* Image Viewport */}
        <div className="relative w-full bg-[#070b14] flex items-center justify-center overflow-hidden min-h-[240px] max-h-[460px]">
          {status === "ready" && pngUrl ? (
            <button
              type="button"
              onClick={() => setIsLightboxOpen(true)}
              className="relative w-full h-full flex items-center justify-center group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
              aria-label={`Preview ${activeSpec.title}`}
            >
              <img
                src={pngUrl}
                alt={activeSpec.title}
                referrerPolicy="no-referrer"
                className="w-full max-h-[460px] object-contain block"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end justify-end p-3">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                  <Eye className="w-3.5 h-3.5" />
                  <span>Full Preview</span>
                </span>
              </div>
            </button>
          ) : status === "error" ? (
            <div className="w-full py-12 px-6 flex flex-col items-center justify-center gap-3 text-center">
              <ImageIcon className="w-7 h-7 text-slate-400" />
              <p className="text-xs text-slate-300 max-w-sm leading-relaxed">
                {errorMessage || "Unable to render this image."}
              </p>
              <button
                type="button"
                onClick={() => {
                  renderStartedRef.current = true;
                  void runRender(activeSpec);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#C96A3D] hover:bg-[#b55c32] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>Retry Render</span>
              </button>
            </div>
          ) : (
            <div className="w-full py-16 px-6 flex flex-col items-center justify-center gap-2.5 text-center">
              <Loader2 className="w-6 h-6 text-[#C96A3D] animate-spin" />
              <p className="text-xs font-medium text-slate-300">
                Rendering {getEngineLabel()} artwork
              </p>
            </div>
          )}
        </div>

        {/* Metadata & Export Controls */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0">
            <p
              className="text-xs font-semibold text-slate-900 dark:text-white truncate"
              title={activeSpec.title}
            >
              {activeSpec.title}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
              {width}×{height} · {aspectRatio} · {getEngineLabel()}
            </p>
          </div>

          <div className="flex items-center flex-wrap sm:flex-nowrap gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (showDrawer && drawerTab === "source") {
                  setShowDrawer(false);
                } else {
                  setDrawerTab("source");
                  setShowDrawer(true);
                }
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                showDrawer && drawerTab === "source"
                  ? "border-[#C96A3D] bg-[#C96A3D]/10 text-[#C96A3D]"
                  : "border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-700 dark:text-slate-200"
              }`}
              title="Inspect the generated code created from your text"
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>View Code</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (showDrawer && drawerTab === "editor") {
                  setShowDrawer(false);
                } else {
                  setDrawerTab("editor");
                  setShowDrawer(true);
                }
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                showDrawer && drawerTab === "editor"
                  ? "border-[#C96A3D] bg-[#C96A3D]/10 text-[#C96A3D]"
                  : "border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-700 dark:text-slate-200"
              }`}
              title="Customize theme, code, or data and re-render"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Customize</span>
            </button>

            <button
              type="button"
              disabled={!pngUrl}
              onClick={() =>
                downloadGeneratedImageAsset({
                  format: "png",
                  title: activeSpec.title,
                  pngDataUrl: pngUrl,
                  jpegDataUrl: jpegUrl,
                  svgCode: exportedSvg,
                })
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>PNG</span>
            </button>

            <button
              type="button"
              disabled={!jpegUrl && !pngUrl}
              onClick={() =>
                downloadGeneratedImageAsset({
                  format: "jpeg",
                  title: activeSpec.title,
                  pngDataUrl: pngUrl,
                  jpegDataUrl: jpegUrl || pngUrl,
                  svgCode: exportedSvg,
                })
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#C96A3D] disabled:opacity-50 text-slate-700 dark:text-slate-200 hover:text-[#C96A3D] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>JPEG</span>
            </button>

            <button
              type="button"
              onClick={() =>
                downloadGeneratedImageAsset({
                  format: "svg",
                  title: activeSpec.title,
                  pngDataUrl: pngUrl,
                  jpegDataUrl: jpegUrl,
                  svgCode: exportedSvg,
                })
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#C96A3D] text-slate-700 dark:text-slate-200 hover:text-[#C96A3D] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>SVG</span>
            </button>
          </div>
        </div>

        {/* Expandable Inline Studio Editor Drawer */}
        {showDrawer && (
          <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090f1d] p-4 space-y-3 select-text">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setDrawerTab("editor")}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    drawerTab === "editor"
                      ? "bg-white dark:bg-[#11192e] text-slate-900 dark:text-white shadow-sm"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  Live Editor
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab("source")}
                  className={`inline-flex items-center gap-1 px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    drawerTab === "source"
                      ? "bg-white dark:bg-[#11192e] text-slate-900 dark:text-white shadow-sm"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  <Code2 className="w-3 h-3" />
                  <span>Source</span>
                </button>
              </div>

              {drawerTab === "editor" ? (
                <button
                  type="button"
                  onClick={handleApplyAndRerender}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>Apply & Re-render</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleCopyCode()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedCode ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Source</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {drawerTab === "editor" ? (
              <div className="space-y-3 text-xs">
                {activeSpec.renderKind === "code_card" && activeSpec.codeCard && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <label className="space-y-1">
                        <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Backdrop Theme
                        </span>
                        <select
                          value={draftCodeTheme}
                          onChange={(e) => setDraftCodeTheme(e.target.value as CodeCardTheme)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white"
                        >
                          <option value="sunset">Sunset</option>
                          <option value="midnight">Midnight</option>
                          <option value="ocean">Ocean</option>
                          <option value="forest">Forest</option>
                          <option value="mono">Mono</option>
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Filename
                        </span>
                        <input
                          type="text"
                          value={draftFilename}
                          onChange={(e) => setDraftFilename(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg font-mono border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white"
                        />
                      </label>
                      <label className="flex items-end gap-2 pb-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={draftShowLines}
                          onChange={(e) => setDraftShowLines(e.target.checked)}
                          className="rounded border-slate-300 text-[#C96A3D]"
                        />
                        <span className="text-slate-700 dark:text-slate-300 font-medium">
                          Show Line Numbers
                        </span>
                      </label>
                    </div>
                    <textarea
                      rows={6}
                      value={draftCodeText}
                      onChange={(e) => setDraftCodeText(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl font-mono text-[11px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#050811] text-slate-800 dark:text-slate-200"
                    />
                  </>
                )}

                {activeSpec.renderKind === "diagram_chart" && activeSpec.diagramChart && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <label className="space-y-1">
                        <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Diagram Title
                        </span>
                        <input
                          type="text"
                          value={draftDiagramTitle}
                          onChange={(e) => setDraftDiagramTitle(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Diagram / Chart Type
                        </span>
                        <select
                          value={draftDiagramKind}
                          onChange={(e) => setDraftDiagramKind(e.target.value as DiagramChartKind)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white"
                        >
                          <option value="flowchart">Flowchart (Mermaid)</option>
                          <option value="bar">Bar Chart</option>
                          <option value="line">Line Chart</option>
                          <option value="donut">Donut Chart</option>
                        </select>
                      </label>
                    </div>
                    <textarea
                      rows={5}
                      value={draftDiagramSource}
                      onChange={(e) => setDraftDiagramSource(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl font-mono text-[11px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#050811] text-slate-800 dark:text-slate-200"
                    />
                  </>
                )}

                {activeSpec.renderKind === "html_card" && activeSpec.htmlCard && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <label className="space-y-1 sm:col-span-2">
                        <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Card Heading
                        </span>
                        <input
                          type="text"
                          value={draftHtmlHeading}
                          onChange={(e) => setDraftHtmlHeading(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Subheading
                        </span>
                        <input
                          type="text"
                          value={draftHtmlSubheading}
                          onChange={(e) => setDraftHtmlSubheading(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Accent Hex Color
                        </span>
                        <input
                          type="text"
                          value={draftHtmlAccent}
                          onChange={(e) => setDraftHtmlAccent(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg font-mono border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white"
                        />
                      </label>
                    </div>
                    <label className="space-y-1 block">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        HTML / CSS Markup
                      </span>
                      <textarea
                        rows={6}
                        value={draftHtmlCode}
                        onChange={(e) => setDraftHtmlCode(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl font-mono text-[11px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#050811] text-slate-800 dark:text-slate-200"
                      />
                    </label>
                  </div>
                )}

                {(!activeSpec.renderKind || activeSpec.renderKind === "svg_art") && (
                  <>
                    <label className="space-y-1 block">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Canvas Particle Layer
                      </span>
                      <select
                        value={draftParticles}
                        onChange={(e) => setDraftParticles(e.target.value as ImageParticleStyle)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white"
                      >
                        <option value="dust">Warm Dust</option>
                        <option value="stars">Stars</option>
                        <option value="embers">Embers</option>
                        <option value="bokeh">Bokeh</option>
                        <option value="rain">Rain</option>
                        <option value="none">None</option>
                      </select>
                    </label>
                    <textarea
                      rows={5}
                      value={draftSvgSource}
                      onChange={(e) => setDraftSvgSource(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl font-mono text-[11px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#050811] text-slate-800 dark:text-slate-200"
                    />
                  </>
                )}
              </div>
            ) : (
              <div className="rounded-xl bg-[#050811] border border-slate-800 p-3 max-h-64 overflow-auto font-mono text-[11px] leading-relaxed">
                {displaySource.split(/\r?\n/).map((line, idx) => {
                  const tokens = tokenizeCodeLine(line, CODE_THEMES.midnight);
                  return (
                    <div key={idx} className="flex gap-3 whitespace-pre">
                      <span className="w-6 text-right text-slate-600 select-none tabular-nums shrink-0">
                        {idx + 1}
                      </span>
                      <span>
                        {tokens.length === 0 ? " " : tokens.map((tok, tIdx) => (
                          <span key={tIdx} style={{ color: tok.color }}>
                            {tok.text}
                          </span>
                        ))}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Full Preview Lightbox Modal */}
      {isLightboxOpen && pngUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 sm:p-6"
          onClick={() => setIsLightboxOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={activeSpec.title}
        >
          <div
            className="w-full max-w-4xl rounded-2xl border border-slate-700/70 bg-[#0e1628] overflow-hidden shadow-2xl flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-800">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white truncate">
                  {activeSpec.title}
                </p>
                <p className="text-xs text-slate-400 tabular-nums">
                  {width}×{height} · {aspectRatio} · {getEngineLabel()}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    downloadGeneratedImageAsset({
                      format: "png",
                      title: activeSpec.title,
                      pngDataUrl: pngUrl,
                      jpegDataUrl: jpegUrl,
                      svgCode: exportedSvg,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PNG</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadGeneratedImageAsset({
                      format: "jpeg",
                      title: activeSpec.title,
                      pngDataUrl: pngUrl,
                      jpegDataUrl: jpegUrl || pngUrl,
                      svgCode: exportedSvg,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 hover:border-slate-500 text-slate-200 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>JPEG</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadGeneratedImageAsset({
                      format: "svg",
                      title: activeSpec.title,
                      pngDataUrl: pngUrl,
                      jpegDataUrl: jpegUrl,
                      svgCode: exportedSvg,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 hover:border-slate-500 text-slate-200 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>SVG</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsLightboxOpen(false)}
                  className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                  aria-label="Close image preview"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 flex items-center justify-center bg-[#060a14] p-4 overflow-auto">
              <img
                src={pngUrl}
                alt={activeSpec.title}
                referrerPolicy="no-referrer"
                className="max-w-full max-h-[72vh] object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
