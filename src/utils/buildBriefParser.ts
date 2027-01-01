/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface BuildBriefOption {
  id: string;
  label: string;
}

export interface BuildBriefQuestion {
  id: "vibe" | "scroll" | "motion" | "features";
  label: string;
  multi?: boolean;
  options: BuildBriefOption[];
  defaultIds: string[];
}

export interface BuildBriefData {
  version: 1;
  id: string;
  archetype: string;
  language: "en" | "hi" | "hinglish";
  originalPrompt: string;
  title: string;
  subtitle: string;
  introLine: string;
  brandPlaceholder: string;
  buildButtonLabel: string;
  skipButtonLabel: string;
  notesLabel: string;
  questions: BuildBriefQuestion[];
}

const COMPLETE_BRIEF_REGEX = /<!--\s*IMBRIS_BUILD_BRIEF\s*:\s*([\s\S]*?)\s*-->/gi;
const PARTIAL_BRIEF_REGEX = /<!--\s*IMBRIS_BUILD_BRIEF[\s\S]*$/gi;
export const CONFIRMED_BRIEF_TAG = "[BUILD BRIEF CONFIRMED]";

export function stripBuildBriefMarker(raw: string): string {
  return (raw || "")
    .replace(COMPLETE_BRIEF_REGEX, "")
    .replace(PARTIAL_BRIEF_REGEX, "")
    .trim();
}

export function parseBuildBriefFromContent(raw: string): {
  body: string;
  brief: BuildBriefData | null;
} {
  if (!raw || !raw.includes("IMBRIS_BUILD_BRIEF")) {
    return { body: raw || "", brief: null };
  }

  let brief: BuildBriefData | null = null;
  COMPLETE_BRIEF_REGEX.lastIndex = 0;
  const match = COMPLETE_BRIEF_REGEX.exec(raw);
  if (match && match[1]) {
    try {
      const parsed = JSON.parse(match[1]);
      if (parsed && Array.isArray(parsed.questions) && parsed.questions.length > 0) {
        brief = parsed as BuildBriefData;
      }
    } catch {
      brief = null;
    }
  }

  return {
    body: stripBuildBriefMarker(raw),
    brief,
  };
}

export function formatConfirmedBriefMessage(
  brief: BuildBriefData,
  selections: Record<string, string[]>,
  notes: string,
  useDefaults: boolean
): string {
  const getLabels = (q: BuildBriefQuestion) => {
    const ids = useDefaults ? q.defaultIds : selections[q.id] || q.defaultIds;
    return q.options
      .filter((o) => ids.includes(o.id))
      .map((o) => o.label);
  };

  const vibeQ = brief.questions.find((q) => q.id === "vibe");
  const scrollQ = brief.questions.find((q) => q.id === "scroll");
  const motionQ = brief.questions.find((q) => q.id === "motion");
  const featuresQ = brief.questions.find((q) => q.id === "features");

  const lines = [
    CONFIRMED_BRIEF_TAG,
    `Request: ${brief.originalPrompt}`,
    vibeQ ? `Style: ${getLabels(vibeQ).join(", ")}` : "",
    scrollQ ? `Scroll: ${getLabels(scrollQ).join(", ")}` : "",
    motionQ ? `Motion: ${getLabels(motionQ).join(", ")}` : "",
    featuresQ && getLabels(featuresQ).length > 0
      ? `Features: ${getLabels(featuresQ).join(", ")}`
      : "",
    !useDefaults && notes.trim() ? `Brand / Notes: ${notes.trim()}` : "",
  ].filter(Boolean);

  return lines.join("\n");
}

export function parseConfirmedBriefForDisplay(raw: string): {
  isConfirmedBrief: boolean;
  title: string;
  summary: string;
} {
  if (!raw || !raw.includes(CONFIRMED_BRIEF_TAG)) {
    return { isConfirmedBrief: false, title: raw || "", summary: "" };
  }
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const pick = (prefix: string) => {
    const found = lines.find((l) => l.toLowerCase().startsWith(prefix.toLowerCase()));
    return found ? found.slice(prefix.length).trim() : "";
  };
  const req = pick("Request:") || "Build request";
  const parts = [pick("Style:"), pick("Scroll:"), pick("Motion:") || pick("3D & Motion:"), pick("Brand / Notes:")]
    .filter(Boolean);
  return {
    isConfirmedBrief: true,
    title: req,
    summary: parts.join(" · "),
  };
}
