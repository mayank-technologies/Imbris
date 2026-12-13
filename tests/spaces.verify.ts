/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from "node:assert/strict";
import { ProjectSpace } from "../src/types.js";
import {
  SPACE_CONTEXT_CHAR_BUDGET,
  SPACE_INSTRUCTIONS_CHAR_LIMIT,
  buildSpaceContextPayload,
} from "../src/utils/spaceStorage.js";
import { buildImbrisSystemInstruction } from "../server/promptConfig.js";
import { handleChatRequest } from "../server/chatService.js";
import { setGeminiClientFactory } from "../server/providers/gemini/geminiProvider.js";
import { providerRegistry } from "../server/providerRegistry.js";

async function runCase(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    console.log(`✅ [PASS] ${name}`);
  } catch (err: any) {
    console.error(`❌ [FAIL] ${name}:`, err);
    throw err;
  }
}

async function main() {
  const prevEnv = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    ANTHROPIC_ENABLED: process.env.ANTHROPIC_ENABLED,
  };

  try {
    delete process.env.ANTHROPIC_ENABLED;
    delete process.env.GROQ_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    process.env.GEMINI_API_KEY = "AIzaSyMockedSpacesVerifyKey000000000000000";

    // Case 1: Client helper buildSpaceContextPayload filters disabled docs and enforces limits
    await runCase("buildSpaceContextPayload respects enabled flags, instruction limit, and 18k char budget", () => {
      assert.equal(buildSpaceContextPayload(null), undefined);

      const space: ProjectSpace = {
        id: "space-test-1",
        name: "  Imbris Architecture  ",
        description: "System design docs",
        instructions: "A".repeat(SPACE_INSTRUCTIONS_CHAR_LIMIT + 350),
        defaultMode: "research",
        createdAt: "2026-12-13T10:00:00.000Z",
        updatedAt: "2026-12-13T10:00:00.000Z",
        knowledgeDocs: [
          {
            id: "doc-disabled",
            title: "Disabled Spec",
            type: "md",
            size: "100 B",
            content: "SHOULD_NOT_BE_INCLUDED",
            enabled: false,
            createdAt: "2026-12-13T10:00:00.000Z",
          },
          {
            id: "doc-1",
            title: "Primary API Contract",
            type: "md",
            size: "12 KB",
            content: "X".repeat(12000),
            enabled: true,
            createdAt: "2026-12-13T10:00:00.000Z",
          },
          {
            id: "doc-2",
            title: "Overflow Notes",
            type: "txt",
            size: "10 KB",
            content: "Y".repeat(9000),
            enabled: true,
            createdAt: "2026-12-13T10:00:00.000Z",
          },
          {
            id: "doc-3",
            title: "Zero Budget Leftover",
            type: "note",
            size: "1 KB",
            content: "Z".repeat(500),
            enabled: true,
            createdAt: "2026-12-13T10:00:00.000Z",
          },
        ],
      };

      const payload = buildSpaceContextPayload(space);
      assert.ok(payload);
      assert.equal(payload.name, "Imbris Architecture");
      assert.equal(payload.instructions?.length, SPACE_INSTRUCTIONS_CHAR_LIMIT);
      assert.equal(payload.knowledgeDocs?.length, 2);
      assert.equal(payload.knowledgeDocs?.[0].title, "Primary API Contract");
      assert.equal(payload.knowledgeDocs?.[0].content.length, 12000);
      assert.equal(payload.knowledgeDocs?.[1].title, "Overflow Notes");
      assert.equal(payload.knowledgeDocs?.[1].content.length, SPACE_CONTEXT_CHAR_BUDGET - 12000);
    });

    // Case 2: Prompt config injects Space section cleanly
    await runCase("buildImbrisSystemInstruction injects ACTIVE PROJECT SPACE, instructions, and docs", () => {
      const withoutSpace = buildImbrisSystemInstruction({
        mode: "general",
        engineId: "core",
        hasUrls: false,
        useSearch: false,
        explainLikeIm10: false,
        writingStyle: "professional",
      });
      assert.equal(withoutSpace.includes("ACTIVE PROJECT SPACE"), false);

      const withSpace = buildImbrisSystemInstruction({
        mode: "general",
        engineId: "core",
        hasUrls: false,
        useSearch: false,
        explainLikeIm10: false,
        writingStyle: "professional",
        spaceContext: {
          name: "Frontend Redesign",
          instructions: "Always respond with concise TypeScript examples.",
          knowledgeDocs: [
            {
              title: "design-tokens.json",
              type: "json",
              content: '{"accent":"#C96A3D"}',
            },
          ],
        },
      });

      assert.ok(withSpace.includes('ACTIVE PROJECT SPACE ("Frontend Redesign")'));
      assert.ok(withSpace.includes("SPACE CUSTOM INSTRUCTIONS:\nAlways respond with concise TypeScript examples."));
      assert.ok(withSpace.includes('--- SPACE DOC #1: design-tokens.json (json) ---\n{"accent":"#C96A3D"}'));
    });

    // Case 3: handleChatRequest sanitizes and forwards spaceContext into model systemInstruction
    await runCase("handleChatRequest passes bounded spaceContext to provider systemInstruction", async () => {
      providerRegistry.resetHealthForTests();
      let capturedSystemInstruction = "";

      setGeminiClientFactory(() => ({
        models: {
          generateContentStream: async function* (req: any) {
            capturedSystemInstruction = String(req?.config?.systemInstruction || "");
            yield { text: "Using launch code ORBIT-42 from the Project Brief." };
          },
          generateContent: async (req: any) => {
            if (req?.config?.responseSchema) {
              return { text: JSON.stringify({ followUpQuestions: [] }) };
            }
            capturedSystemInstruction = String(req?.config?.systemInstruction || "");
            return { text: "Using launch code ORBIT-42 from the Project Brief." };
          },
        },
      }) as any);

      const oversizedDocs = Array.from({ length: 15 }, (_, idx) => ({
        title: `Doc-${idx + 1}`,
        type: "note",
        content: idx === 0 ? "Launch codename is ORBIT-42." : "B".repeat(2500),
      }));

      let donePayload: any = null;
      const res = await handleChatRequest(
        {
          messages: [{ role: "user", content: "What is our launch codename?" }],
          mode: "general",
          stream: true,
          spaceContext: {
            name: "Apollo Launch",
            instructions: "Cite ORBIT-42 directly.",
            knowledgeDocs: oversizedDocs,
          },
        },
        {
          stream: true,
          onStreamEvent: (evt) => {
            if (evt.event === "done") donePayload = evt.data;
          },
        }
      );

      assert.equal(res.status, 200);
      assert.ok(donePayload?.content?.includes("ORBIT-42"));
      assert.ok(capturedSystemInstruction.includes('ACTIVE PROJECT SPACE ("Apollo Launch")'));
      assert.ok(capturedSystemInstruction.includes("Cite ORBIT-42 directly."));
      assert.ok(capturedSystemInstruction.includes("Launch codename is ORBIT-42."));
      // 12-doc cap + 18,000 char budget prevents Doc-13..15 from being included
      assert.equal(capturedSystemInstruction.includes("Doc-13"), false);
    });

    console.log("SPACES_VERIFICATION_ALL_PASSED");
  } finally {
    setGeminiClientFactory(null);
    providerRegistry.resetHealthForTests();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

main().catch((err) => {
  console.error("SPACES_VERIFICATION_FAILED", err);
  process.exit(1);
});
