/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { getAuthHeaders, safeParseJsonResponse } from "./safeFetch";
import {
  cleanTextForSpeech,
  resolveNeuralVoiceId,
  resolveVoiceLanguage,
} from "./voiceCatalog";

export type NeuralVoicePhase = "idle" | "loading" | "speaking" | "error";

export interface NeuralVoiceSnapshot {
  speakerId: string | null;
  phase: NeuralVoicePhase;
  error: string | null;
}

export interface PlayNeuralVoiceOptions {
  speakerId: string;
  text: string;
  voiceId?: string;
  language?: string;
  speed?: number;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
}

type VoiceListener = (snapshot: NeuralVoiceSnapshot) => void;

const MAX_CACHE_ENTRIES = 36;
const wavBytesCache = new Map<string, ArrayBuffer>();
const listeners = new Set<VoiceListener>();

let currentSnapshot: NeuralVoiceSnapshot = {
  speakerId: null,
  phase: "idle",
  error: null,
};
let sharedAudioCtx: AudioContext | null = null;
let activeSource: AudioBufferSourceNode | null = null;
let activeAbort: AbortController | null = null;
let playbackSeq = 0;

function emitSnapshot(next: NeuralVoiceSnapshot) {
  currentSnapshot = next;
  listeners.forEach((listener) => {
    try {
      listener(next);
    } catch {
      // Ignore subscriber errors
    }
  });
}

export function getNeuralVoiceSnapshot(): NeuralVoiceSnapshot {
  return currentSnapshot;
}

export function subscribeNeuralVoice(listener: VoiceListener): () => void {
  listeners.add(listener);
  listener(currentSnapshot);
  return () => {
    listeners.delete(listener);
  };
}

// Create and resume a single shared AudioContext synchronously inside user gestures
// so playback succeeds even after async TTS synthesis requests (no autoplay block).
export function unlockVoiceAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === "suspended") {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function storeWavInCache(key: string, bytes: ArrayBuffer) {
  if (wavBytesCache.has(key)) {
    const existing = wavBytesCache.get(key)!;
    wavBytesCache.delete(key);
    wavBytesCache.set(key, existing);
    return;
  }
  wavBytesCache.set(key, bytes);
  if (wavBytesCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = wavBytesCache.keys().next().value;
    if (oldestKey) {
      wavBytesCache.delete(oldestKey);
    }
  }
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function stopNeuralVoice() {
  playbackSeq += 1;
  if (activeAbort) {
    try {
      activeAbort.abort();
    } catch {
      // Ignore abort errors
    }
    activeAbort = null;
  }
  if (activeSource) {
    try {
      activeSource.onended = null;
      activeSource.stop();
      activeSource.disconnect();
    } catch {
      // Ignore stop errors if already ended
    }
    activeSource = null;
  }
  if (
    currentSnapshot.speakerId !== null ||
    currentSnapshot.phase !== "idle" ||
    currentSnapshot.error !== null
  ) {
    emitSnapshot({ speakerId: null, phase: "idle", error: null });
  }
}

export function setActiveVoicePlaybackRate(speed: number) {
  if (activeSource) {
    try {
      activeSource.playbackRate.value = Math.min(1.5, Math.max(0.75, Number(speed) || 1));
    } catch {
      // Ignore
    }
  }
}

export async function playNeuralVoice(options: PlayNeuralVoiceOptions): Promise<void> {
  const cleanedText = cleanTextForSpeech(options.text);
  if (!cleanedText) {
    options.onEnd?.();
    return;
  }

  // Unlock AudioContext synchronously inside click/tap gesture BEFORE any await
  const audioCtx = unlockVoiceAudioContext();

  stopNeuralVoice();
  const seq = playbackSeq;
  const voiceId = resolveNeuralVoiceId(options.voiceId);
  const language = resolveVoiceLanguage(options.language);
  const speed = Math.min(1.5, Math.max(0.75, Number(options.speed) || 1));
  const cacheKey = `${voiceId}|${language}|${cleanedText}`;

  emitSnapshot({ speakerId: options.speakerId, phase: "loading", error: null });

  let wavBytes = wavBytesCache.get(cacheKey);
  if (!wavBytes) {
    const controller = new AbortController();
    activeAbort = controller;
    try {
      const authHeaders = await getAuthHeaders();
      const resp = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          text: cleanedText,
          voiceId,
          language,
        }),
        signal: controller.signal,
      });

      if (seq !== playbackSeq) return;

      const data = await safeParseJsonResponse(resp);
      if (!resp.ok || !data?.audioBase64) {
        throw new Error(data?.error || "Natural voice could not be generated right now.");
      }

      wavBytes = base64ToArrayBuffer(data.audioBase64);
      storeWavInCache(cacheKey, wavBytes);
    } catch (err: any) {
      if (seq !== playbackSeq || err?.name === "AbortError") {
        return;
      }
      const msg = String(err?.message || "Natural voice playback failed. Please try again.");
      emitSnapshot({ speakerId: options.speakerId, phase: "error", error: msg });
      options.onError?.(msg);
      options.onEnd?.();
      return;
    } finally {
      if (activeAbort === controller) {
        activeAbort = null;
      }
    }
  }

  if (seq !== playbackSeq || !wavBytes) return;

  if (!audioCtx) {
    const msg = "Audio playback is not available in this browser.";
    emitSnapshot({ speakerId: options.speakerId, phase: "error", error: msg });
    options.onError?.(msg);
    options.onEnd?.();
    return;
  }

  try {
    if (audioCtx.state === "suspended") {
      await audioCtx.resume();
    }
    // Clone ArrayBuffer because decodeAudioData transfers/detaches the input buffer
    const decoded = await audioCtx.decodeAudioData(wavBytes.slice(0));
    if (seq !== playbackSeq) return;

    const source = audioCtx.createBufferSource();
    source.buffer = decoded;
    source.playbackRate.value = speed;
    source.connect(audioCtx.destination);

    activeSource = source;
    source.onended = () => {
      if (seq !== playbackSeq) return;
      try {
        source.disconnect();
      } catch {
        // Ignore
      }
      if (activeSource === source) {
        activeSource = null;
      }
      emitSnapshot({ speakerId: null, phase: "idle", error: null });
      options.onEnd?.();
    };

    emitSnapshot({ speakerId: options.speakerId, phase: "speaking", error: null });
    options.onStart?.();
    source.start(0);
  } catch (err: any) {
    if (seq !== playbackSeq) return;
    activeSource = null;
    const msg = String(err?.message || "Could not decode natural audio stream.");
    emitSnapshot({ speakerId: options.speakerId, phase: "error", error: msg });
    options.onError?.(msg);
    options.onEnd?.();
  }
}
