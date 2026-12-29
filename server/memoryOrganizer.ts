/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { orchestrateGenerate } from "./aiOrchestrator.js";
import { extractJsonFromText } from "./providers/shared.js";

export type OrganizedMemoryCategory = "profile" | "stack" | "preference" | "goals" | "rule";

export interface MemoryProposal {
  action: "add" | "merge";
  targetId?: string;
  previousContent?: string;
  content: string;
  category: OrganizedMemoryCategory;
  confidence: number;
  reason: string;
}

const VALID_CATEGORIES = new Set<OrganizedMemoryCategory>([
  "profile",
  "stack",
  "preference",
  "goals",
  "rule",
]);

function normalizeTextForDedup(raw: string): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function organizeMemoriesFromMessages(params: {
  messages: Array<{ role: string; content: string }>;
  existingMemories: Array<{ id: string; content: string; category: string }>;
}): Promise<MemoryProposal[]> {
  const recent = (params.messages || [])
    .slice(-12)
    .map((m) => `${m.role.toUpperCase()}: ${String(m.content || "").slice(0, 700)}`)
    .join("\n\n");

  if (recent.trim().length < 80) return [];

  const existingSummary =
    params.existingMemories.length > 0
      ? params.existingMemories
          .slice(0, 60)
          .map((m) => `- [id=${m.id}] (${m.category}) ${m.content}`)
          .join("\n")
      : "(none yet)";

  const prompt = `You are a careful memory curator for an AI workspace.
Extract ONLY durable, recurring user facts, tech stack details, communication preferences, active project goals, or explicit working rules from the conversation below.
Do NOT save one-off questions, ephemeral data, passwords, API keys, or sensitive credentials.

EXISTING SAVED MEMORIES:
${existingSummary}

RECENT CONVERSATION:
${recent}

Return STRICT JSON only (no markdown fences) matching this shape:
{
  "proposals": [
    {
      "action": "add" | "merge",
      "targetId": "existing memory id if action is merge, else omit",
      "content": "Concise durable memory statement under 180 chars",
      "category": "profile" | "stack" | "preference" | "goals" | "rule",
      "confidence": 0.0 to 1.0,
      "reason": "Short plain-English reason (under 10 words)"
    }
  ]
}
If nothing durable is worth remembering, return {"proposals": []}. Maximum 4 proposals.`;

  try {
    const result = await orchestrateGenerate({
      taskType: "chat",
      mode: "general",
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      systemInstruction:
        "You output clean JSON only. Never extract secrets, keys, tokens, or transient facts.",
      thinkingDepth: "low",
      turboMode: true,
    });

    const parsed = extractJsonFromText(result.text || "{}") || {};
    const rawList: any[] = Array.isArray(parsed?.proposals) ? parsed.proposals : [];

    const existingMap = new Map(params.existingMemories.map((m) => [m.id, m]));
    const existingNormSet = new Set(
      params.existingMemories.map((m) => normalizeTextForDedup(m.content))
    );

    const out: MemoryProposal[] = [];
    for (const item of rawList.slice(0, 4)) {
      const content = String(item?.content || "").replace(/[\r\n]+/g, " ").trim().slice(0, 220);
      if (content.length < 12) continue;
      // Redact any accidental secret patterns
      if (/AIza|sk-ant-|gsk_|sk-or-v1-|password\s*[:=]/i.test(content)) continue;

      const norm = normalizeTextForDedup(content);
      const rawCat = String(item?.category || "preference").toLowerCase() as OrganizedMemoryCategory;
      const category: OrganizedMemoryCategory = VALID_CATEGORIES.has(rawCat)
        ? rawCat
        : "preference";
      const confidence = Math.max(0, Math.min(1, Number(item?.confidence ?? 0.75)));
      if (confidence < 0.55) continue;

      if (item?.action === "merge" && item?.targetId && existingMap.has(item.targetId)) {
        const target = existingMap.get(item.targetId)!;
        if (normalizeTextForDedup(target.content) === norm) continue;
        out.push({
          action: "merge",
          targetId: target.id,
          previousContent: target.content,
          content,
          category,
          confidence,
          reason: String(item?.reason || "Updated from recent chat").slice(0, 60),
        });
      } else {
        if (existingNormSet.has(norm)) continue;
        existingNormSet.add(norm);
        out.push({
          action: "add",
          content,
          category,
          confidence,
          reason: String(item?.reason || "Learned from conversation").slice(0, 60),
        });
      }
    }

    return out;
  } catch (err) {
    console.warn("[Imbris Memory Organizer] Skipped pass:", (err as Error)?.message);
    return [];
  }
}
