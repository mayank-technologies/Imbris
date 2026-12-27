/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { FileText, Image, Film, X, FilePieChart, Loader2, AlertCircle } from "lucide-react";

export interface DocumentAttachment {
  name: string;
  type: string; // "pdf" | "docx" | "image" | "video" | "txt"
  size: string;
  dataUrl?: string; // base64
  textPreview?: string;
  unreadableReason?: string;
  storagePath?: string;
  signedUrl?: string;
  mimeType?: string;
  previewUrl?: string; // local object URL for video previews before/without cloud upload
  isUploading?: boolean;
  uploadNotice?: string;
}

interface DocPreviewProps {
  attachment: DocumentAttachment | null;
  onUpload: (file: DocumentAttachment) => void;
  onClear: () => void;
  dragActive: boolean;
  setDragActive: (active: boolean) => void;
}

function isSafePreviewUrl(url?: string): boolean {
  if (!url) return false;
  return (
    url.startsWith("https://") ||
    url.startsWith("http://") ||
    url.startsWith("blob:") ||
    url.startsWith("data:image/") ||
    url.startsWith("data:video/")
  );
}

export function DocPreview({
  attachment,
  onUpload,
  onClear,
  dragActive,
  setDragActive,
}: DocPreviewProps) {
  const formatBytes = (bytes: number): string => {
    if (bytes === 0) return "0 Bytes";
    const k = 1024;
    const sizes = ["Bytes", "KB", "MB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
  };

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const processFile = (file: File) => {
    const fileType = file.name.split(".").pop()?.toLowerCase() || "";
    const textExtensions = new Set([
      "txt", "md", "markdown", "csv", "json", "xml", "html", "htm", "css",
      "js", "jsx", "ts", "tsx", "py", "java", "c", "cpp", "h", "go", "rs",
      "sql", "yaml", "yml", "toml", "ini", "env", "log", "sh",
    ]);
    let systemType = "txt";

    if (["jpg", "jpeg", "png", "webp", "gif"].includes(fileType)) {
      systemType = "image";
    } else if (["mp4", "webm", "mov"].includes(fileType)) {
      systemType = "video";
    } else if (fileType === "pdf") {
      systemType = "pdf";
    } else if (["docx", "doc"].includes(fileType)) {
      systemType = "docx";
    } else if (["ppt", "pptx"].includes(fileType)) {
      systemType = "ppt";
    } else if (!textExtensions.has(fileType) && file.type && !file.type.startsWith("text/")) {
      systemType = fileType || "file";
    }

    if (systemType === "video") {
      const maxVideoBytes = 50 * 1024 * 1024;
      if (file.size > maxVideoBytes) {
        onUpload({
          name: file.name,
          type: "video",
          size: formatBytes(file.size),
          mimeType: file.type || "video/mp4",
          unreadableReason: `${file.name} (${formatBytes(file.size)}) exceeds the 50 MB video upload limit.`,
        });
        return;
      }
      onUpload({
        name: file.name,
        type: "video",
        size: formatBytes(file.size),
        mimeType: file.type || `video/${fileType === "mov" ? "quicktime" : fileType}`,
        previewUrl: URL.createObjectURL(file),
      });
      return;
    }

    const maxInlineBytes = 10 * 1024 * 1024;
    if ((systemType === "image" || systemType === "pdf") && file.size > maxInlineBytes) {
      onUpload({
        name: file.name,
        type: systemType,
        size: formatBytes(file.size),
        unreadableReason: `${file.name} (${formatBytes(file.size)}) exceeds the 10 MB inline processing limit.`,
      });
      return;
    }

    const reader = new FileReader();

    if (systemType === "image" || systemType === "pdf") {
      reader.onload = (e) => {
        onUpload({
          name: file.name,
          type: systemType,
          size: formatBytes(file.size),
          dataUrl: e.target?.result as string,
          mimeType: file.type || undefined,
        });
      };
      reader.onerror = () => {
        onUpload({
          name: file.name,
          type: systemType,
          size: formatBytes(file.size),
          unreadableReason: `Failed to read ${file.name} in browser.`,
        });
      };
      reader.readAsDataURL(file);
    } else if (textExtensions.has(fileType) || !fileType || file.type?.startsWith("text/")) {
      reader.onload = (e) => {
        const textStr = (e.target?.result as string) || "";
        onUpload({
          name: file.name,
          type: systemType,
          size: formatBytes(file.size),
          textPreview: textStr.substring(0, 15000),
          mimeType: file.type || "text/plain",
        });
      };
      reader.readAsText(file);
    } else {
      onUpload({
        name: file.name,
        type: systemType,
        size: formatBytes(file.size),
        unreadableReason: `Binary document format (.${fileType}) cannot be parsed directly in the browser without text extraction. Export to PDF or TXT, or paste the relevant text.`,
      });
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);

    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      processFile(e.dataTransfer.files[0]);
    }
  };

  if (!attachment) {
    return null;
  }

  const videoSrc = isSafePreviewUrl(attachment.signedUrl)
    ? attachment.signedUrl
    : isSafePreviewUrl(attachment.previewUrl)
    ? attachment.previewUrl
    : undefined;

  const imageSrc = isSafePreviewUrl(attachment.dataUrl)
    ? attachment.dataUrl
    : isSafePreviewUrl(attachment.signedUrl)
    ? attachment.signedUrl
    : undefined;

  return (
    <div
      onDragEnter={handleDrag}
      onDragOver={handleDrag}
      onDragLeave={handleDrag}
      onDrop={handleDrop}
      className={`w-full transition-all duration-200 select-none ${
        dragActive
          ? "border-2 border-[#C96A3D] bg-[#C96A3D]/5 rounded-3xl"
          : "border border-dashed border-slate-200 dark:border-slate-800 rounded-3xl bg-slate-50/20 dark:bg-[#11192e]/10 hover:bg-slate-50/50 dark:hover:bg-[#11192e]/20"
      }`}
      id="nexa-doc-upload-dropzone"
    >
      <div className="flex items-center justify-between gap-3 p-3.5 bg-white dark:bg-[#11192e] border border-slate-100 dark:border-slate-800 rounded-2xl shadow-xs">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="p-3 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-100 dark:border-slate-800 shrink-0">
            {attachment.type === "image" ? (
              <Image className="w-5 h-5 text-[#C96A3D]" />
            ) : attachment.type === "video" ? (
              <Film className="w-5 h-5 text-[#C96A3D]" />
            ) : attachment.type === "pdf" ? (
              <FileText className="w-5 h-5 text-rose-500" />
            ) : (
              <FilePieChart className="w-5 h-5 text-slate-500 dark:text-slate-400" />
            )}
          </div>
          <div className="min-w-0 text-left flex-1">
            <h5 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate pr-2">
              {attachment.name}
            </h5>
            <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 mt-0.5">
              <span className="text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 px-1.5 py-0.5 rounded uppercase">
                {attachment.type}
              </span>
              <span className="text-[10.5px] text-slate-400 font-normal">
                {attachment.size}
              </span>
              {attachment.isUploading && (
                <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#C96A3D]">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Uploading...
                </span>
              )}
              {!attachment.isUploading && attachment.storagePath && (
                <span className="text-[10.5px] font-medium text-emerald-600 dark:text-emerald-400">
                  Saved privately
                </span>
              )}
            </div>
            {(attachment.uploadNotice || attachment.unreadableReason) && (
              <p className="mt-1 inline-flex items-start gap-1 text-[11px] text-amber-700 dark:text-amber-400 leading-snug">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{attachment.uploadNotice || attachment.unreadableReason}</span>
              </p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {attachment.type === "image" && imageSrc && (
            <div
              className="p-0.5 rounded-xl shrink-0 select-none overflow-hidden"
              title="Image ready for analysis"
            >
              <img
                src={imageSrc}
                alt={attachment.name || "Attached image preview"}
                className="w-11 h-11 rounded-xl object-cover border border-slate-200 dark:border-slate-700"
              />
            </div>
          )}
          {attachment.type === "video" && videoSrc && (
            <div
              className="p-0.5 rounded-xl shrink-0 select-none overflow-hidden"
              title="Video preview"
            >
              <video
                src={videoSrc}
                muted
                playsInline
                preload="metadata"
                className="w-14 h-11 rounded-xl object-cover border border-slate-200 dark:border-slate-700 bg-slate-950"
              />
            </div>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              onClear();
            }}
            className="p-2 rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors cursor-pointer"
            title="Remove File"
            aria-label="Remove attached file"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
