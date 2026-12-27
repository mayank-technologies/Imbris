/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from "react";
import { FEATURE_FLAGS } from "../config/featureFlags";
import {
  ArrowLeft,
  Clapperboard,
  Download,
  Eye,
  FileCode2,
  Film,
  GraduationCap,
  Image as ImageIcon,
  Images,
  Loader2,
  Play,
  Sparkles,
  Trash2,
  Video,
  X,
} from "lucide-react";
import type {
  LibraryImageItem,
  LibraryVideoItem,
  MessageVideoGeneration,
  ReelProject,
  StudyGoalProfile,
  StudyPack,
} from "../types";
import {
  VideoGenerationCard,
  getCachedRenderedVideo,
  setCachedRenderedVideo,
} from "./VideoGenerationCard";
import { StudyCoachCard } from "./StudyCoachCard";
import { ReelScriptCard } from "./ReelScriptCard";
import { countDueFlashcards } from "../utils/studyCoachStorage";
import { downloadReelSrtFile, recalcLocalSceneTimings } from "../utils/reelExport";
import {
  downloadBlenderScript,
  downloadVideoBlob,
  renderThreeSceneTo8sVideo,
} from "../utils/threeVideoRenderer";
import { renderStoryboardOrImageTo8sVideo } from "../utils/storyboardVideoRenderer";
import { renderProgrammaticVideoTo8sMp4 } from "../utils/programmaticVideoRenderer";
import { renderCinematicVideoToBlob } from "../utils/cinematicVideoRenderer";

interface LibraryViewProps {
  images: LibraryImageItem[];
  videos: LibraryVideoItem[];
  studyPacks?: StudyPack[];
  reelProjects?: ReelProject[];
  studyGoalProfile?: StudyGoalProfile;
  onDeleteImage: (id: string) => void;
  onDeleteVideo: (id: string) => void;
  onDeleteStudyPack?: (id: string) => void;
  onUpdateStudyPack?: (next: StudyPack) => void;
  onRecordStudyReview?: (cardsDelta?: number) => void;
  onAskStudyCoach?: (prompt: string) => void;
  onDeleteReelProject?: (id: string) => void;
  onUpdateReelProject?: (next: ReelProject) => void;
  onOpenReelInVideoStudio?: (prompt: string) => void;
  onUpdateVideoMime?: (id: string, mimeType: string) => void;
  onAnimateImage?: (image: LibraryImageItem, prompt: string) => Promise<LibraryVideoItem | void>;
  onClose: () => void;
}

type LibraryTab = "images" | "videos" | "study" | "reels";

const ANIMATE_PRESETS = [
  "Cinematic camera push with glowing warm embers",
  "Smooth slow zoom with soft golden sunlight sweep",
  "Dramatic anime motion zoom and sparks",
  "Moody moonlit camera pan with gentle rain",
];

