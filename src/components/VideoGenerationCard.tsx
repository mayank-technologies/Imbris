/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from "react";
import { Download, FileCode2, Film, RotateCw } from "lucide-react";
import type { LibraryImageItem, MessageVideoGeneration } from "../types";
import {
  downloadBlenderScript,
  downloadVideoBlob,
  renderThreeSceneTo8sVideo,
} from "../utils/threeVideoRenderer";
import { renderStoryboardOrImageTo8sVideo } from "../utils/storyboardVideoRenderer";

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

export function VideoGenerationCard({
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
    (videoGeneration.storyboardSpec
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

  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const renderStartedRef = useRef<boolean>(false);
  const abortRef = useRef<AbortController | null>(null);

  const getRenderingLabel = () => {
    if (resolvedMode === "image_to_video") return "Animating image to HD video";
    if (resolvedMode === "storyboard") return "Composing AI storyboard video";
    return "Rendering 3D WebGL scene";
  };

  const startRender = async () => {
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
        resolvedMode === "storyboard" ||
        resolvedMode === "image_to_video" ||
        videoGeneration.storyboardSpec ||
        videoGeneration.imageMotionSpec
      ) {
        const srcId = videoGeneration.imageMotionSpec?.sourceImageId;
        const resolvedSourceImageUrl =
          videoGeneration.imageMotionSpec?.sourceImageUrl ||
          resolveSourceImageUrl?.(srcId) ||
          libraryImages?.find((img) => img.id === srcId)?.url;

        result = await renderStoryboardOrImageTo8sVideo({
          engineMode: resolvedMode,
          storyboardSpec: videoGeneration.storyboardSpec,
          imageMotionSpec: videoGeneration.imageMotionSpec,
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
      } else if (videoGeneration.sceneSpec) {
        result = await renderThreeSceneTo8sVideo({
          sceneSpec: videoGeneration.sceneSpec,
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

      renderedVideoCache.set(videoGeneration.id, {
        videoUrl: result.videoUrl,
        mimeType: result.mimeType,
      });

      setVideoUrl(result.videoUrl);
      setMimeType(result.mimeType);
      setProgressPct(100);
      setElapsedSec(videoGeneration.durationSec);
      setStatus("ready");

      onUpdateState?.({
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

      {/* Footer: Progress Bar while rendering, or Download controls when ready */}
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
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
              {videoGeneration.title}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {videoGeneration.durationSec}.0s · {mimeType.includes("mp4") ? "MP4" : "WebM"}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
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
    </div>
  );
}
