/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PastedSnippet } from "../types";

export interface ParsedThinkingStream {
  thinking: string;
  body: string;
  isThinkingOpen: boolean;
}

const OPEN_TAGS = ["<thinking>", "<thought>"];
const CLOSE_TAGS = ["</thinking>", "</thought>"];

function findPartialTagPrefixLength(text: string, tags: string[]): number {
  const maxCheck = Math.min(text.length, 16);
  for (let len = maxCheck; len >= 1; len--) {
    const suffix = text.slice(text.length - len).toLowerCase();
    if (tags.some((t) => t.startsWith(suffix) && t !== suffix)) {
      return len;
    }
  }
  return 0;
}

/**
 * Safely splits a streamed or completed AI response into reasoning (`thinking`)
 * and visible answer (`body`). Prevents partial `<thinking>` tags from flashing
 * inside the answer body while streaming.
 */
export function parseThinkingContent(raw: string): ParsedThinkingStream {
  if (!raw) {
    return { thinking: "", body: "", isThinkingOpen: false };
  }

  const lower = raw.toLowerCase();
  let openIdx = -1;
  let openTag = "";
  for (const tag of OPEN_TAGS) {
    const idx = lower.indexOf(tag);
    if (idx !== -1 && (openIdx === -1 || idx < openIdx)) {
      openIdx = idx;
      openTag = tag;
    }
  }

  if (openIdx === -1) {
    // Hold back a tiny trailing partial tag like "<thi" while streaming
    const partialLen = findPartialTagPrefixLength(raw, OPEN_TAGS);
    return {
      thinking: "",
      body: partialLen > 0 ? raw.slice(0, raw.length - partialLen) : raw,
      isThinkingOpen: false,
    };
  }

  const beforeOpen = raw.slice(0, openIdx);
  const afterOpenStart = openIdx + openTag.length;
  const afterOpenLower = lower.slice(afterOpenStart);

  let closeRelIdx = -1;
  let closeTag = "";
  for (const tag of CLOSE_TAGS) {
    const idx = afterOpenLower.indexOf(tag);
    if (idx !== -1 && (closeRelIdx === -1 || idx < closeRelIdx)) {
      closeRelIdx = idx;
      closeTag = tag;
    }
  }

  if (closeRelIdx === -1) {
    const inner = raw.slice(afterOpenStart);
    const partialCloseLen = findPartialTagPrefixLength(inner, CLOSE_TAGS);
    const safeThinking = partialCloseLen > 0 ? inner.slice(0, inner.length - partialCloseLen) : inner;
    return {
      thinking: safeThinking.trimStart(),
      body: beforeOpen.trim(),
      isThinkingOpen: true,
    };
  }

  const thinking = raw.slice(afterOpenStart, afterOpenStart + closeRelIdx).trim();
  const afterClose = raw.slice(afterOpenStart + closeRelIdx + closeTag.length);
  const body = `${beforeOpen}${afterClose}`.replace(/^\s+/, "");

  return {
    thinking,
    body,
    isThinkingOpen: false,
  };
}

export type ThinkingPreference = "auto" | "on" | "off";

const COMPLEX_PROMPT_PATTERN =
  /\b(why|how does|prove|proof|algorithm|time complexity|big[- ]?o|architect|architecture|system design|trade[- ]?off|compare|versus|vs\.?|debug|stack trace|root cause|optimize|refactor|edge case|security|audit|critique|review|evaluate|should i|pros|cons|equation|integral|derivative|probability|derive|step[- ]by[- ]step|analyze|analyse|analysis|strategy|roadmap|prd|spec|memo|sql query|migration|concurrency|race condition|deadlock|memory leak|kyun|kaise|samjhao|bug fix|fix karo|difference|fayda|nuksan|kya better|kaunsa|batao kyun|plan|decide|recommendation)\b/i;

export function shouldAutoEnableThinking(prompt: string, mode?: string): boolean {
  if (!prompt) return false;
  if (mode === "image" || mode === "video" || mode === "quiz" || mode === "factcheck" || mode === "pdf") {
    return false;
  }
  const trimmed = prompt.trim();
  if (trimmed.length < 14) return false;
  if (trimmed.length >= 160) return true;
  if (COMPLEX_PROMPT_PATTERN.test(trimmed)) return true;
  if (/```[\s\S]*```/.test(trimmed)) return true;
  const lineCount = trimmed.split(/\r?\n/).length;
  return lineCount >= 4;
}

export function resolveEnableThinking(
  pref: ThinkingPreference,
  prompt: string,
  mode?: string
): boolean {
  if (mode === "image" || mode === "video" || mode === "quiz" || mode === "factcheck") {
    return false;
  }
  if (pref === "on") return true;
  if (pref === "off") return false;
  return shouldAutoEnableThinking(prompt, mode);
}

/**
 * Long-Paste Auto Card (`PASTED`) helpers.
 * Converts pastes over 500 characters or 10 lines into compact cards.
 */
export function shouldAutoConvertPaste(text: string): boolean {
  if (!text) return false;
  const normalized = text.replace(/\r\n/g, "\n");
  if (normalized.length > 500) return true;
  const lines = normalized.split("\n").length;
  return lines > 10;
}

export function buildPastedSnippet(text: string, existingId?: string): PastedSnippet {
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const firstNonEmpty =
    lines.find((line) => line.trim().length > 0)?.trim() || "Pasted text";
  const title =
    firstNonEmpty.length > 42 ? `${firstNonEmpty.slice(0, 42)}…` : firstNonEmpty;

  return {
    id: existingId || `paste-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title,
    content: normalized,
    lines: lines.length,
    chars: normalized.length,
  };
}

export function composePromptWithPastedSnippets(
  prompt: string,
  snippets?: PastedSnippet[]
): string {
  const base = (prompt || "").trim();
  if (!snippets || snippets.length === 0) return base;
  const blocks = snippets.map(
    (s, idx) =>
      `[PASTED CONTENT ${idx + 1} (${s.lines} lines, ${s.chars} chars)]\n${s.content}\n[/PASTED CONTENT ${idx + 1}]`
  );
  if (!base) {
    return `Please analyze the pasted content below:\n\n${blocks.join("\n\n")}`;
  }
  return `${base}\n\n${blocks.join("\n\n")}`;
}

export function formatThoughtDuration(ms?: number): string {
  if (!ms || ms < 1000) return "Thought for 1s";
  const sec = Math.max(1, Math.round(ms / 1000));
  return `Thought for ${sec}s`;
}
