/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from "react";
import { Check, Code2, Copy, Download, Eye, Image as ImageIcon, Loader2, RotateCw, X } from "lucide-react";
import type { MessageImageGeneration } from "../types";
import {
  downloadGeneratedImageAsset,
  renderCodeToImageAssets,
} from "../utils/imageCodeRenderer";
import { copyToClipboard } from "../utils/storage";

const renderedImageCache = new Map<
  string,
  { pngDataUrl: string; jpegDataUrl: string }
>();

export function getCachedCodeImage(
  id: string
): { pngDataUrl: string; jpegDataUrl: string } | undefined {
  return renderedImageCache.get(id);
}

interface ImageGenerationCardProps {
  imageGeneration: MessageImageGeneration;
  onUpdateState?: (patch: Partial<MessageImageGeneration>) => void;
}

export function ImageGenerationCard({
  imageGeneration,
  onUpdateState,
}: ImageGenerationCardProps) {
  const cached = renderedImageCache.get(imageGeneration.id);
  const initialPng = cached?.pngDataUrl || imageGeneration.renderedDataUrl || "";

  const [status, setStatus] = useState<MessageImageGeneration["status"]>(
    initialPng ? "ready" : imageGeneration.status || "pending"
  );
  const [pngUrl, setPngUrl] = useState<string>(initialPng);
  const [jpegUrl, setJpegUrl] = useState<string>(cached?.jpegDataUrl || "");
  const [errorMessage, setErrorMessage] = useState<string>(
    imageGeneration.errorMessage || ""
  );
  const [showCode, setShowCode] = useState<boolean>(false);
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [isLightboxOpen, setIsLightboxOpen] = useState<boolean>(false);

  const renderStartedRef = useRef<boolean>(false);
  const abortRef = useRef<AbortController | null>(null);

  const runRender = async () => {
    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    setStatus("rendering");
    setErrorMessage("");

    try {
      const rendered = await renderCodeToImageAssets(
        imageGeneration.spec,
        controller.signal
      );
      if (controller.signal.aborted) return;

      renderedImageCache.set(imageGeneration.id, {
        pngDataUrl: rendered.pngDataUrl,
        jpegDataUrl: rendered.jpegDataUrl,
      });

      setPngUrl(rendered.pngDataUrl);
      setJpegUrl(rendered.jpegDataUrl);
      setStatus("ready");

      onUpdateState?.({
        status: "ready",
        renderedDataUrl: rendered.pngDataUrl,
        mimeType: "image/png",
        errorMessage: undefined,
      });
    } catch (err: any) {
      if (err?.name === "AbortError" || controller.signal.aborted) return;
      const msg = err?.message || "Failed to render SVG & Canvas image.";
      setStatus("error");
      setErrorMessage(msg);
      onUpdateState?.({ status: "error", errorMessage: msg });
    }
  };

  useEffect(() => {
    if (cached && cached.pngDataUrl && cached.jpegDataUrl) {
      setPngUrl(cached.pngDataUrl);
      setJpegUrl(cached.jpegDataUrl);
      setStatus("ready");
      return;
    }

    if (!renderStartedRef.current && (!initialPng || !jpegUrl)) {
      renderStartedRef.current = true;
      void runRender();
    }

    return () => {
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageGeneration.id]);

  useEffect(() => {
    if (!isLightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsLightboxOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isLightboxOpen]);

  const handleCopyCode = async () => {
    const ok = await copyToClipboard(
      imageGeneration.spec.sourceCodePreview || imageGeneration.spec.svgCode
    );
    if (ok) {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    }
  };

  const { width, height, aspectRatio, svgCode, sourceCodePreview } = imageGeneration.spec;

  return (
    <>
      <div
        className="w-full max-w-xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e] overflow-hidden select-none"
        id={`image-generation-card-${imageGeneration.id}`}
      >
        {/* Image Viewport */}
        <div className="relative w-full bg-[#070b14] flex items-center justify-center overflow-hidden min-h-[240px] max-h-[460px]">
          {status === "ready" && pngUrl ? (
            <button
              type="button"
              onClick={() => setIsLightboxOpen(true)}
              className="relative w-full h-full flex items-center justify-center group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
              aria-label={`Preview ${imageGeneration.title}`}
            >
              <img
                src={pngUrl}
                alt={imageGeneration.title}
                referrerPolicy="no-referrer"
                className="w-full max-h-[460px] object-contain block"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end justify-end p-3">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                  <Eye className="w-3.5 h-3.5" />
                  <span>Full Preview</span>
                </span>
              </div>
            </button>
          ) : status === "error" ? (
            <div className="w-full py-12 px-6 flex flex-col items-center justify-center gap-3 text-center">
              <ImageIcon className="w-7 h-7 text-slate-400" />
              <p className="text-xs text-slate-300 max-w-sm leading-relaxed">
                {errorMessage || "Unable to render this image."}
              </p>
              <button
                type="button"
                onClick={() => {
                  renderStartedRef.current = true;
                  void runRender();
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#C96A3D] hover:bg-[#b55c32] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>Retry Render</span>
              </button>
            </div>
          ) : (
            <div className="w-full py-16 px-6 flex flex-col items-center justify-center gap-2.5 text-center">
              <Loader2 className="w-6 h-6 text-[#C96A3D] animate-spin" />
              <p className="text-xs font-medium text-slate-300">
                Rendering SVG + HTML5 Canvas artwork
              </p>
            </div>
          )}
        </div>

        {/* Metadata & Export Controls */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0">
            <p
              className="text-xs font-semibold text-slate-900 dark:text-white truncate"
              title={imageGeneration.title}
            >
              {imageGeneration.title}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
              {width}×{height} · {aspectRatio} · SVG + Canvas
            </p>
          </div>

          <div className="flex items-center flex-wrap sm:flex-nowrap gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowCode((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                showCode
                  ? "border-[#C96A3D] bg-[#C96A3D]/10 text-[#C96A3D]"
                  : "border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-700 dark:text-slate-200"
              }`}
              title="Toggle generated SVG & Canvas code"
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Code</span>
            </button>

            <button
              type="button"
              disabled={!pngUrl}
              onClick={() =>
                downloadGeneratedImageAsset({
                  format: "png",
                  title: imageGeneration.title,
                  pngDataUrl: pngUrl,
                  jpegDataUrl: jpegUrl,
                  svgCode,
                })
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>PNG</span>
            </button>

            <button
              type="button"
              disabled={!jpegUrl && !pngUrl}
              onClick={() =>
                downloadGeneratedImageAsset({
                  format: "jpeg",
                  title: imageGeneration.title,
                  pngDataUrl: pngUrl,
                  jpegDataUrl: jpegUrl || pngUrl,
                  svgCode,
                })
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#C96A3D] disabled:opacity-50 text-slate-700 dark:text-slate-200 hover:text-[#C96A3D] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>JPEG</span>
            </button>

            <button
              type="button"
              onClick={() =>
                downloadGeneratedImageAsset({
                  format: "svg",
                  title: imageGeneration.title,
                  pngDataUrl: pngUrl,
                  jpegDataUrl: jpegUrl,
                  svgCode,
                })
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#C96A3D] text-slate-700 dark:text-slate-200 hover:text-[#C96A3D] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>SVG</span>
            </button>
          </div>
        </div>

        {/* Collapsible Source Code Drawer */}
        {showCode && (
          <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090f1d] p-3 space-y-2 select-text">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Generated HTML5 Canvas & Vector SVG Source
              </span>
              <button
                type="button"
                onClick={() => void handleCopyCode()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer whitespace-nowrap shrink-0"
              >
                {copiedCode ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-500" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Copy Code</span>
                  </>
                )}
              </button>
            </div>
            <pre className="text-[11px] leading-relaxed font-mono text-slate-700 dark:text-slate-300 max-h-56 overflow-auto p-2.5 rounded-xl bg-white dark:bg-[#050811] border border-slate-200/80 dark:border-slate-800">
              <code>{sourceCodePreview || svgCode}</code>
            </pre>
          </div>
        )}
      </div>

      {/* Full Preview Lightbox Modal */}
      {isLightboxOpen && pngUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 sm:p-6"
          onClick={() => setIsLightboxOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={imageGeneration.title}
        >
          <div
            className="w-full max-w-4xl rounded-2xl border border-slate-700/70 bg-[#0e1628] overflow-hidden shadow-2xl flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-800">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white truncate">
                  {imageGeneration.title}
                </p>
                <p className="text-xs text-slate-400 tabular-nums">
                  {width}×{height} · {aspectRatio}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    downloadGeneratedImageAsset({
                      format: "png",
                      title: imageGeneration.title,
                      pngDataUrl: pngUrl,
                      jpegDataUrl: jpegUrl,
                      svgCode,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PNG</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadGeneratedImageAsset({
                      format: "jpeg",
                      title: imageGeneration.title,
                      pngDataUrl: pngUrl,
                      jpegDataUrl: jpegUrl || pngUrl,
                      svgCode,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 hover:border-slate-500 text-slate-200 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>JPEG</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadGeneratedImageAsset({
                      format: "svg",
                      title: imageGeneration.title,
                      pngDataUrl: pngUrl,
                      jpegDataUrl: jpegUrl,
                      svgCode,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 hover:border-slate-500 text-slate-200 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>SVG</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsLightboxOpen(false)}
                  className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                  aria-label="Close image preview"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 flex items-center justify-center bg-[#060a14] p-4 overflow-auto">
              <img
                src={pngUrl}
                alt={imageGeneration.title}
                referrerPolicy="no-referrer"
                className="max-w-full max-h-[72vh] object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
