/**
 * Verification tests for Imbris's free neural Image Engine routing, normalization,
 * dimensions, and binary magic-byte validation.
 */
import assert from "node:assert/strict";
import {
  detectImageMimeFromBytes,
  normalizeImageOptions,
  resolveNeuralDimensions,
  shouldUseNeuralImageEngine,
} from "../server/imbrisImageEngine.js";

// 1. Hybrid router: photos & Hinglish scenes -> neural
assert.equal(
  shouldUseNeuralImageEngine({ prompt: "Ek pahad ke upar ugate hue suraj ki photo" }),
  true,
  "Hinglish photo prompt should route to neural engine"
);
assert.equal(
  shouldUseNeuralImageEngine({ prompt: "Photorealistic studio portrait of a ceramic coffee mug" }),
  true,
  "Studio photo prompt should route to neural engine"
);
assert.equal(
  shouldUseNeuralImageEngine({
    prompt: "Create a clean minimalist brand logo for a mountain coffee shop",
    enginePreference: "auto",
  }),
  true,
  "Logo request in auto mode should route to neural engine"
);

// 2. Hybrid router: diagrams, flowcharts, code cards, HTML, raw SVG -> code
assert.equal(
  shouldUseNeuralImageEngine({ prompt: "graph TD; A[Login] --> B[Dashboard]" }),
  false,
  "Mermaid syntax should route to code studio"
);
assert.equal(
  shouldUseNeuralImageEngine({ prompt: "Create a bar chart of Q1-Q4 growth: Q1 100, Q2 200" }),
  false,
  "Chart request should route to code studio"
);
assert.equal(
  shouldUseNeuralImageEngine({ prompt: "Make a ray.so code screenshot card for debounce" }),
  false,
  "Code card request should route to code studio"
);
assert.equal(
  shouldUseNeuralImageEngine({
    prompt: "Sunset over beach",
    enginePreference: "code",
  }),
  false,
  "Explicit code preference overrides auto routing"
);
assert.equal(
  shouldUseNeuralImageEngine({
    prompt: "graph TD; A --> B",
    enginePreference: "neural",
  }),
  true,
  "Explicit neural preference overrides auto routing"
);

// 3. Normalization & prompt-based transparency detection
const opts = normalizeImageOptions({ aspectRatio: "16:9", quality: "hd" }, "A cute cat sticker with transparent background");
assert.equal(opts.aspectRatio, "16:9");
assert.equal(opts.quality, "hd");
assert.equal(opts.transparent, true);
assert.equal(opts.enginePreference, "auto");

const badOpts = normalizeImageOptions({ aspectRatio: "99:1", quality: "ultra", seed: -5 }, "A sunset");
assert.equal(badOpts.aspectRatio, "1:1");
assert.equal(badOpts.quality, "high");
assert.equal(badOpts.seed, undefined);

// 4. Dimension resolution (multiples of 64 for fetch)
const hdDims = resolveNeuralDimensions("16:9", "hd");
assert.equal(hdDims.fetchWidth % 64, 0);
assert.equal(hdDims.fetchHeight % 64, 0);
assert.equal(hdDims.outputWidth, 1536);
assert.equal(hdDims.outputHeight, 864);

const stdDims = resolveNeuralDimensions("3:4", "standard");
assert.equal(stdDims.fetchWidth, 576);
assert.equal(stdDims.fetchHeight, 768);

// 5. Magic-byte MIME validation rejects HTML/garbage and accepts PNG/JPEG/WebP
const fakeHtml = Buffer.from("<html><body>Rate limited</body></html>");
assert.equal(detectImageMimeFromBytes(fakeHtml), null, "HTML payload must be rejected");

const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
assert.equal(detectImageMimeFromBytes(pngHeader), "image/png");

const jpegHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1]);
assert.equal(detectImageMimeFromBytes(jpegHeader), "image/jpeg");

const webpHeader = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);
assert.equal(detectImageMimeFromBytes(webpHeader), "image/webp");

console.log("PASS: imbrisImageEngine verification checks passed");
