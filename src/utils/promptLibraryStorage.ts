/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { SlashPromptItem } from "../types";
import { safeStorage } from "./storage";
import { supabase } from "./supabaseClient";

export const MAX_CUSTOM_PROMPTS = 30;
const METADATA_SYNC_CHAR_LIMIT = 14000;

export const BUILT_IN_SLASH_PROMPTS: SlashPromptItem[] = [
  {
    id: "builtin-eli5",
    command: "eli5",
    title: "Explain Simply",
    description: "Simple analogies & plain steps",
    template: "Explain the following in very simple terms with one everyday analogy:\n\n",
    category: "study",
    isBuiltIn: true,
  },
  {
    id: "builtin-review",
    command: "review",
    title: "Code Review",
    description: "Bugs, edge cases & cleaner code",
    template:
      "Review this code strictly for bugs, edge cases, security risks, and maintainability. List concrete fixes first:\n\n",
    category: "coding",
    isBuiltIn: true,
  },
  {
    id: "builtin-bugs",
    command: "bugs",
    title: "Debug Root Cause",
    description: "Pinpoint error cause & minimal fix",
    template:
      "Find the exact root cause of this bug and provide the smallest safe fix with a brief explanation:\n\n",
    category: "coding",
    isBuiltIn: true,
  },
  {
    id: "builtin-bullets",
    command: "bullets",
    title: "Key Bullet Points",
    description: "Crisp scannable takeaway list",
    template: "Convert the following into concise, high-signal bullet points:\n\n",
    category: "writing",
    isBuiltIn: true,
  },
  {
    id: "builtin-summary",
    command: "summary",
    title: "Executive Summary",
    description: "3-line TL;DR plus action items",
    template:
      "Summarize the following into a 3-sentence TL;DR followed by concrete action items:\n\n",
    category: "analysis",
    isBuiltIn: true,
  },
  {
    id: "builtin-hinglish",
    command: "hinglish",
    title: "Natural Hinglish",
    description: "Explain or rewrite in Hinglish",
    template: "Isse simple, natural Hinglish me samjhao (Latin script):\n\n",
    category: "writing",
    isBuiltIn: true,
  },
  {
    id: "builtin-email",
    command: "email",
    title: "Polish Email",
    description: "Clear, polite & concise email",
    template:
      "Draft a crisp, professional, human-sounding email covering these points (include subject line):\n\n",
    category: "writing",
    isBuiltIn: true,
  },
  {
    id: "builtin-table",
    command: "table",
    title: "Comparison Table",
    description: "Structured pros/cons comparison",
    template:
      "Compare the following options in a clean Markdown table with pros, cons, best use case, and recommendation:\n\n",
    category: "analysis",
    isBuiltIn: true,
  },
  {
    id: "builtin-diagram",
    command: "diagram",
    title: "Mermaid Diagram",
    description: "Visual flowchart or architecture",
    template:
      "Create a clean, well-labeled Mermaid diagram (inside a ```mermaid code block) showing:\n\n",
    category: "coding",
    isBuiltIn: true,
  },
  {
    id: "builtin-chart",
    command: "chart",
    title: "Interactive Chart",
    description: "React JSX chart inside Canvas",
    template:
      "Build a clean, self-contained interactive React JSX chart/dashboard component (single default export using inline SVG and Tailwind) visualizing:\n\n",
    category: "analysis",
    isBuiltIn: true,
  },
];

function getStorageKey(uid?: string): string {
  return `imbris_prompt_library_${uid || "guest@nexa.ai"}`;
}

export function normalizeSlashCommand(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^\/+/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
}

