/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Loader2,
  Maximize2,
  Play,
  Plus,
  Send,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { SlideDeckData, SlideItem } from "../../types";
import { exportDeckToPptx, readFileAsBase64 } from "../../utils/officeExporters";
import { safeFetchJson } from "../../utils/safeFetch";

interface SlidesCanvasProps {
  title: string;
  rawJson: string;
  onChangeJson: (nextJson: string) => void;
  onNotice?: (msg: string) => void;
}

const THEME_STYLES: Record<
  SlideDeckData["theme"],
  { bg: string; text: string; muted: string; border: string; accent: string }
> = {
  paper: {
    bg: "#FAF9F5",
    text: "#1C1B18",
    muted: "#757068",
    border: "#E2DFD7",
    accent: "#C96A3D",
  },
  charcoal: {
    bg: "#1A1918",
    text: "#F4F2EC",
    muted: "#A8A49B",
    border: "#3A3835",
    accent: "#C96A3D",
  },
  slate: {
    bg: "#1E242B",
    text: "#F8FAFC",
    muted: "#94A3B8",
    border: "#334155",
    accent: "#5B8DEF",
  },
  sand: {
    bg: "#F2ECE2",
    text: "#2A2520",
    muted: "#7C7064",
    border: "#DDD3C5",
    accent: "#9E5A3C",
  },
};

function parseDeck(raw: string, title: string): SlideDeckData {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.slides) && parsed.slides.length > 0) {
      return {
        deckTitle: String(parsed.deckTitle || parsed.title || title),
        theme: ["paper", "charcoal", "slate", "sand"].includes(parsed.theme)
          ? parsed.theme
          : "paper",
        slides: parsed.slides.map((s: any, idx: number) => ({
          id: String(s?.id || `slide_${idx + 1}`),
          layout: ["title", "content", "two-column", "quote"].includes(s?.layout)
            ? s.layout
            : idx === 0
              ? "title"
              : "content",
          title: String(s?.title || `Slide ${idx + 1}`),
          subtitle: s?.subtitle ? String(s.subtitle) : undefined,
          bullets: Array.isArray(s?.bullets) ? s.bullets.map((b: any) => String(b)) : [],
          notes: String(s?.notes || ""),
        })),
      };
    }
  } catch {
    // default deck
  }
  return {
    deckTitle: title || "Untitled Presentation",
    theme: "paper",
    slides: [
      {
        id: "s1",
        layout: "title",
        title: title || "Presentation Title",
        subtitle: "Key strategy, metrics, and next steps",
        bullets: [],
        notes: "Open with the core problem statement.",
      },
      {
        id: "s2",
        layout: "content",
        title: "Core Highlights",
        bullets: [
          "Clear narrative built around verified insights",
          "Editable slides synced with real PowerPoint export",
          "Use the AI bar below to expand or refine any slide",
        ],
        notes: "Walk through each takeaway briefly.",
      },
    ],
  };
}

