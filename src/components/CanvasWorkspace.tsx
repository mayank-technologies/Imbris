/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  GitCompare,
  History,
  Link2,
  Loader2,
  Maximize2,
  Minimize2,
  Monitor,
  Moon,
  Play,
  RotateCw,
  Send,
  Share2,
  Smartphone,
  Sparkles,
  Sun,
  Tablet,
  Undo2,
  Wand2,
  Wrench,
  X,
  ZoomIn,
  ZoomOut,
  Image as ImageIcon,
} from "lucide-react";
import { CanvasArtifact } from "../types";
import {
  applyResolvedPreviewAssets,
  buildSandboxedPreviewHtml,
  buildStandaloneHtmlBundle,
  extractPreviewAssetPaths,
  getCanvasLanguageLabel,
  sanitizeArtifactFilename,
} from "../utils/canvasArtifacts";
import { copyToClipboard } from "../utils/storage";
import { computeLineDiff } from "../utils/lineDiff";
import { SheetsCanvas } from "./canvases/SheetsCanvas";
import { SlidesCanvas } from "./canvases/SlidesCanvas";
import { DocsCanvas } from "./canvases/DocsCanvas";
import { WhiteboardCanvas } from "./canvases/WhiteboardCanvas";
import { NotebookCanvas } from "./canvases/NotebookCanvas";

// In-memory parent-window cache mapping `/api/preview-assets/scn_*` -> `data:image/...;base64,...`
// so isolated `<iframe sandbox="allow-scripts">` previews render photos behind auth proxies.
const previewAssetDataUrlCache = new Map<string, string>();

async function blobToDataUrl(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = typeof reader.result === "string" ? reader.result : null;
        resolve(res && res.startsWith("data:image/") ? res : null);
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    } catch {
      resolve(null);
    }
  });
}

async function resolvePreviewAssetsMap(
  paths: string[]
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const missing: string[] = [];
  for (const p of paths) {
    const cached = previewAssetDataUrlCache.get(p);
    if (cached) {
      out[p] = cached;
    } else {
      missing.push(p);
    }
  }
  if (missing.length > 0) {
    await Promise.all(
      missing.map(async (assetPath) => {
        try {
          const resp = await fetch(assetPath, { credentials: "same-origin" });
          if (!resp.ok) return;
          const contentType = (resp.headers.get("content-type") || "").toLowerCase();
          if (!contentType.startsWith("image/")) return;
          const blob = await resp.blob();
          const dataUrl = await blobToDataUrl(blob);
          if (dataUrl) {
            previewAssetDataUrlCache.set(assetPath, dataUrl);
            out[assetPath] = dataUrl;
          }
        } catch {
          // Ignore network failures; fallback leaves original URL intact.
        }
      })
    );
  }
  return out;
}

interface CanvasWorkspaceProps {
  artifact: CanvasArtifact;
  artifacts: CanvasArtifact[];
  theme: "light" | "dark";
  isExpanded: boolean;
  isBusy: boolean;
  onSelectArtifact: (artifactId: string) => void;
  onUpdateCode: (artifactId: string, nextCode: string) => void;
  onResetCode: (artifactId: string) => void;
  onToggleExpand: () => void;
  onClose: () => void;
  onRequestAiEdit: (artifact: CanvasArtifact, instruction: string) => void;
  onRequestAiFix: (artifact: CanvasArtifact, errorMessage: string) => void;
  onRestoreVersion?: (artifact: CanvasArtifact) => void;
  onExportToPdf?: (artifact: CanvasArtifact) => void;
}

