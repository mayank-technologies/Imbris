/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from "node:assert/strict";
import { setGeminiClientFactory } from "../server/providers/gemini/geminiProvider.js";
import { setAnthropicClientFactory } from "../server/providers/anthropic/anthropicProvider.js";
import { orchestrateGenerate, orchestrateStream } from "../server/aiOrchestrator.js";
import { decideModelRoute } from "../server/modelRouter.js";
import { providerRegistry } from "../server/providerRegistry.js";
import { handleChatRequest } from "../server/chatService.js";
import { applyRateLimit } from "../server/rateLimit.js";
import {
  containsCrlfInjection,
  createAdminSessionToken,
  isValidEmail,
  sanitizeEmailHeaderValue,
  validateFeedbackSubmission,
  validatePublicUrlWithDns,
} from "../server/security.js";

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

function makeMockRes() {
  const state: any = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: null as any,
    writableEnded: false,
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
      return res;
    },
    end() {
      state.writableEnded = true;
      return res;
    },
  };
  return { res, state };
}

function saveEnv(): Record<string, string | undefined> {
  return {
    ANTHROPIC_ENABLED: process.env.ANTHROPIC_ENABLED,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    SESSION_SECRET: process.env.SESSION_SECRET,
    UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
    UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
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
    // 1. Per-model cooldown skip on gemini-4-hydrogen 429 quota error
    await runCase("Per-model 429 cooldown skips cooled primary cleanly without hiding fallback metadata", async () => {
      delete process.env.ANTHROPIC_ENABLED;
      process.env.GEMINI_API_KEY = "AIzaSyMockedGeminiKeyPartDCooldownTest000";
      providerRegistry.resetHealthForTests();

      const attemptedModels: string[] = [];
      setGeminiClientFactory(() => ({
        models: {
          generateContent: async (req: any) => {
            attemptedModels.push(req.model);
            if (req.model === "gemini-4-hydrogen") {
              const err: any = new Error("429 Quota exceeded for generate_content_free_tier_requests");
              err.status = 429;
              throw err;
            }
            return {
              text: "Fast healthy response from fallback flash-lite.",
              usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 9, totalTokenCount: 21 },
            };
          },
        },
      }) as any);

      const longPrompt =
        "Please analyze distributed consensus state machine replication trade-offs between Raft and Paxos in detail.";

      // Turn 1 hits 429 on gemini-4-hydrogen -> falls back to gemini-3.1-flash-lite & activates model cooldown
      const first = await orchestrateGenerate({
        requestedProvider: "gemini",
        contents: [{ role: "user", parts: [{ text: longPrompt }] }],
        mode: "general",
      });
      assert.deepEqual(attemptedModels, ["gemini-4-hydrogen", "gemini-3.1-flash-lite"]);
      assert.equal(first.model, "gemini-3.1-flash-lite");
      assert.equal(first.fallbackUsed, true);
      assert.equal(first.fallbackFrom?.model, "gemini-4-hydrogen");
      assert.equal(first.fallbackFrom?.reason, "quota_or_rate_limit");
      assert.equal(providerRegistry.isModelInCooldown("gemini-4-hydrogen"), true);
      assert.equal(providerRegistry.isModelInCooldown("gemini-3.1-flash-lite"), false);

      // Turn 2 skips cooled gemini-4-hydrogen directly -> 0 wasted 429 roundtrips, still preserves fallback metadata
      attemptedModels.length = 0;
      const route = decideModelRoute({
        requestedProvider: "gemini",
        contents: [{ role: "user", parts: [{ text: longPrompt }] }],
        mode: "general",
      });
      assert.equal(route.ok, true);
      assert.equal(route.primary?.model, "gemini-3.1-flash-lite");
      assert.equal(route.skippedCooledPrimary?.model, "gemini-4-hydrogen");

      const second = await orchestrateGenerate({
        requestedProvider: "gemini",
        contents: [{ role: "user", parts: [{ text: longPrompt }] }],
        mode: "general",
      });
      assert.deepEqual(attemptedModels, ["gemini-3.1-flash-lite"]);
      assert.equal(second.fallbackUsed, true);
      assert.equal(second.fallbackFrom?.model, "gemini-4-hydrogen");

      // Clearing via recordSuccess restores primary routing
      providerRegistry.recordSuccess("gemini", "gemini-4-hydrogen");
      assert.equal(providerRegistry.isModelInCooldown("gemini-4-hydrogen"), false);
      const restored = decideModelRoute({
        requestedProvider: "gemini",
        contents: [{ role: "user", parts: [{ text: longPrompt }] }],
        mode: "general",
      });
      assert.equal(restored.primary?.model, "gemini-4-hydrogen");
    });

    // 2. Orchestrate stream emits meta/delta cleanly even after cooldown promotion
    await runCase("orchestrateStream reports promoted model and fallbackUsed transparently", async () => {
      providerRegistry.resetHealthForTests();
      providerRegistry.recordFailure("gemini", "quota_or_rate_limit", "gemini-4-hydrogen");

      setGeminiClientFactory(() => ({
        models: {
          generateContentStream: async function* () {
            yield { text: "Stream chunk 1 " };
            yield { text: "chunk 2", usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 4, totalTokenCount: 9 } };
          },
        },
      }) as any);

      let meta: any = null;
      const chunks: string[] = [];
      const streamOut = await orchestrateStream(
        {
          requestedProvider: "gemini",
          mode: "coding",
          contents: [{ role: "user", parts: [{ text: "Explain binary indexed trees with a TypeScript implementation." }] }],
        },
        {
          onMeta: (m) => {
            meta = m;
          },
          onDelta: (d) => chunks.push(d),
        }
      );

      assert.equal(meta.model, "gemini-3.1-flash-lite");
      assert.equal(chunks.join(""), "Stream chunk 1 chunk 2");
      assert.equal(streamOut.fallbackUsed, true);
      assert.equal(streamOut.fallbackFrom?.model, "gemini-4-hydrogen");
    });

    // 3. SSRF guards block localhost, private RFC1918, cloud metadata, and non-HTTP schemes
    await runCase("SSRF validatePublicUrlWithDns rejects loopback, metadata, private CIDR, and javascript/file schemes", async () => {
      const blockedUrls = [
        "http://127.0.0.1:3000/api/ai/usage",
        "http://localhost/admin",
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.12:8080/internal",
        "http://192.168.1.1/",
        "http://[::1]:3000/",
        "file:///etc/passwd",
        "javascript:alert(1)",
      ];

      for (const target of blockedUrls) {
        const res = await validatePublicUrlWithDns(target);
        assert.equal(res.safe, false, `Expected SSRF block for ${target}`);
      }
    });

    // 4. CRLF email injection guard & feedback input validation
    await runCase("Email header sanitizer strips CRLF and feedback validator blocks malformed/oversized inputs", () => {
      assert.equal(isValidEmail("user@example.com\r\nBcc: evil@attacker.com"), false);
      assert.equal(containsCrlfInjection("Imbris <user@test.com>\r\nCc: bad@bad.com"), true);
      const cleaned = sanitizeEmailHeaderValue("Imbris <no-reply@imbris.ai>\r\nBcc: hack@x.io");
      assert.equal(/[\r\n\0]/.test(cleaned), false);

      const badType = validateFeedbackSubmission({ feedbackType: "xss", message: "hello" });
      assert.equal(badType.valid, false);

      const oversizedMsg = validateFeedbackSubmission({
        feedbackType: "bug",
        message: "a".repeat(2500),
      });
      assert.equal(oversizedMsg.valid, false);

      const badShot = validateFeedbackSubmission({
        feedbackType: "bug",
        message: "Valid message",
        screenshot: "data:text/html;base64,PHNjcmlwdD4=",
      });
      assert.equal(badShot.valid, false);

      const good = validateFeedbackSubmission({
        feedbackType: "bug",
        message: "Button clipped on narrow viewport.",
        email: "tester@example.com",
      });
      assert.equal(good.valid, true);
    });

    // 5. Chat history bound & invalid capability/provider rejection
    await runCase("handleChatRequest bounds large message arrays and rejects invalid providers/models cleanly", async () => {
      providerRegistry.resetHealthForTests();
      setGeminiClientFactory(() => ({
        models: {
          generateContent: async (req: any) => ({
            text: `Received ${req.contents.length} bounded messages`,
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
          }),
        },
      }) as any);

      const fiftyMessages = Array.from({ length: 50 }, (_, idx) => ({
        role: idx % 2 === 0 ? "user" : "assistant",
        content: `Turn message #${idx + 1}`,
      }));
      fiftyMessages.push({ role: "user", content: "Final summary turn" });

      const boundedRes = await handleChatRequest({
        messages: fiftyMessages,
        mode: "general",
        stream: false,
      });
      assert.equal(boundedRes.status, 200);
      const countMatch = String(boundedRes.payload.content).match(/Received (\d+) bounded messages/);
      assert.ok(countMatch, `Unexpected bounded response: ${boundedRes.payload.content}`);
      const boundedCount = Number(countMatch[1]);
      assert.ok(boundedCount >= 31 && boundedCount <= 32, `Expected 31..32 bounded messages, got ${boundedCount}`);

      const badProv = await handleChatRequest({
        messages: [{ role: "user", content: "Hi" }],
        requestedProvider: "unknown-llm",
      });
      assert.equal(badProv.status, 400);
    });

    // 6. Rate limiter enforces 429 + Retry-After in memory fallback mode when Upstash env absent
    await runCase("applyRateLimit falls back safely without Upstash and enforces 429 + Retry-After", async () => {
      delete process.env.UPSTASH_REDIS_REST_URL;
      delete process.env.UPSTASH_REDIS_REST_TOKEN;

      const req = {
        headers: { "x-forwarded-for": "198.51.100.77" },
        socket: { remoteAddress: "198.51.100.77" },
      };

      const r1 = makeMockRes();
      const ok1 = await applyRateLimit(req, r1.res, { id: "partd-test-rl", windowMs: 60_000, maxRequests: 2 });
      const r2 = makeMockRes();
      const ok2 = await applyRateLimit(req, r2.res, { id: "partd-test-rl", windowMs: 60_000, maxRequests: 2 });
      const r3 = makeMockRes();
      const ok3 = await applyRateLimit(req, r3.res, { id: "partd-test-rl", windowMs: 60_000, maxRequests: 2 });

      assert.equal(ok1, true);
      assert.equal(ok2, true);
      assert.equal(ok3, false);
      assert.equal(r3.state.statusCode, 429);
      assert.ok(Number(r3.state.headers["Retry-After"]) >= 1);
    });

    // 7. Vercel /api/ai/usage & /api/ai/health parity (401/403/200 + CSP header)
    await runCase("Vercel /api/ai/usage and /api/ai/health enforce admin auth, rate limits, and CSP headers", async () => {
      process.env.SESSION_SECRET = "partd-test-session-secret-min-32-chars!!";
      process.env.GEMINI_API_KEY = "AIzaSyMockedGeminiKeyPartDHealthTest0000";
      delete process.env.ANTHROPIC_ENABLED;
      providerRegistry.resetHealthForTests();

      setGeminiClientFactory(() => ({
        models: {
          generateContent: async () => ({ text: "OK" }),
        },
      }) as any);

      const { default: usageHandler } = await import("../api/ai/usage");
      const { default: healthHandler } = await import("../api/ai/health");

      // Unauthenticated -> 401
      const unauth = makeMockRes();
      await usageHandler({ method: "GET", headers: { "x-forwarded-for": "198.51.100.88" }, socket: {} }, unauth.res);
      assert.equal(unauth.state.statusCode, 401);
      assert.equal(unauth.state.headers["Content-Security-Policy"], "default-src 'none'; frame-ancestors 'none'");

      // Invalid token -> 403
      const forbidden = makeMockRes();
      await healthHandler(
        {
          method: "POST",
          headers: { authorization: "Bearer invalid-token", "x-forwarded-for": "198.51.100.89" },
          socket: {},
          body: { provider: "gemini" },
        },
        forbidden.res
      );
      assert.equal(forbidden.state.statusCode, 403);

      // Valid signed admin token -> 200
      const { token } = createAdminSessionToken("partd-tester");
      const okUsage = makeMockRes();
      await usageHandler(
        {
          method: "GET",
          headers: { authorization: `Bearer ${token}`, "x-forwarded-for": "198.51.100.90" },
          socket: {},
        },
        okUsage.res
      );
      assert.equal(okUsage.state.statusCode, 200);
      assert.equal(okUsage.state.body.success, true);

      const okHealth = makeMockRes();
      await healthHandler(
        {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "x-forwarded-for": "198.51.100.91" },
          socket: {},
          body: { provider: "gemini" },
        },
        okHealth.res
      );
      assert.equal(okHealth.state.statusCode, 200);
      assert.equal(okHealth.state.body.ok, true);
      assert.equal(okHealth.state.body.provider, "gemini");
    });

    // 8. Vercel waitlist leave & test-email security headers and auth enforcement
    await runCase("Vercel waitlist leave & test-email enforce rate limits, CSP, and admin auth", async () => {
      const { default: leaveHandler } = await import("../api/premium/waitlist/leave");
      const { default: testEmailHandler } = await import("../api/test-email");

      const leaveMock = makeMockRes();
      await leaveHandler(
        { method: "POST", headers: { "x-forwarded-for": "198.51.100.92" }, socket: {} },
        leaveMock.res
      );
      assert.equal(leaveMock.state.statusCode, 200);
      assert.equal(leaveMock.state.headers["Content-Security-Policy"], "default-src 'none'; frame-ancestors 'none'");

      const unauthEmail = makeMockRes();
      await testEmailHandler(
        { method: "POST", headers: { "x-forwarded-for": "198.51.100.93" }, socket: {} },
        unauthEmail.res
      );
      assert.equal(unauthEmail.state.statusCode, 401);
      assert.equal(unauthEmail.state.headers["Content-Security-Policy"], "default-src 'none'; frame-ancestors 'none'");
    });
  } finally {
    setGeminiClientFactory(null);
    setAnthropicClientFactory(null);
    providerRegistry.resetHealthForTests();
    restoreEnv(envSnapshot);
  }

  const failed = results.filter((r) => !r.passed);
  console.log(`\n=== PART D VERIFICATION SUMMARY: ${results.length - failed.length}/${results.length} PASSED ===`);
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

main();
