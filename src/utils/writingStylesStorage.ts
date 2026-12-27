/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { CustomWritingStyle, WritingStylePresetId } from "../types";
import { safeStorage } from "./storage";
import { supabase } from "./supabaseClient";

export interface WritingStyleOption {
  id: WritingStylePresetId;
  label: string;
  description: string;
}

export const WRITING_STYLE_PRESETS: WritingStyleOption[] = [
  { id: "normal", label: "Normal", description: "Balanced, natural Imbris voice" },
  { id: "concise", label: "Concise", description: "Direct & high-signal, zero fluff" },
  { id: "explanatory", label: "Explanatory", description: "Step-by-step with examples" },
  { id: "formal", label: "Formal", description: "Executive, polished & crisp" },
  { id: "hinglish", label: "Hinglish", description: "Natural friendly Hinglish tone" },
];

export const MAX_CUSTOM_STYLES = 8;

function getStylesKey(uid?: string): string {
  return `imbris_writing_styles_${uid || "guest@nexa.ai"}`;
}

function getActiveStyleKey(uid?: string): string {
  return `imbris_active_style_${uid || "guest@nexa.ai"}`;
}

function sanitizeStyles(raw: unknown): CustomWritingStyle[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomWritingStyle[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Partial<CustomWritingStyle>;
    const name = String(obj.name || "").trim().slice(0, 48);
    const sample = String(obj.sample || "").trim().slice(0, 1200);
    if (!name || !sample) continue;
    out.push({
      id: typeof obj.id === "string" && obj.id ? obj.id : `style-${Date.now()}-${out.length}`,
      name,
      sample,
      updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : new Date().toISOString(),
    });
    if (out.length >= MAX_CUSTOM_STYLES) break;
  }
  return out;
}

export function loadCustomStyles(uid?: string): CustomWritingStyle[] {
  try {
    const raw = safeStorage.getItem(getStylesKey(uid));
    if (!raw) return [];
    return sanitizeStyles(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveCustomStylesLocal(uid: string | undefined, styles: CustomWritingStyle[]): void {
  try {
    safeStorage.setItem(getStylesKey(uid), JSON.stringify(sanitizeStyles(styles)));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadActiveStyleChoice(uid?: string): { preset: WritingStylePresetId; customId?: string } {
  try {
    const raw = safeStorage.getItem(getActiveStyleKey(uid));
    if (!raw) return { preset: "normal" };
    const parsed = JSON.parse(raw);
    const preset: WritingStylePresetId =
      parsed?.preset === "concise" ||
      parsed?.preset === "explanatory" ||
      parsed?.preset === "formal" ||
      parsed?.preset === "hinglish" ||
      parsed?.preset === "custom"
        ? parsed.preset
        : "normal";
    return {
      preset,
      customId: typeof parsed?.customId === "string" ? parsed.customId : undefined,
    };
  } catch {
    return { preset: "normal" };
  }
}

export function saveActiveStyleChoice(
  uid: string | undefined,
  choice: { preset: WritingStylePresetId; customId?: string }
): void {
  try {
    safeStorage.setItem(getActiveStyleKey(uid), JSON.stringify(choice));
  } catch {
    // Ignore storage quota errors
  }
}

export async function syncCustomStylesToAccount(
  uid: string | undefined,
  styles: CustomWritingStyle[],
  isGuest: boolean
): Promise<boolean> {
  const clean = sanitizeStyles(styles);
  saveCustomStylesLocal(uid, clean);
  if (isGuest || !uid) return false;
  try {
    const serialized = JSON.stringify(clean);
    if (serialized.length > 10000) return false;
    const { error } = await supabase.auth.updateUser({
      data: { imbris_writing_styles: clean },
    });
    return !error;
  } catch {
    return false;
  }
}

export async function hydrateCustomStylesFromAccount(
  uid: string | undefined,
  isGuest: boolean
): Promise<CustomWritingStyle[]> {
  const local = loadCustomStyles(uid);
  if (isGuest || !uid) return local;
  try {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data?.user?.user_metadata?.imbris_writing_styles) return local;
    const remote = sanitizeStyles(data.user.user_metadata.imbris_writing_styles);
    if (remote.length === 0) return local;
    const map = new Map<string, CustomWritingStyle>();
    for (const s of remote) map.set(s.id, s);
    for (const s of local) map.set(s.id, s);
    const merged = Array.from(map.values()).slice(0, MAX_CUSTOM_STYLES);
    saveCustomStylesLocal(uid, merged);
    return merged;
  } catch {
    return local;
  }
}
