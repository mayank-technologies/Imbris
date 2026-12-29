/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Database,
  Headphones,
  Loader2,
  Plus,
  RotateCcw,
  Target,
  Trash2,
} from "lucide-react";
import type { StudyPack, WeakSpotItem } from "../types";
import { safeFetchJson } from "../utils/safeFetch";
import { StudyCoachCard } from "./StudyCoachCard";
import { AudioOverviewPlayer } from "./AudioOverviewPlayer";

interface WeakSpotRadarPanelProps {
  onOpenKnowledge: () => void;
  onAskCoach?: (prompt: string) => void;
  onNotice?: (msg: string) => void;
}

export function WeakSpotRadarPanel({
  onOpenKnowledge,
  onAskCoach,
  onNotice,
}: WeakSpotRadarPanelProps) {
  const [spots, setSpots] = useState<WeakSpotItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"open" | "all">("open");
  const [manualTopic, setManualTopic] = useState("");
  const [drillLanguage, setDrillLanguage] = useState<"english" | "hinglish">("hinglish");

  const [isBuildingDrill, setIsBuildingDrill] = useState(false);
  const [drillPack, setDrillPack] = useState<StudyPack | null>(null);
  const [audioSeed, setAudioSeed] = useState<string>("");
  const [showAudio, setShowAudio] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadSpots = async () => {
    try {
      const res = await safeFetchJson<{ ok: boolean; spots?: WeakSpotItem[] }>(
        "/api/weak-spots"
      );
      if (res.ok && Array.isArray(res.data?.spots)) {
        setSpots(res.data.spots);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSpots();
  }, []);

  const stats = useMemo(() => {
    const open = spots.filter((s) => !s.resolved).length;
    const resolved = spots.filter((s) => s.resolved).length;
    const totalMisses = spots.reduce((sum, s) => sum + (s.missCount || 1), 0);
    return { open, resolved, totalMisses };
  }, [spots]);

  const visibleSpots = useMemo(
    () => (filter === "open" ? spots.filter((s) => !s.resolved) : spots),
    [spots, filter]
  );

  const handleAddManual = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = manualTopic.trim();
    if (!label) return;
    setErrorMsg(null);
    const res = await safeFetchJson<{ ok: boolean; spot?: WeakSpotItem; error?: string }>(
      "/api/weak-spots/log",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label, source: "manual" }),
      }
    );
    if (!res.ok || !res.data?.spot) {
      setErrorMsg(res.data?.error || res.error || "Could not add weak spot.");
      return;
    }
    setManualTopic("");
    void loadSpots();
    onNotice?.(`Added "${res.data.spot.label}" to Weak-Spot Radar.`);
  };

  const handleToggleResolved = async (spot: WeakSpotItem) => {
    const res = await safeFetchJson<{ ok: boolean; spot?: WeakSpotItem }>(
      `/api/weak-spots/${spot.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resolved: !spot.resolved }),
      }
    );
    if (res.ok && res.data?.spot) {
      setSpots((prev) =>
        prev.map((s) => (s.id === spot.id ? res.data!.spot! : s))
      );
    }
  };

  const handleDelete = async (id: string) => {
    const res = await safeFetchJson(`/api/weak-spots/${id}`, { method: "DELETE" });
    if (res.ok) setSpots((prev) => prev.filter((s) => s.id !== id));
  };

  const handleBuildDrill = async () => {
    setIsBuildingDrill(true);
    setErrorMsg(null);
    setShowAudio(false);
    try {
      const res = await safeFetchJson<{
        ok: boolean;
        studyPack?: StudyPack;
        audioScriptSeed?: string;
        error?: string;
      }>("/api/weak-spots/drill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language: drillLanguage }),
      });
      if (!res.ok || !res.data?.studyPack) {
        setErrorMsg(
          res.data?.error || res.error || "Could not build recovery drill."
        );
        return;
      }
      setDrillPack(res.data.studyPack);
      setAudioSeed(res.data.audioScriptSeed || "");
      onNotice?.("10-minute Weak-Spot recovery drill ready.");
    } finally {
      setIsBuildingDrill(false);
    }
  };

  const handleMasteredTag = (tag: string) => {
    void safeFetchJson("/api/weak-spots/resolve-tag", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: tag }),
    }).then(() => {
      void loadSpots();
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[#1A1918] dark:text-[#F4F1EA]">
            Weak-Spot Radar & Mistake Journal
          </h3>
          <p className="text-xs text-slate-500 dark:text-[#A8A49B] mt-0.5 max-w-xl">
            Tracks recurring misses from Knowledge (RAG) Study Pack flashcards and MCQ quizzes, then builds a targeted recovery drill plus optional Audio Overview.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={drillLanguage}
            onChange={(e) =>
              setDrillLanguage(e.target.value as "english" | "hinglish")
            }
            className="text-[11px] px-2.5 py-2 rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] focus:outline-none focus:border-[#C96A3D]"
            aria-label="Recovery drill language"
          >
            <option value="hinglish">Hinglish</option>
            <option value="english">English</option>
          </select>
          <button
            type="button"
            disabled={isBuildingDrill || stats.open === 0}
            onClick={handleBuildDrill}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isBuildingDrill ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Target className="w-3.5 h-3.5" />
            )}
            <span>{isBuildingDrill ? "Building…" : "Build Recovery Drill"}</span>
          </button>
        </div>
      </div>

      {/* Compact Stats Row (unboxed tabular figures) */}
      <div className="flex flex-wrap items-center justify-between gap-3 py-2.5 border-y border-[#E2DFD7] dark:border-[#3A3835] text-xs">
        <div className="flex flex-wrap items-center gap-4 tabular-nums">
          <span>
            <strong className="text-[#1A1918] dark:text-[#F4F1EA]">
              {stats.open}
            </strong>{" "}
            <span className="text-slate-500 dark:text-[#A8A49B]">open weak spots</span>
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-[#4D4A45]">
            ·
          </span>
          <span>
            <strong className="text-[#1A1918] dark:text-[#F4F1EA]">
              {stats.totalMisses}
            </strong>{" "}
            <span className="text-slate-500 dark:text-[#A8A49B]">total misses logged</span>
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-[#4D4A45]">
            ·
          </span>
          <span>
            <strong className="text-emerald-700 dark:text-emerald-400">
              {stats.resolved}
            </strong>{" "}
            <span className="text-slate-500 dark:text-[#A8A49B]">fixed</span>
          </span>
        </div>

        <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-[#262624] border border-[#E2DFD7] dark:border-[#3A3835]">
          {(["open", "all"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setFilter(mode)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
                filter === mode
                  ? "bg-white dark:bg-[#1A1918] text-[#1A1918] dark:text-[#F4F1EA]"
                  : "text-slate-500 hover:text-[#1A1918] dark:hover:text-[#F4F1EA]"
              }`}
            >
              {mode === "open" ? "Open" : "All"}
            </button>
          ))}
        </div>
      </div>

      {/* Quick Manual Log */}
      <form onSubmit={handleAddManual} className="flex flex-wrap gap-2">
        <input
          value={manualTopic}
          onChange={(e) => setManualTopic(e.target.value)}
          maxLength={90}
          placeholder="Log a topic you keep forgetting (e.g. Dynamic Programming memoization)"
          className="flex-1 min-w-[220px] px-3 py-2 text-xs rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] focus:outline-none focus:border-[#C96A3D]"
        />
        <button
          type="submit"
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] hover:border-[#C96A3D] hover:text-[#C96A3D] text-xs font-medium whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add Topic</span>
        </button>
      </form>

      {errorMsg && (
        <div className="text-xs text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 px-3 py-2 rounded-lg">
          {errorMsg}
        </div>
      )}

      {/* Generated Recovery Drill + Optional Audio Overview */}
      {drillPack && (
        <div className="space-y-3 border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] rounded-xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#1A1918] dark:text-[#F4F1EA]">
              Targeted Recovery Drill
            </span>
            <div className="flex items-center gap-2">
              {audioSeed && (
                <button
                  type="button"
                  onClick={() => setShowAudio((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                    showAudio
                      ? "border-[#C96A3D] bg-[#C96A3D]/10 text-[#C96A3D]"
                      : "border-[#E2DFD7] dark:border-[#3A3835] hover:border-[#C96A3D] hover:text-[#C96A3D]"
                  }`}
                >
                  <Headphones className="w-3.5 h-3.5" />
                  <span>{showAudio ? "Hide Audio Fix" : "Listen to Fix (Aarav & Meera)"}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleBuildDrill}
                disabled={isBuildingDrill}
                className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] hover:border-[#C96A3D] hover:text-[#C96A3D] cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Refresh</span>
              </button>
            </div>
          </div>

          {showAudio && audioSeed && (
            <AudioOverviewPlayer
              sourceKey={`weakspot:${drillPack.id}`}
              sourceType="chat"
              sourceTitle="Weak-Spot Audio Fix"
              sourceText={audioSeed}
              onClose={() => setShowAudio(false)}
              onNotice={onNotice}
            />
          )}

          <StudyCoachCard
            pack={drillPack}
            onUpdatePack={(next) => setDrillPack(next)}
            onAskCoach={onAskCoach}
            onMasteredTag={handleMasteredTag}
          />
        </div>
      )}

      {/* Ranked Weak Spots List */}
      <div className="divide-y divide-[#E2DFD7] dark:divide-[#3A3835] border-y border-[#E2DFD7] dark:border-[#3A3835]">
        {loading ? (
          <div className="py-6 text-xs text-slate-500 flex items-center gap-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>Loading weak spots…</span>
          </div>
        ) : visibleSpots.length === 0 ? (
          <div className="py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-500 dark:text-[#A8A49B] max-w-lg">
              {filter === "open" && stats.resolved > 0
                ? "All logged weak spots are marked fixed. Nice work."
                : "No mistakes logged yet. Rate a Study Pack flashcard \"Again\" or miss an MCQ in Knowledge (RAG) — Imbris logs it automatically here."}
            </p>
            <button
              type="button"
              onClick={onOpenKnowledge}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] hover:border-[#C96A3D] hover:text-[#C96A3D] text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Database className="w-3.5 h-3.5" />
              <span>Open Knowledge (RAG)</span>
            </button>
          </div>
        ) : (
          visibleSpots.map((spot) => (
            <div
              key={spot.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 py-3"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`text-sm font-medium ${
                      spot.resolved
                        ? "line-through text-slate-400"
                        : "text-[#1A1918] dark:text-[#F4F1EA]"
                    }`}
                  >
                    {spot.label}
                  </span>
                  <span
                    className={`text-[11px] tabular-nums ${
                      spot.resolved
                        ? "text-emerald-700 dark:text-emerald-400"
                        : spot.missCount >= 3
                        ? "text-amber-700 dark:text-amber-400 font-medium"
                        : "text-slate-500 dark:text-[#A8A49B]"
                    }`}
                  >
                    {spot.resolved
                      ? "Fixed"
                      : `Missed ${spot.missCount}×`}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-[#A8A49B] tabular-nums">
                  {spot.docTitle ? `${spot.docTitle} · ` : ""}
                  {spot.source === "mcq"
                    ? "MCQ Quiz"
                    : spot.source === "flashcard"
                    ? "Flashcard"
                    : "Manual"}
                  {" · "}
                  {new Date(spot.lastMissedAt).toLocaleDateString()}
                </div>
                {spot.lastQuestion && !spot.resolved && (
                  <p className="text-[11.5px] text-slate-600 dark:text-[#B8B4AB] line-clamp-1">
                    Last miss: {spot.lastQuestion}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleToggleResolved(spot)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                    spot.resolved
                      ? "border-[#E2DFD7] dark:border-[#3A3835] text-slate-600 dark:text-[#C5C0B6] hover:border-[#C96A3D]"
                      : "border-[#E2DFD7] dark:border-[#3A3835] text-slate-700 dark:text-[#E5E2DA] hover:border-emerald-600 hover:text-emerald-700 dark:hover:text-emerald-400"
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{spot.resolved ? "Reopen" : "Mark Fixed"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(spot.id)}
                  className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                  title="Remove weak spot"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
