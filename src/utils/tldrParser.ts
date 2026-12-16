/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface ParsedTldrContent {
  tldrItems: string[];
  body: string;
  isStreamingTldr: boolean;
}

function normalizeTakeawayLines(block: string): string[] {
  return block
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s*[-*•]\s*/, "")
        .replace(/^\s*\d+[.)]\s*/, "")
        .replace(/^\s*TL;?DR\s*:?\s*/i, "")
        .trim()
    )
    .filter((line) => line.length > 0)
    .slice(0, 5);
}

/**
 * Extracts an Auto TL;DR summary header cleanly from an assistant message while
 * handling partial/unclosed `[TLDR]` blocks smoothly during live streaming.
 */
export function extractTldrAndBody(rawContent: string): ParsedTldrContent {
  if (!rawContent) {
    return { tldrItems: [], body: "", isStreamingTldr: false };
  }

  // 1. Complete [TLDR] ... [/TLDR] block anywhere near the start
  const closedMatch = rawContent.match(/^\s*\[TLDR\]([\s\S]*?)\[\/TLDR\]\s*/i);
  if (closedMatch) {
    const tldrItems = normalizeTakeawayLines(closedMatch[1]);
    const body = rawContent.slice(closedMatch[0].length).trimStart();
    return { tldrItems, body, isStreamingTldr: false };
  }

  // 2. Partial streaming [TLDR] ... without closing tag yet
  const openMatch = rawContent.match(/^\s*\[TLDR\]([\s\S]*)$/i);
  if (openMatch) {
    const inner = openMatch[1];
    // Avoid flashing partial "[/TL" closing fragments
    const sanitizedInner = inner.replace(/\[\/T?L?D?R?$/i, "");
    const tldrItems = normalizeTakeawayLines(sanitizedInner);
    return { tldrItems, body: "", isStreamingTldr: true };
  }

  // 3. Markdown heading form: ## TL;DR or **TL;DR:** at top of message
  const headingMatch = rawContent.match(
    /^\s*(?:#{1,4}\s*TL;?DR\b[:\s-]*|\*\*TL;?DR\b[:*]*\s*)\n([\s\S]*?)(?:\n\s*\n|\n#{1,4}\s+|\n---+\s*\n|$)/i
  );
  if (headingMatch) {
    const tldrItems = normalizeTakeawayLines(headingMatch[1]);
    if (tldrItems.length > 0) {
      const consumed = headingMatch[0];
      // Preserve separator/heading if regex matched up to next heading
      const trailingStart = consumed.search(/\n#{1,4}\s+/);
      const cutIndex = trailingStart !== -1 ? trailingStart + 1 : consumed.length;
      const body = rawContent.slice(cutIndex).trimStart();
      return { tldrItems, body, isStreamingTldr: false };
    }
  }

  return { tldrItems: [], body: rawContent, isStreamingTldr: false };
}
