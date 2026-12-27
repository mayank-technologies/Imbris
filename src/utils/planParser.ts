/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { PlanStep } from "../types";

export interface ParsedPlanStream {
  steps: PlanStep[];
  body: string;
  isPlanOpen: boolean;
}

export function parsePlanContent(raw: string): ParsedPlanStream {
  if (!raw) return { steps: [], body: "", isPlanOpen: false };

  const openIdx = raw.indexOf("<plan>");
  if (openIdx === -1) {
    return { steps: [], body: raw, isPlanOpen: false };
  }

  const closeIdx = raw.indexOf("</plan>", openIdx + 6);
  const planRaw =
    closeIdx === -1 ? raw.slice(openIdx + 6) : raw.slice(openIdx + 6, closeIdx);
  const body =
    closeIdx === -1
      ? raw.slice(0, openIdx).trim()
      : `${raw.slice(0, openIdx)}${raw.slice(closeIdx + 7)}`.trim();

  const lines = planRaw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const steps: PlanStep[] = [];
  for (let i = 0; i < lines.length; i++) {
    const cleaned = lines[i].replace(/^[-*•\d.)]+\s*/, "").trim();
    if (!cleaned) continue;
    let status: PlanStep["status"] = closeIdx === -1 ? "active" : "done";
    let title = cleaned;

    const tagMatch = cleaned.match(/^\[(done|x|✓|active|in_progress|pending|\s)\]\s*(.+)$/i);
    if (tagMatch) {
      const marker = tagMatch[1].toLowerCase();
      title = tagMatch[2].trim();
      if (marker === "done" || marker === "x" || marker === "✓") {
        status = "done";
      } else if (marker === "active" || marker === "in_progress") {
        status = "active";
      } else {
        status = closeIdx === -1 ? "pending" : "done";
      }
    }

    if (title) {
      steps.push({ id: `plan-step-${i}`, title, status });
    }
  }

  return {
    steps,
    body,
    isPlanOpen: closeIdx === -1,
  };
}
