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
  FileCode2,
  Film,
  RotateCw,
  SlidersHorizontal,
} from "lucide-react";
import type {
  CodeWalkthroughSpec,
  LibraryImageItem,
  MessageVideoGeneration,
  TemplateVideoLayout,
  TemplateVideoSpec,
  VideoAtmosphereFx,
} from "../types";
import {
  downloadBlenderScript,
  downloadVideoBlob,
  renderThreeSceneTo8sVideo,
} from "../utils/threeVideoRenderer";
import { renderStoryboardOrImageTo8sVideo } from "../utils/storyboardVideoRenderer";
import { renderProgrammaticVideoTo8sMp4 } from "../utils/programmaticVideoRenderer";
import { CODE_THEMES, tokenizeCodeLine } from "../utils/codeSyntaxHighlighter";
import { copyToClipboard } from "../utils/storage";
import { CinematicVideoCard } from "./CinematicVideoCard";

// Keep rendered blob URLs alive in-memory across React remounts during the active session
const renderedVideoCache = new Map<
  string,
  { videoUrl: string; mimeType: string }
>();

export function getCachedRenderedVideo(
  videoId: string
): { videoUrl: string; mimeType: string } | undefined {
  return renderedVideoCache.get(videoId);
}

export function setCachedRenderedVideo(
  videoId: string,
  entry: { videoUrl: string; mimeType: string }
) {
  renderedVideoCache.set(videoId, entry);
}

export function revokeCachedVideoUrl(videoId: string) {
  const cached = renderedVideoCache.get(videoId);
  if (cached?.videoUrl?.startsWith("blob:")) {
    try {
      URL.revokeObjectURL(cached.videoUrl);
    } catch {
      // ignore
    }
  }
  renderedVideoCache.delete(videoId);
}

interface VideoGenerationCardProps {
  videoGeneration: MessageVideoGeneration;
  libraryImages?: LibraryImageItem[];
  resolveSourceImageUrl?: (sourceImageId?: string) => string | undefined;
  onUpdateState?: (patch: Partial<MessageVideoGeneration>) => void;
}

type VideoDrawerTab = "variables" | "code" | "json";

export function VideoGenerationCard(props: VideoGenerationCardProps) {
  if (props.videoGeneration.engineMode === "cinematic_ai" && props.videoGeneration.cinematicSpec) {
    return (
      <CinematicVideoCard
        videoGeneration={props.videoGeneration}
        onUpdateState={props.onUpdateState}
      />
    );
  }
  return <LegacyVideoGenerationCard {...props} />;
}

