import assert from "node:assert/strict";
import { extractTldrAndBody } from "../src/utils/tldrParser";
import {
  buildMemoryPayloadItems,
  extractMemoryDraftFromMessage,
  inferMemoryCategory,
} from "../src/utils/memoryStorage";
import { buildImbrisSystemInstruction } from "../server/promptConfig";
import { UserMemoryItem } from "../src/types";

// 1. Complete [TLDR] block parsing
const completeSample = `[TLDR]
- Use PostgreSQL for relational transactions
- Use Redis for low-latency caching
[/TLDR]

### Detailed Breakdown
Here is why this architecture scales cleanly.`;

const parsedComplete = extractTldrAndBody(completeSample);
assert.equal(parsedComplete.isStreamingTldr, false);
assert.deepEqual(parsedComplete.tldrItems, [
  "Use PostgreSQL for relational transactions",
  "Use Redis for low-latency caching",
]);
assert.ok(parsedComplete.body.startsWith("### Detailed Breakdown"));
assert.ok(!parsedComplete.body.includes("[TLDR]"));

// 2. Streaming partial [TLDR] block parsing (no raw closing bracket flash)
const streamingSample = `[TLDR]
- First point done
- Second point streaming[/TL`;
const parsedStreaming = extractTldrAndBody(streamingSample);
assert.equal(parsedStreaming.isStreamingTldr, true);
assert.equal(parsedStreaming.tldrItems.length, 2);
assert.equal(parsedStreaming.tldrItems[1], "Second point streaming");
assert.equal(parsedStreaming.body, "");

// 3. Markdown heading TL;DR fallback
const headingSample = `## TL;DR
- Fast option wins on cost
- Enterprise option wins on SLA

## Comparison`;
const parsedHeading = extractTldrAndBody(headingSample);
assert.equal(parsedHeading.tldrItems.length, 2);
assert.ok(parsedHeading.body.startsWith("## Comparison"));

// 4. Memory payload filtering & categorization
const mockMemories: UserMemoryItem[] = [
  {
    id: "m1",
    content: "Always write TypeScript React components with clean props",
    category: "stack",
    enabled: true,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
  {
    id: "m2",
    content: "Paused secret preference",
    category: "rule",
    enabled: false,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
];

const payloadMemories = buildMemoryPayloadItems(mockMemories);
assert.equal(payloadMemories.length, 1);
assert.equal(payloadMemories[0].category, "stack");

assert.equal(inferMemoryCategory("I prefer concise Hinglish answers"), "preference");
assert.equal(inferMemoryCategory("I build Python FastAPI & React apps"), "stack");
assert.equal(inferMemoryCategory("I am a student in Delhi"), "profile");

const draft = extractMemoryDraftFromMessage(
  "[TLDR]\n- Skip me\n[/TLDR]\n\n### Summary\n**Always validate JWT tokens** on the server before querying user records."
);
assert.ok(draft.includes("Always validate JWT tokens"));
assert.ok(!draft.includes("Skip me"));

// 5. System instruction composition with memory & smartModes
const instruction = buildImbrisSystemInstruction({
  mode: "general",
  engineId: "core",
  hasUrls: false,
  useSearch: false,
  explainLikeIm10: false,
  writingStyle: "casual",
  memoryItems: payloadMemories,
  smartModes: {
    autoTldr: true,
    compareTable: true,
    visualAnswer: true,
  },
});

assert.ok(instruction.includes("ACTIVE CROSS-CHAT USER MEMORY"));
assert.ok(instruction.includes("Always write TypeScript React components"));
assert.ok(instruction.includes("AUTO TL;DR SUMMARY (ENABLED)"));
assert.ok(instruction.includes("STRUCTURED COMPARISON TABLES (ENABLED)"));
assert.ok(instruction.includes("VISUAL ANSWER & CANVAS MODE (ENABLED)"));

// 6. Ensure structured JSON quiz mode does NOT inject prose TL;DR / Visual overrides
const quizInstruction = buildImbrisSystemInstruction({
  mode: "quiz",
  engineId: "learning",
  hasUrls: false,
  useSearch: false,
  explainLikeIm10: false,
  writingStyle: "casual",
  isQuizRequest: true,
  smartModes: {
    autoTldr: true,
    compareTable: true,
    visualAnswer: true,
  },
});
assert.ok(!quizInstruction.includes("AUTO TL;DR SUMMARY (ENABLED)"));

console.log("All smart features verification tests passed!");
