/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Download,
  Film,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { ReelProject, ReelSceneBeat } from "../types";
import {
  buildReelPlainTextScript,
  downloadReelSrtFile,
  formatTimecode,
  recalcLocalSceneTimings,
} from "../utils/reelExport";
import { getAuthHeaders } from "../utils/safeFetch";
import { copyToClipboard } from "../utils/storage";

interface ReelScriptCardProps {
  project: ReelProject;
  onUpdateProject: (next: ReelProject) => void;
  onOpenInVideoStudio?: (prompt: string) => void;
  defaultExpanded?: boolean;
}

const SPEED_OPTIONS = [0.75, 1, 1.25] as const;

export function ReelScriptCard({
  project,
  onUpdateProject,
  onOpenInVideoStudio,
  defaultExpanded = false,
}: ReelScriptCardProps) {
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);
  const [copied, setCopied] = useState(false);
  const [rewritingSceneId, setRewritingSceneId] = useState<string | null>(null);
  const [rewriteError, setRewriteError] = useState<{
    sceneId: string;
    message: string;
  } | null>(null);

  // Live 9:16 Teleprompter playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState<(typeof SPEED_OPTIONS)[number]>(1);
  const lastTickRef = useRef<number | null>(null);

  const timedScenes = useMemo(
    () => recalcLocalSceneTimings(project.scenes || []),
    [project.scenes]
  );

  const totalDurationSec = useMemo(() => {
    if (timedScenes.length === 0) return project.durationSec || 30;
    return timedScenes[timedScenes.length - 1].endSec;
  }, [timedScenes, project.durationSec]);

  const activeHook = useMemo(
    () =>
      (project.hooks || []).find((h) => h.id === project.selectedHookId) ||
      (project.hooks || [])[0] ||
      null,
    [project.hooks, project.selectedHookId]
  );

  const activeSceneIndex = useMemo(() => {
    if (timedScenes.length === 0) return 0;
    const found = timedScenes.findIndex(
      (s) => elapsedSec >= s.startSec && elapsedSec < s.endSec
    );
    return found === -1 ? timedScenes.length - 1 : found;
  }, [elapsedSec, timedScenes]);

  const activeScene = timedScenes[activeSceneIndex] || null;

  useEffect(() => {
    if (!isPlaying) {
      lastTickRef.current = null;
      return;
    }
    const id = window.setInterval(() => {
      const now = performance.now();
      if (lastTickRef.current === null) {
        lastTickRef.current = now;
        return;
      }
      const deltaSec = ((now - lastTickRef.current) / 1000) * playbackSpeed;
      lastTickRef.current = now;
      setElapsedSec((prev) => {
        const next = prev + deltaSec;
        if (next >= totalDurationSec) {
          setIsPlaying(false);
          return 0;
        }
        return next;
      });
    }, 80);
    return () => window.clearInterval(id);
  }, [isPlaying, playbackSpeed, totalDurationSec]);

  useEffect(() => {
    if (!isExpanded) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsExpanded(false);
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [isExpanded]);

  const commitProject = useCallback(
    (patch: Partial<ReelProject>, nextScenes?: ReelSceneBeat[]) => {
      const scenes = nextScenes
        ? recalcLocalSceneTimings(nextScenes)
        : timedScenes;
      onUpdateProject({
        ...project,
        ...patch,
        scenes,
        updatedAt: new Date().toISOString(),
      });
    },
    [onUpdateProject, project, timedScenes]
  );

  const handleSelectHook = (hookId: string) => {
    commitProject({ selectedHookId: hookId });
  };

  const handleUpdateHookText = (hookId: string, text: string) => {
    const nextHooks = (project.hooks || []).map((h) =>
      h.id === hookId ? { ...h, text } : h
    );
    commitProject({ hooks: nextHooks });
  };

  const handleUpdateSceneField = (
    sceneId: string,
    field: keyof Pick<
      ReelSceneBeat,
      "voiceover" | "onScreenText" | "visualDirection" | "audioCue"
    >,
    value: string
  ) => {
    const nextScenes = timedScenes.map((s) =>
      s.id === sceneId ? { ...s, [field]: value } : s
    );
    commitProject({}, nextScenes);
  };

  const handleStepDuration = (sceneId: string, delta: number) => {
    const nextScenes = timedScenes.map((s) => {
      if (s.id !== sceneId) return s;
      const dur = Math.max(2, Math.min(20, Math.round(s.endSec - s.startSec) + delta));
      return { ...s, endSec: s.startSec + dur };
    });
    commitProject({}, nextScenes);
  };

  const handleMoveScene = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= timedScenes.length) return;
    const copy = [...timedScenes];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    commitProject({}, copy);
  };

  const handleDeleteScene = (sceneId: string) => {
    if (timedScenes.length <= 1) return;
    commitProject(
      {},
      timedScenes.filter((s) => s.id !== sceneId)
    );
  };

  const handleAddScene = () => {
    const lastEnd = timedScenes[timedScenes.length - 1]?.endSec ?? 0;
    const newScene: ReelSceneBeat = {
      id: `scene-${Date.now().toString(36)}`,
      startSec: lastEnd,
      endSec: lastEnd + 4,
      voiceover: "",
      onScreenText: "Key point",
      visualDirection: "Medium shot, natural light",
      audioCue: "Subtle transition whoosh",
    };
    commitProject({}, [...timedScenes, newScene]);
  };

  const handleRewriteScene = async (scene: ReelSceneBeat) => {
    setRewritingSceneId(scene.id);
    setRewriteError(null);
    try {
      const headers = await getAuthHeaders({ "Content-Type": "application/json" });
      const res = await fetch("/api/reels/rewrite-scene", {
        method: "POST",
        headers,
        body: JSON.stringify({
          scene,
          instruction: "Make this scene punchier, sharper, and higher retention for short-form video.",
          tone: project.tone,
          language: project.language,
          topic: project.topic || project.title,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || "Could not rewrite scene right now.");
      }
      const nextScenes = timedScenes.map((s) =>
        s.id === scene.id
          ? {
              ...s,
              voiceover:
                typeof data.voiceover === "string" && data.voiceover.trim()
                  ? data.voiceover.trim()
                  : s.voiceover,
              onScreenText:
                typeof data.onScreenText === "string" && data.onScreenText.trim()
                  ? data.onScreenText.trim()
                  : s.onScreenText,
              visualDirection:
                typeof data.visualDirection === "string" &&
                data.visualDirection.trim()
                  ? data.visualDirection.trim()
                  : s.visualDirection,
              audioCue:
                typeof data.audioCue === "string" && data.audioCue.trim()
                  ? data.audioCue.trim()
                  : s.audioCue,
            }
          : s
      );
      commitProject({}, nextScenes);
    } catch (err: any) {
      setRewriteError({
        sceneId: scene.id,
        message: err?.message || "Rewrite failed. Please try again.",
      });
    } finally {
      setRewritingSceneId(null);
    }
  };

  const handleCopyScript = async () => {
    const ok = await copyToClipboard(
      buildReelPlainTextScript({ ...project, scenes: timedScenes })
    );
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleOpenInVideoStudio = () => {
    if (!onOpenInVideoStudio) return;
    const summaryBeats = timedScenes
      .slice(0, 4)
      .map((s, idx) => `Scene ${idx + 1}: ${s.visualDirection}`)
      .join(" | ");
    onOpenInVideoStudio(
      `Create a vertical 9:16 ${project.platform} visual video for "${project.title}". Tone: ${project.tone}. ${summaryBeats}`
    );
  };

  const progressPct =
    totalDurationSec > 0 ? Math.min(100, (elapsedSec / totalDurationSec) * 100) : 0;

  const renderContent = (expanded: boolean) => (
    <div
      className={`flex flex-col ${
        expanded
          ? "h-full bg-white dark:bg-[#1E1D1B]"
          : "rounded-2xl border border-slate-200/90 dark:border-[#3A3835]/90 bg-white dark:bg-[#262624] overflow-hidden"
      }`}
    >
      {/* Header */}
      <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-slate-200/80 dark:border-[#3A3835]/80 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-[16px] font-semibold tracking-tight text-slate-900 dark:text-slate-100 leading-snug truncate">
            {project.title}
          </h3>
          <p className="mt-1 text-[12px] text-slate-500 dark:text-[#A8A49B] flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span className="font-medium text-[#C96A3D]">{project.platform}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{totalDurationSec}s</span>
            <span aria-hidden="true">·</span>
            <span>{project.tone}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {timedScenes.length} scenes
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleCopyScript}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#4A4742] text-[12px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#302F2C] transition-colors cursor-pointer"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copied ? "Copied" : "Copy Script"}</span>
          </button>

          <button
            type="button"
            onClick={() => downloadReelSrtFile({ ...project, scenes: timedScenes })}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#4A4742] text-[12px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#302F2C] transition-colors cursor-pointer"
            title="Download synced .srt subtitles"
          >
            <Download className="w-3.5 h-3.5" />
            <span>.srt</span>
          </button>

          {onOpenInVideoStudio && (
            <button
              type="button"
              onClick={handleOpenInVideoStudio}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b85e33] text-white text-[12px] font-medium transition-colors cursor-pointer"
            >
              <Film className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Video Studio</span>
            </button>
          )}

          {!expanded ? (
            <button
              type="button"
              onClick={() => setIsExpanded(true)}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#302F2C] transition-colors cursor-pointer"
              title="Open fullscreen editor"
              aria-label="Open fullscreen reel editor"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setIsExpanded(false)}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#302F2C] transition-colors cursor-pointer"
              aria-label="Close fullscreen reel editor"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Main Two-Zone Editor */}
      <div
        className={`grid grid-cols-1 lg:grid-cols-12 ${
          expanded ? "flex-1 min-h-0 overflow-hidden" : ""
        }`}
      >
        {/* Left Zone: Hooks + Editable Scene Timeline + Caption */}
        <div
          className={`lg:col-span-7 p-4 sm:p-5 space-y-5 lg:border-r border-slate-200/80 dark:border-[#3A3835]/80 ${
            expanded ? "overflow-y-auto" : "max-h-[580px] overflow-y-auto"
          }`}
        >
          {/* A/B/C Hooks */}
          {(project.hooks || []).length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#A8A49B]">
                  Opening Hooks (0–3s)
                </span>
                <div className="flex items-center gap-3">
                  {project.hooks.map((h) => {
                    const active = activeHook?.id === h.id;
                    return (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => handleSelectHook(h.id)}
                        className={`text-[12px] font-medium pb-0.5 transition-colors cursor-pointer ${
                          active
                            ? "text-[#C96A3D] border-b border-[#C96A3D]"
                            : "text-slate-500 dark:text-[#A8A49B] hover:text-slate-800 dark:hover:text-slate-200"
                        }`}
                      >
                        Hook {h.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {activeHook && (
                <div className="space-y-1">
                  <p className="text-[11.5px] text-slate-500 dark:text-[#A8A49B]">
                    Angle: <span className="font-medium">{activeHook.angle}</span>
                  </p>
                  <textarea
                    rows={2}
                    value={activeHook.text}
                    onChange={(e) =>
                      handleUpdateHookText(activeHook.id, e.target.value)
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-[#4A4742]/80 bg-slate-50/60 dark:bg-[#1E1D1B] px-3 py-2 text-[13.5px] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#C96A3D]/35 resize-none"
                  />
                </div>
              )}
            </div>
          )}

          {/* Scene Timeline */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#A8A49B]">
                Scene-by-Scene Script
              </span>
              <button
                type="button"
                onClick={handleAddScene}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-[#C96A3D] hover:underline cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Scene</span>
              </button>
            </div>

            <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
              {timedScenes.map((scene, idx) => {
                const dur = Math.max(2, Math.round(scene.endSec - scene.startSec));
                const isActiveScene = idx === activeSceneIndex && isPlaying;
                const isRewriting = rewritingSceneId === scene.id;
                const hasError = rewriteError?.sceneId === scene.id;

                return (
                  <div
                    key={scene.id}
                    className={`py-3.5 first:pt-1 space-y-2.5 transition-colors ${
                      isActiveScene ? "bg-[#C96A3D]/[0.04] -mx-2 px-2 rounded-lg" : ""
                    }`}
                  >
                    {/* Scene Meta Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setElapsedSec(scene.startSec);
                          setIsPlaying(false);
                        }}
                        className="flex items-center gap-2 text-left cursor-pointer group"
                      >
                        <span className="font-mono tabular-nums text-[12px] font-semibold text-[#C96A3D]">
                          {formatTimecode(scene.startSec)}–{formatTimecode(scene.endSec)}
                        </span>
                        <span className="text-[12px] text-slate-500 dark:text-[#A8A49B] group-hover:text-slate-800 dark:group-hover:text-slate-200">
                          Scene {idx + 1}
                        </span>
                      </button>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleRewriteScene(scene)}
                          disabled={isRewriting}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] font-medium text-[#C96A3D] hover:bg-[#C96A3D]/10 disabled:opacity-60 transition-colors cursor-pointer"
                          title="AI rewrite to make this scene punchier"
                        >
                          {isRewriting ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3" />
                          )}
                          <span>{isRewriting ? "Rewriting..." : "Make Punchier"}</span>
                        </button>

                        <div className="inline-flex items-center border border-slate-200 dark:border-[#4A4742] rounded-md text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300 ml-1">
                          <button
                            type="button"
                            onClick={() => handleStepDuration(scene.id, -1)}
                            className="px-1.5 py-0.5 hover:bg-slate-100 dark:hover:bg-[#302F2C] cursor-pointer"
                            aria-label="Decrease scene duration"
                          >
                            -
                          </button>
                          <span className="px-1">{dur}s</span>
                          <button
                            type="button"
                            onClick={() => handleStepDuration(scene.id, 1)}
                            className="px-1.5 py-0.5 hover:bg-slate-100 dark:hover:bg-[#302F2C] cursor-pointer"
                            aria-label="Increase scene duration"
                          >
                            +
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleMoveScene(idx, -1)}
                          disabled={idx === 0}
                          className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30 cursor-pointer"
                          aria-label="Move scene up"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveScene(idx, 1)}
                          disabled={idx === timedScenes.length - 1}
                          className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30 cursor-pointer"
                          aria-label="Move scene down"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteScene(scene.id)}
                          disabled={timedScenes.length <= 1}
                          className="p-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 disabled:opacity-30 cursor-pointer"
                          aria-label="Delete scene"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {hasError && rewriteError && (
                      <div className="flex items-center justify-between gap-2 text-[12px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 rounded-lg px-2.5 py-1.5">
                        <span className="inline-flex items-center gap-1.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          {rewriteError.message}
                        </span>
                        <button
                          type="button"
                          onClick={() => setRewriteError(null)}
                          className="text-rose-500 hover:text-rose-800 cursor-pointer"
                          aria-label="Dismiss error"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    {/* Voiceover */}
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-slate-500 dark:text-[#A8A49B]">
                        Voiceover
                      </label>
                      <textarea
                        rows={2}
                        value={scene.voiceover}
                        onChange={(e) =>
                          handleUpdateSceneField(
                            scene.id,
                            "voiceover",
                            e.target.value
                          )
                        }
                        placeholder="Exact spoken words for this scene..."
                        className="w-full rounded-lg border border-slate-200 dark:border-[#4A4742]/80 bg-white dark:bg-[#1E1D1B] px-2.5 py-1.5 text-[13px] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#C96A3D]/30 resize-none"
                      />
                    </div>

                    {/* Caption + Shot + Audio */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="space-y-1">
                        <label className="text-[11px] font-medium text-slate-500 dark:text-[#A8A49B]">
                          On-screen text
                        </label>
                        <input
                          type="text"
                          value={scene.onScreenText}
                          onChange={(e) =>
                            handleUpdateSceneField(
                              scene.id,
                              "onScreenText",
                              e.target.value
                            )
                          }
                          className="w-full rounded-md border border-slate-200 dark:border-[#4A4742]/80 bg-white dark:bg-[#1E1D1B] px-2 py-1 text-[12px] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#C96A3D]/30"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] font-medium text-slate-500 dark:text-[#A8A49B]">
                          Visual / Shot
                        </label>
                        <input
                          type="text"
                          value={scene.visualDirection}
                          onChange={(e) =>
                            handleUpdateSceneField(
                              scene.id,
                              "visualDirection",
                              e.target.value
                            )
                          }
                          className="w-full rounded-md border border-slate-200 dark:border-[#4A4742]/80 bg-white dark:bg-[#1E1D1B] px-2 py-1 text-[12px] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#C96A3D]/30"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] font-medium text-slate-500 dark:text-[#A8A49B]">
                          Audio / SFX
                        </label>
                        <input
                          type="text"
                          value={scene.audioCue}
                          onChange={(e) =>
                            handleUpdateSceneField(
                              scene.id,
                              "audioCue",
                              e.target.value
                            )
                          }
                          className="w-full rounded-md border border-slate-200 dark:border-[#4A4742]/80 bg-white dark:bg-[#1E1D1B] px-2 py-1 text-[12px] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#C96A3D]/30"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* CTA + Post Caption + Hashtags */}
          <div className="pt-3 border-t border-slate-200/80 dark:border-[#3A3835]/80 space-y-3">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#A8A49B]">
                CTA Line
              </label>
              <input
                type="text"
                value={project.ctaLine}
                onChange={(e) => commitProject({ ctaLine: e.target.value })}
                className="w-full rounded-lg border border-slate-200 dark:border-[#4A4742]/80 bg-white dark:bg-[#1E1D1B] px-3 py-1.5 text-[13px] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#C96A3D]/30"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#A8A49B]">
                Post Caption
              </label>
              <textarea
                rows={2}
                value={project.postCaption}
                onChange={(e) => commitProject({ postCaption: e.target.value })}
                className="w-full rounded-lg border border-slate-200 dark:border-[#4A4742]/80 bg-white dark:bg-[#1E1D1B] px-3 py-1.5 text-[13px] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#C96A3D]/30 resize-none"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#A8A49B]">
                Hashtags
              </label>
              <input
                type="text"
                value={(project.hashtags || []).join(" ")}
                onChange={(e) => {
                  const tags = e.target.value
                    .split(/[\s,]+/)
                    .map((t) => t.trim())
                    .filter(Boolean)
                    .map((t) => (t.startsWith("#") ? t : `#${t}`));
                  commitProject({ hashtags: tags });
                }}
                placeholder="#imbris #reels #creator"
                className="w-full rounded-lg border border-slate-200 dark:border-[#4A4742]/80 bg-white dark:bg-[#1E1D1B] px-3 py-1.5 text-[12.5px] font-mono text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-[#C96A3D]/30"
              />
            </div>
          </div>
        </div>

        {/* Right Zone: Live 9:16 Teleprompter & Caption Preview */}
        <div
          className={`lg:col-span-5 p-4 sm:p-5 bg-slate-50/70 dark:bg-[#090F1D] flex flex-col items-center justify-center gap-4 ${
            expanded ? "overflow-y-auto" : ""
          }`}
        >
          <div className="w-full max-w-[270px] aspect-[9/16] rounded-[24px] border border-slate-800 bg-[#0A0F1A] text-white overflow-hidden flex flex-col justify-between p-4 relative shadow-lg">
            {/* Subtle top viewfinder bar */}
            <div className="space-y-2 z-10">
              <div className="h-[2px] w-full bg-white/15 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#C96A3D] transition-all duration-100"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-white/65">
                <span>
                  Scene {activeSceneIndex + 1}/{Math.max(1, timedScenes.length)}
                </span>
                <span>
                  {formatTimecode(elapsedSec)} / {formatTimecode(totalDurationSec)}
                </span>
              </div>
              {activeScene?.visualDirection && (
                <p className="text-[11px] leading-snug text-white/55 line-clamp-2">
                  Shot: {activeScene.visualDirection}
                </p>
              )}
            </div>

            {/* Center Caption Overlay */}
            <div className="my-auto py-4 text-center z-10">
              <AnimatePresence mode="wait">
                <motion.div
                  key={`${activeScene?.id || "empty"}-${activeHook?.id || "h"}`}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.16 }}
                  className="space-y-3"
                >
                  {activeSceneIndex === 0 && activeHook && (
                    <p className="text-[11px] uppercase tracking-wider font-semibold text-[#E89B75]">
                      Hook {activeHook.label} · {activeHook.angle}
                    </p>
                  )}
                  <p className="text-[20px] font-bold tracking-tight leading-tight text-white drop-shadow-sm">
                    {activeScene?.onScreenText || project.title}
                  </p>
                </motion.div>
              </AnimatePresence>
            </div>

            {/* Bottom Teleprompter Voiceover */}
            <div className="z-10 pt-3 border-t border-white/10 space-y-1.5">
              <p className="text-[12.5px] leading-relaxed text-white/85 max-h-[96px] overflow-y-auto">
                {activeSceneIndex === 0 && activeHook
                  ? activeHook.text
                  : activeScene?.voiceover || "Select play to preview teleprompter."}
              </p>
              {activeScene?.audioCue && (
                <p className="text-[10.5px] font-mono text-white/45 truncate">
                  SFX: {activeScene.audioCue}
                </p>
              )}
            </div>
          </div>

          {/* Playback Controls */}
          <div className="w-full max-w-[270px] flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setIsPlaying((p) => !p)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b85e33] text-white text-[12.5px] font-medium cursor-pointer"
              >
                {isPlaying ? (
                  <Pause className="w-3.5 h-3.5" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                <span>{isPlaying ? "Pause" : "Preview"}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setElapsedSec(0);
                }}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-[#4A4742] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#302F2C] cursor-pointer"
                aria-label="Restart teleprompter"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-1 text-[11.5px] font-mono tabular-nums">
              {SPEED_OPTIONS.map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => setPlaybackSpeed(spd)}
                  className={`px-1.5 py-1 rounded-md cursor-pointer transition-colors ${
                    playbackSpeed === spd
                      ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold"
                      : "text-slate-500 dark:text-[#A8A49B] hover:bg-slate-200/70 dark:hover:bg-[#302F2C]"
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {renderContent(false)}

      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-[120] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-5"
            onClick={() => setIsExpanded(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 10 }}
              transition={{ type: "spring", stiffness: 380, damping: 32 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-6xl h-[92vh] max-h-[860px] rounded-2xl overflow-hidden border border-slate-200 dark:border-[#3A3835] shadow-2xl bg-white dark:bg-[#1E1D1B]"
            >
              {renderContent(true)}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
