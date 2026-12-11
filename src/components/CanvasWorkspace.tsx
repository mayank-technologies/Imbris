/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  Maximize2,
  Minimize2,
  Monitor,
  Moon,
  Play,
  RotateCw,
  Send,
  Smartphone,
  Sparkles,
  Sun,
  Undo2,
  Wand2,
  Wrench,
  X,
} from "lucide-react";
import { CanvasArtifact } from "../types";
import {
  buildSandboxedPreviewHtml,
  getCanvasLanguageLabel,
  sanitizeArtifactFilename,
} from "../utils/canvasArtifacts";
import { copyToClipboard } from "../utils/storage";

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
}: CanvasWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<"preview" | "code">("preview");
  const [viewportMode, setViewportMode] = useState<"desktop" | "mobile">("desktop");
  const [backdropMode, setBackdropMode] = useState<"auto" | "light" | "dark">("auto");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [isFrameLoading, setIsFrameLoading] = useState(true);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState(artifact.code);
  const [aiPrompt, setAiPrompt] = useState("");

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Keep local editor synced when switching artifact versions or resetting
  useEffect(() => {
    setEditDraft(artifact.code);
    setRuntimeError(null);
  }, [artifact.id, artifact.code]);

  // Debounced live preview sync while editing in Code tab
  useEffect(() => {
    if (editDraft === artifact.code) return;
    const timer = setTimeout(() => {
      onUpdateCode(artifact.id, editDraft);
    }, 450);
    return () => clearTimeout(timer);
  }, [editDraft, artifact.id, artifact.code, onUpdateCode]);

  const instanceId = useMemo(
    () => `${artifact.id}::${reloadNonce}::${backdropMode}::${theme}`,
    [artifact.id, reloadNonce, backdropMode, theme]
  );

  const srcDoc = useMemo(() => {
    return buildSandboxedPreviewHtml({
      code: artifact.code,
      language: artifact.language,
      theme,
      backdrop: backdropMode,
      instanceId,
    });
  }, [artifact.code, artifact.language, theme, backdropMode, instanceId]);

  useEffect(() => {
    setIsFrameLoading(true);
    setRuntimeError(null);
  }, [srcDoc]);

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

  const handleDownload = () => {
    const filename = sanitizeArtifactFilename(artifact.title, artifact.language);
    const mimeType =
      artifact.language === "html"
        ? "text/html;charset=utf-8"
        : artifact.language === "svg"
        ? "image/svg+xml;charset=utf-8"
        : "text/plain;charset=utf-8";

    const blob = new Blob([editDraft], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setDownloaded(true);
    setTimeout(() => setDownloaded(false), 1500);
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
      className="flex flex-col h-full w-full min-w-0 bg-white dark:bg-[#0e1628] text-slate-800 dark:text-slate-100 select-none"
      aria-label="Interactive Code and Preview Canvas"
      id="imbris-canvas-workspace"
    >
      {/* Top Workspace Bar */}
      <header className="flex flex-wrap items-center justify-between gap-2 min-h-[48px] px-3 sm:px-4 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0b1120] shrink-0">
        {/* Left: Artifact Title + Unboxed Metadata + Version Picker */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <div className="min-w-0 flex items-center gap-2">
            <h3 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate max-w-[160px] sm:max-w-[220px]">
              {artifact.title}
            </h3>
            <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 font-medium whitespace-nowrap shrink-0 tabular-nums">
              <span aria-hidden="true">·</span>
              <span>{langLabel}</span>
              <span aria-hidden="true">·</span>
              {artifacts.length > 1 ? (
                <select
                  aria-label="Select artifact version"
                  value={artifact.id}
                  onChange={(e) => onSelectArtifact(e.target.value)}
                  className="bg-transparent border border-slate-200 dark:border-slate-700 rounded-md px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-200 focus:outline-none focus:border-[#C96A3D] cursor-pointer"
                >
                  {artifacts.map((item) => (
                    <option
                      key={item.id}
                      value={item.id}
                      className="bg-white dark:bg-[#0e1628] text-slate-900 dark:text-slate-100"
                    >
                      v{item.version} · {item.title.slice(0, 24)}
                    </option>
                  ))}
                </select>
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

        {/* Right: Segmented Preview/Code Switcher + Compact Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Segmented Preview | Code Tabs */}
          <div
            className="inline-flex items-center p-0.5 rounded-lg bg-slate-200/75 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shrink-0"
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
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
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
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Code</span>
            </button>
          </div>

          {activeTab === "preview" && (
            <>
              {/* Desktop vs Mobile Device Frame Toggle */}
              <div className="hidden sm:inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1628] shrink-0">
                <button
                  type="button"
                  onClick={() => setViewportMode("desktop")}
                  className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                    viewportMode === "desktop"
                      ? "bg-slate-100 dark:bg-slate-800 text-[#C96A3D]"
                      : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white"
                  }`}
                  title="Desktop full width"
                  aria-label="Desktop preview width"
                >
                  <Monitor className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewportMode("mobile")}
                  className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                    viewportMode === "mobile"
                      ? "bg-slate-100 dark:bg-slate-800 text-[#C96A3D]"
                      : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white"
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
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1628] text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer shrink-0"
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
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1628] text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer shrink-0"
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
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1628] text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer shrink-0"
            title="Copy code"
            aria-label="Copy code"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-500" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>

          {/* Download File */}
          <button
            type="button"
            onClick={handleDownload}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1628] text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer shrink-0"
            title="Download file"
            aria-label="Download artifact file"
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
            className="hidden lg:inline-flex p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1628] text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer shrink-0"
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
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1628] text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-200 dark:hover:border-rose-900/60 transition-colors cursor-pointer shrink-0"
            title="Close Canvas"
            aria-label="Close Canvas"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Mobile Version Switcher Row when > 1 versions on narrow viewports */}
      {artifacts.length > 1 && (
        <div className="flex sm:hidden items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#0b1120]/60 text-[11px]">
          <span className="text-slate-500 dark:text-slate-400 font-medium tabular-nums">
            {langLabel} · v{artifact.version}
          </span>
          <select
            aria-label="Select artifact version on mobile"
            value={artifact.id}
            onChange={(e) => onSelectArtifact(e.target.value)}
            className="bg-white dark:bg-[#0e1628] border border-slate-200 dark:border-slate-700 rounded-md px-2 py-1 text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-200 max-w-[180px]"
          >
            {artifacts.map((item) => (
              <option key={item.id} value={item.id}>
                v{item.version} · {item.title.slice(0, 22)}
              </option>
            ))}
          </select>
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
          <div
            className={`flex-1 min-h-0 w-full h-full flex justify-center overflow-auto ${
              viewportMode === "mobile"
                ? "p-4 sm:p-6 bg-slate-100/80 dark:bg-[#080d1a]"
                : "bg-white dark:bg-[#0e1628]"
            }`}
          >
            <div
              className={`relative h-full transition-all duration-200 ${
                viewportMode === "mobile"
                  ? "w-full max-w-[390px] rounded-2xl border border-slate-300 dark:border-slate-700 overflow-hidden bg-white dark:bg-[#0e1628] shadow-sm"
                  : "w-full"
              }`}
            >
              {isFrameLoading && (
                <div className="absolute top-3 right-3 z-10 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 pointer-events-none">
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
      </div>

      {/* Bottom Quick "Ask Imbris to Modify", "Polish UI" & "Fix Bug" Footer */}
      <form
        onSubmit={handleSubmitAiEdit}
        className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b1120] shrink-0"
        style={{ paddingBottom: "max(0.625rem, env(safe-area-inset-bottom))" }}
      >
        <input
          type="text"
          value={aiPrompt}
          onChange={(e) => setAiPrompt(e.target.value)}
          disabled={isBusy}
          placeholder="Ask Imbris to modify this Canvas..."
          className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0e1628] text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#C96A3D] disabled:opacity-50 select-text"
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
            className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0e1628] hover:border-[#C96A3D]/60 text-slate-700 dark:text-slate-200 hover:text-[#C96A3D] disabled:opacity-45 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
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
          className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0e1628] hover:border-[#C96A3D]/60 text-slate-700 dark:text-slate-200 hover:text-[#C96A3D] disabled:opacity-45 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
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