function LegacyVideoGenerationCard({
  videoGeneration,
  libraryImages,
  resolveSourceImageUrl,
  onUpdateState,
}: VideoGenerationCardProps) {
  const cached = renderedVideoCache.get(videoGeneration.id);
  const initialUrl = cached?.videoUrl || videoGeneration.videoUrl || "";
  const hasLiveBlobUrl =
    Boolean(initialUrl) &&
    (Boolean(cached) || !initialUrl.startsWith("blob:") || videoGeneration.status === "ready");

  const resolvedMode =
    videoGeneration.engineMode ||
    (videoGeneration.templateSpec
      ? "template_motion"
      : videoGeneration.codeWalkthroughSpec
      ? "code_walkthrough"
      : videoGeneration.storyboardSpec
      ? "storyboard"
      : videoGeneration.imageMotionSpec
      ? "image_to_video"
      : "three_3d");

  const [status, setStatus] = useState<MessageVideoGeneration["status"]>(
    cached
      ? "ready"
      : videoGeneration.status === "ready" && !cached && initialUrl.startsWith("blob:")
        ? "error"
        : videoGeneration.status
  );
  const [progressPct, setProgressPct] = useState<number>(
    cached ? 100 : videoGeneration.progressPct || 0
  );
  const [elapsedSec, setElapsedSec] = useState<number>(
    cached ? videoGeneration.durationSec : 0
  );
  const [videoUrl, setVideoUrl] = useState<string>(
    cached?.videoUrl || (hasLiveBlobUrl ? initialUrl : "")
  );
  const [mimeType, setMimeType] = useState<string>(
    cached?.mimeType || videoGeneration.mimeType || "video/mp4"
  );
  const [errorMessage, setErrorMessage] = useState<string>(
    videoGeneration.status === "ready" && !cached && initialUrl.startsWith("blob:")
      ? "Session refreshed — click Render 8s Video to rebuild this HD clip."
      : videoGeneration.errorMessage || ""
  );

  // Expandable studio drawer state
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);
  const [drawerTab, setDrawerTab] = useState<VideoDrawerTab>("variables");
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [jsonError, setJsonError] = useState<string>("");

  // Local editable variable drafts
  const [draftTitle, setDraftTitle] = useState<string>(videoGeneration.title);
  const [draftSubtitle, setDraftSubtitle] = useState<string>(
    videoGeneration.templateSpec?.variables.subtitle || ""
  );
  const [draftAccent, setDraftAccent] = useState<string>(
    videoGeneration.templateSpec?.variables.accentColor ||
      videoGeneration.codeWalkthroughSpec?.accentColor ||
      "#C96A3D"
  );
  const [draftLayout, setDraftLayout] = useState<TemplateVideoLayout>(
    videoGeneration.templateSpec?.layout || "product_launch"
  );
  const [draftCodeTheme, setDraftCodeTheme] = useState<CodeWalkthroughSpec["theme"]>(
    videoGeneration.codeWalkthroughSpec?.theme || "midnight"
  );
  const [draftFilename, setDraftFilename] = useState<string>(
    videoGeneration.codeWalkthroughSpec?.filename || "scene.ts"
  );
  const [draftWalkthroughCode, setDraftWalkthroughCode] = useState<string>(
    videoGeneration.codeWalkthroughSpec?.code || ""
  );
  const [draftAtmosphere, setDraftAtmosphere] = useState<VideoAtmosphereFx>(
    videoGeneration.storyboardSpec?.atmosphere ||
      videoGeneration.imageMotionSpec?.atmosphere ||
      "embers"
  );
  const [draftJsonText, setDraftJsonText] = useState<string>(() =>
    JSON.stringify(
      videoGeneration.templateSpec ||
        videoGeneration.codeWalkthroughSpec ||
        videoGeneration.storyboardSpec ||
        videoGeneration.imageMotionSpec ||
        videoGeneration.sceneSpec ||
        {},
      null,
      2
    )
  );

  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const renderStartedRef = useRef<boolean>(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setDraftTitle(videoGeneration.title);
    if (videoGeneration.templateSpec) {
      setDraftSubtitle(videoGeneration.templateSpec.variables.subtitle);
      setDraftAccent(videoGeneration.templateSpec.variables.accentColor);
      setDraftLayout(videoGeneration.templateSpec.layout);
    }
    if (videoGeneration.codeWalkthroughSpec) {
      setDraftCodeTheme(videoGeneration.codeWalkthroughSpec.theme);
      setDraftFilename(videoGeneration.codeWalkthroughSpec.filename);
      setDraftWalkthroughCode(videoGeneration.codeWalkthroughSpec.code);
      setDraftAccent(videoGeneration.codeWalkthroughSpec.accentColor);
    }
    if (videoGeneration.storyboardSpec) {
      setDraftAtmosphere(videoGeneration.storyboardSpec.atmosphere);
    }
    if (videoGeneration.imageMotionSpec) {
      setDraftAtmosphere(videoGeneration.imageMotionSpec.atmosphere);
    }
  }, [videoGeneration]);

  const getRenderingLabel = () => {
    if (resolvedMode === "template_motion") return "Compiling programmatic template MP4";
    if (resolvedMode === "code_walkthrough") return "Animating code walkthrough reel";
    if (resolvedMode === "image_to_video") return "Animating image to HD video";
    if (resolvedMode === "storyboard") return "Composing AI storyboard video";
    return "Rendering 3D WebGL scene";
  };

  const getModeLabel = () => {
    if (resolvedMode === "template_motion") return "Template Video";
    if (resolvedMode === "code_walkthrough") return "Code Walkthrough";
    if (resolvedMode === "image_to_video") return "Image to Video";
    if (resolvedMode === "storyboard") return "AI Storyboard";
    return "3D WebGL";
  };

  const startRender = async (overrideGen?: MessageVideoGeneration) => {
    const activeGen = overrideGen || videoGeneration;
    const activeMode =
      activeGen.engineMode ||
      (activeGen.templateSpec
        ? "template_motion"
        : activeGen.codeWalkthroughSpec
        ? "code_walkthrough"
        : activeGen.storyboardSpec
        ? "storyboard"
        : activeGen.imageMotionSpec
        ? "image_to_video"
        : "three_3d");

    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    setStatus("rendering");
    setProgressPct(2);
    setElapsedSec(0);
    setErrorMessage("");
    onUpdateState?.({ status: "rendering", progressPct: 2, errorMessage: undefined });

    try {
      let result: { videoUrl: string; mimeType: string; durationSec: number };

      if (
        (activeMode === "template_motion" && activeGen.templateSpec) ||
        (activeMode === "code_walkthrough" && activeGen.codeWalkthroughSpec)
      ) {
        result = await renderProgrammaticVideoTo8sMp4({
          engineMode: activeMode as "template_motion" | "code_walkthrough",
          templateSpec: activeGen.templateSpec,
          codeWalkthroughSpec: activeGen.codeWalkthroughSpec,
          signal: controller.signal,
          onCanvasMount: (canvas) => {
            const host = canvasHostRef.current;
            if (!host) return;
            host.innerHTML = "";
            host.appendChild(canvas);
          },
          onProgress: (pct, sec) => {
            setProgressPct(pct);
            setElapsedSec(sec);
          },
        });
      } else if (
        activeMode === "storyboard" ||
        activeMode === "image_to_video" ||
        activeGen.storyboardSpec ||
        activeGen.imageMotionSpec
      ) {
        const srcId = activeGen.imageMotionSpec?.sourceImageId;
        const resolvedSourceImageUrl =
          activeGen.imageMotionSpec?.sourceImageUrl ||
          resolveSourceImageUrl?.(srcId) ||
          libraryImages?.find((img) => img.id === srcId)?.url;

        result = await renderStoryboardOrImageTo8sVideo({
          engineMode: activeMode,
          storyboardSpec: activeGen.storyboardSpec,
          imageMotionSpec: activeGen.imageMotionSpec,
          sourceImageUrl: resolvedSourceImageUrl,
          signal: controller.signal,
          onCanvasMount: (canvas) => {
            const host = canvasHostRef.current;
            if (!host) return;
            host.innerHTML = "";
            host.appendChild(canvas);
          },
          onProgress: (pct, sec) => {
            setProgressPct(pct);
            setElapsedSec(sec);
          },
        });
      } else if (activeGen.sceneSpec) {
        result = await renderThreeSceneTo8sVideo({
          sceneSpec: activeGen.sceneSpec,
          signal: controller.signal,
          onCanvasMount: (canvas) => {
            const host = canvasHostRef.current;
            if (!host) return;
            host.innerHTML = "";
            host.appendChild(canvas);
          },
          onProgress: (pct, sec) => {
            setProgressPct(pct);
            setElapsedSec(sec);
          },
        });
      } else {
        throw new Error("Video specification is missing.");
      }

      if (controller.signal.aborted) return;

      revokeCachedVideoUrl(activeGen.id);
      renderedVideoCache.set(activeGen.id, {
        videoUrl: result.videoUrl,
        mimeType: result.mimeType,
      });

      setVideoUrl(result.videoUrl);
      setMimeType(result.mimeType);
      setProgressPct(100);
      setElapsedSec(activeGen.durationSec);
      setStatus("ready");

      onUpdateState?.({
        title: activeGen.title,
        templateSpec: activeGen.templateSpec,
        codeWalkthroughSpec: activeGen.codeWalkthroughSpec,
        storyboardSpec: activeGen.storyboardSpec,
        imageMotionSpec: activeGen.imageMotionSpec,
        status: "ready",
        progressPct: 100,
        videoUrl: result.videoUrl,
        mimeType: result.mimeType,
        errorMessage: undefined,
      });
    } catch (err: any) {
      if (err?.name === "AbortError" || controller.signal.aborted) return;
      const msg = err?.message || "Failed to render HD video.";
      setStatus("error");
      setErrorMessage(msg);
      onUpdateState?.({ status: "error", errorMessage: msg });
    }
  };

  useEffect(() => {
    if (cached) {
      setStatus("ready");
      setVideoUrl(cached.videoUrl);
      setMimeType(cached.mimeType);
      setProgressPct(100);
      return;
    }

    if (videoGeneration.status === "pending" && !renderStartedRef.current) {
      renderStartedRef.current = true;
      void startRender();
    }

    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoGeneration.id]);

  const handleRegenerateVariation = () => {
    setJsonError("");
    const nextGen: MessageVideoGeneration = {
      ...videoGeneration,
      title: draftTitle.trim() || videoGeneration.title,
    };

    if (drawerTab === "json") {
      try {
        const parsed = JSON.parse(draftJsonText);
        if (resolvedMode === "template_motion" && videoGeneration.templateSpec) {
          nextGen.templateSpec = { ...videoGeneration.templateSpec, ...parsed };
          nextGen.title = nextGen.templateSpec.title || nextGen.title;
        } else if (resolvedMode === "code_walkthrough" && videoGeneration.codeWalkthroughSpec) {
          nextGen.codeWalkthroughSpec = { ...videoGeneration.codeWalkthroughSpec, ...parsed };
          nextGen.title = nextGen.codeWalkthroughSpec.title || nextGen.title;
        } else if (resolvedMode === "storyboard" && videoGeneration.storyboardSpec) {
          nextGen.storyboardSpec = { ...videoGeneration.storyboardSpec, ...parsed };
          nextGen.title = nextGen.storyboardSpec.title || nextGen.title;
        } else if (resolvedMode === "image_to_video" && videoGeneration.imageMotionSpec) {
          nextGen.imageMotionSpec = { ...videoGeneration.imageMotionSpec, ...parsed };
          nextGen.title = nextGen.imageMotionSpec.title || nextGen.title;
        }
      } catch (e: any) {
        setJsonError(e?.message || "Invalid JSON syntax.");
        return;
      }
    } else {
      if (resolvedMode === "template_motion" && videoGeneration.templateSpec) {
        const updatedTemplate: TemplateVideoSpec = {
          ...videoGeneration.templateSpec,
          title: nextGen.title,
          layout: draftLayout,
          variables: {
            ...videoGeneration.templateSpec.variables,
            headline: nextGen.title,
            subtitle: draftSubtitle.trim() || videoGeneration.templateSpec.variables.subtitle,
            accentColor: /^#[0-9a-f]{6}$/i.test(draftAccent.trim())
              ? draftAccent.trim()
              : videoGeneration.templateSpec.variables.accentColor,
          },
        };
        nextGen.templateSpec = updatedTemplate;
        setDraftJsonText(JSON.stringify(updatedTemplate, null, 2));
      } else if (resolvedMode === "code_walkthrough" && videoGeneration.codeWalkthroughSpec) {
        const updatedWalkthrough: CodeWalkthroughSpec = {
          ...videoGeneration.codeWalkthroughSpec,
          title: nextGen.title,
          filename: draftFilename.trim() || videoGeneration.codeWalkthroughSpec.filename,
          theme: draftCodeTheme,
          accentColor: /^#[0-9a-f]{6}$/i.test(draftAccent.trim())
            ? draftAccent.trim()
            : videoGeneration.codeWalkthroughSpec.accentColor,
          code: draftWalkthroughCode || videoGeneration.codeWalkthroughSpec.code,
        };
        nextGen.codeWalkthroughSpec = updatedWalkthrough;
        setDraftJsonText(JSON.stringify(updatedWalkthrough, null, 2));
      } else if (resolvedMode === "storyboard" && videoGeneration.storyboardSpec) {
        nextGen.storyboardSpec = {
          ...videoGeneration.storyboardSpec,
          title: nextGen.title,
          atmosphere: draftAtmosphere,
        };
      } else if (resolvedMode === "image_to_video" && videoGeneration.imageMotionSpec) {
        nextGen.imageMotionSpec = {
          ...videoGeneration.imageMotionSpec,
          title: nextGen.title,
          atmosphere: draftAtmosphere,
        };
      }
    }

    onUpdateState?.({
      title: nextGen.title,
      templateSpec: nextGen.templateSpec,
      codeWalkthroughSpec: nextGen.codeWalkthroughSpec,
      storyboardSpec: nextGen.storyboardSpec,
      imageMotionSpec: nextGen.imageMotionSpec,
    });
    void startRender(nextGen);
  };

  const programmaticCode =
    videoGeneration.templateSpec?.programmaticCode ||
    videoGeneration.codeWalkthroughSpec?.programmaticCode ||
    videoGeneration.storyboardSpec?.programmaticCode ||
    videoGeneration.blenderScript ||
    JSON.stringify(
      videoGeneration.storyboardSpec || videoGeneration.imageMotionSpec || {},
      null,
      2
    );

  const handleCopyScript = async () => {
    const ok = await copyToClipboard(programmaticCode);
    if (ok) {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    }
  };

  return (
    <div
      className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e] overflow-hidden select-none"
      id={`video-generation-card-${videoGeneration.id}`}
    >
      {/* 16:9 Viewport */}
      <div className="relative aspect-video w-full bg-[#070b14] overflow-hidden">
        {status === "ready" && videoUrl ? (
          <video
            src={videoUrl}
            controls
            playsInline
            loop
            className="w-full h-full object-cover block"
          />
        ) : status === "error" ? (
          <div className="w-full h-full flex flex-col items-center justify-center gap-3 px-6 text-center">
            <Film className="w-7 h-7 text-slate-400" />
            <p className="text-xs text-slate-300 max-w-md leading-relaxed">
              {errorMessage || "Unable to render this video."}
            </p>
            <button
              type="button"
              onClick={() => {
                renderStartedRef.current = true;
                void startRender();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#C96A3D] hover:bg-[#b55c32] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>Render 8s Video</span>
            </button>
          </div>
        ) : (
          <div
            ref={canvasHostRef}
            className="w-full h-full flex items-center justify-center"
          />
        )}
      </div>

      {/* Footer: Progress Bar while rendering, or Download & Customize controls when ready */}
      {status === "rendering" || status === "pending" ? (
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between text-xs gap-2">
            <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
              {getRenderingLabel()}
            </span>
            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
              {elapsedSec.toFixed(1)}s / {videoGeneration.durationSec.toFixed(1)}s · {progressPct}%
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-[#C96A3D] transition-all duration-150"
              style={{ width: `${Math.max(4, progressPct)}%` }}
            />
          </div>
        </div>
      ) : (
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
              {videoGeneration.title}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
              {videoGeneration.durationSec}.0s · 1280×720 · {getModeLabel()} ·{" "}
              {mimeType.includes("mp4") ? "MP4" : "WebM"}
            </p>
          </div>

          <div className="flex items-center flex-wrap sm:flex-nowrap gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (isDrawerOpen && drawerTab === "code") {
                  setIsDrawerOpen(false);
                } else {
                  setDrawerTab("code");
                  setIsDrawerOpen(true);
                }
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                isDrawerOpen && drawerTab === "code"
                  ? "border-[#C96A3D] bg-[#C96A3D]/10 text-[#C96A3D]"
                  : "border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-700 dark:text-slate-200"
              }`}
              title="View generated programmatic video code"
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>View Code</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (isDrawerOpen && drawerTab !== "code") {
                  setIsDrawerOpen(false);
                } else {
                  setDrawerTab("variables");
                  setIsDrawerOpen(true);
                }
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                isDrawerOpen && drawerTab !== "code"
                  ? "border-[#C96A3D] bg-[#C96A3D]/10 text-[#C96A3D]"
                  : "border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-700 dark:text-slate-200"
              }`}
              title="Edit variables, JSON, or scene code to regenerate variations"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Customize</span>
            </button>

            {Boolean(videoGeneration.blenderScript) && (
              <button
                type="button"
                onClick={() =>
                  downloadBlenderScript(
                    videoGeneration.blenderScript || "",
                    videoGeneration.title
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-slate-50 dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
                title="Download Blender Python (.py) script"
              >
                <FileCode2 className="w-3.5 h-3.5 text-[#C96A3D]" />
                <span>Blender .py</span>
              </button>
            )}

            {status === "ready" && videoUrl && (
              <button
                type="button"
                onClick={() =>
                  downloadVideoBlob(videoUrl, videoGeneration.title, mimeType)
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#C96A3D] hover:bg-[#b55c32] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{mimeType.includes("mp4") ? "Download MP4" : "Download WebM"}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Expandable Live Variables / Scene Code / JSON Studio Drawer */}
      {isDrawerOpen && (
        <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090f1d] p-4 space-y-3 select-text">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              {(["variables", "code", "json"] as VideoDrawerTab[]).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setDrawerTab(tab)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    drawerTab === tab
                      ? "bg-white dark:bg-[#11192e] text-slate-900 dark:text-white shadow-sm"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {tab === "variables" ? "Variables" : tab === "code" ? "Scene Code" : "JSON Spec"}
                </button>
              ))}
            </div>

            {drawerTab !== "code" ? (
              <button
                type="button"
                onClick={handleRegenerateVariation}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>Regenerate Clip</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleCopyScript()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white cursor-pointer whitespace-nowrap shrink-0"
              >
                {copiedCode ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Code</span>
                  </>
                )}
              </button>
            )}
          </div>

          {drawerTab === "variables" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Headline / Title
                </span>
                <input
                  type="text"
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white focus:outline-none focus:border-[#C96A3D]"
                />
              </label>

              {resolvedMode === "template_motion" && (
                <>
                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Template Layout
                    </span>
                    <select
                      value={draftLayout}
                      onChange={(e) => setDraftLayout(e.target.value as TemplateVideoLayout)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white focus:outline-none focus:border-[#C96A3D]"
                    >
                      <option value="product_launch">Product Launch</option>
                      <option value="kinetic_stats">Kinetic Stats</option>
                      <option value="explainer_slides">Explainer Slides</option>
                      <option value="data_chart">Data Chart</option>
                    </select>
                  </label>
                  <label className="space-y-1 sm:col-span-2">
                    <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Subtitle Variable
                    </span>
                    <input
                      type="text"
                      value={draftSubtitle}
                      onChange={(e) => setDraftSubtitle(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white focus:outline-none focus:border-[#C96A3D]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Accent Hex Color
                    </span>
                    <input
                      type="text"
                      value={draftAccent}
                      onChange={(e) => setDraftAccent(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg font-mono border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white focus:outline-none focus:border-[#C96A3D]"
                    />
                  </label>
                </>
              )}

              {resolvedMode === "code_walkthrough" && (
                <>
                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Editor Theme
                    </span>
                    <select
                      value={draftCodeTheme}
                      onChange={(e) =>
                        setDraftCodeTheme(e.target.value as CodeWalkthroughSpec["theme"])
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white focus:outline-none focus:border-[#C96A3D]"
                    >
                      <option value="midnight">Midnight</option>
                      <option value="sunset">Sunset</option>
                      <option value="nord">Nord</option>
                      <option value="monokai">Monokai</option>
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
                      className="w-full px-3 py-2 rounded-lg font-mono border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white focus:outline-none focus:border-[#C96A3D]"
                    />
                  </label>
                  <label className="space-y-1 sm:col-span-2">
                    <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Walkthrough Source Code
                    </span>
                    <textarea
                      rows={5}
                      value={draftWalkthroughCode}
                      onChange={(e) => setDraftWalkthroughCode(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg font-mono text-[11px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#050811] text-slate-900 dark:text-slate-200 focus:outline-none focus:border-[#C96A3D]"
                    />
                  </label>
                </>
              )}

              {(resolvedMode === "storyboard" || resolvedMode === "image_to_video") && (
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    Atmosphere Particles
                  </span>
                  <select
                    value={draftAtmosphere}
                    onChange={(e) => setDraftAtmosphere(e.target.value as VideoAtmosphereFx)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white focus:outline-none focus:border-[#C96A3D]"
                  >
                    <option value="embers">Embers</option>
                    <option value="sparks">Sparks</option>
                    <option value="rain">Rain</option>
                    <option value="dust">Dust</option>
                    <option value="snow">Snow</option>
                    <option value="stars">Stars</option>
                    <option value="none">None</option>
                  </select>
                </label>
              )}
            </div>
          )}

          {drawerTab === "code" && (
            <div className="rounded-xl bg-[#050811] border border-slate-800 p-3 max-h-64 overflow-auto font-mono text-[11px] leading-relaxed">
              {programmaticCode.split(/\r?\n/).map((line, idx) => {
                const tokens = tokenizeCodeLine(line, CODE_THEMES.midnight);
                return (
                  <div key={idx} className="flex gap-3 whitespace-pre">
                    <span className="w-6 text-right text-slate-600 select-none tabular-nums shrink-0">
                      {idx + 1}
                    </span>
                    <span>
                      {tokens.length === 0
                        ? " "
                        : tokens.map((tok, tIdx) => (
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

          {drawerTab === "json" && (
            <div className="space-y-2">
              <textarea
                rows={7}
                value={draftJsonText}
                onChange={(e) => setDraftJsonText(e.target.value)}
                className="w-full px-3 py-2 rounded-xl font-mono text-[11px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#050811] text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#C96A3D]"
              />
              {jsonError && (
                <p className="text-[11px] text-red-500 font-medium">{jsonError}</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
