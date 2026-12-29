/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from "react";
import {
  X,
  Download,
  Share2,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  SlidersHorizontal,
  FileText,
  AlertCircle,
} from "lucide-react";
import type {
  PdfDocument,
  PdfDocumentAccent,
  PdfDocumentLayout,
} from "../types";
import {
  PDF_ACCENT_PALETTES,
  blobToBase64,
  buildPdfDocumentHtml,
  renderPdfBlobFromDocument,
  triggerPdfBlobDownload,
} from "../utils/pdfDocumentBuilder";
import { copyToClipboard } from "../utils/storage";

interface PdfStudioModalProps {
  document: PdfDocument;
  onClose: () => void;
  onUpdateDocument?: (next: PdfDocument) => void;
}

const ACCENT_ORDER: PdfDocumentAccent[] = ["terracotta", "navy", "forest", "mono"];

export default function PdfStudioModal({
  document: initialDoc,
  onClose,
  onUpdateDocument,
}: PdfStudioModalProps) {
  const [draft, setDraft] = useState<PdfDocument>(initialDoc);
  const [showDetails, setShowDetails] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [copiedShare, setCopiedShare] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    setDraft(initialDoc);
    setShareUrl(null);
    setErrorMsg(null);
    setStatusMsg(null);
  }, [initialDoc.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const updateField = <K extends keyof PdfDocument>(key: K, value: PdfDocument[K]) => {
    setDraft((prev) => {
      const next = { ...prev, [key]: value };
      onUpdateDocument?.(next);
      return next;
    });
    setShareUrl(null);
    setStatusMsg(null);
  };

  const previewHtml = useMemo(
    () => buildPdfDocumentHtml(draft, { mode: "preview" }),
    [draft]
  );

  const handleDownloadPdf = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setIsDownloading(true);
    try {
      const { blob, filename, pageCount } = await renderPdfBlobFromDocument(draft);
      triggerPdfBlobDownload(blob, filename);
      setStatusMsg(`Downloaded ${filename} (${pageCount} page${pageCount === 1 ? "" : "s"}).`);
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to generate PDF file. Please try again.");
    } finally {
      setIsDownloading(false);
    }
  };

  const handleSharePdf = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setIsSharing(true);
    try {
      const { blob } = await renderPdfBlobFromDocument(draft);
      const pdfBase64 = await blobToBase64(blob);
      const viewerHtml = buildPdfDocumentHtml(draft, { mode: "preview" });

      const res = await fetch("/api/pdf/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: draft.title,
          layout: draft.layout,
          html: viewerHtml,
          pdfBase64,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success || !data?.url) {
        throw new Error(data?.error || "Could not create shareable PDF link.");
      }
      const absolute = `${window.location.origin}${data.url}`;
      setShareUrl(absolute);
      copyToClipboard(absolute);
      setCopiedShare(true);
      setTimeout(() => setCopiedShare(false), 2000);
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to create share link.");
    } finally {
      setIsSharing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Imbris PDF Studio"
      id="imbris-pdf-studio-modal"
    >
      <div className="w-full max-w-[1080px] h-[94dvh] max-h-[920px] flex flex-col rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0f172a] shadow-2xl overflow-hidden">
        {/* Top Bar */}
        <header className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#262624]">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileText className="w-4 h-4 text-[#C96A3D] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-[13.5px] font-semibold text-slate-900 dark:text-white truncate">
                {draft.title || "PDF Studio"}
              </h2>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {draft.layout === "study" ? "Study Notes & Cheat Sheet" : "Executive Report & Brief"}
                <span className="mx-1.5" aria-hidden="true">·</span>
                A4 Print Ready
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSharePdf}
              disabled={isSharing || isDownloading}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#C96A3D]/60 text-[12px] font-medium text-slate-700 dark:text-slate-200 hover:text-[#C96A3D] transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              {isSharing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Share2 className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">{isSharing ? "Sharing..." : "Share link"}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={isDownloading || isSharing}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] text-white text-[12px] font-semibold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              {isDownloading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>{isDownloading ? "Exporting..." : "Download .pdf"}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close PDF Studio"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Controls Bar */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 border-b border-slate-200/80 dark:border-white/[0.06] bg-slate-50/80 dark:bg-[#0d1424] text-[12px]">
          <div className="flex flex-wrap items-center gap-3">
            {/* Layout toggle */}
            <div className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624]">
              {(
                [
                  { id: "executive", label: "Executive Report" },
                  { id: "study", label: "Study Notes" },
                ] as Array<{ id: PdfDocumentLayout; label: string }>
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => updateField("layout", item.id)}
                  className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    draft.layout === item.id
                      ? "bg-[#C96A3D] text-white"
                      : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {/* Accent swatches */}
            <div className="flex items-center gap-1.5" role="group" aria-label="PDF accent color">
              {ACCENT_ORDER.map((accentId) => {
                const pal = PDF_ACCENT_PALETTES[accentId];
                const active = draft.accent === accentId;
                return (
                  <button
                    key={accentId}
                    type="button"
                    title={pal.label}
                    aria-label={`${pal.label} theme`}
                    onClick={() => updateField("accent", accentId)}
                    className={`w-5 h-5 rounded-full transition-transform cursor-pointer ${
                      active ? "ring-2 ring-offset-2 ring-[#C96A3D] scale-105" : "opacity-80 hover:opacity-100"
                    }`}
                    style={{ backgroundColor: pal.primary }}
                  />
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowDetails((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624] text-[11.5px] font-medium text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>{showDetails ? "Hide details" : "Edit details"}</span>
          </button>
        </div>

        {/* Editable Details Drawer */}
        {showDetails && (
          <div className="shrink-0 grid grid-cols-1 sm:grid-cols-3 gap-2.5 px-4 py-3 border-b border-slate-200/80 dark:border-white/[0.06] bg-white dark:bg-[#262624] text-[12px]">
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Title</span>
              <input
                type="text"
                value={draft.title}
                onChange={(e) => updateField("title", e.target.value)}
                className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none focus:border-[#C96A3D]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Subtitle</span>
              <input
                type="text"
                value={draft.subtitle || ""}
                onChange={(e) => updateField("subtitle", e.target.value)}
                className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none focus:border-[#C96A3D]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Author / Byline</span>
              <input
                type="text"
                value={draft.author || ""}
                onChange={(e) => updateField("author", e.target.value)}
                className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none focus:border-[#C96A3D]"
              />
            </label>
          </div>
        )}

        {/* Inline Share Link / Status / Error Bar */}
        {(shareUrl || statusMsg || errorMsg) && (
          <div className="shrink-0 px-4 py-2 border-b border-slate-200/80 dark:border-white/[0.06] bg-slate-50 dark:bg-[#0d1424] text-[12px]">
            {errorMsg && (
              <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}
            {statusMsg && !errorMsg && (
              <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>{statusMsg}</span>
              </div>
            )}
            {shareUrl && (
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={shareUrl}
                  className="flex-1 min-w-[200px] h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11.5px] font-mono text-slate-700 dark:text-slate-200 outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    copyToClipboard(shareUrl);
                    setCopiedShare(true);
                    setTimeout(() => setCopiedShare(false), 1800);
                  }}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11.5px] font-medium text-slate-700 dark:text-slate-200 hover:text-[#C96A3D] cursor-pointer"
                >
                  {copiedShare ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedShare ? "Copied" : "Copy"}</span>
                </button>
                <a
                  href={shareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-[#C96A3D] hover:bg-[#b55c32] text-white text-[11.5px] font-medium"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Open link</span>
                </a>
              </div>
            )}
          </div>
        )}

        {/* Live A4 Preview Frame */}
        <div className="flex-1 min-h-0 bg-slate-200/80 dark:bg-slate-950">
          <iframe
            title={`PDF Preview — ${draft.title}`}
            srcDoc={previewHtml}
            sandbox="allow-same-origin"
            className="w-full h-full border-0 block bg-slate-200"
          />
        </div>
      </div>
    </div>
  );
}
