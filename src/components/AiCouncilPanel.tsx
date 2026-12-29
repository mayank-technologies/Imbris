/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  Copy,
  FileText,
  Loader2,
  Scale,
  Trash2,
} from "lucide-react";
import type {
  CouncilDebateItem,
  CouncilDebaterRef,
  CustomPersonaItem,
  PersonaAccent,
} from "../types";
import { safeFetchJson } from "../utils/safeFetch";

interface AiCouncilPanelProps {
  personas: CustomPersonaItem[];
  onSaveToDocs?: (title: string, markdown: string) => void;
  onNotice?: (msg: string) => void;
}

const ACCENT_DOT: Record<PersonaAccent, string> = {
  terracotta: "bg-[#C96A3D]",
  navy: "bg-[#2C4A7A]",
  forest: "bg-[#2F6B4F]",
  amber: "bg-[#B87D28]",
  slate: "bg-[#5B6470]",
};

function debateToMarkdown(d: CouncilDebateItem): string {
  const r1 = d.round1
    .map(
      (t) =>
        `### ${t.speaker}\n**Stance:** ${t.stance}\n${t.points
          .map((p) => `- ${p}`)
          .join("\n")}`
    )
    .join("\n\n");
  const r2 = d.round2
    .map(
      (t) =>
        `### ${t.speaker}${t.target ? ` → replying to ${t.target}` : ""}\n**Counter:** ${
          t.stance
        }\n${t.points.map((p) => `- ${p}`).join("\n")}`
    )
    .join("\n\n");
  const tableHeader = `| Criterion | ${d.debaters.map((x) => x.name).join(" | ")} |`;
  const tableSep = `| --- | ${d.debaters.map(() => "---").join(" | ")} |`;
  const tableRows = d.verdict.tradeOffs
    .map(
      (r) =>
        `| ${r.criterion} | ${d.debaters.map((x) => r.scores[x.name] || "—").join(" | ")} |`
    )
    .join("\n");

  return `# AI Council Verdict: ${d.question}

**Headline:** ${d.verdict.headline}

## Recommendation
${d.verdict.recommendation}

### Why
${d.verdict.why.map((w) => `- ${w}`).join("\n")}

**Biggest Risk:** ${d.verdict.biggestRisk}
**Next 48h Step:** ${d.verdict.nextStep}

## Trade-Off Matrix
${tableHeader}
${tableSep}
${tableRows}

---

## Round 1: Opening Positions
${r1}

---

## Round 2: Rebuttals
${r2}
`;
}

