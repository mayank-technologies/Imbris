/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Download,
  Eraser,
  Eye,
  Image as ImageIcon,
  Loader2,
  RotateCw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type {
  ImageGenerationAspectRatio,
  ImageQualityTier,
  MessageImageGeneration,
} from "../types";
import {
  downloadNeuralImageAsset,
  processNeuralImageDataUrl,
} from "../utils/neuralImageProcessor";
import { copyToClipboard } from "../utils/storage";
import { getAuthHeaders } from "../utils/safeFetch";

interface NeuralImageStudioCardProps {
  imageGeneration: MessageImageGeneration;
  onUpdateState?: (patch: Partial<MessageImageGeneration>) => void;
}

const ASPECT_CLASS_MAP: Record<ImageGenerationAspectRatio, string> = {
  "1:1": "aspect-square max-w-[520px]",
  "16:9": "aspect-video max-w-[680px]",
  "4:3": "aspect-[4/3] max-w-[600px]",
  "3:4": "aspect-[3/4] max-w-[440px]",
};

const ENGINE_LABEL_MAP: Record<string, string> = {
  "flux-hf": "Imbris FLUX.1 Free",
  "flux-free": "Imbris Free Fallback",
  "ai-horde": "Imbris Free Queue",
  "cf-sdxl": "Imbris SDXL Free",
  "cc-photo": "CC Photo Fallback",
};

