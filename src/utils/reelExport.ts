/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ReelProject, ReelSceneBeat } from "../types";

export function formatTimecode(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function toSrtTimestamp(totalSeconds: number): string {
  const safeMs = Math.max(0, Math.round(totalSeconds * 1000));
  const hrs = Math.floor(safeMs / 3_600_000);
  const mins = Math.floor((safeMs % 3_600_000) / 60_000);
  const secs = Math.floor((safeMs % 60_000) / 1000);
  const ms = safeMs % 1000;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(
    2,
    "0"
  )},${String(ms).padStart(3, "0")}`;
}

export function recalcLocalSceneTimings(scenes: ReelSceneBeat[]): ReelSceneBeat[] {
  let cursor = 0;
  return scenes.map((s) => {
    const dur = Math.max(2, Math.min(20, Math.round((s.endSec - s.startSec) || 4)));
    const startSec = cursor;
    const endSec = cursor + dur;
    cursor = endSec;
    return { ...s, startSec, endSec };
  });
}

export function buildReelSrtContent(project: ReelProject): string {
  const timed = recalcLocalSceneTimings(project.scenes);
  return timed
    .map((scene, idx) => {
      const start = toSrtTimestamp(scene.startSec);
      const end = toSrtTimestamp(scene.endSec);
      const text = (scene.onScreenText || scene.voiceover || "").trim();
      return `${idx + 1}\n${start} --> ${end}\n${text}`;
    })
    .join("\n\n");
}

export function buildReelPlainTextScript(project: ReelProject): string {
  const activeHook =
    project.hooks.find((h) => h.id === project.selectedHookId) || project.hooks[0];
  const timed = recalcLocalSceneTimings(project.scenes);
  const lines: string[] = [
    `${project.title} (${project.platform} · ${project.tone})`,
    "",
    activeHook ? `HOOK (${activeHook.label} - ${activeHook.angle}): ${activeHook.text}` : "",
    "",
    "SCENES:",
    ...timed.map(
      (s, i) =>
        `${i + 1}. [${formatTimecode(s.startSec)}-${formatTimecode(s.endSec)}]\n   VO: ${
          s.voiceover
        }\n   TEXT: ${s.onScreenText}\n   SHOT: ${s.visualDirection}\n   AUDIO: ${s.audioCue}`
    ),
    "",
    `CTA: ${project.ctaLine}`,
    "",
    `CAPTION:\n${project.postCaption}`,
    project.hashtags.length > 0 ? project.hashtags.join(" ") : "",
  ];
  return lines.filter((l) => l !== undefined).join("\n").trim();
}

export function downloadReelSrtFile(project: ReelProject) {
  const srt = buildReelSrtContent(project);
  const safeName =
    project.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "imbris-reel";
  const blob = new Blob([srt], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeName}.srt`;
  a.click();
  URL.revokeObjectURL(url);
}
