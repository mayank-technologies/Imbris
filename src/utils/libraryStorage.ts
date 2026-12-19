/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  ChatSession,
  LibraryImageItem,
  LibraryVideoItem,
  MediaLibraryState,
} from "../types";
import { safeStorage } from "./storage";

const LIBRARY_STORAGE_PREFIX = "imbris_library_";

export function createEmptyLibraryState(): MediaLibraryState {
  return {
    images: [],
    videos: [],
    deletedImageIds: [],
    deletedVideoIds: [],
  };
}

function getStorageKey(uidKey: string): string {
  const cleanUid = (uidKey || "guest@nexa.ai").trim() || "guest@nexa.ai";
  return `${LIBRARY_STORAGE_PREFIX}${cleanUid}`;
}

export function loadLibraryForUser(uidKey: string): MediaLibraryState {
  try {
    const raw = safeStorage.getItem(getStorageKey(uidKey));
    if (!raw) return createEmptyLibraryState();
    const parsed = JSON.parse(raw) as Partial<MediaLibraryState>;
    return {
      images: Array.isArray(parsed.images) ? parsed.images : [],
      videos: Array.isArray(parsed.videos) ? parsed.videos : [],
      deletedImageIds: Array.isArray(parsed.deletedImageIds)
        ? parsed.deletedImageIds
        : [],
      deletedVideoIds: Array.isArray(parsed.deletedVideoIds)
        ? parsed.deletedVideoIds
        : [],
    };
  } catch {
    return createEmptyLibraryState();
  }
}

export function saveLibraryForUser(
  uidKey: string,
  state: MediaLibraryState
): MediaLibraryState {
  const key = getStorageKey(uidKey);
  const sanitizedVideos: LibraryVideoItem[] = state.videos.map((v) => {
    if (
      v.imageMotionSpec?.sourceImageId &&
      v.imageMotionSpec.sourceImageUrl &&
      v.imageMotionSpec.sourceImageUrl.startsWith("data:")
    ) {
      return {
        ...v,
        imageMotionSpec: {
          ...v.imageMotionSpec,
          sourceImageUrl: undefined,
        },
      };
    }
    return v;
  });

  const working: MediaLibraryState = {
    images: [...state.images],
    videos: sanitizedVideos,
    deletedImageIds: state.deletedImageIds.slice(-300),
    deletedVideoIds: state.deletedVideoIds.slice(-300),
  };

  // Attempt localStorage write, trimming oldest images/heavy inline frames if quota is exceeded
  let strippedCinematicFrames = false;
  for (let attempt = 0; attempt < 25; attempt++) {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(key, JSON.stringify(working));
      } else {
        safeStorage.setItem(key, JSON.stringify(working));
      }
      return working;
    } catch {
      if (!strippedCinematicFrames) {
        strippedCinematicFrames = true;
        working.videos = working.videos.map((v) => {
          if (!v.cinematicSpec) return v;
          return {
            ...v,
            cinematicSpec: {
              ...v.cinematicSpec,
              beats: v.cinematicSpec.beats.map((b) =>
                b.imageDataUrl?.startsWith("data:")
                  ? { ...b, imageDataUrl: undefined }
                  : b
              ),
            },
          };
        });
      } else if (working.images.length > 0) {
        working.images.pop();
      } else if (working.videos.length > 1) {
        working.videos.pop();
      } else {
        break;
      }
    }
  }
  return working;
}

