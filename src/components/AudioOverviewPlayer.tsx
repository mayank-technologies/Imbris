/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Headphones,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import { getAuthHeaders, safeParseJsonResponse } from "../utils/safeFetch";
import { stopNeuralVoice } from "../utils/neuralVoicePlayer";

export type OverviewLanguage = "en-IN" | "hi-IN" | "en-US";
export type OverviewLength = "short" | "standard";

interface TranscriptTurn {
  speaker: "Aarav" | "Meera";
  text: string;
}

interface CachedEpisode {
  title: string;
  audioUrl: string;
  blob: Blob;
  transcript: TranscriptTurn[];
  language: OverviewLanguage;
  length: OverviewLength;
  durationEstimateSec: number;
}

// Client-side LRU-style memory cache so replay & download never re-spend TTS quota
const MAX_EPISODE_CACHE = 16;
const episodeCache = new Map<string, CachedEpisode>();

function setCachedEpisode(key: string, ep: CachedEpisode) {
  const existing = episodeCache.get(key);
  if (existing && existing.audioUrl !== ep.audioUrl) {
    URL.revokeObjectURL(existing.audioUrl);
    episodeCache.delete(key);
  }
  episodeCache.set(key, ep);
  if (episodeCache.size > MAX_EPISODE_CACHE) {
    const oldestKey = episodeCache.keys().next().value;
    if (oldestKey) {
      const oldest = episodeCache.get(oldestKey);
      if (oldest) URL.revokeObjectURL(oldest.audioUrl);
      episodeCache.delete(oldestKey);
    }
  }
}

export function evictAudioOverviewCache(sourcePrefix: string) {
  for (const [key, ep] of Array.from(episodeCache.entries())) {
    if (key.startsWith(sourcePrefix)) {
      URL.revokeObjectURL(ep.audioUrl);
      episodeCache.delete(key);
    }
  }
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || "audio/wav" });
}

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

interface AudioOverviewPlayerProps {
  sourceKey: string;
  sourceType: "rag" | "chat";
  sourceTitle: string;
  docId?: string;
  sourceText?: string;
  onClose?: () => void;
  onNotice?: (msg: string) => void;
  autoStart?: boolean;
}

const LANG_OPTIONS: Array<{ id: OverviewLanguage; label: string }> = [
  { id: "en-IN", label: "English (IN)" },
  { id: "hi-IN", label: "Hindi" },
  { id: "en-US", label: "English (US)" },
];

const LENGTH_OPTIONS: Array<{ id: OverviewLength; label: string }> = [
  { id: "short", label: "Short (~1m)" },
  { id: "standard", label: "Standard (~2m)" },
];

const SPEED_OPTIONS = [0.8, 1, 1.25, 1.5];

