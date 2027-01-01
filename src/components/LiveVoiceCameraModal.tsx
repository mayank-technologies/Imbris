/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Camera,
  CameraOff,
  Loader2,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  RefreshCw,
  Square,
  SwitchCamera,
  Volume2,
  X,
} from "lucide-react";
import {
  DEFAULT_NEURAL_VOICE_ID,
  DEFAULT_VOICE_LANGUAGE,
  VOICE_LANGUAGE_OPTIONS,
  VOICE_PRESETS,
  getVoicePreset,
  resolveNeuralVoiceId,
  resolveVoiceLanguage,
  type NeuralVoiceId,
  type VoiceLanguageCode,
} from "../utils/voiceCatalog";
import {
  playNeuralVoice,
  stopNeuralVoice,
  subscribeNeuralVoice,
  type NeuralVoiceSnapshot,
} from "../utils/neuralVoicePlayer";

interface LiveVoiceCameraModalProps {
  isOpen: boolean;
  onClose: () => void;
  userId?: string;
  userEmail?: string;
  voiceId?: string;
  voiceLanguage?: string;
  voiceSpeed?: number;
  onChangeVoice?: (nextVoiceId: NeuralVoiceId) => void;
  onChangeLanguage?: (nextLanguage: VoiceLanguageCode) => void;
  onLogTurn?: (userText: string, aiText: string, imageDataUrl?: string) => void;
}

type LiveStatus = "connecting" | "listening" | "speaking" | "error";