export function NeuralImageStudioCard({
  imageGeneration,
  onUpdateState,
}: NeuralImageStudioCardProps) {
  const initialOriginal = imageGeneration.originalDataUrl || imageGeneration.renderedDataUrl || "";
  const initialRendered = imageGeneration.renderedDataUrl || initialOriginal;
  const neural = imageGeneration.neuralSpec;

  const [originalUrl, setOriginalUrl] = useState<string>(initialOriginal);
  const [displayUrl, setDisplayUrl] = useState<string>(initialRendered);
  const [width, setWidth] = useState<number>(imageGeneration.spec?.width || 1024);
  const [height, setHeight] = useState<number>(imageGeneration.spec?.height || 1024);
  const [aspectRatio, setAspectRatio] = useState<ImageGenerationAspectRatio>(
    imageGeneration.spec?.aspectRatio || "1:1"
  );
  const [quality, setQuality] = useState<ImageQualityTier>(neural?.quality || "high");
  const [transparentActive, setTransparentActive] = useState<boolean>(
    Boolean(neural?.transparentApplied)
  );
  const [bgTolerance, setBgTolerance] = useState<number>(neural?.bgTolerance ?? 36);
  const [bgDespill, setBgDespill] = useState<boolean>(neural?.bgDespill ?? true);
  const [isProcessingLocal, setIsProcessingLocal] = useState<boolean>(false);
  const [isRegenerating, setIsRegenerating] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>(imageGeneration.errorMessage || "");

  const [showDrawer, setShowDrawer] = useState<boolean>(false);
  const [showDownloadMenu, setShowDownloadMenu] = useState<boolean>(false);
  const [isLightboxOpen, setIsLightboxOpen] = useState<boolean>(false);
  const [copiedPrompt, setCopiedPrompt] = useState<boolean>(false);

  // Editable draft controls inside drawer
  const [draftPrompt, setDraftPrompt] = useState<string>(
    neural?.enhancedPrompt || imageGeneration.prompt || ""
  );
  const [draftNegative, setDraftNegative] = useState<string>(neural?.negativePrompt || "");
  const [draftRatio, setDraftRatio] = useState<ImageGenerationAspectRatio>(
    imageGeneration.spec?.aspectRatio || "1:1"
  );
  const [draftQuality, setDraftQuality] = useState<ImageQualityTier>(neural?.quality || "high");
  const [draftSeed, setDraftSeed] = useState<string>(
    neural?.seed !== undefined ? String(neural.seed) : ""
  );
  const [draftTransparent, setDraftTransparent] = useState<boolean>(
    Boolean(neural?.transparentRequested || neural?.transparentApplied)
  );

  const initialPostProcessDoneRef = useRef<boolean>(false);
  const downloadMenuRef = useRef<HTMLDivElement | null>(null);

  const runClientPostProcess = async (params: {
    sourceUrl: string;
    removeBg: boolean;
    tolerance: number;
    despill: boolean;
    targetQuality: ImageQualityTier;
    targetW: number;
    targetH: number;
    persist?: boolean;
  }) => {
    if (!params.sourceUrl) return;
    setIsProcessingLocal(true);
    setErrorMessage("");
    try {
      const result = await processNeuralImageDataUrl(params.sourceUrl, {
        quality: params.targetQuality,
        targetWidth: params.targetW,
        targetHeight: params.targetH,
        removeBackground: params.removeBg,
        alphaOptions: {
          tolerance: params.tolerance,
          despill: params.despill,
        },
      });
      setDisplayUrl(result.pngDataUrl);
      setWidth(result.width);
      setHeight(result.height);
      setTransparentActive(params.removeBg);

      if (params.persist !== false) {
        onUpdateState?.({
          renderedDataUrl: result.pngDataUrl,
          originalDataUrl: params.sourceUrl,
          mimeType: "image/png",
          status: "ready",
          errorMessage: undefined,
          spec: {
            ...imageGeneration.spec,
            width: result.width,
            height: result.height,
            backgroundColor: params.removeBg ? "transparent" : "#0f172a",
          },
          neuralSpec: {
            ...(imageGeneration.neuralSpec || {
              enhancedPrompt: draftPrompt,
              negativePrompt: draftNegative,
              layoutPlan: "",
              quality: params.targetQuality,
              transparentRequested: params.removeBg,
              seed: Number(draftSeed) || 0,
              sourceEngine: "flux-free",
            }),
            transparentApplied: params.removeBg,
            bgTolerance: params.tolerance,
            bgDespill: params.despill,
          },
        });
      }
    } catch (err: any) {
      setErrorMessage(err?.message || "Could not process image.");
    } finally {
      setIsProcessingLocal(false);
    }
  };

  // Automatically apply initial HD upscale and/or Transparent PNG extraction once after server generation
  useEffect(() => {
    if (initialPostProcessDoneRef.current) return;
    const needsAutoAlpha = Boolean(neural?.transparentRequested && !neural?.transparentApplied);
    const needsAutoHd = neural?.quality === "hd" && !imageGeneration.mimeType?.includes("png");
    if ((needsAutoAlpha || needsAutoHd) && initialOriginal) {
      initialPostProcessDoneRef.current = true;
      void runClientPostProcess({
        sourceUrl: initialOriginal,
        removeBg: needsAutoAlpha,
        tolerance: neural?.bgTolerance ?? 36,
        despill: neural?.bgDespill ?? true,
        targetQuality: neural?.quality || "high",
        targetW: imageGeneration.spec?.width || 1024,
        targetH: imageGeneration.spec?.height || 1024,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageGeneration.id]);

  // Escape closes Lightbox and Download Menu
  useEffect(() => {
    if (!isLightboxOpen && !showDownloadMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsLightboxOpen(false);
        setShowDownloadMenu(false);
      }
    };
    const onClickOutside = (e: MouseEvent) => {
      if (downloadMenuRef.current && !downloadMenuRef.current.contains(e.target as Node)) {
        setShowDownloadMenu(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onClickOutside);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onClickOutside);
    };
  }, [isLightboxOpen, showDownloadMenu]);

  const handleRegenerate = async (opts?: {
    useEditedFields?: boolean;
    freshSeed?: boolean;
    overrideQuality?: ImageQualityTier;
  }) => {
    setIsRegenerating(true);
    setErrorMessage("");
    setShowDownloadMenu(false);

    const parsedSeed =
      !opts?.freshSeed && draftSeed.trim() && /^\d+$/.test(draftSeed.trim())
        ? Number(draftSeed.trim())
        : undefined;

    const reqQuality = opts?.overrideQuality || (opts?.useEditedFields ? draftQuality : quality);
    const reqRatio = opts?.useEditedFields ? draftRatio : aspectRatio;
    const reqTransparent = opts?.useEditedFields ? draftTransparent : transparentActive;

    try {
      const headers = await getAuthHeaders({ "Content-Type": "application/json" });
      const resp = await fetch("/api/image/regenerate", {
        method: "POST",
        headers,
        body: JSON.stringify({
          prompt: imageGeneration.prompt,
          options: {
            aspectRatio: reqRatio,
            quality: reqQuality,
            transparent: reqTransparent,
            enginePreference: "neural",
            seed: opts?.freshSeed ? Math.floor(Math.random() * 2_000_000_000) : parsedSeed,
            overridePrompt: opts?.useEditedFields ? draftPrompt.trim() || undefined : undefined,
            overrideNegativePrompt: opts?.useEditedFields
              ? draftNegative.trim() || undefined
              : undefined,
          },
        }),
      });

      const data = await resp.json();
      if (!resp.ok || !data?.imageGeneration) {
        throw new Error(data?.error || "Free image engine is temporarily busy. Please try again.");
      }

      const nextImg = data.imageGeneration as MessageImageGeneration;
      const nextOrig = nextImg.originalDataUrl || nextImg.renderedDataUrl || "";
      setOriginalUrl(nextOrig);
      setDisplayUrl(nextOrig);
      setAspectRatio(nextImg.spec.aspectRatio);
      setQuality(nextImg.neuralSpec?.quality || reqQuality);
      setWidth(nextImg.spec.width);
      setHeight(nextImg.spec.height);
      setDraftPrompt(nextImg.neuralSpec?.enhancedPrompt || draftPrompt);
      setDraftNegative(nextImg.neuralSpec?.negativePrompt || draftNegative);
      setDraftSeed(
        nextImg.neuralSpec?.seed !== undefined ? String(nextImg.neuralSpec.seed) : ""
      );
      setDraftRatio(nextImg.spec.aspectRatio);
      setDraftQuality(nextImg.neuralSpec?.quality || reqQuality);

      if (reqTransparent || reqQuality === "hd") {
        await runClientPostProcess({
          sourceUrl: nextOrig,
          removeBg: reqTransparent,
          tolerance: bgTolerance,
          despill: bgDespill,
          targetQuality: reqQuality,
          targetW: nextImg.spec.width,
          targetH: nextImg.spec.height,
        });
      } else {
        setTransparentActive(false);
        onUpdateState?.({
          ...nextImg,
          id: imageGeneration.id,
        });
      }
    } catch (err: any) {
      setErrorMessage(err?.message || "Failed to regenerate image.");
    } finally {
      setIsRegenerating(false);
    }
  };

  const handleToggleTransparent = () => {
    if (!originalUrl || isProcessingLocal || isRegenerating) return;
    const nextState = !transparentActive;
    setDraftTransparent(nextState);
    if (!nextState) {
      setDisplayUrl(originalUrl);
      setTransparentActive(false);
      onUpdateState?.({
        renderedDataUrl: originalUrl,
        originalDataUrl: originalUrl,
        neuralSpec: {
          ...(imageGeneration.neuralSpec || {
            enhancedPrompt: draftPrompt,
            negativePrompt: draftNegative,
            layoutPlan: "",
            quality,
            transparentRequested: false,
            seed: Number(draftSeed) || 0,
            sourceEngine: "flux-free",
          }),
          transparentApplied: false,
        },
      });
      return;
    }
    void runClientPostProcess({
      sourceUrl: originalUrl,
      removeBg: true,
      tolerance: bgTolerance,
      despill: bgDespill,
      targetQuality: quality,
      targetW: width,
      targetH: height,
    });
  };

  const handleCopyPrompt = async () => {
    const ok = await copyToClipboard(neural?.enhancedPrompt || imageGeneration.prompt);
    if (ok) {
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 1800);
    }
  };

  const engineLabel = ENGINE_LABEL_MAP[neural?.sourceEngine || "flux-free"] || "Imbris Image Engine";
  const ratioClass = ASPECT_CLASS_MAP[aspectRatio] || ASPECT_CLASS_MAP["1:1"];

  return (
    <div
      id={`neural-image-card-${imageGeneration.id}`}
      className="mt-3 rounded-2xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624] overflow-hidden max-w-2xl"
    >
      {/* Top quiet header */}
      <div className="px-4 py-3 border-b border-slate-100 dark:border-[#3A3835]/80 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <ImageIcon className="w-4 h-4 text-[#C96A3D] shrink-0" />
            <h4 className="text-[13.5px] font-semibold text-slate-900 dark:text-slate-100 truncate">
              {imageGeneration.title || "Imbris AI Image"}
            </h4>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-[#A8A49B] font-mono tabular-nums">
            <span>{width}×{height}</span>
            <span aria-hidden="true">·</span>
            <span className="font-sans">{engineLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="font-sans uppercase">{quality}</span>
            {transparentActive && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-sans text-[#C96A3D] font-medium">Transparent PNG</span>
              </>
            )}
            {neural?.seed !== undefined && (
              <>
                <span aria-hidden="true">·</span>
                <span>Seed {neural.seed}</span>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setIsLightboxOpen(true)}
          disabled={!displayUrl}
          className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-[#A8A49B] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#302F2C] transition-colors cursor-pointer disabled:opacity-40 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
          title="View full size"
          aria-label="View full size image"
        >
          <Eye className="w-4 h-4" />
        </button>
      </div>

      {/* Main Image Viewport (checkerboard backdrop when Transparent mode is active) */}
      <div className="p-3 sm:p-4 bg-slate-50/70 dark:bg-[#0b1222]">
        <div
          onClick={() => displayUrl && !isRegenerating && setIsLightboxOpen(true)}
          className={`relative mx-auto w-full ${ratioClass} rounded-xl overflow-hidden border border-slate-200/80 dark:border-[#3A3835] ${
            transparentActive
              ? "bg-[linear-gradient(45deg,#e2e8f0_25%,transparent_25%),linear-gradient(-45deg,#e2e8f0_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#e2e8f0_75%),linear-gradient(-45deg,transparent_75%,#e2e8f0_75%)] dark:bg-[linear-gradient(45deg,#1e293b_25%,transparent_25%),linear-gradient(-45deg,#1e293b_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#1e293b_75%),linear-gradient(-45deg,transparent_75%,#1e293b_75%)] bg-[length:16px_16px] bg-[position:0_0,0_8px,8px_-8px,-8px_0]"
              : "bg-slate-100 dark:bg-[#262624]"
          } ${displayUrl ? "cursor-zoom-in" : ""}`}
        >
          {displayUrl ? (
            <img
              src={displayUrl}
              alt={imageGeneration.title || imageGeneration.prompt}
              referrerPolicy="no-referrer"
              className={`w-full h-full object-contain transition-opacity duration-200 ${
                isRegenerating || isProcessingLocal ? "opacity-45" : "opacity-100"
              }`}
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-slate-400 text-xs p-6 text-center">
              <ImageIcon className="w-7 h-7 opacity-60" />
              <span>Image preview unavailable</span>
            </div>
          )}

          {(isRegenerating || isProcessingLocal) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white/60 dark:bg-[#1A1918]/70 backdrop-blur-[2px]">
              <Loader2 className="w-6 h-6 text-[#C96A3D] animate-spin" />
              <span className="text-xs font-medium text-slate-800 dark:text-slate-100">
                {isRegenerating ? "Generating fresh image..." : "Applying image polish..."}
              </span>
            </div>
          )}
        </div>

        {errorMessage && (
          <div className="mt-3 px-3 py-2.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 flex flex-wrap items-center justify-between gap-2 text-xs text-red-700 dark:text-red-300">
            <span className="min-w-0 flex-1">{errorMessage}</span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleRegenerate({ freshSeed: false, overrideQuality: "standard" })}
                className="font-semibold underline hover:no-underline cursor-pointer"
              >
                Try Standard
              </button>
              <button
                type="button"
                onClick={() => void handleRegenerate({ freshSeed: true })}
                className="px-2.5 py-1 rounded-lg bg-red-600 text-white font-semibold hover:bg-red-700 transition-colors cursor-pointer"
              >
                Retry
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Action Bar */}
      <div className="px-3 sm:px-4 py-2.5 border-t border-slate-100 dark:border-[#3A3835]/80 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleRegenerate({ freshSeed: true })}
            disabled={isRegenerating || isProcessingLocal}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#162038] text-[12px] font-medium text-slate-700 dark:text-slate-200 hover:border-[#C96A3D]/60 hover:text-[#C96A3D] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <RotateCw className={`w-3.5 h-3.5 ${isRegenerating ? "animate-spin" : ""}`} />
            Regenerate
          </button>

          <button
            type="button"
            onClick={handleToggleTransparent}
            disabled={!originalUrl || isRegenerating || isProcessingLocal}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap ${
              transparentActive
                ? "border-[#C96A3D] bg-[#C96A3D]/10 text-[#C96A3D]"
                : "border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#162038] text-slate-700 dark:text-slate-200 hover:border-[#C96A3D]/60 hover:text-[#C96A3D]"
            }`}
          >
            <Eraser className="w-3.5 h-3.5" />
            {transparentActive ? "Restore BG" : "Remove BG"}
          </button>

          <button
            type="button"
            onClick={() => setShowDrawer((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
              showDrawer
                ? "border-[#C96A3D] bg-[#C96A3D]/10 text-[#C96A3D]"
                : "border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#162038] text-slate-700 dark:text-slate-200 hover:border-[#C96A3D]/60 hover:text-[#C96A3D]"
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Details & Edit
          </button>
        </div>

        {/* Download Dropdown */}
        <div ref={downloadMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setShowDownloadMenu((v) => !v)}
            disabled={!displayUrl}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] text-white text-[12px] font-semibold transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Download
          </button>
          {showDownloadMenu && (
            <div className="absolute right-0 bottom-full mb-1.5 z-30 w-40 rounded-xl border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#262624] shadow-lg py-1 text-[12px]">
              {(["png", "jpeg", "webp"] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => {
                    setShowDownloadMenu(false);
                    void downloadNeuralImageAsset({
                      dataUrl: displayUrl,
                      title: imageGeneration.title,
                      format: fmt,
                    });
                  }}
                  className="w-full text-left px-3 py-2 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#302F2C] flex items-center justify-between cursor-pointer"
                >
                  <span className="uppercase font-medium">{fmt}</span>
                  {fmt === "png" && transparentActive && (
                    <span className="text-[10.5px] text-[#C96A3D]">Alpha</span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Expandable Details & Edit Drawer */}
      {showDrawer && (
        <div className="px-4 py-4 border-t border-slate-200 dark:border-[#3A3835] bg-slate-50/50 dark:bg-[#0d1426] space-y-4 text-[12px]">
          {neural?.layoutPlan && (
            <div>
              <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Composition Plan
              </div>
              <p className="text-[12px] leading-relaxed text-slate-600 dark:text-[#A8A49B]">
                {neural.layoutPlan}
              </p>
            </div>
          )}

          {/* Transparency fine-tuning */}
          <div className="pt-3 border-t border-slate-200/80 dark:border-[#3A3835] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                Background Removal Tolerance
              </span>
              <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-[#A8A49B]">
                {bgTolerance}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={10}
                max={95}
                value={bgTolerance}
                onChange={(e) => setBgTolerance(Number(e.target.value))}
                onMouseUp={() => {
                  if (transparentActive && originalUrl) {
                    void runClientPostProcess({
                      sourceUrl: originalUrl,
                      removeBg: true,
                      tolerance: bgTolerance,
                      despill: bgDespill,
                      targetQuality: quality,
                      targetW: width,
                      targetH: height,
                    });
                  }
                }}
                onTouchEnd={() => {
                  if (transparentActive && originalUrl) {
                    void runClientPostProcess({
                      sourceUrl: originalUrl,
                      removeBg: true,
                      tolerance: bgTolerance,
                      despill: bgDespill,
                      targetQuality: quality,
                      targetW: width,
                      targetH: height,
                    });
                  }
                }}
                className="flex-1 accent-[#C96A3D]"
                aria-label="Background removal tolerance"
              />
              <label className="inline-flex items-center gap-1.5 text-[11.5px] text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={bgDespill}
                  onChange={(e) => {
                    const nextDespill = e.target.checked;
                    setBgDespill(nextDespill);
                    if (transparentActive && originalUrl) {
                      void runClientPostProcess({
                        sourceUrl: originalUrl,
                        removeBg: true,
                        tolerance: bgTolerance,
                        despill: nextDespill,
                        targetQuality: quality,
                        targetW: width,
                        targetH: height,
                      });
                    }
                  }}
                  className="accent-[#C96A3D]"
                />
                Edge despill
              </label>
            </div>
            {transparentActive && (
              <button
                type="button"
                onClick={() =>
                  void runClientPostProcess({
                    sourceUrl: originalUrl,
                    removeBg: true,
                    tolerance: bgTolerance,
                    despill: bgDespill,
                    targetQuality: quality,
                    targetW: width,
                    targetH: height,
                  })
                }
                className="text-[11px] font-semibold text-[#C96A3D] hover:underline cursor-pointer"
              >
                Apply cutout adjustment
              </button>
            )}
          </div>

          {/* Prompt Editor */}
          <div className="pt-3 border-t border-slate-200/80 dark:border-[#3A3835] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="font-semibold text-slate-700 dark:text-slate-200">
                Expanded Prompt
              </label>
              <button
                type="button"
                onClick={() => void handleCopyPrompt()}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-[#C96A3D] cursor-pointer"
              >
                {copiedPrompt ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedPrompt ? "Copied" : "Copy"}
              </button>
            </div>
            <textarea
              value={draftPrompt}
              onChange={(e) => setDraftPrompt(e.target.value)}
              rows={3}
              className="w-full rounded-xl border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#262624] px-3 py-2 text-[12px] text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#C96A3D]/40 resize-y"
            />

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Negative Prompt
              </label>
              <input
                type="text"
                value={draftNegative}
                onChange={(e) => setDraftNegative(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#262624] px-3 py-1.5 text-[12px] text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#C96A3D]/40"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-[#A8A49B] mb-1">
                  Aspect Ratio
                </label>
                <select
                  value={draftRatio}
                  onChange={(e) => setDraftRatio(e.target.value as ImageGenerationAspectRatio)}
                  className="w-full rounded-lg border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#262624] px-2.5 py-1.5 text-[12px] text-slate-800 dark:text-slate-100"
                >
                  <option value="1:1">1:1 Square</option>
                  <option value="16:9">16:9 Wide</option>
                  <option value="4:3">4:3 Classic</option>
                  <option value="3:4">3:4 Portrait</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-[#A8A49B] mb-1">
                  Quality
                </label>
                <select
                  value={draftQuality}
                  onChange={(e) => setDraftQuality(e.target.value as ImageQualityTier)}
                  className="w-full rounded-lg border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#262624] px-2.5 py-1.5 text-[12px] text-slate-800 dark:text-slate-100"
                >
                  <option value="standard">Standard (Fast)</option>
                  <option value="high">High (1024px)</option>
                  <option value="hd">HD (Crisp Upscale)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-[#A8A49B] mb-1">
                  Seed
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={draftSeed}
                  onChange={(e) => setDraftSeed(e.target.value.replace(/[^\d]/g, ""))}
                  placeholder="Random"
                  className="w-full rounded-lg border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#262624] px-2.5 py-1.5 text-[12px] font-mono tabular-nums text-slate-800 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <label className="inline-flex items-center gap-2 text-[12px] text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftTransparent}
                  onChange={(e) => setDraftTransparent(e.target.checked)}
                  className="accent-[#C96A3D]"
                />
                Generate on clean backdrop for transparent PNG
              </label>

              <button
                type="button"
                onClick={() => void handleRegenerate({ useEditedFields: true })}
                disabled={isRegenerating || isProcessingLocal}
                className="px-4 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] text-white text-[12px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                {isRegenerating ? "Rendering..." : "Apply & Re-render"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-screen Lightbox */}
      {isLightboxOpen && displayUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4 sm:p-8"
          onClick={() => setIsLightboxOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Image full size preview"
        >
          <button
            type="button"
            onClick={() => setIsLightboxOpen(false)}
            className="absolute top-4 right-4 p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            aria-label="Close preview"
          >
            <X className="w-5 h-5" />
          </button>
          <div
            onClick={(e) => e.stopPropagation()}
            className={`max-w-[92vw] max-h-[88vh] rounded-xl overflow-hidden ${
              transparentActive
                ? "bg-[linear-gradient(45deg,#334155_25%,transparent_25%),linear-gradient(-45deg,#334155_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#334155_75%),linear-gradient(-45deg,transparent_75%,#334155_75%)] bg-[length:20px_20px] bg-[position:0_0,0_10px,10px_-10px,-10px_0]"
                : ""
            }`}
          >
            <img
              src={displayUrl}
              alt={imageGeneration.title || imageGeneration.prompt}
              referrerPolicy="no-referrer"
              className="max-w-[92vw] max-h-[86vh] object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
}
