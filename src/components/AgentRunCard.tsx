/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  Loader2,
  Sparkles,
  Wrench,
  Search,
  ListChecks,
  ShieldCheck,
  OctagonX,
} from "lucide-react";
import type { AgentRun, AgentStepKind } from "../types";

interface AgentRunCardProps {
  agentRun: AgentRun;
  isLive?: boolean;
}

function getKindLabel(kind: AgentStepKind): string {
  switch (kind) {
    case "plan":
      return "Plan";
    case "research":
      return "Research";
    case "analyze":
      return "Analyze";
    case "build":
      return "Build";
    case "verify":
      return "Verify";
    case "repair":
      return "Refine";
    default:
      return "Step";
  }
}

function renderKindIcon(kind: AgentStepKind, status: string) {
  if (status === "running") {
    return <Loader2 className="w-3.5 h-3.5 text-[#C96A3D] animate-spin shrink-0 mt-0.5" />;
  }
  if (status === "completed") {
    return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />;
  }
  if (status === "error") {
    return <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />;
  }
  if (status === "skipped") {
    return <OctagonX className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />;
  }
  switch (kind) {
    case "research":
      return <Search className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />;
    case "verify":
      return <ShieldCheck className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />;
    case "repair":
      return <Wrench className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />;
    case "plan":
      return <ListChecks className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />;
    default:
      return (
        <span className="w-2 h-2 rounded-full border border-slate-300 dark:border-slate-600 shrink-0 mt-1.5 ml-0.5 mr-1" />
      );
  }
}

function formatDuration(ms?: number): string {
  if (!ms || ms < 500) return "0s";
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

export function AgentRunCard({ agentRun, isLive = false }: AgentRunCardProps) {
  const isRunning =
    isLive ||
    agentRun.status === "planning" ||
    agentRun.status === "running" ||
    agentRun.status === "verifying" ||
    agentRun.status === "repairing";

  const [expanded, setExpanded] = useState<boolean>(isRunning);

  // Auto-collapse smoothly once a live run finishes so the deliverable takes focus
  useEffect(() => {
    if (!isRunning) {
      setExpanded(false);
    } else {
      setExpanded(true);
    }
  }, [isRunning]);

  const completedCount = agentRun.steps.filter((s) => s.status === "completed").length;
  const totalCount = agentRun.steps.length;

  const statusText = (() => {
    switch (agentRun.status) {
      case "planning":
        return "Planning mission";
      case "running":
        return "Running steps";
      case "verifying":
        return "Verifying result";
      case "repairing":
        return "Refining deliverable";
      case "stopped":
        return "Stopped";
      case "error":
        return "Run incomplete";
      default:
        return agentRun.verification?.repaired
          ? "Completed & refined"
          : agentRun.verification?.passed
          ? "Verified & completed"
          : "Completed";
    }
  })();

  const statusColorClass =
    agentRun.status === "stopped"
      ? "text-amber-600 dark:text-amber-400"
      : agentRun.status === "error"
      ? "text-rose-600 dark:text-rose-400"
      : isRunning
      ? "text-[#C96A3D]"
      : "text-emerald-600 dark:text-emerald-400";

  return (
    <div
      id={`agent-run-card-${agentRun.startedAt}`}
      className="mb-3 rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.03] overflow-hidden text-left"
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-slate-100/70 dark:hover:bg-white/[0.04] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C96A3D]"
        aria-expanded={expanded}
      >
        <div className="flex items-center gap-2 min-w-0">
          {isRunning ? (
            <Loader2 className="w-3.5 h-3.5 text-[#C96A3D] animate-spin shrink-0" />
          ) : (
            <Sparkles className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />
          )}
          <span className="text-[12px] font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">
            Agent Run
          </span>
          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
            ·
          </span>
          <span className={`text-[12px] font-medium truncate ${statusColorClass}`}>
            {statusText}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0 text-[11px] font-mono tabular-nums text-slate-500 dark:text-[#A8A49B]">
          <span>
            {completedCount}/{totalCount}
          </span>
          {agentRun.durationMs > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>{formatDuration(agentRun.durationMs)}</span>
            </>
          )}
          {expanded ? (
            <ChevronUp className="w-3.5 h-3.5 ml-0.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 ml-0.5" />
          )}
        </div>
      </button>

      {expanded && (
        <div className="border-t border-slate-200/70 dark:border-white/[0.06] px-3.5 py-2.5 space-y-2">
          <ul className="space-y-2">
            {agentRun.steps.map((step) => {
              const isActive = step.status === "running";
              const isDone = step.status === "completed";
              return (
                <li key={step.id} className="flex items-start gap-2.5 text-[12px]">
                  {renderKindIcon(step.kind, step.status)}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="min-w-0 truncate">
                        <span
                          className={
                            isActive
                              ? "font-semibold text-slate-900 dark:text-white"
                              : isDone
                              ? "font-medium text-slate-700 dark:text-slate-200"
                              : "text-slate-500 dark:text-[#A8A49B]"
                          }
                        >
                          {step.title}
                        </span>
                        <span className="ml-1.5 text-[11px] text-slate-400 dark:text-slate-500">
                          {getKindLabel(step.kind)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 text-[10.5px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                        {typeof step.sourceCount === "number" && step.sourceCount > 0 && (
                          <span>{step.sourceCount} src</span>
                        )}
                        {typeof step.durationMs === "number" && step.durationMs >= 500 && (
                          <span>{formatDuration(step.durationMs)}</span>
                        )}
                      </div>
                    </div>
                    {step.summary && (
                      <p className="mt-0.5 text-[11.5px] leading-snug text-slate-500 dark:text-[#A8A49B]">
                        {step.summary}
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>

          {agentRun.verification && (
            <div className="pt-2 mt-1 border-t border-slate-200/70 dark:border-white/[0.06] text-[11.5px] text-slate-600 dark:text-slate-300 space-y-1">
              <div className="flex items-center gap-1.5 font-medium">
                <ShieldCheck
                  className={`w-3.5 h-3.5 shrink-0 ${
                    agentRun.verification.passed
                      ? "text-emerald-500"
                      : "text-amber-500"
                  }`}
                />
                <span>
                  {agentRun.verification.repaired
                    ? agentRun.verification.repairNote || "Verified after automatic refinement."
                    : agentRun.verification.passed
                    ? "Verification checks passed."
                    : "Completed with notes below."}
                </span>
              </div>
              {agentRun.verification.checksPassed.length > 0 && (
                <div className="pl-5 text-[11px] text-slate-500 dark:text-[#A8A49B]">
                  {agentRun.verification.checksPassed.join(" · ")}
                </div>
              )}
              {agentRun.verification.issuesFound.length > 0 && !agentRun.verification.repaired && (
                <div className="pl-5 text-[11px] text-amber-600 dark:text-amber-400">
                  Notes: {agentRun.verification.issuesFound.join(" · ")}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
