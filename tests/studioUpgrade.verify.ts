/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from "node:assert/strict";
import {
  classifyVideoSubMode,
  sanitizeCodeWalkthroughSpec,
  sanitizeTemplateVideoSpec,
} from "../server/programmaticVideoBuilder.js";
import {
  classifyImageRenderKind,
  detectImageGenerationIntent,
  parseMermaidFlowchart,
  sanitizeHtmlMarkup,
} from "../server/imageCodeBuilder.js";
import { detectVideoGenerationIntent } from "../server/videoSceneBuilder.js";
import { sanitizeStoryboardSpec } from "../server/videoStoryboardBuilder.js";
import { handleChatRequest } from "../server/chatService.js";
import { createEmptyLibraryState, hydrateLibraryFromSessions } from "../src/utils/libraryStorage.js";
import type { ChatSession } from "../src/types.js";

// 1. Video sub-mode classifier
assert.equal(classifyVideoSubMode("animate this photo", true), "image_to_video");
assert.equal(
  classifyVideoSubMode("```ts\nconst x = 1;\nconsole.log(x);\n```", false),
  "code_walkthrough"
);
assert.equal(
  classifyVideoSubMode("Create a code walkthrough video of binary search", false),
  "code_walkthrough"
);
assert.equal(
  classifyVideoSubMode("Product launch KPI template video with JSON metrics", false),
  "template_motion"
);
assert.equal(
  classifyVideoSubMode("Two cats fighting under moonlight", false),
  "storyboard"
);
assert.equal(
  classifyVideoSubMode("Plain text topic", false, "code_walkthrough"),
  "code_walkthrough"
);
assert.equal(
  classifyVideoSubMode("Plain text topic", false, "template_motion"),
  "template_motion"
);
assert.equal(
  detectVideoGenerationIntent("text se video banao for binary search", "general", false),
  true
);
assert.equal(
  detectImageGenerationIntent("text ko code me convert karke image banao", "general"),
  true
);
const sbSpec = sanitizeStoryboardSpec({}, "Futuristic rover exploring neon city");
assert.ok(typeof sbSpec.programmaticCode === "string" && sbSpec.programmaticCode.includes("export const StoryboardConfig"));
console.log("✅ [PASS] classifyVideoSubMode, format hints, intent routing & storyboard code work");

// 2. Programmatic Video Spec Sanitizers
const tplSpec = sanitizeTemplateVideoSpec(
  {
    layout: "data_chart",
    variables: { headline: "Q4 Growth", accentColor: "#abc" },
  },
  "Q4 growth data chart video"
);
assert.equal(tplSpec.durationSec, 8);
assert.equal(tplSpec.variables.accentColor, "#aabbcc");
assert.ok(tplSpec.programmaticCode.includes("export const variables"));

const wtSpec = sanitizeCodeWalkthroughSpec(
  { theme: "nord" },
  "```py\ndef hello():\n  print('hi')\n  return 1\n```"
);
assert.equal(wtSpec.language, "python");
assert.equal(wtSpec.theme, "nord");
assert.equal(wtSpec.steps[0].tStart, 0);
assert.equal(wtSpec.steps[wtSpec.steps.length - 1].tEnd, 8);
assert.ok(wtSpec.code.includes("def hello():"));
console.log("✅ [PASS] sanitizeTemplateVideoSpec & sanitizeCodeWalkthroughSpec validate specs");

// 3. Image RenderKind auto-detection & Mermaid parser
assert.equal(
  classifyImageRenderKind("```js\nconst sum = (a, b) => a + b;\nconsole.log(sum(2, 3));\n```"),
  "code_card"
);
assert.equal(
  classifyImageRenderKind("Make a Ray.so style code screenshot for React useDebounce"),
  "code_card"
);
assert.equal(
  classifyImageRenderKind("flowchart LR\n  User[Browser] --> API[Gateway]\n  API --> DB[Postgres]"),
  "diagram_chart"
);
assert.equal(
  classifyImageRenderKind("Create a bar chart of Q1-Q4 revenue"),
  "diagram_chart"
);
assert.equal(
  classifyImageRenderKind("<div class='card'><h1>Pricing</h1><p>Pro Plan</p></div>"),
  "html_card"
);
assert.equal(
  classifyImageRenderKind("<svg><circle cx='50' cy='50' r='30'/></svg>"),
  "svg_art"
);

