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
import {
  buildFallbackImageMotionSpec,
  buildFallbackStoryboardSpec,
  sanitizeImageMotionSpec,
  sanitizeStoryboardSpec,
  sanitizeSvgLayer,
} from "../server/videoStoryboardBuilder.js";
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

    // Case 1: Video & image-to-video intent detection
    await runCase("detectVideoGenerationIntent matches text/image video prompts and ignores conceptual queries", () => {
      assert.equal(detectVideoGenerationIntent("do cats ki fighting video banao", "general"), true);
      assert.equal(detectVideoGenerationIntent("create an 8 sec 3d video of two robots", "general"), true);
      assert.equal(detectVideoGenerationIntent("cats fighting", "video"), true);
      assert.equal(detectVideoGenerationIntent("animate this cat photo smoothly", "general", true), true);
      assert.equal(detectVideoGenerationIntent("what is in this photo?", "general", true), false);
      assert.equal(detectVideoGenerationIntent("how does video generation work?", "general"), false);
      assert.equal(detectVideoGenerationIntent("sirf code do video player ka", "general"), false);
    });

    // Case 2: SVG sanitization strips scripts, inline handlers, and external URLs
    await runCase("sanitizeSvgLayer strips XSS and external URLs while enforcing 1280x720 root", () => {
      const dirty = `<svg viewBox="0 0 100 100" onload="alert(1)"><script>evil()</script><circle cx="50" cy="50" r="20" onclick="hack()" fill="url(https://evil.example/bg.png)"/></svg>`;
      const cleaned = sanitizeSvgLayer(dirty, `<rect width="1280" height="720" fill="#000"/>`);
      assert.ok(cleaned.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720"'));
      assert.ok(!cleaned.includes("<script"));
      assert.ok(!cleaned.includes("onload="));
      assert.ok(!cleaned.includes("onclick="));
      assert.ok(!cleaned.includes("https://evil.example"));
    });

    // Case 3: Storyboard & ImageMotion fallback + sanitization enforce 8s bounds
    await runCase("Storyboard and ImageMotion specs enforce 8.0s timeline & clamped motion bounds", () => {
      const catStoryboard = buildFallbackStoryboardSpec("do cats ki fighting video banao");
      assert.equal(catStoryboard.durationSec, 8);
      assert.equal(catStoryboard.beats.length, 4);
      assert.equal(catStoryboard.beats[0].tStart, 0);
      assert.equal(catStoryboard.beats[3].tEnd, 8);
      assert.ok(catStoryboard.beats[1].fxSvg && catStoryboard.beats[1].fxSvg.includes("<svg"));

      const sanitizedSb = sanitizeStoryboardSpec(
        {
          title: "Clamped Storyboard",
          atmosphere: "invalid_fx",
          colorGrade: "invalid_grade",
          beats: [
            {
              id: "b1",
              cameraMotion: "unknown_motion",
              transition: "unknown_tr",
              bgMove: [500, -500],
              subjectScale: [0.1, 9.9],
              backgroundSvg: "<rect width='1280' height='720' fill='#111'/>",
              midgroundSvg: "<circle cx='100' cy='100' r='40' fill='#222'/>",
              subjectSvg: "<path d='M10 10 L100 100' stroke='#fff'/>",
            },
          ],
        },
        "test storyboard"
      );
      assert.equal(sanitizedSb.durationSec, 8);
      assert.equal(sanitizedSb.beats.length, 4);
      assert.ok((sanitizedSb.beats[0].bgMove?.[0] || 0) <= 45);
      assert.ok((sanitizedSb.beats[0].subjectScale?.[1] || 0) <= 1.25);

      const motionFallback = buildFallbackImageMotionSpec("sunset mountains", "data:image/png;base64,AAA", "img-1");
      assert.equal(motionFallback.durationSec, 8);
      assert.equal(motionFallback.keyframes[0].t, 0);
      assert.equal(motionFallback.keyframes[motionFallback.keyframes.length - 1].t, 8);

      const sanitizedMotion = sanitizeImageMotionSpec(
        {
          focalPoint: [9, -2],
          keyframes: [
            { t: -3, zoom: 5, panX: 2, panY: -2, tiltDeg: 40, exposure: 3 },
            { t: 15, zoom: 0.2, panX: -1, panY: 1, tiltDeg: -40, exposure: 0.1 },
          ],
        },
        "animate",
        undefined,
        "img-1"
      );
      assert.equal(sanitizedMotion.keyframes[0].t, 0);
      assert.equal(sanitizedMotion.keyframes[sanitizedMotion.keyframes.length - 1].t, 8);
      assert.ok(sanitizedMotion.focalPoint[0] <= 0.85);
      assert.ok(sanitizedMotion.keyframes[0].zoom <= 1.42);
    });

    // Case 4: Legacy 3D fallback & Blender script still work cleanly for compatibility
    await runCase("Legacy buildFallbackVideoSpec, sanitizeVideoSceneSpec, and compileBlenderPythonScript remain valid", () => {
      const catFight = buildFallbackVideoSpec("do cats ki fighting video banao");
      assert.equal(catFight.durationSec, 8);
      assert.equal(catFight.actors.length, 2);

      const sanitized = sanitizeVideoSceneSpec({ title: "Compat", actors: [] }, "compat");
      assert.equal(sanitized.durationSec, 8);

      const py = compileBlenderPythonScript(catFight);
      assert.ok(py.includes("import bpy"));
      assert.ok(py.includes("TOTAL_FRAMES = 240"));
    });

    // Case 5: Full server handleChatRequest for storyboard text prompt & image-to-video prompt
    await runCase("handleChatRequest routes text video prompt to storyboard and image prompt to image_to_video", async () => {
      providerRegistry.resetHealthForTests();
      const mockStoryboard = buildFallbackStoryboardSpec("do cats ki fighting video banao");

      setGeminiClientFactory(() => ({
        models: {
          generateContent: async () => ({
            text: JSON.stringify(mockStoryboard),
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
      assert.equal(res.payload.videoGeneration.engineMode, "storyboard");
      assert.equal(res.payload.videoGeneration.status, "pending");
      assert.equal(res.payload.videoGeneration.storyboardSpec.beats.length, 4);
      assert.ok(doneData?.videoGeneration?.id);

      const mockMotion = buildFallbackImageMotionSpec("animate this cat", undefined, "img-u1");
      setGeminiClientFactory(() => ({
        models: {
          generateContent: async () => ({
            text: JSON.stringify(mockMotion),
          }),
        },
      }) as any);

      const imgRes = await handleChatRequest({
        messages: [
          {
            id: "u1",
            role: "user",
            content: "animate this cat photo smoothly",
            attachment: {
              name: "cat.png",
              type: "image",
              size: "12 KB",
              dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
            },
          },
        ],
        mode: "general",
        stream: false,
      });

      assert.equal(imgRes.status, 200);
      assert.equal(imgRes.payload.videoGeneration.engineMode, "image_to_video");
      assert.equal(imgRes.payload.videoGeneration.imageMotionSpec.sourceImageId, "img-u1");
      assert.ok(imgRes.payload.videoGeneration.imageMotionSpec.keyframes.length >= 2);
    });

    // Case 6: mp4-muxer container initialization & fastStart finalization produces valid MP4 ftyp + moov boxes
    await runCase("mp4-muxer initializes 1280x720 H.264 MP4 container cleanly with ftyp box", () => {
      const target = new ArrayBufferTarget();
      const muxer = new Muxer({
        target,
        video: {
          codec: "avc",
          width: 1280,
          height: 720,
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
            codec: "avc1.4d001f",
            codedWidth: 1280,
            codedHeight: 720,
            colorSpace: {
              primaries: "bt709",
              transfer: "iec61966-2-1",
              matrix: "rgb",
              fullRange: true,
            },
            description: new Uint8Array([
              1, 77, 0, 31, 255, 225, 0, 4, 103, 77, 0, 31, 1, 0, 4, 104, 206, 60, 128,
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
