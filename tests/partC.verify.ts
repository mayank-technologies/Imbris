/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from "node:assert/strict";
import {
  AnthropicProviderAdapter,
  setAnthropicClientFactory,
  toAnthropicMessages,
} from "../server/providers/anthropic/anthropicProvider.js";
import { setGeminiClientFactory } from "../server/providers/gemini/geminiProvider.js";
import { orchestrateGenerate, orchestrateStream, OrchestrationError } from "../server/aiOrchestrator.js";
import { decideModelRoute } from "../server/modelRouter.js";
import { getProviderStatusSnapshot, providerRegistry } from "../server/providerRegistry.js";
import { handleChatRequest, handleGenerateTitleRequest } from "../server/chatService.js";
import { getModelEntry } from "../server/modelRegistry.js";

interface TestResult {
  name: string;
  passed: boolean;
  details: string;
}

const results: TestResult[] = [];

async function runCase(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    results.push({ name, passed: true, details: "PASS" });
    console.log(`✅ [PASS] ${name}`);
  } catch (err: any) {
    results.push({ name, passed: false, details: err?.message || String(err) });
    console.error(`❌ [FAIL] ${name}:`, err);
  }
}

function saveEnv(): Record<string, string | undefined> {
  return {
    ANTHROPIC_ENABLED: process.env.ANTHROPIC_ENABLED,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    AI_ALLOW_CROSS_PROVIDER_FALLBACK: process.env.AI_ALLOW_CROSS_PROVIDER_FALLBACK,
    AI_PRIMARY_PROVIDER: process.env.AI_PRIMARY_PROVIDER,
  };
}

