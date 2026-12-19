/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from "react";
import {
  Download,
  Film,
  Loader2,
  RotateCw,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from "lucide-react";
import type {
  CinematicAudioMood,
  CinematicVideoBeat,
  CinematicVideoSpec,
  MessageVideoGeneration,
} from "../types";
import { renderCinematicVideoToBlob } from "../utils/cinematicVideoRenderer";
import { getAuthHeaders } from "../utils/safeFetch";

const cinematicBlobCache = new Map<
  string,
  { url: string; mimeType: string; ext: "mp4" | "webm"; hasAudio: boolean }
>();

const AUDIO_MOOD_OPTIONS: Array<{ id: CinematicAudioMood; label: string }> = [
  { id: "mountain_wind", label: "Mountain Wind" },
  { id: "soft_rain", label: "Soft Rain" },
  { id: "night_city", label: "Night City" },
  { id: "ocean_waves", label: "Ocean Waves" },
  { id: "golden_pad", label: "Golden Pad" },
  { id: "forest_breeze", label: "Forest Breeze" },
  { id: "silence", label: "Silent" },
];

interface CinematicVideoCardProps {
  videoGeneration: MessageVideoGeneration;
  onUpdateState?: (patch: Partial<MessageVideoGeneration>) => void;
}

export function CinematicVideoCard({
  videoGeneration,
  onUpdateState,
}: CinematicVideoCardProps) {
  const initialSpec = videoGeneration.cinematicSpec!;
  const cached = cinematicBlobCache.get(videoGeneration.id);

  const [spec, setSpec] = useState<CinematicVideoSpec>(initialSpec);
  const [videoUrl, setVideoUrl] = useState<string>(cached?.url || "");
  const [videoExt, setVideoExt] = useState<"mp4" | "webm">(cached?.ext || "mp4");
  const [hasAudioTrack, setHasAudioTrack] = useState<boolean>(
    cached?.hasAudio ?? initialSpec.audioPlan.enabled
  );
  const [renderStatus, setRenderStatus] = useState<"idle" | "rendering" | "ready" | "error">(
    cached?.url ? "ready" : "idle"
  );
  const [progressPct, setProgressPct] = useState<number>(cached?.url ? 100 : 0);
  const [progressText, setProgressText] = useState<string>("");
  const [errorMessage, setErrorMessage] = useState<string>(videoGeneration.errorMessage || "");

  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [showDrawer, setShowDrawer] = useState<boolean>(false);
  const [regeneratingBeatId, setRegeneratingBeatId] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const startedRef = useRef<boolean>(false);

  const runRender = async (nextSpec: CinematicVideoSpec) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setRenderStatus("rendering");
    setProgressPct(2);
    setProgressText("Preparing scenes...");
    setErrorMessage("");

    try {
      const result = await renderCinematicVideoToBlob({
        spec: nextSpec,
        signal: controller.signal,
        onProgress: (pct, text) => {
          setProgressPct(pct);
          setProgressText(text);
        },
      });
      if (controller.signal.aborted) return;

      const prevCached = cinematicBlobCache.get(videoGeneration.id);
      if (prevCached?.url?.startsWith("blob:")) {
        try {
          URL.revokeObjectURL(prevCached.url);
        } catch {}
      }

      const nextUrl = URL.createObjectURL(result.blob);
      cinematicBlobCache.set(videoGeneration.id, {
        url: nextUrl,
        mimeType: result.mimeType,
        ext: result.extension,
        hasAudio: result.hasAudio,
      });

      setVideoUrl(nextUrl);
      setVideoExt(result.extension);
      setHasAudioTrack(result.hasAudio);
      setRenderStatus("ready");
      setProgressPct(100);
      setProgressText("");

      onUpdateState?.({
        cinematicSpec: nextSpec,
        status: "ready",
        progressPct: 100,
        mimeType: result.mimeType,
        errorMessage: undefined,
      });
    } catch (err: any) {
      if (err?.name === "AbortError" || controller.signal.aborted) return;
      const msg = err?.message || "Video encoding failed.";
      setRenderStatus("error");
      setErrorMessage(msg);
      onUpdateState?.({ status: "error", errorMessage: msg });
    }
  };

  useEffect(() => {
    if (!cached?.url && !startedRef.current) {
      startedRef.current = true;
      void runRender(initialSpec);
    }
    return () => {
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoGeneration.id]);

  const handleDownload = () => {
    if (!videoUrl) return;
    const safeName =
      (spec.title || "imbris-video")
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48) || "imbris-video";
    const a = document.createElement("a");
    a.href = videoUrl;
    a.download = `${safeName}.${videoExt}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleSeekToBeat = (beatIndex: number) => {
    const vid = videoRef.current;
    if (!vid) return;
    const readyBeats = spec.beats.filter((b) => b.status === "ready");
    const pos = readyBeats.findIndex((b) => b.index === beatIndex);
    if (pos === -1 || readyBeats.length === 0) return;
    const t = (pos / readyBeats.length) * spec.durationSec;
    vid.currentTime = Math.max(0, Math.min(spec.durationSec - 0.1, t));
    vid.play().catch(() => {});
  };

  const handleRegenerateBeat = async (beat: CinematicVideoBeat) => {
    setRegeneratingBeatId(beat.id);
    setErrorMessage("");
    try {
      const headers = await getAuthHeaders({ "Content-Type": "application/json" });
      const resp = await fetch("/api/video/regenerate-beat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          prompt: beat.prompt,
          visualBible: spec.visualBible,
          aspectRatio: spec.aspectRatio,
          quality: spec.quality,
          seed: Math.floor(Math.random() * 2_000_000_000),
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data?.imageDataUrl) {
        throw new Error(data?.error || "Could not regenerate scene frame.");
      }

      const nextBeats = spec.beats.map((b) =>
        b.id === beat.id
          ? {
              ...b,
              imageDataUrl: data.imageDataUrl,
              mimeType: data.mimeType,
              seed: data.seed,
              sourceEngine: data.sourceEngine,
              status: "ready" as const,
              errorMessage: undefined,
            }
          : b
      );
      const nextSpec: CinematicVideoSpec = { ...spec, beats: nextBeats };
      setSpec(nextSpec);
      await runRender(nextSpec);
    } catch (err: any) {
      setErrorMessage(err?.message || "Failed to regenerate scene frame.");
    } finally {
      setRegeneratingBeatId(null);
    }
  };

  const aspectClass =
    spec.aspectRatio === "9:16"
      ? "aspect-[9/16] max-w-[320px]"
      : spec.aspectRatio === "1:1"
      ? "aspect-square max-w-[460px]"
      : "aspect-video max-w-[680px]";

  const failedBeatsCount = spec.beats.filter((b) => b.status === "error").length;

  return (
    <div
      id={`cinematic-video-card-${videoGeneration.id}`}
      className="mt-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e] overflow-hidden max-w-2xl"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <Film className="w-4 h-4 text-[#C96A3D] shrink-0" />
            <h4 className="text-[13.5px] font-semibold text-slate-900 dark:text-slate-100 truncate">
              {spec.title}
            </h4>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>{spec.width}×{spec.height}</span>
            <span aria-hidden="true">·</span>
            <span>{spec.fps}fps</span>
            <span aria-hidden="true">·</span>
            <span>{spec.durationSec}s</span>
            <span aria-hidden="true">·</span>
            <span className="font-sans uppercase">{videoExt}</span>
            {hasAudioTrack && spec.audioPlan.enabled && spec.audioPlan.mood !== "silence" && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-sans text-[#C96A3D] font-medium">Audio Synced</span>
              </>
            )}
            {spec.startingImageUsed && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-sans">Image-to-Video</span>
              </>
            )}
          </div>
        </div>

        {videoUrl && (
          <button
            type="button"
            onClick={() => {
              const next = !isMuted;
              setIsMuted(next);
              if (videoRef.current) videoRef.current.muted = next;
            }}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            title={isMuted ? "Unmute audio" : "Mute audio"}
            aria-label={isMuted ? "Unmute video audio" : "Mute video audio"}
          >
            {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        )}
      </div>

      {/* Video Player Viewport */}
      <div className="p-3 sm:p-4 bg-slate-50/70 dark:bg-[#0b1222]">
        <div
          className={`relative mx-auto w-full ${aspectClass} rounded-xl overflow-hidden border border-slate-200/80 dark:border-slate-800 bg-slate-950`}
        >
          {videoUrl ? (
            <video
              ref={videoRef}
              src={videoUrl}
              controls
              playsInline
              loop
              muted={isMuted}
              className="w-full h-full object-contain bg-black"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center gap-3 p-6 text-center text-slate-300">
              {renderStatus === "rendering" ? (
                <>
                  <Loader2 className="w-7 h-7 text-[#C96A3D] animate-spin" />
                  <div className="space-y-1">
                    <div className="text-xs font-medium text-white">
                      {progressText || "Rendering video..."}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-400">
                      {progressPct}%
                    </div>
                  </div>
                  <div className="w-48 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-[#C96A3D] transition-all duration-150"
                      style={{ width: `${Math.max(4, progressPct)}%` }}
                    />
                  </div>
                </>
              ) : (
                <div className="text-xs text-slate-400">Video preview unavailable</div>
              )}
            </div>
          )}

          {videoUrl && renderStatus === "rendering" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/75 backdrop-blur-[2px] text-white">
              <Loader2 className="w-6 h-6 text-[#C96A3D] animate-spin" />
              <span className="text-xs font-medium">{progressText || "Re-rendering..."}</span>
              <span className="text-[11px] font-mono tabular-nums text-slate-300">
                {progressPct}%
              </span>
            </div>
          )}
        </div>

        {/* Beat Timeline Markers */}
        {spec.beats.length > 1 && videoUrl && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {spec.beats.map((b) => (
              <button
                key={b.id}
                type="button"
                disabled={b.status !== "ready"}
                onClick={() => handleSeekToBeat(b.index)}
                className={`px-2.5 py-1 rounded-md border text-[10.5px] font-medium transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap ${
                  b.status === "ready"
                    ? "border-slate-200 dark:border-slate-700 bg-white dark:bg-[#162038] text-slate-600 dark:text-slate-300 hover:border-[#C96A3D]/60 hover:text-[#C96A3D]"
                    : "border-red-200 dark:border-red-900/50 text-red-500"
                }`}
              >
                <span className="font-mono tabular-nums mr-1">{b.index + 1}.</span>
                {b.title}
              </button>
            ))}
          </div>
        )}

        {failedBeatsCount > 0 && (
          <div className="mt-2.5 px-3 py-2 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-[11.5px] text-amber-800 dark:text-amber-200">
            {failedBeatsCount} scene frame{failedBeatsCount > 1 ? "s" : ""} hit a temporary free GPU limit — the video still rendered seamlessly from your ready frames. Open <strong>Studio &amp; Audio</strong> to retry any individual frame.
          </div>
        )}

        {errorMessage && (
          <div className="mt-2.5 px-3 py-2 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 flex items-center justify-between gap-2 text-xs text-red-700 dark:text-red-300">
            <span className="min-w-0 flex-1">{errorMessage}</span>
            <button
              type="button"
              onClick={() => void runRender(spec)}
              className="px-2.5 py-1 rounded-lg bg-red-600 text-white font-semibold hover:bg-red-700 cursor-pointer shrink-0"
            >
              Retry
            </button>
          </div>
        )}
      </div>

      {/* Action Bar */}
      <div className="px-3 sm:px-4 py-2.5 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void runRender(spec)}
            disabled={renderStatus === "rendering"}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#162038] text-[12px] font-medium text-slate-700 dark:text-slate-200 hover:border-[#C96A3D]/60 hover:text-[#C96A3D] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <RotateCw className={`w-3.5 h-3.5 ${renderStatus === "rendering" ? "animate-spin" : ""}`} />
            Re-render
          </button>
          <button
            type="button"
            onClick={() => setShowDrawer((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
              showDrawer
                ? "border-[#C96A3D] bg-[#C96A3D]/10 text-[#C96A3D]"
                : "border-slate-200 dark:border-slate-700 bg-white dark:bg-[#162038] text-slate-700 dark:text-slate-200 hover:border-[#C96A3D]/60 hover:text-[#C96A3D]"
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Studio &amp; Audio
          </button>
        </div>

        <button
          type="button"
          onClick={handleDownload}
          disabled={!videoUrl || renderStatus === "rendering"}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] text-white text-[12px] font-semibold transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          Download {videoExt.toUpperCase()}
        </button>
      </div>

      {/* Expandable Studio & Audio Drawer */}
      {showDrawer && (
        <div className="px-4 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#0d1426] space-y-4 text-[12px]">
          {/* Audio & Captions Controls (Instant local re-mux) */}
          <div className="space-y-2.5">
            <div className="font-semibold text-slate-800 dark:text-slate-100">
              Synced Audio &amp; Captions
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Ambient Soundscape
                </label>
                <select
                  value={spec.audioPlan.mood}
                  onChange={(e) => {
                    const mood = e.target.value as CinematicAudioMood;
                    setSpec((prev) => ({
                      ...prev,
                      audioPlan: {
                        ...prev.audioPlan,
                        mood,
                        enabled: mood !== "silence",
                      },
                    }));
                  }}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192e] px-2.5 py-1.5 text-[12px] text-slate-800 dark:text-slate-100"
                >
                  {AUDIO_MOOD_OPTIONS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  <span>Audio Volume</span>
                  <span className="font-mono tabular-nums">
                    {Math.round(spec.audioPlan.volume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(spec.audioPlan.volume * 100)}
                  onChange={(e) =>
                    setSpec((prev) => ({
                      ...prev,
                      audioPlan: {
                        ...prev.audioPlan,
                        volume: Number(e.target.value) / 100,
                      },
                    }))
                  }
                  className="w-full accent-[#C96A3D]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <label className="inline-flex items-center gap-2 text-[12px] text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={spec.captionsEnabled}
                  onChange={(e) =>
                    setSpec((prev) => ({ ...prev, captionsEnabled: e.target.checked }))
                  }
                  className="accent-[#C96A3D]"
                />
                Show subtle scene captions
              </label>

              <button
                type="button"
                onClick={() => void runRender(spec)}
                disabled={renderStatus === "rendering"}
                className="px-3.5 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] text-white text-[12px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                Apply &amp; Re-render
              </button>
            </div>
          </div>

          {/* Visual Consistency Lock */}
          <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 space-y-1">
            <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              Visual Consistency Lock
            </div>
            <p className="text-[11.5px] leading-relaxed text-slate-500 dark:text-slate-400">
              {spec.visualBible.subjectAnchor} — {spec.visualBible.styleLock}
            </p>
          </div>

          {/* Individual Scene Frames */}
          <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 space-y-2.5">
            <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              Scene Beats ({spec.beats.length})
            </div>
            <div className="space-y-2">
              {spec.beats.map((b) => (
                <div
                  key={b.id}
                  className="flex items-start gap-3 p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#11192e]"
                >
                  <div className="w-20 h-12 rounded-lg overflow-hidden bg-slate-200 dark:bg-slate-800 shrink-0 flex items-center justify-center">
                    {b.imageDataUrl ? (
                      <img
                        src={b.imageDataUrl}
                        alt={b.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Film className="w-4 h-4 text-slate-400" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[12px] text-slate-800 dark:text-slate-100 truncate">
                        {b.index + 1}. {b.title}
                      </span>
                      <span className="text-[10.5px] font-mono tabular-nums text-slate-400 shrink-0">
                        {b.tStart}s–{b.tEnd}s
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                      {b.prompt}
                    </p>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[10.5px] text-slate-400">
                      <span>
                        {b.cameraMove.replace("_", " ")} · {b.transition.replace("_", " ")} · {b.atmosphere}
                      </span>
                      {!b.isStartingFrame && (
                        <button
                          type="button"
                          onClick={() => void handleRegenerateBeat(b)}
                          disabled={regeneratingBeatId === b.id || renderStatus === "rendering"}
                          className="font-semibold text-[#C96A3D] hover:underline cursor-pointer disabled:opacity-40 whitespace-nowrap"
                        >
                          {regeneratingBeatId === b.id ? "Regenerating..." : "Regenerate frame"}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
