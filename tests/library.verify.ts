import assert from "node:assert";
import type { ChatSession } from "../src/types.js";
import { buildFallbackVideoSpec, compileBlenderPythonScript } from "../server/videoSceneBuilder.js";
import {
  createEmptyLibraryState,
  hydrateLibraryFromSessions,
  addLibraryImageToState,
  addLibraryVideoToState,
  updateLibraryVideoMimeInState,
  deleteLibraryImageFromState,
  deleteLibraryVideoFromState,
  loadLibraryForUser,
  saveLibraryForUser,
} from "../src/utils/libraryStorage.js";

function createMockStorage(maxBytes = 2_000_000) {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (v.length > maxBytes) {
        throw new Error("QuotaExceededError");
      }
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
}

function run() {
  (globalThis as any).localStorage = createMockStorage();

  const spec = buildFallbackVideoSpec("two cats fighting video");
  const blender = compileBlenderPythonScript(spec);

  const sessions: ChatSession[] = [
    {
      id: "s1",
      title: "Cat Duel",
      createdAt: "2026-12-14T10:00:00Z",
      updatedAt: "2026-12-14T10:05:00Z",
      isPinned: false,
      mode: "video",
      messages: [
        {
          id: "m1",
          role: "user",
          content: "Check this photo",
          timestamp: "2026-12-14T10:01:00Z",
          attachment: {
            name: "alley.png",
            type: "image",
            size: "120 KB",
            dataUrl: "data:image/png;base64,AAA",
          },
        },
        {
          id: "m2",
          role: "user",
          content: "Also check this pdf",
          timestamp: "2026-12-14T10:02:00Z",
          attachment: {
            name: "spec.pdf",
            type: "pdf",
            size: "80 KB",
            dataUrl: "data:application/pdf;base64,BBB",
          },
        },
        {
          id: "m3",
          role: "assistant",
          content: "Video ready",
          timestamp: "2026-12-14T10:03:00Z",
          videoGeneration: {
            id: "vid-1",
            title: "Alley Cat Duel",
            prompt: "two cats fighting",
            durationSec: 8,
            sceneSpec: spec,
            blenderScript: blender,
            mimeType: "video/mp4",
          },
        },
      ],
    },
    {
      id: "s-deleted",
      title: "Deleted Thread",
      createdAt: "2026-12-14T09:00:00Z",
      updatedAt: "2026-12-14T09:00:00Z",
      isPinned: false,
      isDeleted: true,
      mode: "general",
      messages: [
        {
          id: "m-del",
          role: "user",
          content: "Old photo",
          timestamp: "2026-12-14T09:00:00Z",
          attachment: {
            name: "ignored.png",
            type: "image",
            size: "10 KB",
            dataUrl: "data:image/png;base64,CCC",
          },
        },
      ],
    },
  ];

  // 1. Hydrate images and videos from active sessions, skipping PDFs & deleted sessions
  let state = hydrateLibraryFromSessions(createEmptyLibraryState(), sessions);
  assert.strictEqual(state.images.length, 1, "Should hydrate exactly 1 image");
  assert.strictEqual(state.images[0].name, "alley.png");
  assert.strictEqual(state.videos.length, 1, "Should hydrate exactly 1 video");
  assert.strictEqual(state.videos[0].id, "vid-1");

  // 2. Deleting an image records tombstone and prevents resurrection on re-hydration
  state = deleteLibraryImageFromState(state, "img-m1");
  assert.strictEqual(state.images.length, 0);
  assert.ok(state.deletedImageIds.includes("img-m1"));
  state = hydrateLibraryFromSessions(state, sessions);
  assert.strictEqual(state.images.length, 0, "Deleted image must not resurrect");

  // 3. Deleting a video records tombstone and prevents resurrection
  state = deleteLibraryVideoFromState(state, "vid-1");
  assert.strictEqual(state.videos.length, 0);
  state = hydrateLibraryFromSessions(state, sessions);
  assert.strictEqual(state.videos.length, 0, "Deleted video must not resurrect");

  // 4. Direct add + mime update + user isolation
  state = addLibraryImageToState(state, {
    id: "img-custom-1",
    name: "studio.jpg",
    size: "42 KB",
    url: "data:image/jpeg;base64,XYZ",
    createdAt: "2026-12-14T11:00:00Z",
  });
  state = addLibraryVideoToState(state, {
    id: "vid-2",
    title: "Space Orbit",
    prompt: "rocket orbiting planet",
    durationSec: 8,
    sceneSpec: spec,
    blenderScript: blender,
    mimeType: "video/webm",
    createdAt: "2026-12-14T11:05:00Z",
  });
  state = updateLibraryVideoMimeInState(state, "vid-2", "video/mp4");
  assert.strictEqual(state.videos[0].mimeType, "video/mp4");

  saveLibraryForUser("user-a", state);
  const loadedA = loadLibraryForUser("user-a");
  const loadedB = loadLibraryForUser("user-b");
  assert.strictEqual(loadedA.images.length, 1);
  assert.strictEqual(loadedA.videos.length, 1);
  assert.strictEqual(loadedB.images.length, 0, "User B library must stay isolated");

  // 5. Quota-safe save trims oldest oversized image without throwing
  (globalThis as any).localStorage = createMockStorage(3500);
  let bigState = createEmptyLibraryState();
  bigState = addLibraryImageToState(bigState, {
    id: "img-old",
    name: "huge.png",
    size: "5 MB",
    url: "A".repeat(4000),
    createdAt: "2026-12-14T08:00:00Z",
  });
  bigState = addLibraryImageToState(bigState, {
    id: "img-new",
    name: "small.png",
    size: "1 KB",
    url: "data:image/png;base64,SMALL",
    createdAt: "2026-12-14T12:00:00Z",
  });
  const trimmed = saveLibraryForUser("user-quota", bigState);
  assert.strictEqual(trimmed.images.length, 1, "Oversized older image should be trimmed to fit quota");
  assert.strictEqual(trimmed.images[0].id, "img-new");

  // 6. Hydrate storyboard & image_to_video clips without duplicating bulky inline image data URLs
  (globalThis as any).localStorage = createMockStorage();
  const modernSessions: ChatSession[] = [
    {
      id: "s-modern",
      title: "Storyboard & I2V",
      createdAt: "2026-12-14T12:00:00Z",
      updatedAt: "2026-12-14T12:05:00Z",
      isPinned: false,
      mode: "video",
      messages: [
        {
          id: "u-img",
          role: "user",
          content: "Animate this",
          timestamp: "2026-12-14T12:01:00Z",
          attachment: {
            name: "hero.png",
            type: "image",
            size: "40 KB",
            dataUrl: "data:image/png;base64,HERO",
          },
        },
        {
          id: "a-sb",
          role: "assistant",
          content: "Storyboard ready",
          timestamp: "2026-12-14T12:02:00Z",
          videoGeneration: {
            id: "vid-sb-1",
            title: "Cyber Cat Clash",
            prompt: "cats fighting",
            durationSec: 8,
            engineMode: "storyboard",
            storyboardSpec: {
              title: "Cyber Cat Clash",
              summary: "4-beat clash",
              durationSec: 8,
              atmosphere: "sparks",
              colorGrade: "moonlit_teal",
              beats: [
                {
                  id: "b1",
                  tStart: 0,
                  tEnd: 8,
                  cameraMotion: "zoom_in",
                  transition: "crossfade",
                  backgroundSvg: "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1280 720'><rect width='1280' height='720' fill='#000'/></svg>",
                  midgroundSvg: "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1280 720'></svg>",
                  subjectSvg: "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1280 720'><circle cx='640' cy='360' r='80' fill='#fff'/></svg>",
                },
              ],
            },
            mimeType: "video/mp4",
          },
        },
        {
          id: "a-i2v",
          role: "assistant",
          content: "I2V ready",
          timestamp: "2026-12-14T12:03:00Z",
          videoGeneration: {
            id: "vid-i2v-1",
            title: "Animated Hero",
            prompt: "zoom in",
            durationSec: 8,
            engineMode: "image_to_video",
            imageMotionSpec: {
              title: "Animated Hero",
              summary: "Smooth zoom",
              durationSec: 8,
              sourceImageId: "img-u-img",
              sourceImageUrl: "data:image/png;base64,HERO",
              focalPoint: [0.5, 0.5],
              atmosphere: "embers",
              colorGrade: "warm_cinema",
              lightingSweep: true,
              captions: [],
              keyframes: [
                { t: 0, zoom: 1.0, panX: 0, panY: 0, tiltDeg: 0, exposure: 1 },
                { t: 8, zoom: 1.2, panX: 0.04, panY: -0.02, tiltDeg: 1, exposure: 1.05 },
              ],
            },
            mimeType: "video/mp4",
          },
        },
      ],
    },
  ];
  const hydratedModern = hydrateLibraryFromSessions(createEmptyLibraryState(), modernSessions);
  assert.strictEqual(hydratedModern.videos.length, 2, "Both storyboard and image_to_video items should hydrate");
  const savedModern = saveLibraryForUser("user-modern", hydratedModern);
  const savedI2v = savedModern.videos.find((v) => v.id === "vid-i2v-1");
  assert.strictEqual(savedI2v?.imageMotionSpec?.sourceImageId, "img-u-img");
  assert.strictEqual(savedI2v?.imageMotionSpec?.sourceImageUrl, undefined, "Inline data URL should be stripped when sourceImageId is stored");

  console.log("✅ All Media Library storage verification tests passed (6/6).");
}

run();
