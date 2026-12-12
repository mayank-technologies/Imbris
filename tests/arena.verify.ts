/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from "node:assert/strict";
import { setGeminiClientFactory } from "../server/providers/gemini/geminiProvider.js";
import { orchestrateArenaCouncil } from "../server/aiOrchestrator.js";
import { providerRegistry } from "../server/providerRegistry.js";
import { handleChatRequest, shouldTriggerSmartAutoConsensus } from "../server/chatService.js";

async function runCase(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    console.log(`✅ [PASS] ${name}`);
  } catch (err: any) {
    console.error(`❌ [FAIL] ${name}:`, err);
    throw err;
  }
}

function makeJsonResponse(body: any, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function main() {
  const prevEnv = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    ANTHROPIC_ENABLED: process.env.ANTHROPIC_ENABLED,
  };
  const originalFetch = globalThis.fetch;

  try {
    delete process.env.ANTHROPIC_ENABLED;
    process.env.GEMINI_API_KEY = "AIzaSyMockedArenaGeminiKey0000000000000000";
    process.env.GROQ_API_KEY = "gsk_mockedArenaGroqKey00000000000000000000";
    process.env.OPENROUTER_API_KEY = "sk-or-v1-mockedArenaOpenRouterKey000000000000";

    // Case 1: 3-provider parallel fan-out + structured consensus synthesis
    await runCase("3-provider parallel Arena consensus synthesis returns unified answer and scores", async () => {
      providerRegistry.resetHealthForTests();

      setGeminiClientFactory(() => ({
        models: {
          generateContent: async (req: any) => {
            if (req.config?.responseSchema) {
              return {
                text: JSON.stringify({
                  consensusMarkdown: "### Consensus Recommendation\nUse PostgreSQL for relational SaaS data.",
                  agreementScore: 91,
                  consensusSummary: "All three models agreed on PostgreSQL for ACID transactions and structured queries.",
                  agreements: ["Strong ACID guarantees", "Rich indexing and JSONB hybrid support"],
                  differences: ["Groq highlighted rapid prototyping on document stores"],
                }),
                usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 45, totalTokenCount: 145 },
              };
            }
            return {
              text: "Gemini: Choose PostgreSQL for ACID reliability and JSONB flexibility.",
              usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 15, totalTokenCount: 35 },
            };
          },
        },
      }) as any);

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("api.groq.com")) {
          return makeJsonResponse({
            model: "llama-3.3-70b-versatile",
            choices: [{ message: { content: "Groq: PostgreSQL is best for structured SaaS billing." } }],
            usage: { prompt_tokens: 18, completion_tokens: 14, total_tokens: 32 },
          });
        }
        if (url.includes("openrouter.ai")) {
          return makeJsonResponse({
            model: "openrouter/free",
            choices: [{ message: { content: "OpenRouter: Prefer PostgreSQL with managed migrations." } }],
            usage: { prompt_tokens: 19, completion_tokens: 13, total_tokens: 32 },
          });
        }
        throw new Error(`Unexpected fetch URL in Case 1: ${url}`);
      }) as typeof fetch;

      const { arenaResult } = await orchestrateArenaCouncil({
        contents: [{ role: "user", parts: [{ text: "Compare PostgreSQL vs MongoDB for SaaS." }] }],
        mode: "arena",
      });

      assert.equal(arenaResult.succeededCount, 3);
      assert.equal(arenaResult.attemptedCount, 3);
      assert.equal(arenaResult.agreementScore, 91);
      assert.ok(arenaResult.consensusMarkdown.includes("PostgreSQL"));
      assert.equal(arenaResult.agreements.length, 2);
      assert.equal(arenaResult.differences.length, 1);
      assert.equal(arenaResult.responses.filter((r) => r.status === "success").length, 3);
    });

    // Case 2: Partial completion when 1 provider fails with sensitive key in error text
    await runCase("Partial 2/3 Arena completion sanitizes failed provider errors without crashing", async () => {
      providerRegistry.resetHealthForTests();

      setGeminiClientFactory(() => ({
        models: {
          generateContent: async (req: any) => {
            if (req.config?.responseSchema) {
              return {
                text: JSON.stringify({
                  consensusMarkdown: "### Partial Consensus\n2/3 models agreed cleanly.",
                  agreementScore: 86,
                  consensusSummary: "Gemini and Groq aligned while OpenRouter was unavailable.",
                  agreements: ["Core recommendation aligns"],
                  differences: [],
                }),
              };
            }
            return { text: "Gemini panel response." };
          },
        },
      }) as any);

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("api.groq.com")) {
          return makeJsonResponse({
            model: "llama-3.3-70b-versatile",
            choices: [{ message: { content: "Groq panel response." } }],
          });
        }
        if (url.includes("openrouter.ai")) {
          return makeJsonResponse(
            {
              error: {
                message: "Upstream error using key sk-or-v1-secretLeakShouldNeverReachClient12345",
              },
            },
            503
          );
        }
        throw new Error(`Unexpected fetch URL in Case 2: ${url}`);
      }) as typeof fetch;

      const { arenaResult } = await orchestrateArenaCouncil({
        contents: [{ role: "user", parts: [{ text: "Explain CAP theorem briefly." }] }],
        mode: "arena",
      });

      assert.equal(arenaResult.succeededCount, 2);
      assert.equal(arenaResult.attemptedCount, 3);
      assert.equal(arenaResult.agreementScore, 86);
      const failedEntry = arenaResult.responses.find((r) => r.provider === "openrouter");
      assert.equal(failedEntry?.status, "failed");
      assert.ok(failedEntry?.error);
      assert.equal(failedEntry?.error?.includes("sk-or-v1-secretLeakShouldNeverReachClient"), false);
    });

    // Case 3: Smart auto-compare gating + silent unified handleChatRequest (no arenaResult leak, SSE stream works)
    await runCase("Smart auto-compare triggers only on complex queries and returns clean unified answer without arenaResult", async () => {
      providerRegistry.resetHealthForTests();

      assert.equal(
        shouldTriggerSmartAutoConsensus({
          prompt: "hi",
          mode: "general",
          engineId: "core",
          hasUrls: false,
          requestedProviderPreference: "auto",
          hasModelOverride: false,
          isQuizRequest: false,
          isFactCheckRequest: false,
        }),
        false
      );

      assert.equal(
        shouldTriggerSmartAutoConsensus({
          prompt: "explain loops",
          mode: "general",
          engineId: "core",
          hasUrls: false,
          requestedProviderPreference: "auto",
          hasModelOverride: false,
          isQuizRequest: false,
          isFactCheckRequest: false,
        }),
        false
      );

      assert.equal(
        shouldTriggerSmartAutoConsensus({
          prompt: "Compare PostgreSQL vs MongoDB for a SaaS backend and recommend the best option",
          mode: "general",
          engineId: "reasoning",
          hasUrls: false,
          requestedProviderPreference: "auto",
          hasModelOverride: false,
          isQuizRequest: false,
          isFactCheckRequest: false,
        }),
        true
      );

      setGeminiClientFactory(() => ({
        models: {
          generateContent: async (req: any) => {
            if (req.config?.responseSchema) {
              return {
                text: JSON.stringify({
                  consensusMarkdown: "### Unified Imbris Recommendation\nUse Redis when you need persistence and data structures, or Memcached for simple caching.",
                  agreementScore: 90,
                  consensusSummary: "Unified comparison complete.",
                  agreements: ["In-memory sub-millisecond reads"],
                  differences: ["Data structure depth"],
                }),
              };
            }
            return {
              text: "Unified Redis vs Memcached draft.",
            };
          },
        },
      }) as any);

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("api.groq.com")) {
          return makeJsonResponse({
            model: "llama-3.3-70b-versatile",
            choices: [{ message: { content: "Groq comparison draft." } }],
          });
        }
        if (url.includes("openrouter.ai")) {
          return makeJsonResponse({
            model: "openrouter/free",
            choices: [{ message: { content: "OpenRouter comparison draft." } }],
          });
        }
        throw new Error(`Unexpected fetch URL in Case 3: ${url}`);
      }) as typeof fetch;

      const streamEvents: string[] = [];
      const res = await handleChatRequest(
        {
          messages: [{ role: "user", content: "Compare Redis vs Memcached for high-throughput session caching and explain trade-offs" }],
          mode: "general",
          stream: true,
        },
        {
          stream: true,
          onStreamEvent: (evt) => {
            streamEvents.push(evt.event);
          },
        }
      );

      assert.equal(res.status, 200);
      assert.equal(res.payload.arenaResult, undefined);
      assert.equal(res.payload.factCheck, undefined);
      assert.equal(res.payload.quiz, undefined);
      assert.ok(res.payload.content.includes("Unified Imbris Recommendation"));
      assert.deepEqual(streamEvents, ["meta", "delta", "done"]);
    });

    // Case 4: Image attachment skips text-only Groq cleanly while Gemini + OpenRouter respond
    await runCase("Image prompt skips incompatible Groq model gracefully while 2 vision models answer", async () => {
      providerRegistry.resetHealthForTests();

      setGeminiClientFactory(() => ({
        models: {
          generateContent: async (req: any) => {
            if (req.config?.responseSchema) {
              return {
                text: JSON.stringify({
                  consensusMarkdown: "Both vision models observed a geometric UI layout.",
                  agreementScore: 94,
                  consensusSummary: "Gemini and OpenRouter agreed on visual details.",
                  agreements: ["Clean contrast hierarchy"],
                  differences: [],
                }),
              };
            }
            return { text: "Gemini Vision observation." };
          },
        },
      }) as any);

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("openrouter.ai")) {
          return makeJsonResponse({
            model: "openrouter/free",
            choices: [{ message: { content: "OpenRouter Vision observation." } }],
          });
        }
        throw new Error(`Groq should have been skipped for image input, got: ${url}`);
      }) as typeof fetch;

      const { arenaResult } = await orchestrateArenaCouncil({
        contents: [
          {
            role: "user",
            parts: [
              { inlineData: { mimeType: "image/png", data: "iVBORw0KGgo=" } },
              { text: "Review this UI screenshot." },
            ],
          },
        ],
        hasImage: true,
        mode: "arena",
      });

      assert.equal(arenaResult.succeededCount, 2);
      const groqSkipped = arenaResult.responses.find((r) => r.provider === "groq");
      assert.equal(groqSkipped?.status, "skipped");
    });

    console.log("ARENA_VERIFICATION_ALL_PASSED");
  } finally {
    globalThis.fetch = originalFetch;
    setGeminiClientFactory(null);
    providerRegistry.resetHealthForTests();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

main().catch((err) => {
  console.error("ARENA_VERIFICATION_FAILED", err);
  process.exit(1);
});
