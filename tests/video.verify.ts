/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from "node:assert/strict";
import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import {
  buildFallbackVideoSpec,
  compileBlenderPythonScript,
  detectVideoGenerationIntent,
  sanitizeVideoSceneSpec,
} from "../server/videoSceneBuilder.js";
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
    process.env.GEMINI_API_KEY = "AIzaSyMockedVideoVerifyKey0000000000000000";

    // Case 1: Video intent detection (Hinglish, English, explicit mode, conceptual rejection)
    await runCase("detectVideoGenerationIntent matches video prompts and ignores conceptual queries", () => {
      assert.equal(detectVideoGenerationIntent("do cats ki fighting video banao", "general"), true);
      assert.equal(detectVideoGenerationIntent("create an 8 sec 3d video of two robots", "general"), true);
      assert.equal(detectVideoGenerationIntent("cats fighting", "video"), true);
      assert.equal(detectVideoGenerationIntent("how does video generation work?", "general"), false);
      assert.equal(detectVideoGenerationIntent("sirf code do video player ka", "general"), false);
    });

    // Case 2: Fallback & sanitization produce strictly bounded 8.0s specs
    await runCase("buildFallbackVideoSpec and sanitizeVideoSceneSpec enforce 8s choreography bounds", () => {
      const catFight = buildFallbackVideoSpec("do cats ki fighting video banao");
      assert.equal(catFight.durationSec, 8);
      assert.equal(catFight.actors.length, 2);
      assert.equal(catFight.actors[0].archetype, "quadruped");
      assert.equal(catFight.actors[1].archetype, "quadruped");
      assert.ok(catFight.actors[0].keyframes.length >= 6);
      assert.equal(catFight.actors[0].keyframes[0].t, 0);
      assert.equal(catFight.actors[0].keyframes[catFight.actors[0].keyframes.length - 1].t, 8);

      const sanitized = sanitizeVideoSceneSpec(
        {
          title: "Out of Bounds Test",
          environment: "invalid_env",
          skyColor: "not-a-hex",
          cameraDistance: 999,
          actors: [
            {
              id: "a1",
              label: "Cat",
              archetype: "quadruped",
              primaryColor: "#ff5500",
              secondaryColor: "bad",
              accentColor: "#00ff00",
              keyframes: [
                { t: -5, position: [50, -3, 20], rotationY: 1, pose: "pounce" },
                { t: 12, position: [-50, 99, -20], rotationY: 2, pose: "invalid_pose" },
              ],
            },
          ],
        },
        "test prompt"
      );

      assert.equal(sanitized.durationSec, 8);
      assert.equal(sanitized.environment, "studio_stage");
      assert.ok(sanitized.cameraDistance <= 14);
      assert.equal(sanitized.actors[0].keyframes[0].t, 0);
      assert.equal(sanitized.actors[0].keyframes[sanitized.actors[0].keyframes.length - 1].t, 8);
      assert.ok(sanitized.actors[0].keyframes[0].position[0] <= 8);
      assert.ok(sanitized.actors[0].keyframes[0].position[1] >= 0);
    });

    // Case 3: Blender Python script generation compiles valid 240-frame bpy script
    await runCase("compileBlenderPythonScript builds runnable 240-frame bpy Python script", () => {
      const spec = buildFallbackVideoSpec("do cats ki fighting video banao");
      const py = compileBlenderPythonScript(spec);
      assert.ok(py.includes("import bpy"));
      assert.ok(py.includes("SCENE_FPS = 30"));
      assert.ok(py.includes("TOTAL_FRAMES = 240"));
      assert.ok(py.includes("scene.render.fps = SCENE_FPS"));
      assert.ok(py.includes("scene.frame_end = TOTAL_FRAMES"));
      assert.ok(py.includes("keyframe_insert"));
      assert.ok(py.includes("Ginger Tabby"));
      assert.ok(py.includes("Midnight Panther"));
    });

    // Case 4: Full server handleChatRequest for "do cats ki fighting video banao"
    await runCase("handleChatRequest auto-detects video prompt and returns sceneSpec + blenderScript", async () => {
      providerRegistry.resetHealthForTests();
      const mockSpec = buildFallbackVideoSpec("do cats ki fighting video banao");

      setGeminiClientFactory(() => ({
        models: {
          generateContent: async () => ({
            text: JSON.stringify(mockSpec),
          }),
        },
      }) as any);

      let doneData: any = null;
      const res = await handleChatRequest(
        {
          messages: [{ role: "user", content: "do cats ki fighting video banao" }],
          mode: "general",
          stream: true,
        },
        {
          stream: true,
          onStreamEvent: (evt) => {
            if (evt.event === "done") doneData = evt.data;
          },
        }
      );

      assert.equal(res.status, 200);
      assert.ok(res.payload.videoGeneration);
      assert.equal(res.payload.videoGeneration.durationSec, 8);
      assert.equal(res.payload.videoGeneration.status, "pending");
      assert.equal(res.payload.videoGeneration.sceneSpec.actors.length, 2);
      assert.ok(res.payload.videoGeneration.blenderScript.includes("import bpy"));
      assert.ok(doneData?.videoGeneration?.id);
    });

    // Case 5: mp4-muxer container initialization & fastStart finalization produces valid MP4 ftyp + moov boxes
    await runCase("mp4-muxer initializes H.264 MP4 container cleanly with ftyp box", () => {
      const target = new ArrayBufferTarget();
      const muxer = new Muxer({
        target,
        video: {
          codec: "avc",
          width: 960,
          height: 540,
          frameRate: 30,
        },
        fastStart: "in-memory",
      });
      muxer.addVideoChunkRaw(
        new Uint8Array([0, 0, 0, 2, 101, 136]),
        "key",
        0,
        33333,
        {
          decoderConfig: {
            codec: "avc1.42001f",
            codedWidth: 960,
            codedHeight: 540,
            colorSpace: {
              primaries: "bt709",
              transfer: "iec61966-2-1",
              matrix: "rgb",
              fullRange: true,
            },
            description: new Uint8Array([
              1, 66, 0, 31, 255, 225, 0, 4, 103, 66, 0, 31, 1, 0, 4, 104, 206, 60, 128,
            ]),
          },
        }
      );
      muxer.finalize();
      const bytes = new Uint8Array(target.buffer);
      assert.ok(bytes.byteLength > 64);
      const boxType = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
      assert.equal(boxType, "ftyp");
      const ascii = new TextDecoder().decode(bytes);
      assert.ok(ascii.includes("moov"));
    });

    console.log("VIDEO_VERIFICATION_ALL_PASSED");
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
  console.error("VIDEO_VERIFICATION_FAILED", err);
  process.exit(1);
});
