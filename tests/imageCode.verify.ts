/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from "node:assert/strict";
import {
  buildFallbackImageSpec,
  detectImageGenerationIntent,
  sanitizeArtworkSvg,
  sanitizeImageGenerationSpec,
} from "../server/imageCodeBuilder.js";
import { handleChatRequest } from "../server/chatService.js";
import { setGeminiClientFactory } from "../server/providers/gemini/geminiProvider.js";
import { providerRegistry } from "../server/providerRegistry.js";
import {
  createEmptyLibraryState,
  deleteLibraryImageFromState,
  hydrateLibraryFromSessions,
} from "../src/utils/libraryStorage.js";
import type { ChatSession } from "../src/types.js";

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
    process.env.GEMINI_API_KEY = "AIzaSyMockedImageCodeVerifyKey000000000000";

    // Case 1: Intent classifier distinguishes image creation vs coding/conceptual/video prompts
    await runCase("detectImageGenerationIntent routes image & code-to-image prompts cleanly", () => {
      assert.equal(detectImageGenerationIntent("sunset mountain landscape banao", "image"), true);
      assert.equal(detectImageGenerationIntent("ek futuristic neon city ki image banao", "general"), true);
      assert.equal(detectImageGenerationIntent("code to image: glowing space planet", "general"), true);
      assert.equal(detectImageGenerationIntent("draw a minimalist cat portrait", "general"), true);

      assert.equal(detectImageGenerationIntent("how does image generation work?", "general"), false);
      assert.equal(detectImageGenerationIntent("react code do button component ka", "general"), false);
      assert.equal(detectImageGenerationIntent("do cats ki fighting video banao", "general"), false);
    });

    // Case 2: SVG sanitization strips XSS vectors and enforces target dimensions
    await runCase("sanitizeArtworkSvg removes scripts, event handlers, and external URLs", () => {
      const dirty = `<svg viewBox="0 0 200 200" onload="alert(1)"><script>hack()</script><rect width="200" height="200" onclick="evil()" fill="url(https://bad.test/a.png)"/><circle cx="100" cy="100" r="40" fill="#f59e0b"/></svg>`;
      const cleaned = sanitizeArtworkSvg(dirty, 1280, 720, `<rect width="1280" height="720" fill="#000"/>`);
      assert.ok(cleaned.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720">'));
      assert.ok(!cleaned.includes("<script"));
      assert.ok(!cleaned.includes("onload="));
      assert.ok(!cleaned.includes("onclick="));
      assert.ok(!cleaned.includes("https://bad.test"));
    });

    // Case 3: Fallback & spec sanitization preserve aspect dimensions & sourceCodePreview
    await runCase("sanitizeImageGenerationSpec bounds effects and compiles sourceCodePreview", () => {
      const fb = buildFallbackImageSpec("widescreen cyberpunk neon city wallpaper");
      assert.equal(fb.aspectRatio, "16:9");
      assert.equal(fb.width, 1280);
      assert.equal(fb.height, 720);
      assert.ok(fb.sourceCodePreview.includes("HTML5 Canvas"));

      const sanitized = sanitizeImageGenerationSpec(
        {
          aspectRatio: "3:4",
          backgroundColor: "invalid",
          svgCode: `<circle cx="450" cy="500" r="180" fill="#38bdf8"/>`,
          canvasEffects: {
            ambientGlow: true,
            glowColor: "#38bdf8",
            particles: "invalid_style",
            grainStrength: 0.99,
            vignetteStrength: 9.5,
            palette: ["#38bdf8", "bad", "#0f172a"],
          },
        },
        "portrait poster"
      );
      assert.equal(sanitized.width, 900);
      assert.equal(sanitized.height, 1200);
      assert.ok(sanitized.canvasEffects.grainStrength <= 0.12);
      assert.ok(sanitized.canvasEffects.vignetteStrength <= 0.65);
    });

    // Case 4: Full server handleChatRequest for mode="image" and auto-detected prompt
    await runCase("handleChatRequest generates structured imageGeneration payload in image & auto modes", async () => {
      providerRegistry.resetHealthForTests();
      const mockSpec = buildFallbackImageSpec("neon city skyline");

      setGeminiClientFactory(() => ({
        models: {
          generateContent: async () => ({
            text: JSON.stringify({
              title: "Neon Skyline",
              summary: "Vector & Canvas neon skyline",
              aspectRatio: "16:9",
              backgroundColor: "#070b19",
              svgCode: mockSpec.svgCode,
              canvasEffects: mockSpec.canvasEffects,
            }),
          }),
        },
      }) as any);

      const modeRes = await handleChatRequest({
        messages: [{ role: "user", content: "cyberpunk skyline" }],
        mode: "image",
        stream: false,
      });
      assert.equal(modeRes.status, 200);
      assert.ok(modeRes.payload.imageGeneration);
      assert.equal(modeRes.payload.imageGeneration.title, "Neon Skyline");
      assert.equal(modeRes.payload.imageGeneration.spec.width, 1280);

      const autoRes = await handleChatRequest({
        messages: [{ role: "user", content: "ek space planet ki image banao" }],
        mode: "general",
        stream: false,
      });
      assert.equal(autoRes.status, 200);
      assert.ok(autoRes.payload.imageGeneration);
    });

    // Case 5: Media Library hydrates rendered imageGeneration & respects tombstones
    await runCase("hydrateLibraryFromSessions saves rendered Code-to-Image assets and respects deletion", () => {
      const spec = buildFallbackImageSpec("golden mountain sunrise");
      const sessions: ChatSession[] = [
        {
          id: "s-img",
          title: "Art",
          createdAt: "2026-12-15T10:00:00Z",
          updatedAt: "2026-12-15T10:05:00Z",
          isPinned: false,
          mode: "image",
          messages: [
            {
              id: "m-img-1",
              role: "assistant",
              content: "Image ready",
              timestamp: "2026-12-15T10:02:00Z",
              imageGeneration: {
                id: "cimg-1",
                prompt: "golden mountain sunrise",
                title: "Golden Sunrise",
                spec,
                status: "ready",
                renderedDataUrl: "data:image/png;base64,TESTPNG",
                mimeType: "image/png",
              },
            },
          ],
        },
      ];

      let lib = hydrateLibraryFromSessions(createEmptyLibraryState(), sessions);
      assert.equal(lib.images.length, 1);
      assert.equal(lib.images[0].id, "img-cimg-1");
      assert.equal(lib.images[0].name, "Golden Sunrise.png");

      lib = deleteLibraryImageFromState(lib, "img-cimg-1");
      lib = hydrateLibraryFromSessions(lib, sessions);
      assert.equal(lib.images.length, 0);
    });

    console.log("IMAGE_CODE_VERIFICATION_ALL_PASSED");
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
  console.error("IMAGE_CODE_VERIFICATION_FAILED", err);
  process.exit(1);
});