function sanitizeCustomPromptList(raw: unknown): SlashPromptItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const cleaned: SlashPromptItem[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Partial<SlashPromptItem>;
    const command = normalizeSlashCommand(String(obj.command || ""));
    const title = String(obj.title || "").trim().slice(0, 48);
    const template = String(obj.template || "").trim().slice(0, 1200);
    if (!command || !title || !template || seen.has(command)) continue;
    seen.add(command);
    cleaned.push({
      id: typeof obj.id === "string" && obj.id ? obj.id : `cp-${Date.now()}-${cleaned.length}`,
      command,
      title,
      description: String(obj.description || "").trim().slice(0, 90) || "Custom template",
      template,
      category:
        obj.category === "coding" ||
        obj.category === "writing" ||
        obj.category === "study" ||
        obj.category === "analysis"
          ? obj.category
          : "custom",
      isBuiltIn: false,
      updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : new Date().toISOString(),
    });
    if (cleaned.length >= MAX_CUSTOM_PROMPTS) break;
  }

  return cleaned;
}

export function loadCustomPromptsLocal(uid?: string): SlashPromptItem[] {
  try {
    const raw = safeStorage.getItem(getStorageKey(uid));
    if (!raw) return [];
    return sanitizeCustomPromptList(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveCustomPromptsLocal(uid: string | undefined, prompts: SlashPromptItem[]): void {
  try {
    const sanitized = sanitizeCustomPromptList(prompts);
    safeStorage.setItem(getStorageKey(uid), JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export async function syncCustomPromptsToAccount(
  uid: string | undefined,
  prompts: SlashPromptItem[],
  isGuest: boolean
): Promise<{ synced: boolean; error?: string }> {
  const sanitized = sanitizeCustomPromptList(prompts);
  saveCustomPromptsLocal(uid, sanitized);

  if (isGuest || !uid) {
    return { synced: false };
  }

  try {
    const serialized = JSON.stringify(sanitized);
    if (serialized.length > METADATA_SYNC_CHAR_LIMIT) {
      return {
        synced: false,
        error: "Saved locally. Reduce prompt sizes slightly to enable cloud sync.",
      };
    }

    const { error } = await supabase.auth.updateUser({
      data: {
        imbris_prompts: sanitized,
        imbris_prompts_updated_at: new Date().toISOString(),
      },
    });
    if (error) {
      return { synced: false, error: "Saved locally; cloud sync will retry later." };
    }
    return { synced: true };
  } catch {
    return { synced: false, error: "Saved locally; cloud sync unavailable right now." };
  }
}

export async function hydrateCustomPromptsFromAccount(
  uid: string | undefined,
  isGuest: boolean
): Promise<SlashPromptItem[]> {
  const local = loadCustomPromptsLocal(uid);
  if (isGuest || !uid) return local;

  try {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data?.user?.user_metadata?.imbris_prompts) {
      return local;
    }
    const remote = sanitizeCustomPromptList(data.user.user_metadata.imbris_prompts);
    if (remote.length === 0) return local;

    // Merge remote + local preferring newer updatedAt per command
    const mergedMap = new Map<string, SlashPromptItem>();
    for (const item of remote) mergedMap.set(item.command, item);
    for (const item of local) {
      const existing = mergedMap.get(item.command);
      if (!existing) {
        mergedMap.set(item.command, item);
      } else {
        const localTs = Date.parse(item.updatedAt || "0") || 0;
        const remoteTs = Date.parse(existing.updatedAt || "0") || 0;
        if (localTs >= remoteTs) {
          mergedMap.set(item.command, item);
        }
      }
    }

    const merged = Array.from(mergedMap.values()).slice(0, MAX_CUSTOM_PROMPTS);
    saveCustomPromptsLocal(uid, merged);
    return merged;
  } catch {
    return local;
  }
}

export function getAllSlashPrompts(customPrompts: SlashPromptItem[]): SlashPromptItem[] {
  const customCommands = new Set(customPrompts.map((p) => p.command));
  const filteredBuiltIns = BUILT_IN_SLASH_PROMPTS.filter(
    (b) => !customCommands.has(b.command)
  );
  return [...customPrompts, ...filteredBuiltIns];
}

export function matchLeadingSlashQuery(inputValue: string): string | null {
  if (!inputValue.startsWith("/")) return null;
  // Activate slash menu only while typing the command token (before first space or newline)
  if (/[\s\n]/.test(inputValue)) return null;
  return inputValue.slice(1).toLowerCase();
}