export function SlidesCanvas({ title, rawJson, onChangeJson, onNotice }: SlidesCanvasProps) {
  const deck = useMemo(() => parseDeck(rawJson, title), [rawJson, title]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPresenting, setIsPresenting] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const safeIndex = Math.min(activeIndex, Math.max(0, deck.slides.length - 1));
  const slide = deck.slides[safeIndex] || deck.slides[0];
  const themeStyle = THEME_STYLES[deck.theme] || THEME_STYLES.paper;

  useEffect(() => {
    if (!isPresenting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsPresenting(false);
      if (e.key === "ArrowRight" || e.key === " ") {
        setActiveIndex((i) => Math.min(deck.slides.length - 1, i + 1));
      }
      if (e.key === "ArrowLeft") {
        setActiveIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isPresenting, deck.slides.length]);

  const commit = (next: SlideDeckData) => {
    onChangeJson(JSON.stringify(next, null, 2));
  };

  const updateSlide = (patch: Partial<SlideItem>) => {
    const nextSlides = deck.slides.map((s, idx) => (idx === safeIndex ? { ...s, ...patch } : s));
    commit({ ...deck, slides: nextSlides });
  };

  const addSlide = () => {
    const nextSlide: SlideItem = {
      id: `s_${Date.now().toString(36)}`,
      layout: "content",
      title: "New Slide",
      bullets: ["First key point", "Second key point"],
      notes: "",
    };
    const nextSlides = [...deck.slides, nextSlide];
    commit({ ...deck, slides: nextSlides });
    setActiveIndex(nextSlides.length - 1);
  };

  const deleteSlide = () => {
    if (deck.slides.length <= 1) return;
    const nextSlides = deck.slides.filter((_, idx) => idx !== safeIndex);
    commit({ ...deck, slides: nextSlides });
    setActiveIndex(Math.max(0, safeIndex - 1));
  };

  const moveSlide = (dir: -1 | 1) => {
    const target = safeIndex + dir;
    if (target < 0 || target >= deck.slides.length) return;
    const copy = [...deck.slides];
    const [item] = copy.splice(safeIndex, 1);
    copy.splice(target, 0, item);
    commit({ ...deck, slides: copy });
    setActiveIndex(target);
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    setIsBusy(true);
    setErrorMsg(null);
    try {
      const dataBase64 = await readFileAsBase64(file);
      const res = await safeFetchJson<any>("/api/workspaces/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, dataBase64, indexRag: true }),
      });
      if (!res.ok || !res.data?.ok || !res.data?.artifact?.payload) {
        throw new Error(res.data?.error || res.error || "Could not import presentation.");
      }
      commit(res.data.artifact.payload);
      setActiveIndex(0);
      onNotice?.(`Imported ${file.name} into Slides.`);
    } catch (err: any) {
      setErrorMsg(err?.message || "Import failed.");
    } finally {
      setIsBusy(false);
    }
  };

  const handleExport = async () => {
    setIsExporting(true);
    setErrorMsg(null);
    try {
      await exportDeckToPptx(deck, title);
      onNotice?.("Downloaded PowerPoint (.pptx).");
    } catch (err: any) {
      setErrorMsg(err?.message || "Export failed.");
    } finally {
      setIsExporting(false);
    }
  };

  const handleAiDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = aiPrompt.trim();
    if (!q || isBusy) return;
    setIsBusy(true);
    setErrorMsg(null);
    try {
      const res = await safeFetchJson<any>("/api/workspaces/ai-draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "slides", instruction: q, currentPayload: deck }),
      });
      if (!res.ok || !res.data?.ok || !Array.isArray(res.data?.payload?.slides)) {
        throw new Error(res.data?.error || res.error || "AI could not update deck.");
      }
      commit(res.data.payload);
      setAiPrompt("");
      onNotice?.("Deck updated by AI.");
    } catch (err: any) {
      setErrorMsg(err?.message || "AI draft failed.");
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#FAF9F5] dark:bg-[#1A1918] text-slate-900 dark:text-slate-100">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#E2DFD7] dark:border-[#3A3835] bg-[#F4F2EC] dark:bg-[#262624]">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={addSlide}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" /> Slide
          </button>
          <select
            value={slide.layout}
            onChange={(e) => updateSlide({ layout: e.target.value as SlideItem["layout"] })}
            aria-label="Slide layout"
            className="px-2 py-1.5 text-xs rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] cursor-pointer"
          >
            <option value="title">Title Slide</option>
            <option value="content">Bullets</option>
            <option value="two-column">Two Column</option>
            <option value="quote">Quote</option>
          </select>
          <select
            value={deck.theme}
            onChange={(e) => commit({ ...deck, theme: e.target.value as SlideDeckData["theme"] })}
            aria-label="Deck theme"
            className="px-2 py-1.5 text-xs rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] cursor-pointer"
          >
            <option value="paper">Paper</option>
            <option value="charcoal">Charcoal</option>
            <option value="sand">Sand</option>
            <option value="slate">Slate</option>
          </select>
          <button
            type="button"
            onClick={() => setIsPresenting(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5" /> Present
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <input ref={fileRef} type="file" accept=".pptx" className="hidden" onChange={handleUpload} />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={isBusy}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" /> Import
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={isExporting}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-[#C96A3D] hover:bg-[#b55c31] text-white cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {isExporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            .pptx
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="px-3 py-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border-b border-red-200 dark:border-red-900/50">
          {errorMsg}
        </div>
      )}

      {/* Main Split: Thumbnails + Editor */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Thumbnail Rail */}
        <div className="w-32 sm:w-36 border-r border-[#E2DFD7] dark:border-[#3A3835] overflow-y-auto p-2 space-y-2 bg-[#F4F2EC]/50 dark:bg-[#22211F] shrink-0">
          {deck.slides.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setActiveIndex(idx)}
              className={`w-full text-left rounded-md border p-2 transition-colors cursor-pointer ${
                idx === safeIndex
                  ? "border-[#C96A3D] bg-white dark:bg-[#262624]"
                  : "border-[#E2DFD7] dark:border-[#3A3835] bg-white/70 dark:bg-[#1A1918] hover:border-slate-400"
              }`}
            >
              <div className="text-[10px] font-mono tabular-nums text-slate-400 mb-0.5">
                {idx + 1} / {deck.slides.length}
              </div>
              <div className="text-[11px] font-medium line-clamp-2 leading-tight">{s.title}</div>
            </button>
          ))}
        </div>

        {/* Active Slide Stage & Controls */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span className="tabular-nums">
              Slide {safeIndex + 1} of {deck.slides.length}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => moveSlide(-1)}
                disabled={safeIndex === 0}
                className="p-1 rounded hover:bg-[#F4F2EC] dark:hover:bg-[#2C2B28] disabled:opacity-30 cursor-pointer"
                title="Move up"
              >
                <ChevronUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => moveSlide(1)}
                disabled={safeIndex === deck.slides.length - 1}
                className="p-1 rounded hover:bg-[#F4F2EC] dark:hover:bg-[#2C2B28] disabled:opacity-30 cursor-pointer"
                title="Move down"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={deleteSlide}
                disabled={deck.slides.length <= 1}
                className="p-1 rounded text-slate-400 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                title="Delete slide"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 16:9 Live Slide Preview */}
          <div
            className="w-full aspect-video rounded-xl border p-6 sm:p-8 flex flex-col justify-center overflow-hidden"
            style={{
              backgroundColor: themeStyle.bg,
              color: themeStyle.text,
              borderColor: themeStyle.border,
            }}
          >
            {slide.layout === "title" ? (
              <div className="space-y-3">
                <div className="w-12 h-1" style={{ backgroundColor: themeStyle.accent }} />
                <input
                  type="text"
                  value={slide.title}
                  onChange={(e) => updateSlide({ title: e.target.value })}
                  className="w-full bg-transparent text-2xl sm:text-3xl font-semibold focus:outline-none imbris-serif-reading"
                />
                <input
                  type="text"
                  value={slide.subtitle || ""}
                  placeholder="Subtitle…"
                  onChange={(e) => updateSlide({ subtitle: e.target.value })}
                  className="w-full bg-transparent text-sm sm:text-base focus:outline-none"
                  style={{ color: themeStyle.muted }}
                />
              </div>
            ) : slide.layout === "quote" ? (
              <div className="text-center space-y-3 px-4">
                <textarea
                  value={slide.title}
                  onChange={(e) => updateSlide({ title: e.target.value })}
                  rows={2}
                  className="w-full bg-transparent text-center text-xl sm:text-2xl italic focus:outline-none resize-none imbris-serif-reading"
                />
                <input
                  type="text"
                  value={slide.bullets[0] || ""}
                  placeholder="Attribution…"
                  onChange={(e) => updateSlide({ bullets: [e.target.value] })}
                  className="w-full bg-transparent text-center text-xs sm:text-sm focus:outline-none"
                  style={{ color: themeStyle.accent }}
                />
              </div>
            ) : (
              <div className="h-full flex flex-col">
                <input
                  type="text"
                  value={slide.title}
                  onChange={(e) => updateSlide({ title: e.target.value })}
                  className="w-full bg-transparent text-lg sm:text-2xl font-semibold pb-2 mb-3 border-b focus:outline-none imbris-serif-reading"
                  style={{ borderColor: themeStyle.border }}
                />
                <textarea
                  value={slide.bullets.join("\n")}
                  onChange={(e) =>
                    updateSlide({
                      bullets: e.target.value.split("\n"),
                    })
                  }
                  placeholder="One bullet per line…"
                  className={`flex-1 w-full bg-transparent text-xs sm:text-sm leading-relaxed focus:outline-none resize-none ${
                    slide.layout === "two-column" ? "columns-2 gap-6" : ""
                  }`}
                />
              </div>
            )}
          </div>

          {/* Speaker Notes */}
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-slate-500 dark:text-[#A8A49B]">
              Speaker notes
            </label>
            <textarea
              value={slide.notes}
              onChange={(e) => updateSlide({ notes: e.target.value })}
              rows={2}
              placeholder="Private presenter notes exported with .pptx…"
              className="w-full px-3 py-2 rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] text-xs focus:outline-none focus:border-[#C96A3D] resize-none"
            />
          </div>
        </div>
      </div>

      {/* AI Draft Bar */}
      <form
        onSubmit={handleAiDraft}
        className="flex items-center gap-2 px-3 py-2 border-t border-[#E2DFD7] dark:border-[#3A3835] bg-[#F4F2EC] dark:bg-[#262624]"
      >
        <input
          type="text"
          value={aiPrompt}
          onChange={(e) => setAiPrompt(e.target.value)}
          placeholder="Ask AI to build a 6-slide pitch deck, tighten bullets, or add a roadmap slide…"
          className="flex-1 min-w-0 px-3 py-1.5 rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] text-xs focus:outline-none focus:border-[#C96A3D]"
        />
        <button
          type="submit"
          disabled={!aiPrompt.trim() || isBusy}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c31] disabled:opacity-40 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
        >
          {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
          Apply
        </button>
      </form>

      {/* Fullscreen Present Mode */}
      {isPresenting && (
        <div
          className="fixed inset-0 z-[100] flex flex-col justify-between p-8 sm:p-16"
          style={{ backgroundColor: themeStyle.bg, color: themeStyle.text }}
        >
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setIsPresenting(false)}
              className="p-2 rounded-lg opacity-70 hover:opacity-100 cursor-pointer"
              aria-label="Exit presentation"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="max-w-4xl mx-auto w-full space-y-6">
            <h2 className="text-4xl sm:text-5xl font-semibold imbris-serif-reading">{slide.title}</h2>
            {slide.subtitle && (
              <p className="text-xl" style={{ color: themeStyle.muted }}>
                {slide.subtitle}
              </p>
            )}
            {slide.bullets.length > 0 && (
              <ul className="space-y-4 text-xl leading-relaxed list-disc pl-6">
                {slide.bullets.filter(Boolean).map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            )}
          </div>
          <div className="flex items-center justify-between text-xs opacity-70 tabular-nums">
            <span>
              {deck.deckTitle} · {safeIndex + 1} / {deck.slides.length}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                disabled={safeIndex === 0}
                className="p-1.5 rounded border border-current disabled:opacity-30 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setActiveIndex((i) => Math.min(deck.slides.length - 1, i + 1))}
                disabled={safeIndex === deck.slides.length - 1}
                className="p-1.5 rounded border border-current disabled:opacity-30 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <Maximize2 className="w-3.5 h-3.5 hidden" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