export function AiCouncilPanel({
  personas,
  onSaveToDocs,
  onNotice,
}: AiCouncilPanelProps) {
  const [builtinDebaters, setBuiltinDebaters] = useState<CouncilDebaterRef[]>([]);
  const [debates, setDebates] = useState<CouncilDebateItem[]>([]);
  const [activeDebate, setActiveDebate] = useState<CouncilDebateItem | null>(null);
  const [loadingList, setLoadingList] = useState(true);

  const [question, setQuestion] = useState("");
  const [context, setContext] = useState("");
  const [language, setLanguage] = useState<"en-IN" | "hi-IN" | "en-US">("en-IN");
  const [selectedIds, setSelectedIds] = useState<string[]>([
    "builtin_risk",
    "builtin_growth",
    "builtin_pragmatist",
  ]);
  const [isRunning, setIsRunning] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await safeFetchJson<{
          ok: boolean;
          debates?: CouncilDebateItem[];
          builtinDebaters?: CouncilDebaterRef[];
        }>("/api/council/debates");
        if (!cancelled && res.ok) {
          if (Array.isArray(res.data?.builtinDebaters)) {
            setBuiltinDebaters(res.data.builtinDebaters);
          }
          if (Array.isArray(res.data?.debates)) {
            setDebates(res.data.debates);
            if (res.data.debates.length > 0) {
              setActiveDebate(res.data.debates[0]);
            }
          }
        }
      } finally {
        if (!cancelled) setLoadingList(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isRunning) {
      setElapsedSec(0);
      return;
    }
    const timer = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  const allDebaters = useMemo<CouncilDebaterRef[]>(() => {
    const customRefs: CouncilDebaterRef[] = personas.map((p) => ({
      id: p.id,
      name: p.name,
      tone: p.tone,
      accent: p.accent,
      roleSummary: p.description || `Custom persona (${p.tone})`,
      source: "custom",
    }));
    return [...customRefs, ...builtinDebaters];
  }, [personas, builtinDebaters]);

  const toggleDebater = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 3) return [...prev.slice(1), id];
      return [...prev, id];
    });
  };

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanQ = question.trim();
    if (cleanQ.length < 10) {
      setErrorMsg("Write a decision question (at least 10 characters).");
      return;
    }
    if (selectedIds.length < 2) {
      setErrorMsg("Pick 2 or 3 personas to debate.");
      return;
    }

    setIsRunning(true);
    setErrorMsg(null);
    try {
      const res = await safeFetchJson<{
        ok: boolean;
        debate?: CouncilDebateItem;
        error?: string;
      }>("/api/council/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: cleanQ,
          context: context.trim(),
          debaterIds: selectedIds,
          language,
        }),
      });
      if (!res.ok || !res.data?.debate) {
        setErrorMsg(res.data?.error || res.error || "Debate failed. Please retry.");
        return;
      }
      const created = res.data.debate;
      setDebates((prev) => [created, ...prev]);
      setActiveDebate(created);
      onNotice?.("AI Council verdict ready.");
    } finally {
      setIsRunning(false);
    }
  };

  const handleCopy = async (d: CouncilDebateItem) => {
    try {
      await navigator.clipboard.writeText(debateToMarkdown(d));
      onNotice?.("Debate summary copied.");
    } catch {
      onNotice?.("Could not copy to clipboard.");
    }
  };

  const handleDelete = async (id: string) => {
    const res = await safeFetchJson(`/api/council/debates/${id}`, {
      method: "DELETE",
    });
    if (!res.ok) return;
    setDebates((prev) => {
      const next = prev.filter((d) => d.id !== id);
      if (activeDebate?.id === id) setActiveDebate(next[0] || null);
      return next;
    });
  };

  const debaterAccent = (id: string) =>
    ACCENT_DOT[
      allDebaters.find((d) => d.id === id)?.accent || "terracotta"
    ] || ACCENT_DOT.terracotta;

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-sm font-semibold text-[#1A1918] dark:text-[#F4F1EA]">
          AI Council — 2-Round Multi-Persona Debate
        </h3>
        <p className="text-xs text-slate-500 dark:text-[#A8A49B] mt-0.5 max-w-2xl">
          Pit 2–3 personas against each other across opening arguments and direct rebuttals, ending with a neutral verdict and trade-off matrix.
        </p>
      </div>

      {/* Debate Composer */}
      <form
        onSubmit={handleRun}
        className="border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] rounded-xl p-4 space-y-4"
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <label className="md:col-span-2 block space-y-1">
            <span className="text-[11px] font-medium text-slate-600 dark:text-[#C5C0B6]">
              Decision or dilemma *
            </span>
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              maxLength={700}
              placeholder="e.g. Should I leave my full-time job to go all-in on freelancing in 2027?"
              className="w-full px-3 py-2 text-xs rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] focus:outline-none focus:border-[#C96A3D]"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-slate-600 dark:text-[#C5C0B6]">
              Output language
            </span>
            <select
              value={language}
              onChange={(e) =>
                setLanguage(e.target.value as "en-IN" | "hi-IN" | "en-US")
              }
              className="w-full px-2.5 py-2 text-xs rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] focus:outline-none focus:border-[#C96A3D]"
            >
              <option value="en-IN">English (IN)</option>
              <option value="hi-IN">Hinglish / Hindi</option>
              <option value="en-US">English (US)</option>
            </select>
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-[11px] font-medium text-slate-600 dark:text-[#C5C0B6]">
            Optional constraints (budget, timeline, family/exam context)
          </span>
          <textarea
            value={context}
            onChange={(e) => setContext(e.target.value)}
            rows={2}
            maxLength={1800}
            placeholder="e.g. 6 months savings, 2 recurring clients interested, paying rent in Bengaluru..."
            className="w-full px-3 py-2 text-xs rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] focus:outline-none focus:border-[#C96A3D] resize-y"
          />
        </label>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-slate-600 dark:text-[#C5C0B6]">
              Select 2–3 debaters ({selectedIds.length}/3 selected)
            </span>
            <span className="text-slate-400">
              Custom personas automatically ground in their attached RAG files
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {allDebaters.map((d) => {
              const active = selectedIds.includes(d.id);
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => toggleDebater(d.id)}
                  className={`flex items-start justify-between gap-2 text-left px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
                    active
                      ? "border-[#C96A3D] bg-[#C96A3D]/8"
                      : "border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] hover:border-[#C96A3D]/50"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-[#1A1918] dark:text-[#F4F1EA]">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          ACCENT_DOT[d.accent] || ACCENT_DOT.terracotta
                        }`}
                      />
                      <span className="truncate">{d.name}</span>
                    </div>
                    <div className="text-[10.5px] text-slate-500 dark:text-[#A8A49B] truncate pl-3.5">
                      {d.roleSummary}
                    </div>
                  </div>
                  {active && (
                    <Check className="w-3.5 h-3.5 text-[#C96A3D] shrink-0 mt-0.5" />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {errorMsg && (
          <div className="text-xs text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 px-3 py-2 rounded-lg">
            {errorMsg}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="text-[11px] text-slate-500 dark:text-[#A8A49B] tabular-nums">
            {isRunning
              ? elapsedSec < 8
                ? `Round 1: Opening arguments… (${elapsedSec}s)`
                : `Round 2: Cross-rebuttals & Chair's Verdict… (${elapsedSec}s)`
              : "2 sequential free-tier rounds · Round 1 → Rebuttals → Verdict"}
          </div>
          <button
            type="submit"
            disabled={isRunning || selectedIds.length < 2}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] disabled:opacity-55 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isRunning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Scale className="w-3.5 h-3.5" />
            )}
            <span>{isRunning ? "Running Debate…" : "Run Debate"}</span>
          </button>
        </div>
      </form>

      {/* Active Debate Readout */}
      {loadingList ? (
        <div className="py-6 text-xs text-slate-500 flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>Loading saved debates…</span>
        </div>
      ) : activeDebate ? (
        <div className="space-y-6">
          {/* Verdict Section */}
          <section className="space-y-4 border-b border-[#E2DFD7] dark:border-[#3A3835] pb-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="text-[11px] text-slate-500 dark:text-[#A8A49B] tabular-nums">
                  Chair’s Verdict · {activeDebate.debaters.map((d) => d.name).join(" vs ")} ·{" "}
                  {new Date(activeDebate.createdAt).toLocaleDateString()}
                </div>
                <h4 className="text-base font-semibold text-[#1A1918] dark:text-[#F4F1EA]">
                  {activeDebate.verdict.headline}
                </h4>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopy(activeDebate)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] hover:border-[#C96A3D] hover:text-[#C96A3D] cursor-pointer whitespace-nowrap"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </button>
                {onSaveToDocs && (
                  <button
                    type="button"
                    onClick={() =>
                      onSaveToDocs(
                        `Council: ${activeDebate.question.slice(0, 48)}`,
                        debateToMarkdown(activeDebate)
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] hover:border-[#C96A3D] hover:text-[#C96A3D] cursor-pointer whitespace-nowrap"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Save to Docs</span>
                  </button>
                )}
              </div>
            </div>

            <p className="text-xs leading-relaxed text-slate-700 dark:text-[#DFDBD2]">
              {activeDebate.verdict.recommendation}
            </p>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1 text-xs">
              <div>
                <div className="text-[11px] font-medium text-slate-500 dark:text-[#A8A49B] mb-1">
                  Key reasons
                </div>
                <ul className="space-y-1 text-slate-700 dark:text-[#D9D5CC]">
                  {activeDebate.verdict.why.map((item, i) => (
                    <li key={i} className="leading-snug">
                      · {item}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="text-[11px] font-medium text-amber-700 dark:text-amber-400 mb-1">
                  Biggest risk
                </div>
                <p className="text-slate-700 dark:text-[#D9D5CC] leading-snug">
                  {activeDebate.verdict.biggestRisk}
                </p>
              </div>
              <div>
                <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 mb-1">
                  Next 48-hour step
                </div>
                <p className="text-slate-700 dark:text-[#D9D5CC] leading-snug">
                  {activeDebate.verdict.nextStep}
                </p>
              </div>
            </div>

            {/* Trade-Off Matrix */}
            {activeDebate.verdict.tradeOffs.length > 0 && (
              <div className="overflow-x-auto pt-2">
                <table className="w-full text-xs border-collapse tabular-nums">
                  <thead>
                    <tr className="border-b border-[#E2DFD7] dark:border-[#3A3835] text-left text-[11px] text-slate-500 dark:text-[#A8A49B]">
                      <th className="py-2 pr-4 font-medium">Criterion</th>
                      {activeDebate.debaters.map((d) => (
                        <th key={d.id} className="py-2 px-3 font-medium">
                          {d.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2DFD7]/70 dark:divide-[#3A3835]/70">
                    {activeDebate.verdict.tradeOffs.map((row, idx) => (
                      <tr key={idx}>
                        <td className="py-2 pr-4 font-medium text-[#1A1918] dark:text-[#F4F1EA]">
                          {row.criterion}
                        </td>
                        {activeDebate.debaters.map((d) => (
                          <td
                            key={d.id}
                            className="py-2 px-3 text-slate-600 dark:text-[#C5C0B6]"
                          >
                            {row.scores[d.name] || "—"}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Round 1 */}
          <section className="space-y-3 border-b border-[#E2DFD7] dark:border-[#3A3835] pb-5">
            <h5 className="text-xs font-semibold text-[#1A1918] dark:text-[#F4F1EA]">
              01. Opening Positions
            </h5>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {activeDebate.round1.map((turn) => (
                <div key={turn.debaterId} className="space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#1A1918] dark:text-[#F4F1EA]">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${debaterAccent(
                        turn.debaterId
                      )}`}
                    />
                    <span className="truncate">{turn.speaker}</span>
                  </div>
                  <p className="text-xs font-medium text-slate-700 dark:text-[#E5E2DA] leading-snug">
                    {turn.stance}
                  </p>
                  <ul className="space-y-1 text-[11.5px] text-slate-600 dark:text-[#B8B4AB]">
                    {turn.points.map((pt, i) => (
                      <li key={i} className="leading-snug">
                        · {pt}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>

          {/* Round 2 */}
          <section className="space-y-3">
            <h5 className="text-xs font-semibold text-[#1A1918] dark:text-[#F4F1EA]">
              02. Direct Rebuttals
            </h5>
            <div className="divide-y divide-[#E2DFD7]/70 dark:divide-[#3A3835]/70">
              {activeDebate.round2.map((turn) => (
                <div key={turn.debaterId} className="py-3 first:pt-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${debaterAccent(
                        turn.debaterId
                      )}`}
                    />
                    <span className="font-semibold text-[#1A1918] dark:text-[#F4F1EA]">
                      {turn.speaker}
                    </span>
                    {turn.target && (
                      <span className="text-[11px] text-slate-500 dark:text-[#A8A49B]">
                        · countering {turn.target}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-800 dark:text-[#E5E2DA] font-medium pl-4">
                    {turn.stance}
                  </p>
                  <ul className="space-y-1 text-[11.5px] text-slate-600 dark:text-[#B8B4AB] pl-4">
                    {turn.points.map((pt, i) => (
                      <li key={i}>· {pt}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : (
        <div className="py-6 text-xs text-slate-500 dark:text-[#A8A49B] border-t border-[#E2DFD7] dark:border-[#3A3835]">
          No debates run yet. Ask a tough decision question above to watch 2–3 personas debate it.
        </div>
      )}

      {/* Past Debates List */}
      {debates.length > 1 && (
        <div className="space-y-2 border-t border-[#E2DFD7] dark:border-[#3A3835] pt-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-[#A8A49B]">
            Saved debates ({debates.length})
          </div>
          <div className="divide-y divide-[#E2DFD7]/70 dark:divide-[#3A3835]/70">
            {debates.map((d) => (
              <div
                key={d.id}
                className="flex items-center justify-between gap-2 py-2"
              >
                <button
                  type="button"
                  onClick={() => setActiveDebate(d)}
                  className={`text-left min-w-0 cursor-pointer hover:text-[#C96A3D] ${
                    activeDebate?.id === d.id
                      ? "text-[#C96A3D] font-medium"
                      : "text-slate-700 dark:text-[#D9D5CC]"
                  }`}
                >
                  <div className="text-xs truncate">{d.question}</div>
                  <div className="text-[10.5px] text-slate-400 tabular-nums">
                    {d.debaters.map((x) => x.name).join(" vs ")} ·{" "}
                    {new Date(d.createdAt).toLocaleDateString()}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(d.id)}
                  className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                  title="Delete debate"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
