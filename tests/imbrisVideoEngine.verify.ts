import assert from "node:assert/strict";
import {
  normalizeCinematicVideoOptions,
  resolveCinematicDimensions,
  getBeatCountForDuration,
  shouldUseCinematicVideoEngine,
} from "../server/imbrisVideoEngine.ts";

// 1. Option normalization defaults & prompt inference
const defaults = normalizeCinematicVideoOptions(undefined, "Ek pahad ke upar sunrise video");
assert.equal(defaults.aspectRatio, "16:9");
assert.equal(defaults.durationSec, 10);
assert.equal(defaults.quality, "720p24");
assert.equal(defaults.audioEnabled, true);

const reelOpts = normalizeCinematicVideoOptions(undefined, "Make a vertical Instagram reel of rainy Tokyo");
assert.equal(reelOpts.aspectRatio, "9:16");

const squareOpts = normalizeCinematicVideoOptions({ aspectRatio: "1:1", durationSec: 15, quality: "1080p30", audioEnabled: false }, "demo");
assert.equal(squareOpts.aspectRatio, "1:1");
assert.equal(squareOpts.durationSec, 15);
assert.equal(squareOpts.quality, "1080p30");
assert.equal(squareOpts.audioEnabled, false);

// Invalid values fall back safely
const sanitized = normalizeCinematicVideoOptions({ aspectRatio: "4:3", durationSec: 99, quality: "8k" }, "plain video");
assert.equal(sanitized.aspectRatio, "16:9");
assert.equal(sanitized.durationSec, 10);
assert.equal(sanitized.quality, "720p24");

// 2. Dimensions & FPS resolution
assert.deepEqual(resolveCinematicDimensions("16:9", "720p24"), { width: 1280, height: 720, fps: 24 });
assert.deepEqual(resolveCinematicDimensions("16:9", "1080p30"), { width: 1920, height: 1080, fps: 30 });
assert.deepEqual(resolveCinematicDimensions("9:16", "720p24"), { width: 720, height: 1280, fps: 24 });
assert.deepEqual(resolveCinematicDimensions("9:16", "1080p30"), { width: 1080, height: 1920, fps: 30 });
assert.deepEqual(resolveCinematicDimensions("1:1", "720p24"), { width: 720, height: 720, fps: 24 });
assert.deepEqual(resolveCinematicDimensions("1:1", "1080p30"), { width: 1080, height: 1080, fps: 30 });

// 3. Beat count mapping
assert.equal(getBeatCountForDuration(6), 2);
assert.equal(getBeatCountForDuration(10), 3);
assert.equal(getBeatCountForDuration(15), 4);

// 4. Hybrid video routing
assert.equal(
  shouldUseCinematicVideoEngine({
    prompt: "Ek pahad ke upar ugate hue suraj ki cinematic video banao",
    videoFormatHint: "auto",
    hasStartingImage: false,
  }),
  true
);
assert.equal(
  shouldUseCinematicVideoEngine({
    prompt: "Animate this photo gently with slow zoom",
    videoFormatHint: "auto",
    hasStartingImage: true,
  }),
  true
);
assert.equal(
  shouldUseCinematicVideoEngine({
    prompt: "Convert this topic into Python code and animate a walkthrough video: Fibonacci sequence",
    videoFormatHint: "auto",
    hasStartingImage: false,
  }),
  false
);
assert.equal(
  shouldUseCinematicVideoEngine({
    prompt: "Create a kinetic stats product launch video showing 3x Faster",
    videoFormatHint: "auto",
    hasStartingImage: false,
  }),
  false
);
assert.equal(
  shouldUseCinematicVideoEngine({
    prompt: "Mountain sunrise video",
    videoFormatHint: "storyboard",
    hasStartingImage: false,
  }),
  false
);
assert.equal(
  shouldUseCinematicVideoEngine({
    prompt: "Python code walkthrough",
    videoFormatHint: "cinematic_ai",
    hasStartingImage: false,
  }),
  true
);

console.log("imbrisVideoEngine.verify.ts: ALL CHECKS PASSED");