export function CanvasWorkspace({
  artifact,
  artifacts,
  theme,
  isExpanded,
  isBusy,
  onSelectArtifact,
  onUpdateCode,
  onResetCode,
  onToggleExpand,
  onClose,
  onRequestAiEdit,
  onRequestAiFix,
  onRestoreVersion,
  onExportToPdf,
}: CanvasWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<"preview" | "code" | "diff">("preview");
  const [viewportMode, setViewportMode] = useState<"desktop" | "tablet" | "mobile">("desktop");
  const [backdropMode, setBackdropMode] = useState<"auto" | "light" | "dark">("auto");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [isFrameLoading, setIsFrameLoading] = useState(true);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState(artifact.code);
  const [aiPrompt, setAiPrompt] = useState("");
  const [diagramZoom, setDiagramZoom] = useState(1);
  const [renderedMermaidSvg, setRenderedMermaidSvg] = useState<string>("");
  const [mermaidError, setMermaidError] = useState<string | null>(null);
  const [isMermaidRendering, setIsMermaidRendering] = useState(false);
  const [resolvedAssets, setResolvedAssets] = useState<Record<string, string>>({});

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const onUpdateCodeRef = useRef(onUpdateCode);
  useEffect(() => {
    onUpdateCodeRef.current = onUpdateCode;
  }, [onUpdateCode]);

  // Keep local editor synced when switching artifact versions or resetting
  useEffect(() => {
    setEditDraft(artifact.code);
    setRuntimeError(null);
    setShareUrl(null);
    setShareError(null);
    setShareCopied(false);
  }, [artifact.id, artifact.code]);

  // Debounced live preview sync while editing in Code tab
  useEffect(() => {
    if (editDraft === artifact.code) return;
    const timer = setTimeout(() => {
      onUpdateCodeRef.current(artifact.id, editDraft);
    }, 450);
    return () => clearTimeout(timer);
  }, [editDraft, artifact.id, artifact.code]);

  const instanceId = useMemo(
    () => `${artifact.id}::${reloadNonce}::${backdropMode}::${theme}`,
    [artifact.id, reloadNonce, backdropMode, theme]
  );

  // Fetch any `/api/preview-assets/...` images from the authenticated parent window
  // and inline them as data URLs so the opaque-origin sandboxed iframe can display them.
  useEffect(() => {
    if (artifact.language !== "html") {
      setResolvedAssets((prev) => (Object.keys(prev).length === 0 ? prev : {}));
      return;
    }
    const paths = extractPreviewAssetPaths(artifact.code);
    if (paths.length === 0) {
      setResolvedAssets((prev) => (Object.keys(prev).length === 0 ? prev : {}));
      return;
    }

    // Seed synchronously from any already-cached data URLs.
    const immediate: Record<string, string> = {};
    let hasMissing = false;
    for (const p of paths) {
      const cached = previewAssetDataUrlCache.get(p);
      if (cached) immediate[p] = cached;
      else hasMissing = true;
    }
    setResolvedAssets((prev) => {
      const nextKeys = Object.keys(immediate);
      const prevKeys = Object.keys(prev);
      if (
        nextKeys.length === prevKeys.length &&
        nextKeys.every((k) => prev[k] === immediate[k])
      ) {
        return prev;
      }
      return immediate;
    });

    if (!hasMissing) return;
    let cancelled = false;
    void resolvePreviewAssetsMap(paths).then((nextMap) => {
      if (cancelled) return;
      setResolvedAssets((prev) => {
        const nextKeys = Object.keys(nextMap);
        const prevKeys = Object.keys(prev);
        if (
          nextKeys.length === prevKeys.length &&
          nextKeys.every((k) => prev[k] === nextMap[k])
        ) {
          return prev;
        }
        return nextMap;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [artifact.code, artifact.language]);

  const srcDoc = useMemo(() => {
    return buildSandboxedPreviewHtml({
      code: artifact.code,
      language: artifact.language,
      theme,
      backdrop: backdropMode,
      instanceId,
      resolvedPreviewAssets: resolvedAssets,
    });
  }, [artifact.code, artifact.language, theme, backdropMode, instanceId, resolvedAssets]);

  useEffect(() => {
    setIsFrameLoading(true);
    setRuntimeError(null);
  }, [srcDoc]);

  const isDiagramKind = artifact.language === "mermaid" || artifact.language === "svg";
  const effectiveDiagramDark =
    backdropMode === "auto" ? theme === "dark" : backdropMode === "dark";

  // Reset zoom when switching artifacts
  useEffect(() => {
    setDiagramZoom(1);
  }, [artifact.id]);

  // Bundled zero-CDN Mermaid renderer (works offline + crisp SVG/PNG export)
  useEffect(() => {
    if (artifact.language !== "mermaid" || activeTab !== "preview") return;
    let cancelled = false;
    setIsMermaidRendering(true);
    setMermaidError(null);
    setRuntimeError(null);

    (async () => {
      try {
        const mermaidMod = await import("mermaid");
        const mermaid = mermaidMod.default;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: effectiveDiagramDark ? "dark" : "default",
        });
        const renderId = `imbris-mmd-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        const result = await mermaid.render(renderId, artifact.code.trim());
        if (!cancelled) {
          setRenderedMermaidSvg(result.svg);
          setIsFrameLoading(false);
          setIsMermaidRendering(false);
        }
      } catch (err: any) {
        if (!cancelled) {
          const msg = err?.message || "Invalid Mermaid diagram syntax.";
          setMermaidError(msg);
          setRuntimeError(msg);
          setIsFrameLoading(false);
          setIsMermaidRendering(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [artifact.language, artifact.code, activeTab, effectiveDiagramDark, reloadNonce]);

  // Listen to strictly validated error/ready events from the sandboxed iframe
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) {
        return;
      }
      const data = event.data;
      if (
        !data ||
        typeof data !== "object" ||
        data.source !== "imbris-canvas-preview" ||
        data.instanceId !== instanceId
      ) {
        return;
      }
      if (data.type === "ready") {
        setIsFrameLoading(false);
      } else if (data.type === "error" && typeof data.message === "string") {
        setIsFrameLoading(false);
        const lineSuffix =
          typeof data.line === "number" && data.line > 0 ? ` (line ${data.line})` : "";
        setRuntimeError(`${data.message}${lineSuffix}`);
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [instanceId]);

  const isDirty = editDraft !== artifact.originalCode;
  const currentIdx = useMemo(
    () => artifacts.findIndex((a) => a.id === artifact.id),
    [artifacts, artifact.id]
  );
  const previousArtifact = currentIdx > 0 ? artifacts[currentIdx - 1] : null;
  const isViewingOlderVersion =
    artifacts.length > 1 && currentIdx >= 0 && currentIdx < artifacts.length - 1;
  const diffResult = useMemo(() => {
    if (activeTab !== "diff") return null;
    const baseCode = previousArtifact
      ? previousArtifact.code
      : artifact.originalCode;
    return computeLineDiff(baseCode, editDraft);
  }, [activeTab, previousArtifact, artifact.originalCode, editDraft]);
  const lineCount = useMemo(() => Math.max(1, editDraft.split("\n").length), [editDraft]);
  const lineNumbers = useMemo(
    () => Array.from({ length: lineCount }, (_, idx) => idx + 1),
    [lineCount]
  );

  const handleCopyCode = () => {
    copyToClipboard(editDraft);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const getStandaloneHtml = (): string =>
    buildStandaloneHtmlBundle({
      code: editDraft,
      language: artifact.language,
      theme,
      title: artifact.title,
      renderedMermaidSvg: artifact.language === "mermaid" ? renderedMermaidSvg : undefined,
    });

  const handleDownload = async () => {
    const baseName = sanitizeArtifactFilename(artifact.title, artifact.language).replace(
      /\.[^.]+$/,
      ""
    );
    const filename = `${baseName || "imbris-app"}.html`;
    let standaloneHtml = getStandaloneHtml();
    const assetPaths = extractPreviewAssetPaths(standaloneHtml);
    if (assetPaths.length > 0) {
      const assetsMap = await resolvePreviewAssetsMap(assetPaths);
      standaloneHtml = applyResolvedPreviewAssets(standaloneHtml, assetsMap);
    }

    const blob = new Blob([standaloneHtml], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setDownloaded(true);
    setTimeout(() => setDownloaded(false), 1600);
  };

  const handleSharePreview = async () => {
    if (isSharing) return;
    setIsSharing(true);
    setShareError(null);
    setShareCopied(false);

    try {
      const standaloneHtml = getStandaloneHtml();
      const resp = await fetch("/api/preview/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: artifact.title || "Imbris App",
          html: standaloneHtml,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.success || !data?.url) {
        setShareError(data?.error || "Could not create a shareable preview link.");
        return;
      }
      const absoluteUrl = `${window.location.origin}${data.url}`;
      setShareUrl(absoluteUrl);
      copyToClipboard(absoluteUrl);
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2000);
    } catch {
      setShareError("Network error while creating share link.");
    } finally {
      setIsSharing(false);
    }
  };

  const getExportableSvgMarkup = (): string | null => {
    if (artifact.language === "mermaid" && renderedMermaidSvg) {
      return renderedMermaidSvg;
    }
    if (artifact.language === "svg") {
      return editDraft
        .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "")
        .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
        .replace(/javascript:/gi, "");
    }
    return null;
  };

  const handleExportSvg = () => {
    const svg = getExportableSvgMarkup();
    if (!svg) return;
    const base = sanitizeArtifactFilename(artifact.title, artifact.language).replace(/\.[^.]+$/, "");
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${base}.svg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExportPng = () => {
    const svg = getExportableSvgMarkup();
    if (!svg) return;
    const base = sanitizeArtifactFilename(artifact.title, artifact.language).replace(/\.[^.]+$/, "");
    const parser = new DOMParser();
    const doc = parser.parseFromString(svg, "image/svg+xml");
    const svgEl = doc.documentElement;
    const vb = svgEl.getAttribute("viewBox")?.split(/\s+/).map(Number);
    const w = Math.max(400, Number(svgEl.getAttribute("width")) || (vb && vb[2]) || 960);
    const h = Math.max(240, Number(svgEl.getAttribute("height")) || (vb && vb[3]) || 600);
    svgEl.setAttribute("width", String(w));
    svgEl.setAttribute("height", String(h));
    const serialized = new XMLSerializer().serializeToString(svgEl);
    const svgBlob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement("canvas");
      canvas.width = w * scale;
      canvas.height = h * scale;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = effectiveDiagramDark ? "#1A1918" : "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, w, h);
        canvas.toBlob((pngBlob) => {
          if (!pngBlob) return;
          const pngUrl = URL.createObjectURL(pngBlob);
          const a = document.createElement("a");
          a.href = pngUrl;
          a.download = `${base}.png`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(pngUrl);
        }, "image/png");
      }
      URL.revokeObjectURL(url);
    };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  };

  const handleCycleBackdrop = () => {
    setBackdropMode((prev) =>
      prev === "auto" ? "light" : prev === "light" ? "dark" : "auto"
    );
  };

  const handleRunNow = () => {
    if (editDraft !== artifact.code) {
      onUpdateCode(artifact.id, editDraft);
    } else {
      setReloadNonce((n) => n + 1);
    }
    setActiveTab("preview");
  };

  const handleSubmitAiEdit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = aiPrompt.trim();
    if (!trimmed || isBusy) return;
    if (editDraft !== artifact.code) {
      onUpdateCode(artifact.id, editDraft);
    }
    onRequestAiEdit({ ...artifact, code: editDraft }, trimmed);
    setAiPrompt("");
  };

  const handleEditorScroll = () => {
    if (gutterRef.current && textareaRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Tab") {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const updated = editDraft.slice(0, start) + "  " + editDraft.slice(end);
      setEditDraft(updated);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = start + 2;
          textareaRef.current.selectionEnd = start + 2;
        }
      });
    } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      handleRunNow();
    }
  };

  const langLabel = getCanvasLanguageLabel(artifact.language);

  return (
    <section
      className="flex flex-col h-full w-full min-w-0 bg-white dark:bg-[#1A1918] text-slate-800 dark:text-slate-100 select-none"
      aria-label="Interactive Code and Preview Canvas"
      id="imbris-canvas-workspace"
    >
      {/* Top Workspace Bar */}
      <header className="flex flex-wrap items-center justify-between gap-2 min-h-[48px] px-3 sm:px-4 py-1.5 border-b border-slate-200 dark:border-[#3A3835] bg-slate-50/80 dark:bg-[#1A1918] shrink-0">
        {/* Left: Artifact Title + Unboxed Metadata + Version Picker */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <div className="min-w-0 flex items-center gap-2">
            <h3 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate max-w-[160px] sm:max-w-[220px]">
              {artifact.title}
            </h3>
            <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-[#A8A49B] font-medium whitespace-nowrap shrink-0 tabular-nums">
              <span aria-hidden="true">·</span>
              <span>{langLabel}</span>
              <span aria-hidden="true">·</span>
              {artifacts.length > 1 ? (
                <div className="inline-flex items-center gap-0.5 border border-slate-200 dark:border-[#4A4742] rounded-md px-0.5 py-0.5 bg-white dark:bg-[#1A1918]">
                  <button
                    type="button"
                    disabled={currentIdx <= 0}
                    onClick={() => {
                      if (currentIdx > 0) onSelectArtifact(artifacts[currentIdx - 1].id);
                    }}
                    aria-label="Previous version"
                    title="Previous version"
                    className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-[#302F2C] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <ChevronLeft className="w-3 h-3" />
                  </button>
                  <select
                    aria-label="Select artifact version"
                    value={artifact.id}
                    onChange={(e) => onSelectArtifact(e.target.value)}
                    className="bg-transparent px-1 py-0 text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
                  >
                    {artifacts.map((item, idx) => (
                      <option
                        key={item.id}
                        value={item.id}
                        className="bg-white dark:bg-[#1A1918] text-slate-900 dark:text-slate-100"
                      >
                        v{item.version} / {artifacts.length} · {idx === artifacts.length - 1 ? "Latest" : item.title.slice(0, 18)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={currentIdx >= artifacts.length - 1}
                    onClick={() => {
                      if (currentIdx < artifacts.length - 1) {
                        onSelectArtifact(artifacts[currentIdx + 1].id);
                      }
                    }}
                    aria-label="Next version"
                    title="Next version"
                    className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-[#302F2C] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <ChevronRight className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <span className="font-mono">v{artifact.version}</span>
              )}
              {isDirty && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                    Edited
                  </span>
                </>
              )}
            </span>
          </div>
        </div>

        {/* Right: Segmented Preview/Code/Diff Switcher + Compact Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Segmented Preview | Code | Diff Tabs */}
          <div
            className="inline-flex items-center p-0.5 rounded-lg bg-slate-200/75 dark:bg-slate-800/90 border border-slate-200/80 dark:border-[#4A4742]/80 shrink-0"
            role="tablist"
            aria-label="Canvas View Mode"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "preview"}
              onClick={() => setActiveTab("preview")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === "preview"
                  ? "bg-white dark:bg-[#16213b] text-slate-900 dark:text-white shadow-2xs"
                  : "text-slate-600 dark:text-[#A8A49B] hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Preview</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "code"}
              onClick={() => setActiveTab("code")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === "code"
                  ? "bg-white dark:bg-[#16213b] text-slate-900 dark:text-white shadow-2xs"
                  : "text-slate-600 dark:text-[#A8A49B] hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Code</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "diff"}
              onClick={() => setActiveTab("diff")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === "diff"
                  ? "bg-white dark:bg-[#16213b] text-slate-900 dark:text-white shadow-2xs"
                  : "text-slate-600 dark:text-[#A8A49B] hover:text-slate-900 dark:hover:text-white"
              }`}
              title="Compare changes against previous version"
            >
              <GitCompare className="w-3.5 h-3.5" />
              <span>Diff</span>
            </button>
          </div>

          {activeTab === "preview" && (
            <>
              {/* Desktop vs Tablet vs Mobile Device Frame Toggle */}
              <div className="hidden sm:inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#1A1918] shrink-0">
                <button
                  type="button"
                  onClick={() => setViewportMode("desktop")}
                  className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                    viewportMode === "desktop"
                      ? "bg-slate-100 dark:bg-slate-800 text-[#C96A3D]"
                      : "text-slate-500 dark:text-[#A8A49B] hover:text-slate-800 dark:hover:text-white"
                  }`}
                  title="Desktop full width"
                  aria-label="Desktop preview width"
                >
                  <Monitor className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewportMode("tablet")}
                  className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                    viewportMode === "tablet"
                      ? "bg-slate-100 dark:bg-slate-800 text-[#C96A3D]"
                      : "text-slate-500 dark:text-[#A8A49B] hover:text-slate-800 dark:hover:text-white"
                  }`}
                  title="Tablet viewport (768px)"
                  aria-label="Tablet preview width"
                >
                  <Tablet className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewportMode("mobile")}
                  className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                    viewportMode === "mobile"
                      ? "bg-slate-100 dark:bg-slate-800 text-[#C96A3D]"
                      : "text-slate-500 dark:text-[#A8A49B] hover:text-slate-800 dark:hover:text-white"
                  }`}
                  title="Mobile viewport (390px)"
                  aria-label="Mobile preview width"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Preview Backdrop Mode */}
              <button
                type="button"
                onClick={handleCycleBackdrop}
                className="p-2 rounded-lg border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#1A1918] text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer shrink-0"
                title={`Preview background: ${backdropMode}`}
                aria-label={`Cycle preview background (currently ${backdropMode})`}
              >
                {backdropMode === "dark" ? (
                  <Moon className="w-3.5 h-3.5" />
                ) : backdropMode === "light" ? (
                  <Sun className="w-3.5 h-3.5" />
                ) : theme === "dark" ? (
                  <Moon className="w-3.5 h-3.5 opacity-70" />
                ) : (
                  <Sun className="w-3.5 h-3.5 opacity-70" />
                )}
              </button>

              {/* Reload Sandbox */}
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="p-2 rounded-lg border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#1A1918] text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer shrink-0"
                title="Reload preview"
                aria-label="Reload preview"
              >
                <RotateCw className={`w-3.5 h-3.5 ${isFrameLoading ? "animate-spin" : ""}`} />
              </button>
            </>
          )}

          {/* Copy Code */}
          <button
            type="button"
            onClick={handleCopyCode}
            className="p-2 rounded-lg border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#1A1918] text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer shrink-0"
            title="Copy code"
            aria-label="Copy code"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-500" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>

          {/* Export Markdown Document Artifact to PDF Studio */}
          {artifact.language === "markdown" && onExportToPdf && (
            <button
              type="button"
              id="canvas-export-pdf-btn"
              onClick={() => onExportToPdf(artifact)}
              className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#1A1918] text-slate-700 dark:text-slate-200 hover:text-[#C96A3D] hover:border-[#C96A3D]/50 text-[11.5px] font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              title="Open in PDF Studio to style, download .pdf, or share"
              aria-label="Export artifact to PDF Studio"
            >
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">PDF</span>
            </button>
          )}

          {/* Share Live Preview Link */}
          <button
            type="button"
            id="canvas-share-preview-btn"
            onClick={handleSharePreview}
            disabled={isSharing}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] text-white text-[11.5px] font-semibold transition-colors cursor-pointer shrink-0 disabled:opacity-60 whitespace-nowrap"
            title="Create a shareable live preview link"
            aria-label="Share live preview link"
          >
            {isSharing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : shareCopied && shareUrl ? (
              <Check className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Share2 className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="hidden sm:inline">
              {isSharing ? "Sharing..." : shareCopied && shareUrl ? "Copied" : "Share"}
            </span>
          </button>

          {/* Download Standalone HTML App */}
          <button
            type="button"
            id="canvas-download-html-btn"
            onClick={handleDownload}
            className="p-2 rounded-lg border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#1A1918] text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer shrink-0"
            title="Download standalone .html app"
            aria-label="Download standalone HTML app"
          >
            {downloaded ? (
              <Check className="w-3.5 h-3.5 text-emerald-500" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
          </button>

          {/* Desktop Expand / Restore Split View */}
          <button
            type="button"
            onClick={onToggleExpand}
            className="hidden lg:inline-flex p-2 rounded-lg border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#1A1918] text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer shrink-0"
            title={isExpanded ? "Exit full width" : "Expand Canvas"}
            aria-label={isExpanded ? "Exit full width" : "Expand Canvas"}
          >
            {isExpanded ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>

          {/* Close Canvas */}
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#1A1918] text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-200 dark:hover:border-rose-900/60 transition-colors cursor-pointer shrink-0"
            title="Close Canvas"
            aria-label="Close Canvas"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Inline Share Link Bar */}
      {(shareUrl || shareError) && (
        <div
          className={`flex items-center justify-between gap-2 px-3 sm:px-4 py-2 border-b text-xs shrink-0 ${
            shareError
              ? "bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/50 text-rose-700 dark:text-rose-300"
              : "bg-[#C96A3D]/8 dark:bg-[#C96A3D]/12 border-[#C96A3D]/25 text-slate-700 dark:text-slate-200"
          }`}
        >
          {shareError ? (
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{shareError}</span>
            </div>
          ) : (
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <Link2 className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />
              <span className="font-mono text-[11px] truncate flex-1">{shareUrl}</span>
              <button
                type="button"
                onClick={() => {
                  if (!shareUrl) return;
                  copyToClipboard(shareUrl);
                  setShareCopied(true);
                  setTimeout(() => setShareCopied(false), 1800);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#1A1918] text-[11px] font-medium hover:border-[#C96A3D] cursor-pointer shrink-0 whitespace-nowrap"
              >
                {shareCopied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                <span>{shareCopied ? "Copied" : "Copy"}</span>
              </button>
              <a
                href={shareUrl || "#"}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#C96A3D] hover:bg-[#b55c32] text-white text-[11px] font-semibold shrink-0 whitespace-nowrap"
              >
                <ExternalLink className="w-3 h-3" />
                <span>Open</span>
              </a>
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              setShareUrl(null);
              setShareError(null);
            }}
            aria-label="Dismiss share bar"
            className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 text-slate-500 dark:text-[#A8A49B] cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Mobile Version Switcher Row when > 1 versions on narrow viewports */}
      {artifacts.length > 1 && (
        <div className="flex sm:hidden items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-200 dark:border-[#3A3835] bg-slate-50/50 dark:bg-[#1A1918]/60 text-[11px]">
          <span className="text-slate-500 dark:text-[#A8A49B] font-medium tabular-nums">
            {langLabel} · v{artifact.version}/{artifacts.length}
          </span>
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              disabled={currentIdx <= 0}
              onClick={() => currentIdx > 0 && onSelectArtifact(artifacts[currentIdx - 1].id)}
              aria-label="Previous version"
              className="p-1 rounded-md border border-slate-200 dark:border-[#4A4742] disabled:opacity-35"
            >
              <ChevronLeft className="w-3 h-3" />
            </button>
            <button
              type="button"
              disabled={currentIdx >= artifacts.length - 1}
              onClick={() =>
                currentIdx < artifacts.length - 1 && onSelectArtifact(artifacts[currentIdx + 1].id)
              }
              aria-label="Next version"
              className="p-1 rounded-md border border-slate-200 dark:border-[#4A4742] disabled:opacity-35"
            >
              <ChevronRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}

      {/* Restore Older Version Banner */}
      {isViewingOlderVersion && (
        <div className="flex items-center justify-between gap-3 px-3 sm:px-4 py-2 border-b border-amber-200 dark:border-amber-900/50 bg-amber-50/90 dark:bg-amber-950/30 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0 text-amber-800 dark:text-amber-200">
            <History className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate font-medium">
              Viewing older version v{artifact.version} of {artifacts.length}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onSelectArtifact(artifacts[artifacts.length - 1].id)}
              className="text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:underline cursor-pointer whitespace-nowrap"
            >
              Go to latest
            </button>
            {onRestoreVersion && (
              <button
                type="button"
                onClick={() => onRestoreVersion({ ...artifact, code: editDraft })}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
              >
                <Undo2 className="w-3 h-3" />
                <span>Restore v{artifact.version}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Runtime / Compile Error Banner */}
      {runtimeError && (
        <div
          className="flex items-center justify-between gap-3 px-3 sm:px-4 py-2 border-b border-rose-200 dark:border-rose-900/60 bg-rose-50/90 dark:bg-rose-950/35 text-xs shrink-0"
          role="alert"
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <p className="text-rose-800 dark:text-rose-200 font-medium break-words line-clamp-2 select-text">
              {runtimeError}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onRequestAiFix({ ...artifact, code: editDraft }, runtimeError)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-3 h-3" />
              <span>Fix with Imbris</span>
            </button>
            <button
              type="button"
              onClick={() => setRuntimeError(null)}
              className="p-1 text-rose-500 hover:text-rose-700 dark:hover:text-rose-200 cursor-pointer"
              aria-label="Dismiss error banner"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Stage: Sandboxed Live Preview OR Editable Code */}
      <div className="flex-1 min-h-0 relative overflow-hidden flex flex-col">
        {activeTab === "preview" ? (
          artifact.language === "sheet" ? (
            <SheetsCanvas
              title={artifact.title}
              rawJson={artifact.code}
              onChangeJson={(next) => {
                setEditDraft(next);
                onUpdateCode(artifact.id, next);
              }}
            />
          ) : artifact.language === "slides" ? (
            <SlidesCanvas
              title={artifact.title}
              rawJson={artifact.code}
              onChangeJson={(next) => {
                setEditDraft(next);
                onUpdateCode(artifact.id, next);
              }}
            />
          ) : artifact.language === "doc" ? (
            <DocsCanvas
              title={artifact.title}
              rawJson={artifact.code}
              onChangeJson={(next) => {
                setEditDraft(next);
                onUpdateCode(artifact.id, next);
              }}
              onExportPdf={
                onExportToPdf
                  ? (docTitle, md) =>
                      onExportToPdf({
                        ...artifact,
                        title: docTitle || artifact.title,
                        language: "markdown",
                        code: md,
                      })
                  : undefined
              }
            />
          ) : artifact.language === "whiteboard" ? (
            <WhiteboardCanvas
              title={artifact.title}
              rawJson={artifact.code}
              theme={theme}
              onChangeJson={(next) => {
                setEditDraft(next);
                onUpdateCode(artifact.id, next);
              }}
            />
          ) : artifact.language === "notebook" ? (
            <NotebookCanvas
              title={artifact.title}
              rawJson={artifact.code}
              onChangeJson={(next) => {
                setEditDraft(next);
                onUpdateCode(artifact.id, next);
              }}
            />
          ) : artifact.language === "mermaid" ? (
            <div
              className={`relative flex-1 min-h-0 w-full h-full flex flex-col overflow-hidden ${
                effectiveDiagramDark ? "bg-[#1A1918]" : "bg-white"
              }`}
            >
              {/* Diagram Zoom & Export Toolbar */}
              <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-200 dark:border-[#3A3835] bg-slate-50/75 dark:bg-[#1A1918] text-[11px] shrink-0">
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setDiagramZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
                    title="Zoom out"
                    className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-[#302F2C] cursor-pointer"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiagramZoom(1)}
                    title="Reset zoom"
                    className="px-1.5 py-0.5 rounded font-mono tabular-nums hover:bg-slate-200/70 dark:hover:bg-[#302F2C] cursor-pointer"
                  >
                    {Math.round(diagramZoom * 100)}%
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiagramZoom((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
                    title="Zoom in"
                    className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-[#302F2C] cursor-pointer"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!renderedMermaidSvg}
                    onClick={handleExportSvg}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-[#4A4742] hover:border-[#C96A3D] text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>SVG</span>
                  </button>
                  <button
                    type="button"
                    disabled={!renderedMermaidSvg}
                    onClick={handleExportPng}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-[#4A4742] hover:border-[#C96A3D] text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
                  >
                    <ImageIcon className="w-3 h-3" />
                    <span>PNG</span>
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-auto flex items-center justify-center p-6">
                {isMermaidRendering ? (
                  <div className="inline-flex items-center gap-2 text-xs text-slate-500">
                    <RotateCw className="w-3.5 h-3.5 animate-spin text-[#C96A3D]" />
                    <span>Rendering diagram...</span>
                  </div>
                ) : mermaidError ? (
                  <div className="max-w-md text-center text-xs text-rose-500 leading-relaxed">
                    {mermaidError}
                  </div>
                ) : (
                  <div
                    className="origin-center transition-transform duration-150"
                    style={{ transform: `scale(${diagramZoom})` }}
                    dangerouslySetInnerHTML={{ __html: renderedMermaidSvg }}
                  />
                )}
              </div>
            </div>
          ) : (
            <div
              className={`flex-1 min-h-0 w-full h-full flex flex-col overflow-hidden ${
                viewportMode === "mobile" || viewportMode === "tablet"
                  ? "bg-slate-100/80 dark:bg-[#080d1a]"
                  : "bg-white dark:bg-[#1A1918]"
              }`}
            >
              {isDiagramKind && (
                <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-200 dark:border-[#3A3835] bg-slate-50/75 dark:bg-[#1A1918] text-[11px] shrink-0">
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setDiagramZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
                      title="Zoom out"
                      className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-[#302F2C] cursor-pointer"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDiagramZoom(1)}
                      title="Reset zoom"
                      className="px-1.5 py-0.5 rounded font-mono tabular-nums hover:bg-slate-200/70 dark:hover:bg-[#302F2C] cursor-pointer"
                    >
                      {Math.round(diagramZoom * 100)}%
                    </button>
                    <button
                      type="button"
                      onClick={() => setDiagramZoom((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
                      title="Zoom in"
                      className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-[#302F2C] cursor-pointer"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleExportSvg}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-[#4A4742] hover:border-[#C96A3D] text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>SVG</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportPng}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-[#4A4742] hover:border-[#C96A3D] text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      <ImageIcon className="w-3 h-3" />
                      <span>PNG</span>
                    </button>
                  </div>
                </div>
              )}

              <div
                className={`flex-1 min-h-0 w-full flex justify-center overflow-auto ${
                  viewportMode === "mobile" || viewportMode === "tablet" ? "p-4 sm:p-6" : ""
                }`}
              >
                <div
                  className={`relative h-full transition-all duration-200 ${
                    viewportMode === "mobile"
                      ? "w-full max-w-[390px] rounded-2xl border border-slate-300 dark:border-[#4A4742] overflow-hidden bg-white dark:bg-[#1A1918] shadow-sm"
                      : viewportMode === "tablet"
                      ? "w-full max-w-[768px] rounded-2xl border border-slate-300 dark:border-[#4A4742] overflow-hidden bg-white dark:bg-[#1A1918] shadow-sm"
                      : "w-full"
                  }`}
                  style={
                    artifact.language === "svg" && diagramZoom !== 1
                      ? { transform: `scale(${diagramZoom})`, transformOrigin: "top center" }
                      : undefined
                  }
                >
                  {isFrameLoading && (
                    <div className="absolute top-3 right-3 z-10 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/90 dark:bg-[#262624]/90 border border-slate-200 dark:border-[#4A4742] text-[11px] font-medium text-slate-600 dark:text-slate-300 pointer-events-none">
                      <RotateCw className="w-3 h-3 animate-spin text-[#C96A3D]" />
                      <span>Rendering</span>
                    </div>
                  )}

                  <iframe
                    ref={iframeRef}
                    key={instanceId}
                    title={`Preview: ${artifact.title}`}
                    sandbox="allow-scripts"
                    srcDoc={srcDoc}
                    onLoad={() => setIsFrameLoading(false)}
                    className="w-full h-full border-0 block bg-transparent"
                  />
                </div>
              </div>
            </div>
          )
        ) : (
          <div className="flex-1 min-h-0 flex flex-col bg-slate-950 text-slate-100">
            {/* Compact Editor Sub-toolbar */}
            <div className="flex items-center justify-between gap-2 px-3 sm:px-4 py-2 border-b border-slate-800 bg-slate-900/80 text-[11px] text-slate-400 shrink-0">
              <div className="flex items-center gap-2 font-mono tabular-nums">
                <span>{lineCount} lines</span>
                <span aria-hidden="true">·</span>
                <span>{editDraft.length} chars</span>
                {isDirty && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-400">Modified</span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {isDirty && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditDraft(artifact.originalCode);
                      onResetCode(artifact.id);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-700 hover:border-slate-500 text-slate-300 hover:text-white text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    <Undo2 className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleRunNow}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#C96A3D] hover:bg-[#b55b31] text-white text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <Play className="w-3 h-3" />
                  <span>Run Preview</span>
                </button>
              </div>
            </div>

            {/* Line Number Gutter + Editable Monospace Textarea */}
            <div className="flex-1 min-h-0 flex overflow-hidden font-mono text-xs leading-6">
              <div
                ref={gutterRef}
                aria-hidden="true"
                className="w-12 py-3 pr-2.5 pl-2 text-right text-slate-500 bg-slate-950 border-r border-slate-800/80 overflow-hidden select-none tabular-nums shrink-0"
              >
                {lineNumbers.map((num) => (
                  <div key={num} className="leading-6">
                    {num}
                  </div>
                ))}
              </div>
              <textarea
                ref={textareaRef}
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                onScroll={handleEditorScroll}
                onKeyDown={handleEditorKeyDown}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                aria-label="Artifact source code editor"
                className="flex-1 min-w-0 h-full p-3 bg-slate-950 text-slate-100 font-mono text-xs leading-6 resize-none outline-none overflow-auto select-text whitespace-pre"
              />
            </div>
          </div>
        )}

        {activeTab === "diff" && diffResult && (
          <div className="flex-1 min-h-0 flex flex-col bg-[#f8fafc] dark:bg-[#11151e] text-slate-800 dark:text-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2 border-b border-slate-200 dark:border-[#3A3835] bg-slate-100/80 dark:bg-[#0d111a] text-[11px] shrink-0">
              <div className="flex items-center gap-2 font-medium">
                <GitCompare className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />
                <span>
                  {previousArtifact
                    ? `Comparing v${previousArtifact.version} → v${artifact.version}`
                    : `Comparing original → current edits (v${artifact.version})`}
                </span>
              </div>
              <div className="flex items-center gap-2.5 font-mono tabular-nums">
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                  +{diffResult.addedCount}
                </span>
                <span className="text-rose-600 dark:text-rose-400 font-semibold">
                  -{diffResult.removedCount}
                </span>
              </div>
            </div>
            <div className="flex-1 min-h-0 overflow-auto font-mono text-[12px] leading-6 select-text">
              {diffResult.addedCount === 0 && diffResult.removedCount === 0 ? (
                <div className="h-full flex flex-col items-center justify-center p-8 text-center text-slate-500 dark:text-[#A8A49B]">
                  <GitCompare className="w-6 h-6 mb-2 opacity-50" />
                  <p className="text-xs font-medium">No differences detected.</p>
                  <p className="text-[11px] mt-1 opacity-80">
                    {previousArtifact
                      ? `v${artifact.version} matches v${previousArtifact.version} identically.`
                      : "Edit code in the Code tab or ask Imbris to modify it to see a diff."}
                  </p>
                </div>
              ) : (
                <div className="min-w-max py-2">
                  {diffResult.lines.map((line, i) => (
                    <div
                      key={i}
                      className={`flex items-stretch whitespace-pre ${
                        line.kind === "add"
                          ? "bg-emerald-500/12 text-emerald-900 dark:text-emerald-200"
                          : line.kind === "remove"
                          ? "bg-rose-500/12 text-rose-900 dark:text-rose-200"
                          : "text-slate-700 dark:text-slate-300"
                      }`}
                    >
                      <span className="w-10 px-2 text-right text-[10.5px] text-slate-400 dark:text-slate-500 select-none tabular-nums shrink-0 border-r border-slate-200/60 dark:border-[#3A3835]/60">
                        {line.oldLineNo ?? ""}
                      </span>
                      <span className="w-10 px-2 text-right text-[10.5px] text-slate-400 dark:text-slate-500 select-none tabular-nums shrink-0 border-r border-slate-200/60 dark:border-[#3A3835]/60">
                        {line.newLineNo ?? ""}
                      </span>
                      <span className="w-5 text-center select-none shrink-0 font-bold opacity-75">
                        {line.kind === "add" ? "+" : line.kind === "remove" ? "-" : " "}
                      </span>
                      <span className="pr-4 flex-1">{line.text || " "}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Quick "Ask Imbris to Modify", "Polish UI" & "Fix Bug" Footer */}
      <form
        onSubmit={handleSubmitAiEdit}
        className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2.5 border-t border-slate-200 dark:border-[#3A3835] bg-slate-50/70 dark:bg-[#1A1918] shrink-0"
        style={{ paddingBottom: "max(0.625rem, env(safe-area-inset-bottom))" }}
      >
        <input
          type="text"
          value={aiPrompt}
          onChange={(e) => setAiPrompt(e.target.value)}
          disabled={isBusy}
          placeholder="Ask Imbris to modify this Canvas..."
          className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#1A1918] text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#C96A3D] disabled:opacity-50 select-text"
        />
        {(artifact.language === "html" ||
          artifact.language === "react" ||
          artifact.language === "css") && (
          <button
            type="button"
            disabled={isBusy}
            onClick={() =>
              onRequestAiEdit(
                { ...artifact, code: editDraft },
                "Transform this into a complete, modern, production-grade website with a cohesive theme (CSS custom properties, modern typography, gradients, and crisp SVG/visual accents), responsive layout, smooth animations and scroll-reveal transitions, and working interactive JavaScript (mobile menu, tabs/filters, and form feedback) using 100% self-contained inline CSS and JS."
              )
            }
            className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#1A1918] hover:border-[#C96A3D]/60 text-slate-700 dark:text-slate-200 hover:text-[#C96A3D] disabled:opacity-45 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            title="Upgrade into a full themed, animated, interactive website"
            aria-label="Polish UI with theme and animations"
          >
            <Wand2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Polish UI</span>
          </button>
        )}
        <button
          type="button"
          disabled={isBusy}
          onClick={() =>
            onRequestAiFix(
              { ...artifact, code: editDraft },
              runtimeError ||
                "The preview shows an error or broken interaction (such as displaying Error on valid input or unresponsive buttons). Diagnose the root cause and fix the code cleanly."
            )
          }
          className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#1A1918] hover:border-[#C96A3D]/60 text-slate-700 dark:text-slate-200 hover:text-[#C96A3D] disabled:opacity-45 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          title="Diagnose and fix logic or display errors in this Canvas"
          aria-label="Fix Bug in Canvas"
        >
          <Wrench className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Fix Bug</span>
        </button>
        <button
          type="submit"
          disabled={!aiPrompt.trim() || isBusy}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#C96A3D] hover:bg-[#b55b31] disabled:opacity-45 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          <Send className="w-3.5 h-3.5" />
          <span>Update</span>
        </button>
      </form>
    </section>
  );
}
