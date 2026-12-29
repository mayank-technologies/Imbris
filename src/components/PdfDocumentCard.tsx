/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from "react";
import {
  FileText,
  Download,
  Share2,
  Eye,
  Loader2,
  Check,
  Copy,
  ExternalLink,
  AlertCircle,
} from "lucide-react";
import type { PdfDocument } from "../types";
import {
  blobToBase64,
  buildPdfDocumentHtml,
  renderPdfBlobFromDocument,
  triggerPdfBlobDownload,
} from "../utils/pdfDocumentBuilder";
import { copyToClipboard } from "../utils/storage";

interface PdfDocumentCardProps {
  document: PdfDocument;
  onOpenStudio: (doc: PdfDocument) => void;
}

export function PdfDocumentCard({ document: doc, onOpenStudio }: PdfDocumentCardProps) {
  const [isDownloading, setIsDownloading] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleDownload = async () => {
    setErrorMsg(null);
    setIsDownloading(true);
    try {
      const { blob, filename } = await renderPdfBlobFromDocument(doc);
      triggerPdfBlobDownload(blob, filename);
    } catch (err: any) {
      setErrorMsg(err?.message || "PDF export failed.");
    } finally {
      setIsDownloading(false);
    }
  };

  const handleShare = async () => {
    setErrorMsg(null);
    setIsSharing(true);
    try {
      const { blob } = await renderPdfBlobFromDocument(doc);
      const pdfBase64 = await blobToBase64(blob);
      const viewerHtml = buildPdfDocumentHtml(doc, { mode: "preview" });
      const res = await fetch("/api/pdf/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: doc.title,
          layout: doc.layout,
          html: viewerHtml,
          pdfBase64,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success || !data?.url) {
        throw new Error(data?.error || "Could not create share link.");
      }
      const absUrl = `${window.location.origin}${data.url}`;
      setShareUrl(absUrl);
      copyToClipboard(absUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch (err: any) {
      setErrorMsg(err?.message || "Share link creation failed.");
    } finally {
      setIsSharing(false);
    }
  };

  const sectionCount = Array.isArray(doc.sections) ? doc.sections.length : 0;

  return (
    <div
      id={`pdf-doc-card-${doc.id}`}
      className="my-3 rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-slate-50/75 dark:bg-white/[0.03] p-4 space-y-3 text-left"
    >
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-lg bg-[#C96A3D]/12 text-[#C96A3D] flex items-center justify-center shrink-0 mt-0.5">
          <FileText className="w-4.5 h-4.5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-medium text-slate-500 dark:text-[#A8A49B]">
            {doc.layout === "study" ? "Study Notes & Cheat Sheet" : "Executive Report & Brief"}
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span className="tabular-nums">{sectionCount} sections</span>
          </div>
          <h4 className="mt-0.5 text-[14px] font-semibold text-slate-900 dark:text-white leading-snug">
            {doc.title}
          </h4>
          {doc.summary && (
            <p className="mt-1 text-[12px] text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
              {doc.summary}
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          onClick={() => onOpenStudio(doc)}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] text-white text-[12px] font-medium transition-colors cursor-pointer"
        >
          <Eye className="w-3.5 h-3.5" />
          <span>Open PDF Studio</span>
        </button>
        <button
          type="button"
          onClick={handleDownload}
          disabled={isDownloading}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#262624] hover:border-[#C96A3D]/60 text-slate-700 dark:text-slate-200 hover:text-[#C96A3D] text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-60"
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
          onClick={handleShare}
          disabled={isSharing}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#262624] hover:border-[#C96A3D]/60 text-slate-700 dark:text-slate-200 hover:text-[#C96A3D] text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-60"
        >
          {isSharing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Share2 className="w-3.5 h-3.5" />
          )}
          <span>{isSharing ? "Sharing..." : "Share link"}</span>
        </button>
      </div>

      {errorMsg && (
        <div className="flex items-center gap-1.5 text-[11.5px] text-rose-600 dark:text-rose-400">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {shareUrl && (
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/70 dark:border-white/[0.06]">
          <input
            type="text"
            readOnly
            value={shareUrl}
            className="flex-1 min-w-[180px] h-7 px-2.5 rounded-md border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#262624] text-[11.5px] font-mono text-slate-700 dark:text-slate-200 outline-none"
          />
          <button
            type="button"
            onClick={() => {
              copyToClipboard(shareUrl);
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            }}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#262624] text-[11.5px] font-medium text-slate-700 dark:text-slate-200 hover:text-[#C96A3D] cursor-pointer"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
          <a
            href={shareUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-[#C96A3D] hover:bg-[#b55c32] text-white text-[11.5px] font-medium"
          >
            <ExternalLink className="w-3 h-3" />
            <span>Open</span>
          </a>
        </div>
      )}
    </div>
  );
}
