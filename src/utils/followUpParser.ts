/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

const COMPLETE_FOLLOWUP_REGEX = /<!--\s*IMBRIS_FOLLOWUPS\s*:\s*([\s\S]*?)\s*-->/gi;
const PARTIAL_FOLLOWUP_REGEX = /<!--\s*I(?:M(?:B(?:R(?:I(?:S(?:_(?:F(?:O(?:L(?:L(?:O(?:W(?:U(?:P(?:S[\s\S]*)?)?)?)?)?)?)?)?)?)?)?)?)?)?)?$/i;

/**
 * Strips both complete and in-progress streaming `<!--IMBRIS_FOLLOWUPS:...-->`
 * markers so raw HTML comments never appear in rendered prose, copies, or TTS.
 */
export function stripFollowUpMarker(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(COMPLETE_FOLLOWUP_REGEX, "")
    .replace(PARTIAL_FOLLOWUP_REGEX, "")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
}

/**
 * Extracts up to 3 concise, deduplicated follow-up suggestion prompts from a
 * trailing `<!--IMBRIS_FOLLOWUPS: ["...", "..."]-->` comment and returns the
 * cleaned message body.
 */
export function parseFollowUpsFromContent(raw: string): {
  body: string;
  followUps: string[];
} {
  if (!raw || !raw.includes("<!--")) {
    return { body: raw || "", followUps: [] };
  }

  let extracted: string[] = [];
  const matches = Array.from(raw.matchAll(COMPLETE_FOLLOWUP_REGEX));
  if (matches.length > 0) {
    const lastJson = (matches[matches.length - 1][1] || "").trim();
    try {
      const parsed = JSON.parse(lastJson);
      if (Array.isArray(parsed)) {
        const seen = new Set<string>();
        for (const item of parsed) {
          if (typeof item !== "string") continue;
          const cleaned = item.replace(/\s+/g, " ").trim();
          if (!cleaned || cleaned.length < 4 || cleaned.length > 90) continue;
          const key = cleaned.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          extracted.push(cleaned);
          if (extracted.length >= 3) break;
        }
      }
    } catch {
      extracted = [];
    }
  }

  return {
    body: stripFollowUpMarker(raw),
    followUps: extracted,
  };
}