function restoreEnv(snapshot: Record<string, string | undefined>): void {
  for (const [k, v] of Object.entries(snapshot)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

async function main() {
  const envSnapshot = saveEnv();

  try {
    // 1. Default Disabled Safety
    await runCase("Anthropic disabled by default even if API key exists", async () => {
      delete process.env.ANTHROPIC_ENABLED;
      process.env.ANTHROPIC_API_KEY = "sk-ant-api03-mockedtestkey000000000000000000";
      providerRegistry.resetHealthForTests();

      const snap = getProviderStatusSnapshot();
      assert.equal(snap.anthropicEnabled, false);
      assert.equal(snap.anthropic, false);
      assert.equal(snap.providers.anthropic.status, "disabled");
      assert.equal(getModelEntry("claude-sonnet-5-5")?.enabled, false);

      const health = await providerRegistry.runControlledHealthCheck("anthropic");
      assert.equal(health.ok, false);
      assert.equal(health.status, "disabled");
      assert.equal(health.errorCategory, "provider_disabled");

      const chatRes = await handleChatRequest({
        messages: [{ role: "user", content: "Hello" }],
        mode: "general",
        requestedProvider: "anthropic",
      });
      assert.equal(chatRes.status, 400);
      assert.equal(chatRes.payload.errorCategory, "provider_disabled");
    });

    // 2. Missing / Invalid Key States
    await runCase("Anthropic missing key vs malformed key validation", () => {
      process.env.ANTHROPIC_ENABLED = "true";
      delete process.env.ANTHROPIC_API_KEY;
      providerRegistry.resetHealthForTests();

      let status = providerRegistry.getProviderStatus("anthropic");
      assert.equal(status.status, "not_configured");
      assert.equal(status.configured, false);

      process.env.ANTHROPIC_API_KEY = "invalid-key-value";
      status = providerRegistry.getProviderStatus("anthropic");
      assert.equal(status.status, "config_invalid");
      assert.equal(status.configValid, false);
    });

    // 3. Message conversion & Multimodal Validation
    await runCase("toAnthropicMessages merges alternating roles, handles image/PDF, blocks unsupported MIME", () => {
      const converted = toAnthropicMessages([
        { role: "model", parts: [{ text: "orphan assistant message stripped" }] },
        { role: "user", parts: [{ text: "First part" }] },
        {
          role: "user",
          parts: [
            { text: "Second part" },
            { inlineData: { mimeType: "image/png", data: "iVBORw0KGgo=" } },
            { inlineData: { mimeType: "application/pdf", data: "JVBERi0xLjQK" } },
          ],
        },
        { role: "model", parts: [{ text: "Assistant reply" }] },
      ]);
      assert.equal(converted.length, 2);
      assert.equal(converted[0].role, "user");
      assert.equal((converted[0].content as any[]).length, 4);
      assert.equal((converted[0].content as any[])[2].type, "image");
      assert.equal((converted[0].content as any[])[3].type, "document");
      assert.equal(converted[1].role, "assistant");

      assert.throws(
        () =>
          toAnthropicMessages([
            { role: "user", parts: [{ inlineData: { mimeType: "video/mp4", data: "AAAA" } }] },
          ]),
        (err: any) => err?.category === "capability_mismatch"
      );
    });

    // 4. Mocked Claude Generation + Thinking Suppression + Usage
    await runCase("Mocked AnthropicAdapter generates text, ignores thinking blocks, tracks token usage", async () => {
      process.env.ANTHROPIC_ENABLED = "true";
      process.env.ANTHROPIC_API_KEY = "sk-ant-api03-mockedtestkey000000000000000000";
      providerRegistry.resetHealthForTests();

      let capturedPayload: any = null;
      setAnthropicClientFactory(() => ({
        messages: {
          create: async (payload: any) => {
            capturedPayload = payload;
            return {
              content: [
                { type: "thinking", thinking: "INTERNAL_SECRET_REASONING_NEVER_EXPOSE" },
                { type: "text", text: "Hello from mocked Claude 5.5." },
              ],
              usage: { input_tokens: 42, output_tokens: 18 },
            };
          },
        },
      }));

      const adapter = new AnthropicProviderAdapter();
      const out = await adapter.generate({
        model: "claude-sonnet-5-5",
        contents: [{ role: "user", parts: [{ text: "Say hello" }] }],
        systemInstruction: "Be concise.",
        thinkingDepth: "medium",
      });

      assert.equal(capturedPayload.model, "claude-sonnet-5-5");
      assert.equal(capturedPayload.system, "Be concise.");
      assert.deepEqual(capturedPayload.output_config, { effort: "medium" });
      assert.equal(out.provider, "anthropic");
      assert.equal(out.text, "Hello from mocked Claude 5.5.");
      assert.ok(!out.text.includes("INTERNAL_SECRET_REASONING"));
      assert.equal(out.usage?.inputTokens, 42);
      assert.equal(out.usage?.outputTokens, 18);
      assert.equal(out.usage?.totalTokens, 60);
    });

    // 5. Mocked Claude Streaming & Abort Cancellation (No Fallback)
    await runCase("Mocked orchestrateStream yields meta/deltas cleanly and aborts without fallback", async () => {
      process.env.ANTHROPIC_ENABLED = "true";
      process.env.ANTHROPIC_API_KEY = "sk-ant-api03-mockedtestkey000000000000000000";
      providerRegistry.resetHealthForTests();
      providerRegistry.recordSuccess("anthropic", "claude-sonnet-5-5");

      let geminiCalled = 0;
      setGeminiClientFactory(() => ({
        models: {
          generateContent: async () => {
            geminiCalled++;
            return { text: "Should not run on abort" };
          },
          generateContentStream: async function* () {
            geminiCalled++;
            yield { text: "Should not run" };
          },
        },
      }) as any);

      setAnthropicClientFactory(() => ({
        messages: {
          create: async () => {
            async function* mockEvents() {
              yield { type: "message_start", message: { usage: { input_tokens: 15, output_tokens: 0 } } };
              yield { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "hidden" } };
              yield { type: "content_block_delta", delta: { type: "text_delta", text: "Part A " } };
              yield { type: "content_block_delta", delta: { type: "text_delta", text: "Part B" } };
              yield { type: "message_delta", usage: { output_tokens: 9 } };
            }
            return mockEvents();
          },
        },
      }));

      const deltas: string[] = [];
      let metaSeen: any = null;
      const streamRes = await orchestrateStream(
        {
          requestedProvider: "anthropic",
          requestedModel: "claude-sonnet-5-5",
          contents: [{ role: "user", parts: [{ text: "Stream test please" }] }],
          mode: "general",
        },
        {
          onMeta: (m) => {
            metaSeen = m;
          },
          onDelta: (d) => deltas.push(d),
        }
      );

      assert.equal(metaSeen.provider, "anthropic");
      assert.equal(metaSeen.model, "claude-sonnet-5-5");
      assert.equal(deltas.join(""), "Part A Part B");
      assert.ok(!deltas.join("").includes("hidden"));
      assert.equal(streamRes.usage?.totalTokens, 24);

      // Now test AbortController cancellation mid-stream -> must NOT fallback to Gemini
      const abortCtrl = new AbortController();
      setAnthropicClientFactory(() => ({
        messages: {
          create: async () => {
            async function* mockAbortEvents() {
              yield { type: "content_block_delta", delta: { type: "text_delta", text: "Partial " } };
              abortCtrl.abort();
              const err: any = new Error("Aborted by user");
              err.name = "AbortError";
              throw err;
            }
            return mockAbortEvents();
          },
        },
      }));

      let caughtAbort = false;
      try {
        await orchestrateStream(
          {
            requestedProvider: "anthropic",
            requestedModel: "claude-sonnet-5-5",
            contents: [{ role: "user", parts: [{ text: "Abort test" }] }],
            allowFallback: true,
            signal: abortCtrl.signal,
          },
          { onDelta: () => {} }
        );
      } catch (err: any) {
        caughtAbort = err instanceof OrchestrationError && err.errorCategory === "cancelled";
      }
      assert.equal(caughtAbort, true);
      assert.equal(geminiCalled, 0);
    });

    // 6. Routing, Validation & Controlled Cross-Provider Fallback
    await runCase("Router validates invalid provider/model, chooses Opus/Haiku/Gemini cleanly, and enforces controlled fallback", async () => {
      process.env.ANTHROPIC_ENABLED = "true";
      process.env.ANTHROPIC_API_KEY = "sk-ant-api03-mockedtestkey000000000000000000";
      process.env.GEMINI_API_KEY = "AIzaSyMockedGeminiKeyForRouterUnitTests0000";
      process.env.AI_ALLOW_CROSS_PROVIDER_FALLBACK = "true";
      providerRegistry.resetHealthForTests();
      providerRegistry.recordSuccess("anthropic", "claude-sonnet-5-5");

      // Invalid provider
      const invalidProv = decideModelRoute({
        requestedProvider: "openai" as any,
        contents: [{ role: "user", parts: [{ text: "Hi" }] }],
      });
      assert.equal(invalidProv.ok, false);
      assert.equal(invalidProv.statusCode, 400);

      // Invalid model
      const invalidModel = decideModelRoute({
        requestedModel: "claude-nonexistent-99",
        contents: [{ role: "user", parts: [{ text: "Hi" }] }],
      });
      assert.equal(invalidModel.ok, false);
      assert.equal(invalidModel.statusCode, 400);

      // Model/Provider mismatch
      const mismatch = decideModelRoute({
        requestedProvider: "gemini",
        requestedModel: "claude-sonnet-5-5",
        contents: [{ role: "user", parts: [{ text: "Hi" }] }],
      });
      assert.equal(mismatch.ok, false);
      assert.equal(mismatch.statusCode, 400);

      // Research always routes primary to Gemini grounding
      const researchRoute = decideModelRoute({
        requestedProvider: "auto",
        mode: "research",
        useSearch: true,
        contents: [{ role: "user", parts: [{ text: "Latest fusion news" }] }],
      });
      assert.equal(researchRoute.ok, true);
      assert.equal(researchRoute.primary?.provider, "gemini");
      assert.equal(researchRoute.primary?.model, "gemini-4-hydrogen");

      // Complex reasoning routes to Opus 5.5 when Claude is verified available
      const opusRoute = decideModelRoute({
        requestedProvider: "auto",
        engineId: "reasoning",
        mode: "general",
        contents: [{ role: "user", parts: [{ text: "Design a distributed consensus protocol with formal invariants." }] }],
      });
      assert.equal(opusRoute.ok, true);
      assert.equal(opusRoute.primary?.provider, "anthropic");
      assert.equal(opusRoute.primary?.model, "claude-opus-5-5");

      // Transient 503 on Claude -> retries once -> falls back to Gemini when allowed
      let anthropicAttempts = 0;
      setAnthropicClientFactory(() => ({
        messages: {
          create: async () => {
            anthropicAttempts++;
            const err: any = new Error("Service Unavailable");
            err.status = 503;
            throw err;
          },
        },
      }));
      setGeminiClientFactory(() => ({
        models: {
          generateContent: async () => ({
            text: "Recovered safely via Gemini fallback",
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 8, totalTokenCount: 18 },
          }),
        },
      }) as any);

      const fallbackResult = await orchestrateGenerate({
        requestedProvider: "anthropic",
        allowFallback: true,
        contents: [{ role: "user", parts: [{ text: "Test resilient fallback please" }] }],
      });
      assert.equal(anthropicAttempts, 4); // primary (1+1 retry) + same-provider secondary (1+1 retry) before cross-provider fallback
      assert.equal(fallbackResult.provider, "gemini");
      assert.equal(fallbackResult.fallbackUsed, true);
      assert.equal(fallbackResult.fallbackFrom?.provider, "anthropic");
      assert.equal(fallbackResult.text, "Recovered safely via Gemini fallback");

      // Auth 401 failure on Claude -> NO retry, skips same-provider secondary immediately, falls back to Gemini
      let authAttempts = 0;
      providerRegistry.resetHealthForTests();
      providerRegistry.recordSuccess("anthropic", "claude-sonnet-5-5");
      setAnthropicClientFactory(() => ({
        messages: {
          create: async () => {
            authAttempts++;
            const err: any = new Error("Invalid API key");
            err.status = 401;
            throw err;
          },
        },
      }));
      const authFallbackResult = await orchestrateGenerate({
        requestedProvider: "anthropic",
        allowFallback: true,
        contents: [{ role: "user", parts: [{ text: "Explain CAP theorem briefly" }] }],
      });
      assert.equal(authAttempts, 1);
      assert.equal(authFallbackResult.provider, "gemini");
      assert.equal(authFallbackResult.fallbackUsed, true);

      // Usage tracking should have recorded entries without sensitive payload
      const usageReport = providerRegistry.getUsageReport();
      assert.ok(usageReport.byModel.length > 0);
      assert.ok(!JSON.stringify(usageReport).includes("sk-ant-"));
      assert.ok(!JSON.stringify(usageReport).includes("AIzaSy"));
    });

    // 7. Reset & Mocked Gemini Title Handler Check
    await runCase("handleGenerateTitleRequest works cleanly with mocked Gemini and never invokes disabled Claude", async () => {
      delete process.env.ANTHROPIC_ENABLED;
      process.env.GEMINI_API_KEY = "AIzaSyMockedGeminiKeyForTitleTests00000000";
      providerRegistry.resetHealthForTests();
      setAnthropicClientFactory(() => {
        throw new Error("Claude must NOT be called when disabled!");
      });
      setGeminiClientFactory(() => ({
        models: {
          generateContent: async () => ({
            text: "Quantum Cryptography Overview",
          }),
        },
      }) as any);

      const titleRes = await handleGenerateTitleRequest({
        prompt: "Explain post-quantum cryptography",
        response: "Post-quantum cryptography uses lattice math...",
      });
      assert.equal(titleRes.status, 200);
      assert.equal(titleRes.payload.providerUsed, "gemini");
      assert.equal(titleRes.payload.title, "Quantum Cryptography Overview");
    });

    // 8. Vercel Handler Parity Smoke Tests (without leaving disabled Claude active)
    await runCase("Vercel serverless handlers (api/ai/providers & api/chat) enforce parity and reject invalid/disabled providers", async () => {
      delete process.env.ANTHROPIC_ENABLED;
      process.env.GEMINI_API_KEY = "AIzaSyMockedGeminiKeyForVercelTests000000";
      providerRegistry.resetHealthForTests();

      const { default: providersHandler } = await import("../api/ai/providers");
      const { default: chatHandler } = await import("../api/chat");

      const makeMockRes = () => {
        const state: any = {
          statusCode: 200,
          headers: {} as Record<string, string>,
          body: null as any,
          writableEnded: false,
          headersSent: false,
        };
        const res: any = {
          status(code: number) {
            state.statusCode = code;
            return res;
          },
          setHeader(k: string, v: string) {
            state.headers[k] = v;
          },
          json(obj: any) {
            state.body = obj;
            state.writableEnded = true;
            state.headersSent = true;
            return res;
          },
          end() {
            state.writableEnded = true;
            return res;
          },
        };
        return { res, state };
      };

      const pMock = makeMockRes();
      await providersHandler({ method: "GET", headers: {} }, pMock.res);
      assert.equal(pMock.state.statusCode, 200);
      assert.equal(pMock.state.body.anthropic, false);
      assert.equal(pMock.state.body.anthropicEnabled, false);
      assert.equal(pMock.state.body.gemini, true);

      const cMock = makeMockRes();
      await chatHandler(
        {
          method: "POST",
          headers: { "x-forwarded-for": "127.0.0.99" },
          socket: { remoteAddress: "127.0.0.99" },
          body: {
            messages: [{ role: "user", content: "Hello" }],
            mode: "general",
            requestedProvider: "anthropic",
          },
        },
        cMock.res
      );
      assert.equal(cMock.state.statusCode, 400);
      assert.equal(cMock.state.body.errorCategory, "provider_disabled");
    });
  } finally {
    setAnthropicClientFactory(null);
    setGeminiClientFactory(null);
    providerRegistry.resetHealthForTests();
    restoreEnv(envSnapshot);
  }

  const failed = results.filter((r) => !r.passed);
  console.log(`\n=== PART C MOCKED VERIFICATION SUMMARY: ${results.length - failed.length}/${results.length} PASSED ===`);
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

main();
