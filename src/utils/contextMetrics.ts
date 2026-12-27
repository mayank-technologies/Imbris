/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Message, ProjectSpace, UserMemoryItem } from "../types";

export const DEFAULT_CONTEXT_TOKEN_BUDGET = 32000;

export interface ContextUsageStats {
  estimatedTokens: number;
  budgetTokens: number;
  pct: number;
  level: "calm" | "warm" | "high";
  messageTokens: number;
  spaceTokens: number;
  memoryTokens: number;
}

export function estimateTokensFromChars(chars: number): number {
  if (!chars || chars <= 0) return 0;
  return Math.ceil(chars / 3.8);
}

export function estimateContextUsage(
  messages: Message[],
  activeSpace?: ProjectSpace | null,
  memories: UserMemoryItem[] = [],
  budgetTokens: number = DEFAULT_CONTEXT_TOKEN_BUDGET
): ContextUsageStats {
  let messageChars = 0;
  for (const m of messages) {
    messageChars += (m.content || "").length;
    if (m.pastedSnippets?.length) {
      for (const snip of m.pastedSnippets) {
        messageChars += (snip.content || "").length;
      }
    }
    if (m.attachment?.textPreview) {
      messageChars += Math.min(4000, m.attachment.textPreview.length);
    }
  }

  let spaceChars = 0;
  if (activeSpace) {
    spaceChars += (activeSpace.instructions || "").length;
    for (const d of activeSpace.knowledgeDocs || []) {
      if (d.enabled) spaceChars += (d.content || "").length;
    }
  }

  let memoryChars = 0;
  for (const mem of memories) {
    if (mem.enabled) memoryChars += (mem.content || "").length;
  }

  const messageTokens = estimateTokensFromChars(messageChars);
  const spaceTokens = estimateTokensFromChars(Math.min(20000, spaceChars));
  const memoryTokens = estimateTokensFromChars(Math.min(4000, memoryChars));
  const estimatedTokens = messageTokens + spaceTokens + memoryTokens;
  const pct = Math.min(100, Math.round((estimatedTokens / Math.max(1, budgetTokens)) * 100));
  const level: ContextUsageStats["level"] = pct >= 90 ? "high" : pct >= 70 ? "warm" : "calm";

  return {
    estimatedTokens,
    budgetTokens,
    pct,
    level,
    messageTokens,
    spaceTokens,
    memoryTokens,
  };
}

export function formatCompactTokens(tokens: number): string {
  if (tokens < 1000) return `${tokens}`;
  return `${(tokens / 1000).toFixed(tokens >= 10000 ? 0 : 1)}k`;
}

export function buildCompactSummaryPrompt(messages: Message[]): string {
  const transcript = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => {
      const role = m.role === "user" ? "USER" : "IMBRIS";
      const body = (m.content || "").trim().slice(0, 2200);
      return `${role}: ${body}`;
    })
    .join("\n\n")
    .slice(-26000);

  return `Create a crisp, lossless carry-forward brief of the conversation below so we can continue cleanly in a fresh chat without re-explaining anything.

Format cleanly using these headings:
### Goal & Context
### Key Decisions & Facts
### Code / Artifacts / Specs So Far
### Open Questions & Next Steps

Keep it concise, concrete, and faithful to the exact facts, filenames, numbers, and preferences discussed. Do not invent anything new.

---
CONVERSATION:
${transcript}`;
}
