/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from "node:assert/strict";
import {
  annotateContentWithInlineCitations,
  classifySourceIntent,
  enrichSourcesForQuery,
  enrichSourcesWithIndexMap,
  normalizeSourceMetadata,
} from "../server/sourceEnricher.js";
import { handleChatRequest, determineShouldUseSearch } from "../server/chatService.js";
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
  const originalFetch = globalThis.fetch;

  try {
    delete process.env.ANTHROPIC_ENABLED;
    delete process.env.GROQ_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    process.env.GEMINI_API_KEY = "AIzaSyMockedSourcesVerifyKey000000000000000";

    // Case 1: Intent classification across study, coding, and casual queries
    await runCase("classifySourceIntent distinguishes concept_knowledge, coding_learning, and casual", () => {
      const bio = classifySourceIntent("what is photosynthesis", "general", "core", false);
      assert.equal(bio.intent, "concept_knowledge");
      assert.equal(bio.shouldUseSearch, true);
      assert.equal(determineShouldUseSearch("what is photosynthesis", "general", false), true);

      const coding = classifySourceIntent("mujhe coding ya python seekhni h", "general", "core", false);
      assert.equal(coding.intent, "coding_learning");
      assert.equal(coding.shouldUseSearch, true);
      assert.equal(coding.preferHinglishResources, true);

      const hi = classifySourceIntent("hi", "general", "core", false);
      assert.equal(hi.intent, "casual");
      assert.equal(hi.shouldUseSearch, false);

      const math = classifySourceIntent("2+2", "general", "core", false);
      assert.equal(math.intent, "casual");
      assert.equal(math.shouldUseSearch, false);
    });

    // Case 2: Zero hardcoded fallback sources — empty rawSources stays empty, arbitrary live citations are preserved verbatim
    await runCase("enrichSourcesForQuery returns only live citations with zero static fallback injection", async () => {
      const bioIntent = classifySourceIntent("what is photosynthesis", "general", "core", false);
      const emptyLive = await enrichSourcesForQuery({
        rawSources: [],
        prompt: "what is photosynthesis",
        intentResult: bioIntent,
        resolveRedirects: false,
      });
      assert.deepEqual(emptyLive, []);

      const codingIntent = classifySourceIntent("mujhe coding ya python seekhni h", "general", "core", false);
      const emptyCodingLive = await enrichSourcesForQuery({
        rawSources: [],
        prompt: "mujhe coding ya python seekhni h",
        intentResult: codingIntent,
        resolveRedirects: false,
      });
      assert.deepEqual(emptyCodingLive, []);

      const dynamicLive = await enrichSourcesForQuery({
        rawSources: [
          { title: "Photosynthesis Overview — National Geographic", uri: "https://education.nationalgeographic.org/resource/photosynthesis/" },
          { title: "How Plants Make Food — BBC Bitesize", uri: "https://www.bbc.co.uk/bitesize/articles/zn4sv9q" },
          { title: "Photosynthesis overview — YouTube", uri: "https://www.youtube.com/watch?v=uixA8ZXx0KU" },
        ],
        prompt: "what is photosynthesis",
        intentResult: bioIntent,
        resolveRedirects: false,
      });

      assert.equal(dynamicLive.length, 3);
      assert.ok(dynamicLive.every((s) => s.sourceOrigin === "web_grounding"));
      assert.equal(dynamicLive.some((s) => s.siteName === "Physics Wallah" || s.siteName === "BYJU'S" || s.siteName === "Wikipedia"), false);
      assert.equal(dynamicLive[2].kind, "video");
      assert.equal(dynamicLive[2].thumbnailUrl, "https://i.ytimg.com/vi/uixA8ZXx0KU/hqdefault.jpg");
    });

    // Case 3: Direct YouTube video URL extracts thumbnailUrl and video kind cleanly
    await runCase("normalizeSourceMetadata extracts YouTube video thumbnailUrl and recognizes arbitrary domains", () => {
      const normalized = normalizeSourceMetadata({
        title: "Learn Python - Full Course for Beginners",
        uri: "https://www.youtube.com/watch?v=rfscVS0vtbw",
      });
      assert.equal(normalized.kind, "video");
      assert.equal(normalized.siteName, "YouTube");
      assert.equal(normalized.thumbnailUrl, "https://i.ytimg.com/vi/rfscVS0vtbw/hqdefault.jpg");

      const arbitrary = normalizeSourceMetadata({
        title: "Real Python Guide",
        uri: "https://realpython.com/python-first-steps/",
      });
      assert.equal(arbitrary.kind, "website");
      assert.equal(arbitrary.siteName, "Realpython");
      assert.equal(arbitrary.sourceOrigin, "web_grounding");
    });

    // Case 4: Grounding redirect resolution safely blocks private targets and tries HEAD -> GET fallback cleanly
    await runCase("enrichSourcesForQuery handles redirect URLs safely with HEAD/GET fallback and SSRF block", async () => {
      const methodsCalled: string[] = [];
      globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
        const method = (init?.method || "GET").toUpperCase();
        methodsCalled.push(method);
        if (method === "HEAD") {
          return new Response(null, { status: 405 });
        }
        // SSRF check test: redirect pointing to private loopback must be rejected and safely fall back
        return new Response(null, {
          status: 302,
          headers: { location: "http://127.0.0.1:8080/internal-secret" },
        });
      }) as typeof fetch;

      const intent = classifySourceIntent("latest space mission", "general", "core", false);
      const resolved = await enrichSourcesForQuery({
        rawSources: [
          {
            title: "Spaceflight Now",
            uri: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQTestToken",
          },
        ],
        prompt: "latest space mission",
        intentResult: intent,
        resolveRedirects: true,
      });

      assert.deepEqual(methodsCalled, ["HEAD", "GET"]);
      assert.equal(resolved.length, 1);
      assert.ok(resolved[0].uri.startsWith("https://vertexaisearch.cloud.google.com/"));
      assert.equal(resolved[0].siteName, "Spaceflight Now");
    });

    // Case 5: handleChatRequest (SSE stream) attaches ONLY live groundingChunks when returned, and omits sources when empty
    await runCase("handleChatRequest attaches live web citations only when Gemini search returns groundingChunks", async () => {
      providerRegistry.resetHealthForTests();
      setGeminiClientFactory(() => ({
        models: {
          generateContentStream: async function* (req: any) {
            const promptText = JSON.stringify(req.contents || "");
            if (promptText.includes("photosynthesis")) {
              yield {
                text: "Photosynthesis converts light energy into glucose.",
                candidates: [
                  {
                    groundingMetadata: {
                      groundingChunks: [
                        {
                          web: {
                            title: "Photosynthesis - Britannica",
                            uri: "https://www.britannica.com/science/photosynthesis",
                          },
                        },
                        {
                          web: {
                            title: "Photosynthesis CrashCourse - YouTube",
                            uri: "https://www.youtube.com/watch?v=sQK3Yr4Sc_k",
                          },
                        },
                      ],
                    },
                  },
                ],
              };
              return;
            }
            if (promptText.includes("python")) {
              // No grounding chunks returned by live search -> should return sources: undefined!
              yield {
                text: "Python seekhne ke liye syntax, loops, aur chhote projects banayein.",
              };
              return;
            }
            yield { text: "Hi! How can I help you today?" };
          },
        },
      }) as any);

      let bioDonePayload: any = null;
      const bioRes = await handleChatRequest(
        {
          messages: [{ role: "user", content: "what is photosynthesis" }],
          mode: "general",
          stream: true,
        },
        {
          stream: true,
          onStreamEvent: (evt) => {
            if (evt.event === "done") bioDonePayload = evt.data;
          },
        }
      );
      assert.equal(bioRes.status, 200);
      assert.equal(bioDonePayload?.sources?.length, 2);
      assert.equal(bioDonePayload.sources[0].siteName, "Britannica");
      assert.equal(bioDonePayload.sources[1].kind, "video");
      assert.equal(bioDonePayload.sources[1].thumbnailUrl, "https://i.ytimg.com/vi/sQK3Yr4Sc_k/hqdefault.jpg");

      let codingDonePayload: any = null;
      await handleChatRequest(
        {
          messages: [{ role: "user", content: "mujhe coding ya python seekhni h" }],
          mode: "general",
          stream: true,
        },
        {
          stream: true,
          onStreamEvent: (evt) => {
            if (evt.event === "done") codingDonePayload = evt.data;
          },
        }
      );
      assert.equal(codingDonePayload?.sources, undefined);

      let hiDonePayload: any = null;
      await handleChatRequest(
        {
          messages: [{ role: "user", content: "hi" }],
          mode: "general",
          stream: true,
        },
        {
          stream: true,
          onStreamEvent: (evt) => {
            if (evt.event === "done") hiDonePayload = evt.data;
          },
        }
      );
      assert.equal(hiDonePayload?.sources, undefined);
    });

    // Case 6: Inline citation remapping preserves code blocks and maps deduplicated indices 1:1
    await runCase("annotateContentWithInlineCitations maps groundingSupports accurately and protects code blocks", async () => {
      const intent = classifySourceIntent("how does photosynthesis work", "general", "core", false);
      const { sources, rawToEnrichedIndex } = await enrichSourcesWithIndexMap({
        rawSources: [
          { title: "Britannica Photosynthesis", uri: "https://www.britannica.com/science/photosynthesis" },
          { title: "Duplicate Britannica", uri: "https://www.britannica.com/science/photosynthesis" },
          { title: "Khan Academy Biology", uri: "https://www.khanacademy.org/science/biology/photosynthesis" },
        ],
        prompt: "how does photosynthesis work",
        intentResult: intent,
        resolveRedirects: false,
      });

      assert.equal(sources.length, 2);
      assert.equal(rawToEnrichedIndex.get(0), 0);
      assert.equal(rawToEnrichedIndex.get(1), 0);
      assert.equal(rawToEnrichedIndex.get(2), 1);

      const rawMarkdown = [
        "Plants convert sunlight into chemical energy inside chloroplasts.",
        "",
        "```python",
        "# Chloroplast simulation should never get [1] inside code",
        "energy = absorb_light(photon)",
        "```",
        "",
        "ATP and NADPH drive the Calvin cycle to synthesize glucose.",
      ].join("\n");

      const annotated = annotateContentWithInlineCitations({
        content: rawMarkdown,
        sources,
        rawToEnrichedIndex,
        groundingSupports: [
          {
            segmentText: "Plants convert sunlight into chemical energy inside chloroplasts.",
            sourceIndices: [1], // maps to deduplicated index 0 -> [1]
          },
          {
            segmentText: "ATP and NADPH drive the Calvin cycle to synthesize glucose.",
            sourceIndices: [2], // maps to deduplicated index 1 -> [2]
          },
        ],
      });

      assert.ok(annotated.includes("inside chloroplasts. [1]"));
      assert.ok(annotated.includes("synthesize glucose. [2]"));
      assert.ok(annotated.includes("# Chloroplast simulation should never get [1] inside code"));
      assert.ok(!annotated.includes("absorb_light(photon) ["));
    });

    // Case 7: handleChatRequest generates followUpQuestions from fast structured Gemini output
    await runCase("handleChatRequest attaches Perplexity-style followUpQuestions cleanly", async () => {
      providerRegistry.resetHealthForTests();
      setGeminiClientFactory(() => ({
        models: {
          generateContentStream: async function* () {
            yield {
              text: "Photosynthesis uses chlorophyll to convert CO2 and water into glucose.",
              candidates: [
                {
                  groundingMetadata: {
                    groundingChunks: [
                      {
                        web: {
                          title: "Photosynthesis - Britannica",
                          uri: "https://www.britannica.com/science/photosynthesis",
                        },
                      },
                    ],
                    groundingSupports: [
                      {
                        segment: {
                          text: "Photosynthesis uses chlorophyll to convert CO2 and water into glucose.",
                        },
                        groundingChunkIndices: [0],
                      },
                    ],
                  },
                },
              ],
            };
          },
          generateContent: async (req: any) => {
            if (req?.config?.responseSchema) {
              return {
                text: JSON.stringify({
                  followUpQuestions: [
                    "1. What happens during the light-dependent reactions?",
                    "How does the Calvin cycle produce glucose?",
                    "Why do plants appear green under sunlight?",
                  ],
                }),
              };
            }
            return { text: "OK" };
          },
        },
      }) as any);

      let donePayload: any = null;
      const res = await handleChatRequest(
        {
          messages: [{ role: "user", content: "what is photosynthesis" }],
          mode: "general",
          stream: true,
        },
        {
          stream: true,
          onStreamEvent: (evt) => {
            if (evt.event === "done") donePayload = evt.data;
          },
        }
      );

      assert.equal(res.status, 200);
      assert.ok(donePayload?.content?.includes("[1]"));
      assert.equal(donePayload?.followUpQuestions?.length, 3);
      assert.equal(donePayload.followUpQuestions[0], "What happens during the light-dependent reactions?");
    });

    console.log("SOURCES_VERIFICATION_ALL_PASSED");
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
  console.error("SOURCES_VERIFICATION_FAILED", err);
  process.exit(1);
});