const parsedMermaid = parseMermaidFlowchart(
  "flowchart TD\n  A[Client] -->|HTTPS| B{Auth}\n  B -->|OK| C[Render]"
);
assert.equal(parsedMermaid.direction, "TD");
assert.equal(parsedMermaid.nodes.length, 3);
assert.equal(parsedMermaid.edges.length, 2);
assert.equal(parsedMermaid.edges[0].label, "HTTPS");

const cleanHtml = sanitizeHtmlMarkup('<div onclick="evil()"><h1>Hi</h1><script>alert(1)</script></div>');
assert.ok(!cleanHtml.includes("<script"));
assert.ok(!cleanHtml.includes("onclick"));
assert.equal(
  classifyImageRenderKind("Plain text topic", "html_card"),
  "html_card"
);
assert.equal(
  classifyImageRenderKind("Plain text topic", "diagram_chart"),
  "diagram_chart"
);
console.log("✅ [PASS] Image multi-engine routing, format hints, Mermaid parser & HTML sanitizer work");

// 4. End-to-end chatService dispatch for code_card & template_motion
const codeCardRes = await handleChatRequest({
  mode: "image",
  stream: false,
  messages: [
    {
      role: "user",
      content: "```ts\nexport const add = (a: number, b: number) => a + b;\nconsole.log(add(2, 5));\n```",
    },
  ],
});
assert.equal(codeCardRes.status, 200);
assert.equal(codeCardRes.payload.imageGeneration?.spec?.renderKind, "code_card");
assert.ok(codeCardRes.payload.imageGeneration?.spec?.codeCard?.code.includes("export const add"));

const mermaidRes = await handleChatRequest({
  mode: "image",
  stream: false,
  messages: [
    {
      role: "user",
      content: "flowchart LR\n  Prompt[User Input] --> AI[Gemini]\n  AI --> Output[PNG]",
    },
  ],
});
assert.equal(mermaidRes.status, 200);
assert.equal(mermaidRes.payload.imageGeneration?.spec?.renderKind, "diagram_chart");
assert.equal(mermaidRes.payload.imageGeneration?.spec?.diagramChart?.nodes?.length, 3);

// 5. Library hydration for programmatic videos
const sessions: ChatSession[] = [
  {
    id: "sess-upg",
    title: "Studio Upgrades",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    isPinned: false,
    mode: "video",
    messages: [
      {
        id: "m1",
        role: "assistant",
        content: "Video ready",
        timestamp: new Date().toISOString(),
        videoGeneration: {
          id: "vid-tpl-1",
          prompt: "KPI template video",
          title: "Q4 Growth",
          durationSec: 8,
          engineMode: "template_motion",
          templateSpec: tplSpec,
          status: "ready",
        },
      },
      {
        id: "m2",
        role: "assistant",
        content: "Walkthrough ready",
        timestamp: new Date().toISOString(),
        videoGeneration: {
          id: "vid-wt-1",
          prompt: "Python walkthrough",
          title: "Python Hello",
          durationSec: 8,
          engineMode: "code_walkthrough",
          codeWalkthroughSpec: wtSpec,
          status: "ready",
        },
      },
    ],
  },
];

const lib = hydrateLibraryFromSessions(createEmptyLibraryState(), sessions);
assert.equal(lib.videos.length, 2);
assert.ok(lib.videos.some((v) => v.engineMode === "template_motion"));
assert.ok(lib.videos.some((v) => v.engineMode === "code_walkthrough"));

console.log("STUDIO_UPGRADE_VERIFICATION_ALL_PASSED");