function downsampleTo16k(input: Float32Array, inputSampleRate: number): Int16Array {
  const targetRate = 16000;
  if (inputSampleRate === targetRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputSampleRate / targetRate;
  const newLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Int16Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const idx = i * ratio;
    const low = Math.floor(idx);
    const high = Math.min(input.length - 1, low + 1);
    const frac = idx - low;
    const sample = input[low] + (input[high] - input[low]) * frac;
    const s = Math.max(-1, Math.min(1, sample));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function int16ToBase64(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToFloat32Pcm(base64: string): Float32Array {
  const binary = atob(base64);
  const byteLen = binary.length;
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(byteLen / 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

export function LiveVoiceCameraModal({
  isOpen,
  onClose,
  voiceId,
  voiceLanguage,
  onChangeVoice,
  onChangeLanguage,
  onLogTurn,
}: LiveVoiceCameraModalProps) {
  const [status, setStatus] = useState<LiveStatus>("connecting");
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [micMuted, setMicMuted] = useState(false);
  const [language, setLanguage] = useState<VoiceLanguageCode>(() =>
    resolveVoiceLanguage(voiceLanguage || DEFAULT_VOICE_LANGUAGE)
  );
  const [selectedVoice, setSelectedVoice] = useState<NeuralVoiceId>(() =>
    resolveNeuralVoiceId(voiceId || DEFAULT_NEURAL_VOICE_ID)
  );
  const [previewState, setPreviewState] = useState<NeuralVoiceSnapshot>({
    speakerId: null,
    phase: "idle",
    error: null,
  });
  const [transcript, setTranscript] = useState("");
  const [lastAiReply, setLastAiReply] = useState("");

  useEffect(() => {
    const unsub = subscribeNeuralVoice((snap) => setPreviewState(snap));
    return () => {
      unsub();
    };
  }, []);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sessionNonce, setSessionNonce] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const activeOutputNodesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef<number>(0);
  const videoIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isMountedRef = useRef(false);
  const micMutedRef = useRef(micMuted);
  const cameraEnabledRef = useRef(cameraEnabled);
  const screenSharingRef = useRef(isScreenSharing);
  const userTurnBufRef = useRef("");
  const aiTurnBufRef = useRef("");
  const onLogTurnRef = useRef(onLogTurn);

  micMutedRef.current = micMuted;
  cameraEnabledRef.current = cameraEnabled;
  screenSharingRef.current = isScreenSharing;
  onLogTurnRef.current = onLogTurn;

  useEffect(() => {
    if (voiceId) {
      setSelectedVoice(resolveNeuralVoiceId(voiceId));
    }
  }, [voiceId]);

  useEffect(() => {
    if (voiceLanguage) {
      setLanguage(resolveVoiceLanguage(voiceLanguage));
    }
  }, [voiceLanguage]);

  const stopVideoStream = useCallback(() => {
    if (videoStreamRef.current) {
      videoStreamRef.current.getTracks().forEach((t) => t.stop());
      videoStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const clearOutputAudioQueue = useCallback(() => {
    activeOutputNodesRef.current.forEach((node) => {
      try {
        node.onended = null;
        node.stop();
        node.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    });
    activeOutputNodesRef.current.clear();
    nextStartTimeRef.current = 0;
  }, []);

  const stopMicCapture = useCallback(() => {
    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }
    if (micSourceRef.current) {
      try {
        micSourceRef.current.disconnect();
      } catch {
        // Ignore
      }
      micSourceRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (inputAudioCtxRef.current) {
      try {
        inputAudioCtxRef.current.close().catch(() => {});
      } catch {
        // Ignore
      }
      inputAudioCtxRef.current = null;
    }
  }, []);

  const closeLiveSession = useCallback(() => {
    if (videoIntervalRef.current) {
      clearInterval(videoIntervalRef.current);
      videoIntervalRef.current = null;
    }
    clearOutputAudioQueue();
    stopMicCapture();
    if (wsRef.current) {
      const ws = wsRef.current;
      wsRef.current = null;
      try {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        ws.close();
      } catch {
        // Ignore
      }
    }
    if (outputAudioCtxRef.current) {
      try {
        outputAudioCtxRef.current.close().catch(() => {});
      } catch {
        // Ignore
      }
      outputAudioCtxRef.current = null;
    }
  }, [clearOutputAudioQueue, stopMicCapture]);

  const startCamera = useCallback(
    async (mode: "environment" | "user") => {
      stopVideoStream();
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraEnabled(false);
        setErrorMsg("Camera access is not available in this browser.");
        return;
      }
      try {
        const media = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (!isMountedRef.current) {
          media.getTracks().forEach((t) => t.stop());
          return;
        }
        videoStreamRef.current = media;
        if (videoRef.current) {
          videoRef.current.srcObject = media;
          await videoRef.current.play().catch(() => {});
        }
      } catch {
        setCameraEnabled(false);
        setErrorMsg("Camera permission denied — continuing in live voice mode.");
      }
    },
    [stopVideoStream]
  );

  const startScreenShare = useCallback(async () => {
    stopVideoStream();
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setErrorMsg("Screen sharing is not supported in this browser.");
      return;
    }
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      if (!isMountedRef.current) {
        display.getTracks().forEach((t) => t.stop());
        return;
      }
      videoStreamRef.current = display;
      setCameraEnabled(false);
      setIsScreenSharing(true);
      const track = display.getVideoTracks()[0];
      if (track) {
        track.onended = () => {
          setIsScreenSharing(false);
          stopVideoStream();
        };
      }
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = display;
          videoRef.current.play().catch(() => {});
        }
      });
    } catch {
      setIsScreenSharing(false);
      setErrorMsg("Screen share was cancelled or blocked.");
    }
  }, [stopVideoStream]);

  const captureVideoFrame = useCallback(
    (includePrefix: boolean): string | undefined => {
      const vid = videoRef.current;
      if (
        (!cameraEnabledRef.current && !screenSharingRef.current) ||
        !vid ||
        vid.readyState < 2 ||
        !vid.videoWidth
      ) {
        return undefined;
      }
      try {
        const maxW = 720;
        const scale = Math.min(1, maxW / vid.videoWidth);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(vid.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(vid.videoHeight * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) return undefined;
        ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
        const url = canvas.toDataURL("image/jpeg", 0.68);
        return includePrefix ? url : url.split(",")[1];
      } catch {
        return undefined;
      }
    },
    []
  );

  const schedulePcmChunk = useCallback((base64Pcm: string) => {
    const ctx = outputAudioCtxRef.current;
    if (!ctx) return;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    try {
      const samples = base64ToFloat32Pcm(base64Pcm);
      if (!samples.length) return;
      const buffer = ctx.createBuffer(1, samples.length, 24000);
      buffer.copyToChannel(samples, 0);

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);

      const startAt = Math.max(ctx.currentTime + 0.02, nextStartTimeRef.current);
      nextStartTimeRef.current = startAt + buffer.duration;
      activeOutputNodesRef.current.add(source);
      setStatus("speaking");

      source.onended = () => {
        activeOutputNodesRef.current.delete(source);
        if (activeOutputNodesRef.current.size === 0 && isMountedRef.current) {
          setStatus((prev) => (prev === "speaking" ? "listening" : prev));
        }
      };
      source.start(startAt);
    } catch {
      // Ignore malformed chunk
    }
  }, []);

  const startLiveSession = useCallback(
    async (voice: NeuralVoiceId, lang: VoiceLanguageCode) => {
      closeLiveSession();
      stopNeuralVoice();
      setErrorMsg(null);
      setStatus("connecting");
      userTurnBufRef.current = "";
      aiTurnBufRef.current = "";

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        setStatus("error");
        setErrorMsg("Real-time audio is not supported in this browser.");
        return;
      }

      // Dedicated 24kHz AudioContext for native Gemini Live output
      const outCtx = new AudioCtx({ sampleRate: 24000 });
      outputAudioCtxRef.current = outCtx;
      if (outCtx.state === "suspended") {
        outCtx.resume().catch(() => {});
      }

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${protocol}//${window.location.host}/ws/live?voice=${encodeURIComponent(
        voice
      )}&lang=${encodeURIComponent(lang)}`;

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      let intentionallyClosed = false;

      ws.onmessage = (event) => {
        if (!isMountedRef.current || wsRef.current !== ws) return;
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === "ready") {
            setStatus("listening");
            setErrorMsg(null);
          } else if (msg.type === "audio" && typeof msg.data === "string") {
            schedulePcmChunk(msg.data);
          } else if (msg.type === "inputTranscript" && typeof msg.text === "string") {
            userTurnBufRef.current = (userTurnBufRef.current + msg.text).trimStart();
            setTranscript(userTurnBufRef.current);
          } else if (msg.type === "outputTranscript" && typeof msg.text === "string") {
            aiTurnBufRef.current = (aiTurnBufRef.current + msg.text).trimStart();
            setLastAiReply(aiTurnBufRef.current);
          } else if (msg.type === "interrupted") {
            clearOutputAudioQueue();
            aiTurnBufRef.current = "";
            setStatus("listening");
          } else if (msg.type === "turnComplete") {
            const u = userTurnBufRef.current.trim();
            const a = aiTurnBufRef.current.trim();
            if (u || a) {
              const snap = captureVideoFrame(true);
              onLogTurnRef.current?.(u || "(voice message)", a || "(spoken reply)", snap);
            }
            userTurnBufRef.current = "";
            aiTurnBufRef.current = "";
            if (activeOutputNodesRef.current.size === 0) {
              setStatus("listening");
            }
          } else if (msg.type === "error") {
            setErrorMsg(String(msg.message || "Live voice encountered an error."));
            setStatus("error");
          }
        } catch {
          // Ignore malformed packet
        }
      };

      ws.onerror = () => {
        if (!isMountedRef.current || intentionallyClosed || wsRef.current !== ws) return;
        setErrorMsg("Could not connect to real-time live voice. Tap Reconnect.");
        setStatus("error");
      };

      ws.onclose = () => {
        if (!isMountedRef.current || intentionallyClosed || wsRef.current !== ws) return;
        stopMicCapture();
        if (videoIntervalRef.current) {
          clearInterval(videoIntervalRef.current);
          videoIntervalRef.current = null;
        }
        setStatus((prev) => (prev === "error" ? prev : "error"));
        setErrorMsg((prev) => prev || "Live voice session disconnected. Tap Reconnect.");
      };

      ws.onopen = async () => {
        if (!isMountedRef.current || wsRef.current !== ws) return;
        // Start 16kHz microphone capture
        try {
          const micStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
            video: false,
          });
          if (!isMountedRef.current || wsRef.current !== ws) {
            micStream.getTracks().forEach((t) => t.stop());
            return;
          }
          micStreamRef.current = micStream;
          const inCtx = new AudioCtx({ sampleRate: 16000 });
          inputAudioCtxRef.current = inCtx;
          if (inCtx.state === "suspended") {
            inCtx.resume().catch(() => {});
          }
          const src = inCtx.createMediaStreamSource(micStream);
          micSourceRef.current = src;
          const processor = inCtx.createScriptProcessor(4096, 1, 1);
          processorRef.current = processor;

          // Mute sink cleanly so user never hears mic feedback echo
          const silentGain = inCtx.createGain();
          silentGain.gain.value = 0;

          processor.onaudioprocess = (e) => {
            if (micMutedRef.current || wsRef.current !== ws || ws.readyState !== WebSocket.OPEN) {
              return;
            }
            const channel = e.inputBuffer.getChannelData(0);
            const pcm16 = downsampleTo16k(channel, inCtx.sampleRate);
            ws.send(JSON.stringify({ type: "audio", data: int16ToBase64(pcm16) }));
          };

          src.connect(processor);
          processor.connect(silentGain);
          silentGain.connect(inCtx.destination);
        } catch {
          setMicMuted(true);
          setErrorMsg("Microphone permission denied. Allow mic access to talk live.");
        }

        // Stream camera/screen frames at <= 1 FPS
        if (videoIntervalRef.current) clearInterval(videoIntervalRef.current);
        videoIntervalRef.current = setInterval(() => {
          if (wsRef.current !== ws || ws.readyState !== WebSocket.OPEN) return;
          const frame = captureVideoFrame(false);
          if (frame) {
            ws.send(JSON.stringify({ type: "video", data: frame }));
          }
        }, 1000);
      };

      return () => {
        intentionallyClosed = true;
      };
    },
    [captureVideoFrame, clearOutputAudioQueue, closeLiveSession, schedulePcmChunk, stopMicCapture]
  );

  // Modal lifecycle
  useEffect(() => {
    if (!isOpen) return;
    isMountedRef.current = true;
    setTranscript("");
    setLastAiReply("");
    setErrorMsg(null);
    setMicMuted(false);
    setIsScreenSharing(false);

    if (cameraEnabled) {
      startCamera(facingMode);
    }

    return () => {
      isMountedRef.current = false;
      setIsScreenSharing(false);
      closeLiveSession();
      stopVideoStream();
    };
  }, [isOpen]);

  // Connect / reconnect real-time session when voice, language, or retry changes
  useEffect(() => {
    if (!isOpen) return;
    startLiveSession(selectedVoice, language);
  }, [isOpen, selectedVoice, language, sessionNonce, startLiveSession]);

  // Toggle camera cleanly without interrupting screen share
  useEffect(() => {
    if (!isOpen || isScreenSharing) return;
    if (cameraEnabled) {
      startCamera(facingMode);
    } else {
      stopVideoStream();
    }
  }, [cameraEnabled, isScreenSharing, facingMode, isOpen, startCamera, stopVideoStream]);

  const handleToggleMute = () => {
    setMicMuted((prev) => {
      const next = !prev;
      if (!next && outputAudioCtxRef.current?.state === "suspended") {
        outputAudioCtxRef.current.resume().catch(() => {});
      }
      return next;
    });
  };

  const handleInterrupt = () => {
    clearOutputAudioQueue();
    if (outputAudioCtxRef.current?.state === "suspended") {
      outputAudioCtxRef.current.resume().catch(() => {});
    }
    setMicMuted(false);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      setStatus("listening");
    } else {
      setSessionNonce((n) => n + 1);
    }
  };

  const statusLabel =
    status === "connecting"
      ? "Connecting natural live voice..."
      : status === "speaking"
      ? "Speaking — speak or tap orb to interrupt"
      : status === "error"
      ? "Connection paused"
      : micMuted
      ? "Mic muted"
      : "Listening live";

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Imbris Live Voice and Camera"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-[200] flex flex-col bg-[#080d1a] text-white overflow-hidden select-none"
        >
          {/* Live Camera or Shared Screen Background */}
          {(cameraEnabled || isScreenSharing) && (
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className={`absolute inset-0 w-full h-full ${
                isScreenSharing ? "object-contain bg-black opacity-95" : "object-cover opacity-85"
              }`}
            />
          )}
          <div
            className={`absolute inset-0 pointer-events-none ${
              cameraEnabled || isScreenSharing
                ? "bg-gradient-to-b from-black/70 via-black/15 to-black/85"
                : "bg-radial from-[#C96A3D]/20 via-[#1A1918] to-[#080d1a]"
            }`}
          />

          {/* Top Bar */}
          <header className="relative z-10 flex items-center justify-between gap-2 px-5 pt-5 pb-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  status === "listening"
                    ? "bg-emerald-400 animate-pulse"
                    : status === "speaking"
                    ? "bg-[#C96A3D] animate-pulse"
                    : status === "error"
                    ? "bg-rose-400"
                    : "bg-amber-400 animate-pulse"
                }`}
              />
              <span className="text-sm font-semibold tracking-tight whitespace-nowrap">
                Imbris Live
              </span>
              {isScreenSharing ? (
                <span className="text-[11px] font-medium text-white/80 whitespace-nowrap">
                  · Screen On
                </span>
              ) : cameraEnabled ? (
                <span className="text-[11px] font-medium text-white/75 whitespace-nowrap">
                  · Vision On
                </span>
              ) : null}
            </div>

            <div className="flex items-center gap-2">
              <select
                value={selectedVoice}
                onChange={(e) => {
                  const next = resolveNeuralVoiceId(e.target.value);
                  setSelectedVoice(next);
                  onChangeVoice?.(next);
                }}
                aria-label="Imbris voice"
                className="px-2.5 py-1.5 rounded-xl bg-white/12 border border-white/15 text-xs font-medium text-white backdrop-blur-md outline-none cursor-pointer"
              >
                {VOICE_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id} className="text-slate-900">
                    {preset.label}
                  </option>
                ))}
              </select>
              {(() => {
                const previewKey = `live-preview:${selectedVoice}`;
                const isPreviewActive = previewState.speakerId === previewKey;
                const isPreviewLoading = isPreviewActive && previewState.phase === "loading";
                const isPreviewSpeaking = isPreviewActive && previewState.phase === "speaking";
                const activePreset = getVoicePreset(selectedVoice);
                return (
                  <button
                    type="button"
                    onClick={() => {
                      if (isPreviewActive) {
                        stopNeuralVoice();
                      } else {
                        playNeuralVoice({
                          speakerId: previewKey,
                          text: activePreset.previewText[language],
                          voiceId: activePreset.id,
                          language,
                          speed: 1.0,
                        });
                      }
                    }}
                    aria-label={isPreviewActive ? `Stop ${activePreset.label} preview` : `Preview ${activePreset.label}`}
                    title={isPreviewActive ? "Stop voice preview" : `Preview ${activePreset.label}`}
                    className={`p-1.5 rounded-xl border backdrop-blur-md transition-colors cursor-pointer shrink-0 ${
                      isPreviewActive
                        ? "bg-[#C96A3D] border-[#C96A3D] text-white"
                        : "bg-white/12 hover:bg-white/20 border-white/15 text-white"
                    }`}
                  >
                    {isPreviewLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : isPreviewSpeaking ? (
                      <Square className="w-3.5 h-3.5 fill-current" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                  </button>
                );
              })()}
              <select
                value={language}
                onChange={(e) => {
                  const next = resolveVoiceLanguage(e.target.value);
                  setLanguage(next);
                  onChangeLanguage?.(next);
                }}
                aria-label="Voice language"
                className="hidden sm:block px-2.5 py-1.5 rounded-xl bg-white/12 border border-white/15 text-xs font-medium text-white backdrop-blur-md outline-none cursor-pointer"
              >
                {VOICE_LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code} className="text-slate-900">
                    {opt.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={onClose}
                aria-label="Exit Live Mode"
                className="p-2 rounded-full bg-white/12 hover:bg-white/20 border border-white/15 backdrop-blur-md cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </header>

          {/* Center Orb / Live Captions */}
          <div className="relative z-10 flex-1 flex flex-col items-center justify-end px-6 pb-8 text-center gap-5">
            {!cameraEnabled && !isScreenSharing && (
              <motion.button
                type="button"
                onClick={handleInterrupt}
                animate={{
                  scale:
                    status === "listening"
                      ? [1, 1.07, 1]
                      : status === "speaking"
                      ? [1, 1.14, 0.96, 1.09, 1]
                      : 1,
                }}
                transition={{
                  repeat: status === "listening" || status === "speaking" ? Infinity : 0,
                  duration: status === "speaking" ? 1.05 : 1.9,
                }}
                className="my-auto w-36 h-36 rounded-full bg-gradient-to-br from-[#f3a683] via-[#C96A3D] to-[#7c3416] shadow-[0_0_80px_rgba(201,106,61,0.55)] flex items-center justify-center cursor-pointer"
              >
                {status === "connecting" ? (
                  <Loader2 className="w-10 h-10 text-white animate-spin" />
                ) : status === "speaking" ? (
                  <Volume2 className="w-10 h-10 text-white" />
                ) : status === "error" ? (
                  <RefreshCw className="w-9 h-9 text-white" />
                ) : (
                  <Mic className="w-10 h-10 text-white" />
                )}
              </motion.button>
            )}

            <div className="max-w-xl space-y-2.5">
              {errorMsg && (
                <div className="inline-flex items-center gap-3 text-xs font-medium text-amber-200 bg-black/65 px-4 py-2 rounded-xl border border-amber-400/30">
                  <span>{errorMsg}</span>
                  <button
                    type="button"
                    onClick={() => setSessionNonce((n) => n + 1)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#C96A3D] hover:bg-[#b55b31] text-white font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Reconnect
                  </button>
                </div>
              )}
              {lastAiReply && (
                <p className="text-sm sm:text-base font-medium text-white leading-relaxed drop-shadow-md">
                  {lastAiReply}
                </p>
              )}
              {transcript && (
                <p className="text-xs sm:text-sm text-white/75 italic line-clamp-2">
                  “{transcript}”
                </p>
              )}
              <p className="text-[11px] font-semibold uppercase tracking-wider text-white/65">
                {statusLabel}
              </p>
            </div>
          </div>

          {/* Bottom Controls */}
          <footer className="relative z-10 flex items-center justify-center gap-4 pb-10 px-6">
            <button
              type="button"
              onClick={() => {
                if (isScreenSharing) {
                  setIsScreenSharing(false);
                  stopVideoStream();
                  setCameraEnabled(true);
                } else {
                  setCameraEnabled((c) => !c);
                }
              }}
              aria-label={cameraEnabled ? "Turn camera off" : "Turn camera on"}
              className={`w-14 h-14 rounded-full flex items-center justify-center border transition-colors backdrop-blur-md cursor-pointer ${
                cameraEnabled
                  ? "bg-white text-slate-900 border-white"
                  : "bg-white/12 text-white border-white/20 hover:bg-white/20"
              }`}
            >
              {cameraEnabled ? <Camera className="w-5 h-5" /> : <CameraOff className="w-5 h-5" />}
            </button>

            <button
              type="button"
              onClick={() => {
                if (isScreenSharing) {
                  setIsScreenSharing(false);
                  stopVideoStream();
                } else {
                  startScreenShare();
                }
              }}
              aria-label={isScreenSharing ? "Stop sharing screen" : "Share screen"}
              title={isScreenSharing ? "Stop sharing screen" : "Share screen with Imbris"}
              className={`w-14 h-14 rounded-full flex items-center justify-center border transition-colors backdrop-blur-md cursor-pointer ${
                isScreenSharing
                  ? "bg-[#C96A3D] text-white border-[#C96A3D]"
                  : "bg-white/12 text-white border-white/20 hover:bg-white/20"
              }`}
            >
              {isScreenSharing ? <MonitorOff className="w-5 h-5" /> : <Monitor className="w-5 h-5" />}
            </button>

            {cameraEnabled && !isScreenSharing && (
              <button
                type="button"
                onClick={() =>
                  setFacingMode((m) => (m === "environment" ? "user" : "environment"))
                }
                aria-label="Flip camera"
                className="w-12 h-12 rounded-full flex items-center justify-center bg-white/12 text-white border border-white/20 hover:bg-white/20 backdrop-blur-md cursor-pointer"
              >
                <SwitchCamera className="w-5 h-5" />
              </button>
            )}

            <button
              type="button"
              onClick={handleToggleMute}
              aria-label={micMuted ? "Unmute microphone" : "Mute microphone"}
              className={`w-14 h-14 rounded-full flex items-center justify-center border transition-colors backdrop-blur-md cursor-pointer ${
                micMuted
                  ? "bg-rose-600 text-white border-rose-500"
                  : "bg-[#C96A3D] text-white border-[#C96A3D] hover:bg-[#b55b31]"
              }`}
            >
              {micMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="End live session"
              className="w-14 h-14 rounded-full flex items-center justify-center bg-rose-600/90 hover:bg-rose-700 text-white border border-rose-500/80 cursor-pointer"
            >
              <X className="w-6 h-6" />
            </button>
          </footer>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
