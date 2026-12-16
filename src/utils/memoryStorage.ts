/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { MemoryCategory, SmartToolbarPrefs, UserMemoryItem } from "../types";
import { safeStorage } from "./storage";

export const MEMORY_PROMPT_CHAR_BUDGET = 4000;
export const MAX_MEMORY_ITEMS = 40;

const VALID_CATEGORIES = new Set<MemoryCategory>([
  "profile",
  "stack",
  "preference",
  "rule",
]);

function getMemoriesKey(uid?: string): string {
  return `imbris_memories_${uid || "guest@nexa.ai"}`;
}

function getToolbarPrefsKey(uid?: string): string {
  return `imbris_smart_toolbar_${uid || "guest@nexa.ai"}`;
}

export function loadMemoriesForUser(uid?: string): UserMemoryItem[] {
  try {
    const raw = safeStorage.getItem(getMemoriesKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (m): m is UserMemoryItem =>
          Boolean(m && typeof m.id === "string" && typeof m.content === "string" && m.content.trim())
      )
      .map((m) => ({
        ...m,
        content: m.content.trim(),
        category: VALID_CATEGORIES.has(m.category) ? m.category : "rule",
        enabled: m.enabled !== false,
        createdAt: m.createdAt || new Date().toISOString(),
        updatedAt: m.updatedAt || m.createdAt || new Date().toISOString(),
      }))
      .slice(0, MAX_MEMORY_ITEMS);
  } catch {
    return [];
  }
}

export function saveMemoriesForUser(uid: string | undefined, items: UserMemoryItem[]): void {
  try {
    safeStorage.setItem(getMemoriesKey(uid), JSON.stringify(items.slice(0, MAX_MEMORY_ITEMS)));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadSmartToolbarPrefs(uid?: string): SmartToolbarPrefs {
  const defaults: SmartToolbarPrefs = {
    autoTldr: false,
    compareTable: false,
    visualAnswer: false,
  };
  try {
    const raw = safeStorage.getItem(getToolbarPrefsKey(uid));
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return defaults;
    return {
      autoTldr: Boolean(parsed.autoTldr),
      compareTable: Boolean(parsed.compareTable),
      visualAnswer: Boolean(parsed.visualAnswer),
    };
  } catch {
    return defaults;
  }
}

export function saveSmartToolbarPrefs(
  uid: string | undefined,
  prefs: SmartToolbarPrefs
): void {
  try {
    safeStorage.setItem(getToolbarPrefsKey(uid), JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function buildMemoryPayloadItems(
  memories: UserMemoryItem[]
): Array<{ content: string; category: MemoryCategory }> {
  const active: Array<{ content: string; category: MemoryCategory }> = [];
  let remaining = MEMORY_PROMPT_CHAR_BUDGET;

  for (const item of memories) {
    if (!item.enabled) continue;
    const trimmed = item.content.trim();
    if (!trimmed) continue;
    if (remaining <= 0) break;
    const chunk = trimmed.slice(0, Math.min(320, remaining));
    remaining -= chunk.length;
    active.push({
      content: chunk,
      category: VALID_CATEGORIES.has(item.category) ? item.category : "rule",
    });
  }

  return active;
}

export function inferMemoryCategory(text: string): MemoryCategory {
  const lower = text.toLowerCase();
  if (
    /\b(react|typescript|javascript|python|next|node|tailwind|postgres|sql|docker|aws|flutter|go|rust|java|stack|framework|api)\b/.test(
      lower
    )
  ) {
    return "stack";
  }
  if (
    /\b(i am|my name|i work|developer|student|founder|designer|engineer|live in|timezone|role)\b/.test(
      lower
    )
  ) {
    return "profile";
  }
  if (
    /\b(hinglish|hindi|english|tone|concise|short|bullet|format|style|prefer|language)\b/.test(
      lower
    )
  ) {
    return "preference";
  }
  return "rule";
}

export function extractMemoryDraftFromMessage(rawContent: string): string {
  if (!rawContent || !rawContent.trim()) return "";

  const cleaned = rawContent
    .replace(/\[TLDR\][\s\S]*?\[\/TLDR\]/gi, "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[(\d+)\]/g, "")
    .trim();

  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*•>\d.)\s]+/, "").trim())
    .filter((l) => l.length >= 12);

  if (lines.length === 0) {
    return cleaned.replace(/\s+/g, " ").slice(0, 220);
  }

  // Pick first 1-2 meaningful lines cleanly within 220 chars
  let draft = lines[0];
  if (draft.length < 110 && lines[1]) {
    draft = `${draft} — ${lines[1]}`;
  }
  return draft.replace(/\s+/g, " ").slice(0, 220).trim();
}