export function AudioOverviewPlayer({
  sourceKey,
  sourceType,
  sourceTitle,
  docId,
  sourceText,
  onClose,
  onNotice,
  autoStart = false,
}: AudioOverviewPlayerProps) {
  const [language, setLanguage] = useState<OverviewLanguage>("en-IN");
  const [length, setLength] = useState<OverviewLength>("short");
  const [isGenerating, setIsGenerating] = useState(false);
  const [elapsedGenSec, setElapsedGenSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [episode, setEpisode] = useState<CachedEpisode | null>(() => {
    return episodeCache.get(`${sourceKey}|en-IN|short`) || null;
  });

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [showTranscript, setShowTranscript] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const autoStartedRef = useRef(false);

  const activeCacheKey = useMemo(
    () => `${sourceKey}|${language}|${length}`,
    [sourceKey, language, length]
  );

  // Sync cached episode when user switches language/length or sourceKey
  useEffect(() => {
    const cached = episodeCache.get(activeCacheKey) || null;
    if (cached && cached !== episode) {
      setEpisode(cached);
      setCurrentTime(0);
      setIsPlaying(false);
      setErrorMsg(null);
    }
  }, [activeCacheKey]);

  // Honest elapsed seconds counter while generating
  useEffect(() => {
    if (!isGenerating) {
      setElapsedGenSec(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setElapsedGenSec(Math.floor((Date.now() - started) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [isGenerating]);

  // Cleanup in-flight request & pause audio on unmount
  useEffect(() => {
    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
      if (audioRef.current) {
        audioRef.current.pause();
      }
    };
  }, []);

  // Keep HTMLAudioElement playbackRate synced
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, episode]);

  const handleGenerate = async (forceRefresh: boolean = false) => {
    if (isGenerating) return;
    if (!forceRefresh) {
      const existing = episodeCache.get(activeCacheKey);
      if (existing) {
        setEpisode(existing);
        setErrorMsg(null);
        return;
      }
    }

    stopNeuralVoice();
    if (audioRef.current) {
      audioRef.current.pause();
      setIsPlaying(false);
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setIsGenerating(true);
    setErrorMsg(null);

    try {
      const authHeaders = await getAuthHeaders({ "Content-Type": "application/json" });
      const res = await fetch("/api/audio-overview", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          sourceType,
          sourceTitle,
          docId: sourceType === "rag" ? docId : undefined,
          sourceText: sourceType === "chat" ? sourceText : undefined,
          language,
          length,
        }),
        signal: controller.signal,
      });

      const data = await safeParseJsonResponse(res);
      if (controller.signal.aborted) return;

      if (!res.ok || !data?.ok || !data?.audioBase64) {
        throw new Error(data?.error || "Could not generate Audio Overview.");
      }

      const blob = base64ToBlob(data.audioBase64, data.mimeType || "audio/wav");
      const audioUrl = URL.createObjectURL(blob);
      const nextEpisode: CachedEpisode = {
        title: String(data.title || sourceTitle || "Audio Overview"),
        audioUrl,
        blob,
        transcript: Array.isArray(data.transcript) ? data.transcript : [],
        language,
        length,
        durationEstimateSec: Number(data.durationEstimateSec || 60),
      };
      setCachedEpisode(activeCacheKey, nextEpisode);
      setEpisode(nextEpisode);
      setCurrentTime(0);
      setDuration(nextEpisode.durationEstimateSec);
      onNotice?.("Audio Overview is ready to play.");
    } catch (err: any) {
      if (err?.name === "AbortError" || controller.signal.aborted) return;
      setErrorMsg(err?.message || "Failed to generate Audio Overview.");
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setIsGenerating(false);
    }
  };

  useEffect(() => {
    if (autoStart && !autoStartedRef.current && !episode && !isGenerating) {
      autoStartedRef.current = true;
      handleGenerate(false);
    }
  }, [autoStart]);

  const handleCancel = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsGenerating(false);
  };

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el || !episode) return;
    if (isPlaying) {
      el.pause();
      setIsPlaying(false);
      return;
    }
    stopNeuralVoice();
    try {
      el.playbackRate = playbackRate;
      await el.play();
      setIsPlaying(true);
    } catch {
      setErrorMsg("Could not start audio playback in this browser.");
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const target = Number(e.target.value);
    setCurrentTime(target);
    if (audioRef.current) {
      audioRef.current.currentTime = target;
    }
  };

  const handleDownloadWav = () => {
    if (!episode) return;
    const slug =
      episode.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "audio-overview";
    const a = document.createElement("a");
    a.href = episode.audioUrl;
    a.download = `${slug}.wav`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    onNotice?.("Downloaded Audio Overview (.wav).");
  };

  const handleCopyTranscript = async () => {
    if (!episode || episode.transcript.length === 0) return;
    const text = [
      episode.title,
      "",
      ...episode.transcript.map((t) => `${t.speaker}: ${t.text}`),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedScript(true);
      window.setTimeout(() => setCopiedScript(false), 1600);
      onNotice?.("Transcript copied.");
    } catch {
      onNotice?.("Could not access clipboard.");
    }
  };

  const activeDuration = duration > 0 ? duration : episode?.durationEstimateSec || 0;
  const activeLangLabel =
    LANG_OPTIONS.find((l) => l.id === (episode?.language || language))?.label || "English (IN)";

  return (
    <div className="mt-3 rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#262624] p-3.5 text-xs text-slate-800 dark:text-slate-100 select-text">
      {/* Header Row */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <Headphones className="w-4 h-4 text-[#C96A3D] mt-0.5 shrink-0" />
          <div className="min-w-0">
            <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
              {episode ? episode.title : `Audio Overview: ${sourceTitle}`}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-[#A8A49B] mt-0.5 tabular-nums">
              Aarav &amp; Meera
              <span className="mx-1.5" aria-hidden="true">·</span>
              {activeLangLabel}
              {episode ? (
                <>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  {episode.transcript.length} turns
                </>
              ) : null}
            </div>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={() => {
              handleCancel();
              onClose();
            }}
            aria-label="Close Audio Overview"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Config Bar */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E2DFD7]/70 dark:border-[#3A3835]/70">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Podcast language"
            value={language}
            disabled={isGenerating}
            onChange={(e) => setLanguage(e.target.value as OverviewLanguage)}
            className="h-7 px-2 rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] text-[11.5px] focus:outline-none focus:border-[#C96A3D] disabled:opacity-50"
          >
            {LANG_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Podcast length"
            value={length}
            disabled={isGenerating}
            onChange={(e) => setLength(e.target.value as OverviewLength)}
            className="h-7 px-2 rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] text-[11.5px] focus:outline-none focus:border-[#C96A3D] disabled:opacity-50"
          >
            {LENGTH_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          {isGenerating ? (
            <button
              type="button"
              onClick={handleCancel}
              className="px-2.5 py-1 text-[11.5px] font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleGenerate(Boolean(episode))}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11.5px] font-semibold rounded-md cursor-pointer whitespace-nowrap shrink-0 ${
                episode
                  ? "border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] hover:border-[#C96A3D] text-slate-700 dark:text-slate-200"
                  : "bg-[#C96A3D] hover:bg-[#b55c31] text-white"
              }`}
            >
              {episode ? (
                <>
                  <RotateCcw className="w-3 h-3" /> Regenerate
                </>
              ) : (
                <>
                  <Headphones className="w-3 h-3" /> Generate Audio
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Loading State */}
      {isGenerating && (
        <div className="py-3 flex items-center gap-2 text-[11.5px] text-slate-600 dark:text-[#B8B4AA]">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C96A3D] shrink-0" />
          <span>
            {elapsedGenSec < 5
              ? "Writing 2-host conversation script…"
              : "Synthesizing Aarav & Meera voices…"}
          </span>
          <span className="ml-auto font-mono tabular-nums text-[11px] text-slate-400">
            {elapsedGenSec}s
          </span>
        </div>
      )}

      {/* Error State */}
      {errorMsg && !isGenerating && (
        <div className="mt-2.5 rounded-md border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-[11.5px] text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => handleGenerate(true)}
            className="font-semibold underline hover:no-underline cursor-pointer whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Player Controls */}
      {episode && !isGenerating && (
        <div className="mt-3 space-y-2.5">
          <audio
            ref={audioRef}
            src={episode.audioUrl}
            preload="metadata"
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) setDuration(d);
            }}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onEnded={() => setIsPlaying(false)}
          />

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? "Pause Audio Overview" : "Play Audio Overview"}
              className="w-8 h-8 rounded-full bg-[#C96A3D] hover:bg-[#b55c31] text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
            </button>

            <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-[#A8A49B] w-9 text-right shrink-0">
              {formatClock(currentTime)}
            </span>

            <input
              type="range"
              min={0}
              max={Math.max(1, activeDuration)}
              step={0.1}
              value={Math.min(currentTime, Math.max(1, activeDuration))}
              onChange={handleSeek}
              aria-label="Seek audio position"
              className="flex-1 min-w-0 h-1.5 accent-[#C96A3D] cursor-pointer"
            />

            <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-[#A8A49B] w-9 shrink-0">
              {formatClock(activeDuration)}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-1">
              {SPEED_OPTIONS.map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => setPlaybackRate(spd)}
                  className={`px-1.5 py-0.5 rounded text-[11px] font-mono tabular-nums cursor-pointer transition-colors ${
                    playbackRate === spd
                      ? "bg-[#C96A3D]/15 text-[#C96A3D] font-semibold"
                      : "text-slate-500 dark:text-[#A8A49B] hover:text-slate-900 dark:hover:text-slate-100"
                  }`}
                >
                  {spd}×
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowTranscript((prev) => !prev)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
              >
                {showTranscript ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                Transcript
              </button>
              <button
                type="button"
                onClick={handleDownloadWav}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-3 h-3" /> .wav
              </button>
            </div>
          </div>

          {/* Expandable Host Transcript */}
          {showTranscript && episode.transcript.length > 0 && (
            <div className="pt-2.5 mt-2 border-t border-[#E2DFD7]/70 dark:border-[#3A3835]/70 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-500 dark:text-[#A8A49B]">
                  Dialogue transcript
                </span>
                <button
                  type="button"
                  onClick={handleCopyTranscript}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-[#C96A3D] cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  {copiedScript ? "Copied" : "Copy"}
                </button>
              </div>
              <div className="max-h-52 overflow-y-auto space-y-2 pr-1">
                {episode.transcript.map((turn, idx) => (
                  <div key={idx} className="leading-relaxed text-[12px]">
                    <span
                      className={`font-semibold mr-1.5 ${
                        turn.speaker === "Aarav"
                          ? "text-[#C96A3D]"
                          : "text-slate-900 dark:text-slate-100"
                      }`}
                    >
                      {turn.speaker}:
                    </span>
                    <span className="text-slate-700 dark:text-[#D5D1C8]">{turn.text}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