function downloadImageAsset(item: LibraryImageItem) {
  const link = document.createElement("a");
  link.href = item.url;
  link.download = item.name || `imbris-image-${item.id}.png`;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function formatLibraryDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Recent";
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function svgToDataUri(svg: string | undefined): string {
  if (!svg || !svg.trim()) return "";
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function LibraryView({
  images,
  videos,
  studyPacks = [],
  reelProjects = [],
  studyGoalProfile,
  onDeleteImage,
  onDeleteVideo,
  onDeleteStudyPack,
  onUpdateStudyPack,
  onRecordStudyReview,
  onAskStudyCoach,
  onDeleteReelProject,
  onUpdateReelProject,
  onOpenReelInVideoStudio,
  onUpdateVideoMime,
  onAnimateImage,
  onClose,
}: LibraryViewProps) {
  const defaultTab: LibraryTab = FEATURE_FLAGS.IMAGE_STUDIO_ENABLED
    ? "images"
    : FEATURE_FLAGS.VIDEO_STUDIO_ENABLED
    ? "videos"
    : "study";
  const [activeTab, setActiveTab] = useState<LibraryTab>(defaultTab);
  const [previewImage, setPreviewImage] = useState<LibraryImageItem | null>(null);
  const [previewVideo, setPreviewVideo] = useState<LibraryVideoItem | null>(null);
  const [previewStudyId, setPreviewStudyId] = useState<string | null>(null);
  const [previewReelId, setPreviewReelId] = useState<string | null>(null);
  const [animateTargetImage, setAnimateTargetImage] = useState<LibraryImageItem | null>(null);
  const [animatePrompt, setAnimatePrompt] = useState<string>(ANIMATE_PRESETS[0]);
  const [isAnimatingImage, setIsAnimatingImage] = useState<boolean>(false);
  const [animateError, setAnimateError] = useState<string>("");
  const [brokenImageIds, setBrokenImageIds] = useState<Set<string>>(() => new Set());
  const [downloadingVideoId, setDownloadingVideoId] = useState<string | null>(null);
  const [downloadProgressPct, setDownloadProgressPct] = useState<number>(0);
  const [videoRenderTick, setVideoRenderTick] = useState(0);
  const downloadAbortRef = useRef<AbortController | null>(null);

  const previewStudy = previewStudyId
    ? studyPacks.find((p) => p.id === previewStudyId) || null
    : null;
  const previewReel = previewReelId
    ? reelProjects.find((r) => r.id === previewReelId) || null
    : null;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (animateTargetImage && !isAnimatingImage) {
          setAnimateTargetImage(null);
        } else if (previewStudyId) {
          setPreviewStudyId(null);
        } else if (previewReelId) {
          setPreviewReelId(null);
        } else if (previewImage) {
          setPreviewImage(null);
        } else if (previewVideo) {
          setPreviewVideo(null);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    animateTargetImage,
    isAnimatingImage,
    previewImage,
    previewVideo,
    previewStudyId,
    previewReelId,
  ]);

  useEffect(() => {
    return () => {
      downloadAbortRef.current?.abort();
    };
  }, []);

  const resolveVideoSourceImageUrl = (item: LibraryVideoItem): string | undefined => {
    const srcId = item.imageMotionSpec?.sourceImageId;
    return (
      item.imageMotionSpec?.sourceImageUrl ||
      (srcId ? images.find((img) => img.id === srcId)?.url : undefined)
    );
  };

  const handleOpenAnimateDialog = (img: LibraryImageItem) => {
    setAnimateError("");
    setAnimatePrompt(ANIMATE_PRESETS[0]);
    setAnimateTargetImage(img);
  };

  const handleConfirmAnimateImage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!animateTargetImage || !onAnimateImage || isAnimatingImage) return;

    setIsAnimatingImage(true);
    setAnimateError("");
    try {
      const created = await onAnimateImage(
        animateTargetImage,
        animatePrompt.trim() || ANIMATE_PRESETS[0]
      );
      setAnimateTargetImage(null);
      setPreviewImage(null);
      setActiveTab("videos");
      if (created) {
        setPreviewVideo(created);
      }
    } catch (err: any) {
      setAnimateError(err?.message || "Failed to animate image. Please try again.");
    } finally {
      setIsAnimatingImage(false);
    }
  };

  const handleDownloadVideoItem = async (item: LibraryVideoItem) => {
    const cached = getCachedRenderedVideo(item.id);
    if (cached?.videoUrl) {
      downloadVideoBlob(cached.videoUrl, item.title, cached.mimeType);
      return;
    }

    if (downloadingVideoId === item.id) return;
    downloadAbortRef.current?.abort();
    const controller = new AbortController();
    downloadAbortRef.current = controller;

    setDownloadingVideoId(item.id);
    setDownloadProgressPct(0);
    try {
      const mode =
        item.engineMode ||
        (item.cinematicSpec
          ? "cinematic_ai"
          : item.templateSpec
          ? "template_motion"
          : item.codeWalkthroughSpec
          ? "code_walkthrough"
          : item.storyboardSpec
          ? "storyboard"
          : item.imageMotionSpec
          ? "image_to_video"
          : "three_3d");

      let rendered: { videoUrl: string; mimeType: string } | null = null;
      if (mode === "cinematic_ai" && item.cinematicSpec) {
        const res = await renderCinematicVideoToBlob({
          spec: item.cinematicSpec,
          signal: controller.signal,
          onProgress: (pct) => setDownloadProgressPct(pct),
        });
        rendered = {
          videoUrl: URL.createObjectURL(res.blob),
          mimeType: res.mimeType,
        };
      } else {
        rendered =
          (mode === "template_motion" && item.templateSpec) ||
          (mode === "code_walkthrough" && item.codeWalkthroughSpec)
            ? await renderProgrammaticVideoTo8sMp4({
                engineMode: mode as "template_motion" | "code_walkthrough",
                templateSpec: item.templateSpec,
                codeWalkthroughSpec: item.codeWalkthroughSpec,
                signal: controller.signal,
                onProgress: (pct) => setDownloadProgressPct(pct),
              })
            : mode === "storyboard" ||
              mode === "image_to_video" ||
              item.storyboardSpec ||
              item.imageMotionSpec
            ? await renderStoryboardOrImageTo8sVideo({
                engineMode: mode,
                storyboardSpec: item.storyboardSpec,
                imageMotionSpec: item.imageMotionSpec,
                sourceImageUrl: resolveVideoSourceImageUrl(item),
                signal: controller.signal,
                onProgress: (pct) => setDownloadProgressPct(pct),
              })
            : item.sceneSpec
            ? await renderThreeSceneTo8sVideo({
                sceneSpec: item.sceneSpec,
                signal: controller.signal,
                onProgress: (pct) => setDownloadProgressPct(pct),
              })
            : null;
      }

      if (!rendered || controller.signal.aborted) return;

      setCachedRenderedVideo(item.id, {
        videoUrl: rendered.videoUrl,
        mimeType: rendered.mimeType,
      });
      onUpdateVideoMime?.(item.id, rendered.mimeType);
      setVideoRenderTick((v) => v + 1);
      downloadVideoBlob(rendered.videoUrl, item.title, rendered.mimeType);
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        console.error("[Imbris Library] Video render-for-download failed:", err);
      }
    } finally {
      if (!controller.signal.aborted) {
        setDownloadingVideoId(null);
        setDownloadProgressPct(0);
      }
    }
  };

  const toCardModel = (item: LibraryVideoItem): MessageVideoGeneration => {
    const cached = getCachedRenderedVideo(item.id);
    const mode =
      item.engineMode ||
      (item.cinematicSpec
        ? "cinematic_ai"
        : item.templateSpec
        ? "template_motion"
        : item.codeWalkthroughSpec
        ? "code_walkthrough"
        : item.storyboardSpec
        ? "storyboard"
        : item.imageMotionSpec
        ? "image_to_video"
        : "three_3d");
    return {
      id: item.id,
      title: item.title,
      prompt: item.prompt,
      durationSec: item.cinematicSpec?.durationSec || item.durationSec || 8,
      engineMode: mode,
      cinematicSpec: item.cinematicSpec,
      templateSpec: item.templateSpec,
      codeWalkthroughSpec: item.codeWalkthroughSpec,
      storyboardSpec: item.storyboardSpec,
      imageMotionSpec: item.imageMotionSpec,
      sceneSpec: item.sceneSpec,
      blenderScript: item.blenderScript,
      status: cached ? "ready" : "pending",
      progressPct: cached ? 100 : 0,
      videoUrl: cached?.videoUrl,
      mimeType: cached?.mimeType || item.mimeType || "video/mp4",
    };
  };

  return (
    <div
      className="flex-1 flex flex-col min-h-0 bg-slate-50/40 dark:bg-[#0e1628] p-4 sm:p-6 overflow-hidden"
      id="imbris-library-view"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-200/80 dark:border-slate-800 shrink-0">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#C96A3D]/12 text-[#C96A3D] flex items-center justify-center shrink-0">
            <Images className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
              Media Library
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
              {FEATURE_FLAGS.IMAGE_STUDIO_ENABLED && (
                <>
                  <span>{images.length} {images.length === 1 ? "image" : "images"}</span>
                  <span aria-hidden="true" className="mx-1.5">·</span>
                </>
              )}
              {FEATURE_FLAGS.VIDEO_STUDIO_ENABLED && (
                <>
                  <span>{videos.length} {videos.length === 1 ? "video" : "videos"}</span>
                  <span aria-hidden="true" className="mx-1.5">·</span>
                </>
              )}
              <span>{studyPacks.length} {studyPacks.length === 1 ? "study pack" : "study packs"}</span>
              <span aria-hidden="true" className="mx-1.5">·</span>
              <span>{reelProjects.length} {reelProjects.length === 1 ? "reel" : "reels"}</span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="self-start sm:self-center inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] hover:border-slate-300 dark:hover:border-slate-600 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Chat</span>
        </button>
      </div>

      {/* Segmented Tabs */}
      <div className="my-4 flex items-center justify-between gap-3 shrink-0">
        <div
          className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#121a2d] border border-slate-200 dark:border-slate-800"
          role="tablist"
          aria-label="Library Media Categories"
        >
          {FEATURE_FLAGS.IMAGE_STUDIO_ENABLED && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "images"}
              onClick={() => setActiveTab("images")}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                activeTab === "images"
                  ? "bg-white dark:bg-[#1a243d] text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5 text-[#C96A3D]" />
              <span>Images</span>
              <span className="font-mono text-[11px] opacity-75">{images.length}</span>
            </button>
          )}

          {FEATURE_FLAGS.VIDEO_STUDIO_ENABLED && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "videos"}
              onClick={() => setActiveTab("videos")}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                activeTab === "videos"
                  ? "bg-white dark:bg-[#1a243d] text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              <Video className="w-3.5 h-3.5 text-[#C96A3D]" />
              <span>Videos</span>
              <span className="font-mono text-[11px] opacity-75">{videos.length}</span>
            </button>
          )}

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "study"}
            onClick={() => setActiveTab("study")}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
              activeTab === "study"
                ? "bg-white dark:bg-[#1a243d] text-slate-900 dark:text-white shadow-xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            <GraduationCap className="w-3.5 h-3.5 text-[#C96A3D]" />
            <span>Study Packs</span>
            <span className="font-mono text-[11px] opacity-75">{studyPacks.length}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "reels"}
            onClick={() => setActiveTab("reels")}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
              activeTab === "reels"
                ? "bg-white dark:bg-[#1a243d] text-slate-900 dark:text-white shadow-xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            <Clapperboard className="w-3.5 h-3.5 text-[#C96A3D]" />
            <span>Reels</span>
            <span className="font-mono text-[11px] opacity-75">{reelProjects.length}</span>
          </button>
        </div>
      </div>

      {/* Scrollable Gallery Area */}
      <div className="flex-1 min-h-0 overflow-y-auto pr-1 scrollbar-thin">
        {activeTab === "images" ? (
          images.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 px-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl bg-white/50 dark:bg-[#11192e]/50">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center mb-3">
                <ImageIcon className="w-6 h-6 text-slate-400" />
              </div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                No saved images yet
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm leading-relaxed">
                Images you share or capture with Imbris will appear here so you can preview, animate into video, download, or delete them anytime.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pb-6">
              {images.map((item) => {
                const isBroken = brokenImageIds.has(item.id);
                return (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e] overflow-hidden flex flex-col"
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewImage(item)}
                      className="relative aspect-[4/3] w-full bg-slate-100 dark:bg-[#090f1d] overflow-hidden group cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
                      aria-label={`Preview ${item.name}`}
                    >
                      {isBroken ? (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-slate-400 px-4">
                          <ImageIcon className="w-7 h-7" />
                          <span className="text-xs truncate max-w-full">{item.name}</span>
                        </div>
                      ) : (
                        <img
                          src={item.url}
                          alt={item.name}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setBrokenImageIds((prev) => new Set(prev).add(item.id))
                          }
                          className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                        />
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end justify-end p-3">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                          <Eye className="w-3.5 h-3.5" />
                          <span>Preview</span>
                        </span>
                      </div>
                    </button>

                    <div className="p-3.5 flex items-center justify-between gap-2.5 border-t border-slate-100 dark:border-slate-800/80">
                      <div className="min-w-0">
                        <p
                          className="text-xs font-semibold text-slate-900 dark:text-white truncate"
                          title={item.name}
                        >
                          {item.name}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5 truncate">
                          {item.size ? `${item.size} · ` : ""}
                          {formatLibraryDate(item.createdAt)}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {onAnimateImage && !isBroken && (
                          <button
                            type="button"
                            onClick={() => handleOpenAnimateDialog(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#C96A3D]/12 hover:bg-[#C96A3D] text-[#C96A3D] hover:text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                            title="Animate image into 8s HD video"
                            aria-label={`Animate ${item.name}`}
                          >
                            <Film className="w-3.5 h-3.5" />
                            <span>Animate</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setPreviewImage(item)}
                          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
                          title="Preview image"
                          aria-label={`Preview ${item.name}`}
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadImageAsset(item)}
                          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#C96A3D] text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] transition-colors cursor-pointer"
                          title="Download image"
                          aria-label={`Download ${item.name}`}
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (previewImage?.id === item.id) setPreviewImage(null);
                            onDeleteImage(item.id);
                          }}
                          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-rose-500/60 hover:bg-rose-500/10 text-slate-500 dark:text-slate-400 hover:text-rose-500 transition-colors cursor-pointer"
                          title="Delete image from Library"
                          aria-label={`Delete ${item.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : activeTab === "study" ? (
          studyPacks.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 px-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl bg-white/50 dark:bg-[#11192e]/50">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center mb-3">
                <GraduationCap className="w-6 h-6 text-slate-400" />
              </div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                No study packs yet
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm leading-relaxed">
                Switch to Study Coach in chat to generate daily flashcards, revision checklists, and exam drills. Your progress saves here automatically.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 pb-6">
              {studyPacks.map((pack) => {
                const due = countDueFlashcards(pack);
                const doneChecks = (pack.checklist || []).filter((c) => c.done).length;
                return (
                  <div
                    key={pack.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e] p-4 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <p className="text-[11px] font-medium text-[#C96A3D] flex items-center gap-1.5">
                        <span>{pack.examTag}</span>
                        <span aria-hidden="true" className="text-slate-400">·</span>
                        <span className="text-slate-500 dark:text-slate-400 capitalize">
                          {pack.difficulty}
                        </span>
                      </p>
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-white line-clamp-2">
                        {pack.title}
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                        {pack.summary}
                      </p>
                      <p className="text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-slate-400 pt-1">
                        {due} due · {(pack.flashcards || []).length} cards ·{" "}
                        {doneChecks}/{(pack.checklist || []).length} done
                      </p>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        {formatLibraryDate(pack.createdAt)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPreviewStudyId(pack.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] text-white text-xs font-semibold transition-colors cursor-pointer"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          <span>Revise</span>
                        </button>
                        {onDeleteStudyPack && (
                          <button
                            type="button"
                            onClick={() => {
                              if (previewStudyId === pack.id) setPreviewStudyId(null);
                              onDeleteStudyPack(pack.id);
                            }}
                            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-rose-500/60 hover:bg-rose-500/10 text-slate-500 dark:text-slate-400 hover:text-rose-500 cursor-pointer"
                            title="Delete study pack"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : activeTab === "reels" ? (
          reelProjects.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 px-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl bg-white/50 dark:bg-[#11192e]/50">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center mb-3">
                <Clapperboard className="w-6 h-6 text-slate-400" />
              </div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                No reel scripts yet
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm leading-relaxed">
                Switch to Reel Studio in chat to draft A/B/C hooks, scene-by-scene timelines, and 9:16 teleprompter scripts with .srt export.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 pb-6">
              {reelProjects.map((project) => {
                const timed = recalcLocalSceneTimings(project.scenes || []);
                const totalSec = timed[timed.length - 1]?.endSec || project.durationSec;
                const activeHook =
                  project.hooks.find((h) => h.id === project.selectedHookId) ||
                  project.hooks[0];
                return (
                  <div
                    key={project.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e] p-4 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <p className="text-[11px] font-medium text-[#C96A3D] flex items-center gap-1.5">
                        <span>{project.platform}</span>
                        <span aria-hidden="true" className="text-slate-400">·</span>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {totalSec}s
                        </span>
                        <span aria-hidden="true" className="text-slate-400">·</span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {project.tone}
                        </span>
                      </p>
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-white line-clamp-2">
                        {project.title}
                      </h4>
                      {activeHook && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 italic">
                          “{activeHook.text}”
                        </p>
                      )}
                      <p className="text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-slate-400 pt-1">
                        {timed.length} scenes · {project.hooks.length} hooks
                      </p>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        {formatLibraryDate(project.createdAt)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPreviewReelId(project.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] text-white text-xs font-semibold transition-colors cursor-pointer"
                        >
                          <Clapperboard className="w-3 h-3" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadReelSrtFile(project)}
                          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#C96A3D] text-slate-600 dark:text-slate-300 cursor-pointer"
                          title="Download .srt captions"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        {onDeleteReelProject && (
                          <button
                            type="button"
                            onClick={() => {
                              if (previewReelId === project.id) setPreviewReelId(null);
                              onDeleteReelProject(project.id);
                            }}
                            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-rose-500/60 hover:bg-rose-500/10 text-slate-500 dark:text-slate-400 hover:text-rose-500 cursor-pointer"
                            title="Delete reel script"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : videos.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 px-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl bg-white/50 dark:bg-[#11192e]/50">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center mb-3">
              <Film className="w-6 h-6 text-slate-400" />
            </div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              No generated videos yet
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm leading-relaxed">
              8-second HD videos generated by Imbris will appear here for playback, MP4 download, or removal.
            </p>
          </div>
        ) : (
          <div
            className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 pb-6"
            data-render-tick={videoRenderTick}
          >
            {videos.map((item) => {
              const cached = getCachedRenderedVideo(item.id);
              const isRenderingDownload = downloadingVideoId === item.id;
              const isMp4 = (cached?.mimeType || item.mimeType || "video/mp4").includes("mp4");
              const cinematicThumb =
                item.cinematicSpec?.beats?.find((b) => b.status === "ready" && b.imageDataUrl)?.imageDataUrl;
              const sourceImg = resolveVideoSourceImageUrl(item) || cinematicThumb;
              const firstBeat = item.storyboardSpec?.beats?.[0];
              const beatBgUri = firstBeat ? svgToDataUri(firstBeat.backgroundSvg) : "";
              const beatSubjectUri = firstBeat ? svgToDataUri(firstBeat.subjectSvg) : "";

              return (
                <div
                  key={item.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e] overflow-hidden flex flex-col"
                >
                  <button
                    type="button"
                    onClick={() => setPreviewVideo(item)}
                    className="relative aspect-video w-full bg-[#070b14] overflow-hidden group cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
                    aria-label={`Preview ${item.title}`}
                  >
                    {cached?.videoUrl ? (
                      <video
                        src={cached.videoUrl}
                        muted
                        playsInline
                        preload="metadata"
                        className="w-full h-full object-cover block"
                      />
                    ) : sourceImg ? (
                      <div className="relative w-full h-full">
                        <img
                          src={sourceImg}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover block opacity-90 group-hover:scale-[1.03] transition-transform duration-300"
                        />
                        <div className="absolute inset-0 flex items-center justify-center bg-black/25">
                          <div className="w-11 h-11 rounded-full bg-black/55 border border-white/20 flex items-center justify-center text-white group-hover:bg-[#C96A3D] group-hover:border-[#C96A3D] transition-colors">
                            <Play className="w-4 h-4 fill-current ml-0.5" />
                          </div>
                        </div>
                      </div>
                    ) : beatBgUri ? (
                      <div className="relative w-full h-full">
                        <img
                          src={beatBgUri}
                          alt=""
                          className="absolute inset-0 w-full h-full object-cover block"
                        />
                        {beatSubjectUri && (
                          <img
                            src={beatSubjectUri}
                            alt=""
                            className="absolute inset-0 w-full h-full object-cover block"
                          />
                        )}
                        <div className="absolute inset-0 flex items-center justify-center bg-black/20">
                          <div className="w-11 h-11 rounded-full bg-black/55 border border-white/20 flex items-center justify-center text-white group-hover:bg-[#C96A3D] group-hover:border-[#C96A3D] transition-colors">
                            <Play className="w-4 h-4 fill-current ml-0.5" />
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div
                        className="w-full h-full flex flex-col items-center justify-center gap-2 px-4 text-center"
                        style={{
                          background: `linear-gradient(155deg, ${item.sceneSpec?.skyColor || "#0b1120"}, ${item.sceneSpec?.groundColor || "#1e293b"})`,
                        }}
                      >
                        <div className="w-11 h-11 rounded-full bg-black/50 border border-white/15 flex items-center justify-center text-white group-hover:bg-[#C96A3D] group-hover:border-[#C96A3D] transition-colors">
                          <Play className="w-4 h-4 fill-current ml-0.5" />
                        </div>
                        <span className="text-[11px] font-medium text-slate-200/90">
                          Click to preview 720p clip
                        </span>
                      </div>
                    )}

                    <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent flex items-end justify-between p-3">
                      <span className="text-xs font-semibold text-white truncate pr-2">
                        {item.title}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-200 shrink-0">
                        {item.durationSec || 8}.0s · {isMp4 ? "MP4" : "WebM"}
                      </span>
                    </div>
                  </button>

                  <div className="p-3.5 flex flex-col gap-3 border-t border-slate-100 dark:border-slate-800/80 flex-1 justify-between">
                    <div className="min-w-0">
                      <p
                        className="text-xs font-semibold text-slate-900 dark:text-white truncate"
                        title={item.title}
                      >
                        {item.title}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                        {item.prompt ||
                          item.cinematicSpec?.summary ||
                          item.templateSpec?.summary ||
                          item.codeWalkthroughSpec?.summary ||
                          item.storyboardSpec?.summary ||
                          item.imageMotionSpec?.summary ||
                          item.sceneSpec?.summary ||
                          "HD animated video"}
                      </p>
                      <p className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums mt-1">
                        {formatLibraryDate(item.createdAt)}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPreviewVideo(item)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Play className="w-3 h-3" />
                          <span>Preview</span>
                        </button>

                        <button
                          type="button"
                          disabled={isRenderingDownload}
                          onClick={() => void handleDownloadVideoItem(item)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] disabled:opacity-65 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums"
                        >
                          <Download className="w-3 h-3" />
                          <span>
                            {isRenderingDownload
                              ? `${downloadProgressPct}%`
                              : isMp4
                              ? "Download MP4"
                              : "Download WebM"}
                          </span>
                        </button>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {Boolean(item.blenderScript) && (
                          <button
                            type="button"
                            onClick={() =>
                              downloadBlenderScript(item.blenderScript || "", item.title)
                            }
                            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
                            title="Download Blender Python (.py)"
                            aria-label={`Download Blender script for ${item.title}`}
                          >
                            <FileCode2 className="w-3.5 h-3.5 text-[#C96A3D]" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (previewVideo?.id === item.id) setPreviewVideo(null);
                            onDeleteVideo(item.id);
                          }}
                          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-rose-500/60 hover:bg-rose-500/10 text-slate-500 dark:text-slate-400 hover:text-rose-500 transition-colors cursor-pointer"
                          title="Delete video from Library"
                          aria-label={`Delete ${item.title}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Image Lightbox Modal */}
      {previewImage && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 sm:p-6"
          onClick={() => setPreviewImage(null)}
          role="dialog"
          aria-modal="true"
          aria-label={previewImage.name}
        >
          <div
            className="w-full max-w-4xl rounded-2xl border border-slate-700/70 bg-[#0e1628] overflow-hidden shadow-2xl flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-800">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white truncate">
                  {previewImage.name}
                </p>
                <p className="text-xs text-slate-400 tabular-nums">
                  {previewImage.size ? `${previewImage.size} · ` : ""}
                  {formatLibraryDate(previewImage.createdAt)}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {onAnimateImage && (
                  <button
                    type="button"
                    onClick={() => handleOpenAnimateDialog(previewImage)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#C96A3D]/60 bg-[#C96A3D]/15 hover:bg-[#C96A3D] text-[#fdba74] hover:text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Film className="w-3.5 h-3.5" />
                    <span>Animate Video</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => downloadImageAsset(previewImage)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const targetId = previewImage.id;
                    setPreviewImage(null);
                    onDeleteImage(targetId);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewImage(null)}
                  className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                  aria-label="Close preview"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 flex items-center justify-center bg-[#060a14] p-4 overflow-auto">
              <img
                src={previewImage.url}
                alt={previewImage.name}
                referrerPolicy="no-referrer"
                className="max-w-full max-h-[72vh] object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}

      {/* Animate Image to 8s HD Video Modal */}
      {animateTargetImage && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => {
            if (!isAnimatingImage) setAnimateTargetImage(null);
          }}
          role="dialog"
          aria-modal="true"
          aria-label="Animate Image to Video"
        >
          <form
            onSubmit={(e) => void handleConfirmAnimateImage(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-slate-700/70 bg-[#0e1628] overflow-hidden shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#C96A3D]/15 text-[#C96A3D] flex items-center justify-center shrink-0">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-white truncate">
                    Animate Image to 8s HD MP4
                  </h3>
                  <p className="text-xs text-slate-400 truncate">
                    {animateTargetImage.name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isAnimatingImage}
                onClick={() => setAnimateTargetImage(null)}
                className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
                aria-label="Close animate dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="aspect-video w-full rounded-xl overflow-hidden bg-[#060a14] border border-slate-800">
              <img
                src={animateTargetImage.url}
                alt={animateTargetImage.name}
                className="w-full h-full object-contain"
              />
            </div>

            <div className="space-y-2">
              <label
                htmlFor="animate-image-prompt"
                className="block text-xs font-medium text-slate-300"
              >
                Motion & Atmosphere Prompt
              </label>
              <input
                id="animate-image-prompt"
                type="text"
                value={animatePrompt}
                onChange={(e) => setAnimatePrompt(e.target.value)}
                placeholder="Describe camera movement, lighting, and atmosphere..."
                disabled={isAnimatingImage}
                className="w-full rounded-xl border border-slate-700 bg-[#080d1a] px-3.5 py-2.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#C96A3D]"
              />
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {ANIMATE_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={isAnimatingImage}
                    onClick={() => setAnimatePrompt(preset)}
                    className="text-[11px] px-2.5 py-1 rounded-lg border border-slate-700/80 bg-slate-800/60 hover:border-[#C96A3D]/60 text-slate-300 hover:text-white transition-colors cursor-pointer text-left"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            {animateError && (
              <p className="text-xs text-rose-400">{animateError}</p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isAnimatingImage}
                onClick={() => setAnimateTargetImage(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-700 text-xs font-medium text-slate-300 hover:text-white hover:border-slate-600 transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isAnimatingImage}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#C96A3D] hover:bg-[#b55c32] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-65 whitespace-nowrap shrink-0"
              >
                {isAnimatingImage ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Planning Motion...</span>
                  </>
                ) : (
                  <>
                    <Film className="w-3.5 h-3.5" />
                    <span>Generate 8s Video</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Video Preview Modal */}
      {previewVideo && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 sm:p-6"
          onClick={() => setPreviewVideo(null)}
          role="dialog"
          aria-modal="true"
          aria-label={previewVideo.title}
        >
          <div
            className="w-full max-w-3xl rounded-2xl border border-slate-700/70 bg-[#0e1628] overflow-hidden shadow-2xl p-4 sm:p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-white truncate">
                  {previewVideo.title}
                </h3>
                {previewVideo.prompt && (
                  <p className="text-xs text-slate-400 truncate mt-0.5">
                    {previewVideo.prompt}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const targetId = previewVideo.id;
                    setPreviewVideo(null);
                    onDeleteVideo(targetId);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewVideo(null)}
                  className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                  aria-label="Close video preview"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex justify-center">
              <VideoGenerationCard
                videoGeneration={toCardModel(previewVideo)}
                libraryImages={images}
                onUpdateState={(patch) => {
                  if (patch.mimeType) {
                    onUpdateVideoMime?.(previewVideo.id, patch.mimeType);
                  }
                  if (patch.status === "ready") {
                    setVideoRenderTick((v) => v + 1);
                  }
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Study Pack & Reel Project Preview Modals */}
      {previewStudy && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-2 sm:p-6"
          onClick={() => setPreviewStudyId(null)}
          role="dialog"
          aria-modal="true"
          aria-label={previewStudy.title}
        >
          <div
            className="w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-2xl shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <StudyCoachCard
              pack={previewStudy}
              goalProfile={studyGoalProfile}
              onUpdatePack={(next) => onUpdateStudyPack?.(next)}
              onRecordReview={onRecordStudyReview}
              onAskCoach={
                onAskStudyCoach
                  ? (prompt) => {
                      setPreviewStudyId(null);
                      onClose();
                      onAskStudyCoach(prompt);
                    }
                  : undefined
              }
            />
          </div>
        </div>
      )}

      {previewReel && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-2 sm:p-5"
          onClick={() => setPreviewReelId(null)}
          role="dialog"
          aria-modal="true"
          aria-label={previewReel.title}
        >
          <div
            className="w-full max-w-6xl max-h-[92vh] overflow-y-auto rounded-2xl shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <ReelScriptCard
              project={previewReel}
              onUpdateProject={(next) => onUpdateReelProject?.(next)}
              onOpenInVideoStudio={
                onOpenReelInVideoStudio
                  ? (prompt) => {
                      setPreviewReelId(null);
                      onClose();
                      onOpenReelInVideoStudio(prompt);
                    }
                  : undefined
              }
            />
          </div>
        </div>
      )}
    </div>
  );
}