export function hydrateLibraryFromSessions(
  current: MediaLibraryState,
  sessions: ChatSession[]
): MediaLibraryState {
  const deletedImgSet = new Set(current.deletedImageIds);
  const deletedVidSet = new Set(current.deletedVideoIds);

  const imageMap = new Map<string, LibraryImageItem>();
  for (const img of current.images) {
    if (!deletedImgSet.has(img.id)) {
      imageMap.set(img.id, img);
    }
  }

  const videoMap = new Map<string, LibraryVideoItem>();
  for (const vid of current.videos) {
    if (!deletedVidSet.has(vid.id)) {
      videoMap.set(vid.id, vid);
    }
  }

  for (const session of sessions) {
    if (session.isDeleted) continue;
    for (const msg of session.messages || []) {
      const att = msg.attachment;
      if (att && att.type === "image") {
        const url = att.dataUrl || att.signedUrl;
        if (url) {
          const imgId = `img-${msg.id}`;
          if (!deletedImgSet.has(imgId) && !imageMap.has(imgId)) {
            imageMap.set(imgId, {
              id: imgId,
              name: att.name || "Uploaded image",
              size: att.size || "",
              url,
              createdAt: msg.timestamp || session.updatedAt || new Date().toISOString(),
              sessionId: session.id,
            });
          }
        }
      }

      const ig = msg.imageGeneration;
      if (ig && ig.id && ig.renderedDataUrl) {
        const genImgId = `img-${ig.id}`;
        if (!deletedImgSet.has(genImgId) && !imageMap.has(genImgId)) {
          imageMap.set(genImgId, {
            id: genImgId,
            name: `${ig.title || (ig.engineType === "neural" ? "Imbris AI Image" : "Imbris Code Image")}.png`,
            size: `${ig.spec?.width || 1024}×${ig.spec?.height || 1024}`,
            url: ig.renderedDataUrl,
            createdAt: msg.timestamp || session.updatedAt || new Date().toISOString(),
            sessionId: session.id,
          });
        }
      }

      const vg = msg.videoGeneration;
      if (
        vg &&
        vg.id &&
        (vg.cinematicSpec ||
          vg.storyboardSpec ||
          vg.imageMotionSpec ||
          vg.sceneSpec ||
          vg.templateSpec ||
          vg.codeWalkthroughSpec)
      ) {
        if (!deletedVidSet.has(vg.id)) {
          const existing = videoMap.get(vg.id);
          const inferredMode =
            vg.engineMode ||
            (vg.cinematicSpec
              ? "cinematic_ai"
              : vg.templateSpec
              ? "template_motion"
              : vg.codeWalkthroughSpec
              ? "code_walkthrough"
              : vg.storyboardSpec
              ? "storyboard"
              : vg.imageMotionSpec
              ? "image_to_video"
              : "three_3d");
          if (!existing) {
            videoMap.set(vg.id, {
              id: vg.id,
              title: vg.title || "AI Animated Video",
              prompt: vg.prompt || "",
              durationSec: vg.cinematicSpec?.durationSec || vg.durationSec || 8,
              engineMode: inferredMode,
              cinematicSpec: vg.cinematicSpec,
              storyboardSpec: vg.storyboardSpec,
              imageMotionSpec: vg.imageMotionSpec,
              sceneSpec: vg.sceneSpec,
              templateSpec: vg.templateSpec,
              codeWalkthroughSpec: vg.codeWalkthroughSpec,
              blenderScript: vg.blenderScript || "",
              mimeType: vg.mimeType || "video/mp4",
              createdAt: msg.timestamp || session.updatedAt || new Date().toISOString(),
              sessionId: session.id,
            });
          } else if (
            (vg.mimeType && existing.mimeType !== vg.mimeType) ||
            existing.title !== vg.title ||
            existing.cinematicSpec !== vg.cinematicSpec ||
            existing.templateSpec !== vg.templateSpec ||
            existing.codeWalkthroughSpec !== vg.codeWalkthroughSpec
          ) {
            videoMap.set(vg.id, {
              ...existing,
              title: vg.title || existing.title,
              durationSec: vg.cinematicSpec?.durationSec || vg.durationSec || existing.durationSec,
              mimeType: vg.mimeType || existing.mimeType,
              cinematicSpec: vg.cinematicSpec ?? existing.cinematicSpec,
              templateSpec: vg.templateSpec ?? existing.templateSpec,
              codeWalkthroughSpec: vg.codeWalkthroughSpec ?? existing.codeWalkthroughSpec,
              storyboardSpec: vg.storyboardSpec ?? existing.storyboardSpec,
            });
          }
        }
      }
    }
  }

  const sortByRecentDesc = <T extends { createdAt: string }>(arr: T[]) =>
    arr.sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

  return {
    images: sortByRecentDesc(Array.from(imageMap.values())),
    videos: sortByRecentDesc(Array.from(videoMap.values())),
    deletedImageIds: Array.from(deletedImgSet),
    deletedVideoIds: Array.from(deletedVidSet),
  };
}

export function addLibraryImageToState(
  current: MediaLibraryState,
  item: LibraryImageItem
): MediaLibraryState {
  if (current.deletedImageIds.includes(item.id)) return current;
  const filtered = current.images.filter((i) => i.id !== item.id);
  return {
    ...current,
    images: [item, ...filtered],
  };
}

export function addLibraryVideoToState(
  current: MediaLibraryState,
  item: LibraryVideoItem
): MediaLibraryState {
  if (current.deletedVideoIds.includes(item.id)) return current;
  const filtered = current.videos.filter((v) => v.id !== item.id);
  return {
    ...current,
    videos: [item, ...filtered],
  };
}

export function updateLibraryVideoMimeInState(
  current: MediaLibraryState,
  videoId: string,
  mimeType: string
): MediaLibraryState {
  let changed = false;
  const videos = current.videos.map((v) => {
    if (v.id === videoId && v.mimeType !== mimeType) {
      changed = true;
      return { ...v, mimeType };
    }
    return v;
  });
  return changed ? { ...current, videos } : current;
}

export function deleteLibraryImageFromState(
  current: MediaLibraryState,
  imageId: string
): MediaLibraryState {
  return {
    ...current,
    images: current.images.filter((img) => img.id !== imageId),
    deletedImageIds: current.deletedImageIds.includes(imageId)
      ? current.deletedImageIds
      : [...current.deletedImageIds, imageId],
  };
}

export function deleteLibraryVideoFromState(
  current: MediaLibraryState,
  videoId: string
): MediaLibraryState {
  return {
    ...current,
    videos: current.videos.filter((v) => v.id !== videoId),
    deletedVideoIds: current.deletedVideoIds.includes(videoId)
      ? current.deletedVideoIds
      : [...current.deletedVideoIds, videoId],
  };
}
