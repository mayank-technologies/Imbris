/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import DOMPurify from "dompurify";
import {
  Bold,
  Download,
  Heading1,
  Heading2,
  Italic,
  List,
  ListOrdered,
  Loader2,
  Minus,
  Quote,
  Send,
  Table2,
  Underline,
  Upload,
} from "lucide-react";
import type { DocEditorData } from "../../types";
import { exportDocToDocx, readFileAsBase64 } from "../../utils/officeExporters";
import { safeFetchJson } from "../../utils/safeFetch";

interface DocsCanvasProps {
  title: string;
  rawJson: string;
  onChangeJson: (nextJson: string) => void;
  onExportPdf?: (title: string, markdown: string) => void;
  onNotice?: (msg: string) => void;
}

function parseDoc(raw: string, title: string): DocEditorData {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && (typeof parsed.html === "string" || typeof parsed.markdown === "string")) {
      return {
        title: String(parsed.title || title || "Untitled Document"),
        html: parsed.html || `<p>${String(parsed.markdown || "").replace(/\n/g, "</p><p>")}</p>`,
        markdown: String(parsed.markdown || ""),
      };
    }
  } catch {
    // default
  }
  return {
    title: title || "Untitled Document",
    html: `<h1>${title || "Executive Brief"}</h1><p>Start typing here or ask AI below to draft, restructure, or refine this document.</p><h2>Key Objectives</h2><ul><li>Clear problem framing</li><li>Recommended path forward</li><li>Next actions and owners</li></ul>`,
    markdown: "",
  };
}

export function DocsCanvas({
  title,
  rawJson,
  onChangeJson,
  onExportPdf,
  onNotice,
}: DocsCanvasProps) {
  const doc = useMemo(() => parseDoc(rawJson, title), [rawJson, title]);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const lastHtmlRef = useRef<string>("");
  const [aiPrompt, setAiPrompt] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const safeHtml = DOMPurify.sanitize(doc.html || "<p></p>");
    if (editorRef.current && safeHtml !== lastHtmlRef.current) {
      editorRef.current.innerHTML = safeHtml;
      lastHtmlRef.current = safeHtml;
    }
  }, [doc.html]);

  const plainText = useMemo(() => {
    const stripped = (doc.html || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return stripped;
  }, [doc.html]);

  const wordCount = plainText ? plainText.split(/\s+/).length : 0;
  const readMins = Math.max(1, Math.ceil(wordCount / 220));

  const syncFromEditor = () => {
    if (!editorRef.current) return;
    const cleanHtml = DOMPurify.sanitize(editorRef.current.innerHTML);
    lastHtmlRef.current = cleanHtml;
    onChangeJson(
      JSON.stringify(
        {
          title: doc.title,
          html: cleanHtml,
          markdown: editorRef.current.innerText || "",
        },
        null,
        2
      )
    );
  };

  const runFormat = (cmd: string, value?: string) => {
    editorRef.current?.focus();
    try {
      document.execCommand(cmd, false, value);
      syncFromEditor();
    } catch {
      // ignore unsupported command
    }
  };

  const insertTable = () => {
    runFormat(
      "insertHTML",
      `<table><thead><tr><th>Column A</th><th>Column B</th></tr></thead><tbody><tr><td>Value 1</td><td>Value 2</td></tr></tbody></table><p></p>`
    );
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    setIsBusy(true);
    setErrorMsg(null);
    try {
      const dataBase64 = await readFileAsBase64(file);
      const res = await safeFetchJson<any>("/api/workspaces/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, dataBase64, indexRag: true }),
      });
      if (!res.ok || !res.data?.ok || !res.data?.artifact?.payload) {
        throw new Error(res.data?.error || res.error || "Failed to import document.");
      }
      onChangeJson(JSON.stringify(res.data.artifact.payload, null, 2));
      onNotice?.(`Imported ${file.name} into Docs.`);
    } catch (err: any) {
      setErrorMsg(err?.message || "Import failed.");
    } finally {
      setIsBusy(false);
    }
  };

  const handleExportDocx = async () => {
    setIsExporting(true);
    setErrorMsg(null);
    try {
      await exportDocToDocx(doc, title);
      onNotice?.("Downloaded Word document (.docx).");
    } catch (err: any) {
      setErrorMsg(err?.message || "Export failed.");
    } finally {
      setIsExporting(false);
    }
  };

  const handleAiDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = aiPrompt.trim();
    if (!q || isBusy) return;
    setIsBusy(true);
    setErrorMsg(null);
    try {
      const res = await safeFetchJson<any>("/api/workspaces/ai-draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "doc", instruction: q, currentPayload: doc }),
      });
      if (!res.ok || !res.data?.ok || !res.data?.payload?.html) {
        throw new Error(res.data?.error || res.error || "AI could not update document.");
      }
      const next: DocEditorData = {
        title: String(res.data.payload.title || doc.title),
        html: DOMPurify.sanitize(String(res.data.payload.html)),
        markdown: String(res.data.payload.markdown || ""),
      };
      onChangeJson(JSON.stringify(next, null, 2));
      setAiPrompt("");
      onNotice?.("Document updated by AI.");
    } catch (err: any) {
      setErrorMsg(err?.message || "AI draft failed.");
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#FAF9F5] dark:bg-[#1A1918] text-slate-900 dark:text-slate-100">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#E2DFD7] dark:border-[#3A3835] bg-[#F4F2EC] dark:bg-[#262624]">
        <div className="flex items-center gap-0.5 flex-wrap">
          <button
            type="button"
            onClick={() => runFormat("formatBlock", "H1")}
            className="p-1.5 rounded hover:bg-white dark:hover:bg-[#1A1918] cursor-pointer"
            title="Heading 1"
          >
            <Heading1 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => runFormat("formatBlock", "H2")}
            className="p-1.5 rounded hover:bg-white dark:hover:bg-[#1A1918] cursor-pointer"
            title="Heading 2"
          >
            <Heading2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => runFormat("bold")}
            className="p-1.5 rounded hover:bg-white dark:hover:bg-[#1A1918] cursor-pointer"
            title="Bold"
          >
            <Bold className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => runFormat("italic")}
            className="p-1.5 rounded hover:bg-white dark:hover:bg-[#1A1918] cursor-pointer"
            title="Italic"
          >
            <Italic className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => runFormat("underline")}
            className="p-1.5 rounded hover:bg-white dark:hover:bg-[#1A1918] cursor-pointer"
            title="Underline"
          >
            <Underline className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => runFormat("insertUnorderedList")}
            className="p-1.5 rounded hover:bg-white dark:hover:bg-[#1A1918] cursor-pointer"
            title="Bullet list"
          >
            <List className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => runFormat("insertOrderedList")}
            className="p-1.5 rounded hover:bg-white dark:hover:bg-[#1A1918] cursor-pointer"
            title="Numbered list"
          >
            <ListOrdered className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => runFormat("formatBlock", "BLOCKQUOTE")}
            className="p-1.5 rounded hover:bg-white dark:hover:bg-[#1A1918] cursor-pointer"
            title="Quote"
          >
            <Quote className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={insertTable}
            className="p-1.5 rounded hover:bg-white dark:hover:bg-[#1A1918] cursor-pointer"
            title="Insert table"
          >
            <Table2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => runFormat("insertHorizontalRule")}
            className="p-1.5 rounded hover:bg-white dark:hover:bg-[#1A1918] cursor-pointer"
            title="Divider"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="hidden md:inline text-[11px] text-slate-500 dark:text-[#A8A49B] tabular-nums mr-1">
            {wordCount} words · {readMins} min
          </span>
          <input ref={fileRef} type="file" accept=".docx,.md,.txt" className="hidden" onChange={handleUpload} />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={isBusy}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" /> Import
          </button>
          {onExportPdf && (
            <button
              type="button"
              onClick={() => onExportPdf(doc.title, editorRef.current?.innerText || doc.markdown || plainText)}
              className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
            >
              PDF
            </button>
          )}
          <button
            type="button"
            onClick={handleExportDocx}
            disabled={isExporting}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-[#C96A3D] hover:bg-[#b55c31] text-white cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {isExporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            .docx
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="px-3 py-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border-b border-red-200 dark:border-red-900/50">
          {errorMsg}
        </div>
      )}

      {/* Editorial Writing Sheet */}
      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="max-w-[70ch] mx-auto bg-white dark:bg-[#262624] border border-[#E2DFD7] dark:border-[#3A3835] rounded-xl px-6 sm:px-10 py-8 min-h-[75%]">
          <div
            ref={editorRef}
            contentEditable
            suppressContentEditableWarning
            onInput={syncFromEditor}
            className="imbris-serif-reading text-[15px] leading-[1.75] text-slate-900 dark:text-[#ECEAE4] focus:outline-none [&_h1]:text-2xl [&_h1]:font-semibold [&_h1]:mb-4 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:mt-6 [&_h2]:mb-2 [&_h3]:text-base [&_h3]:font-semibold [&_h3]:mt-4 [&_h3]:mb-1.5 [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:mb-3 [&_blockquote]:italic [&_blockquote]:text-slate-600 dark:[&_blockquote]:text-[#B8B3A8] [&_blockquote]:my-4 [&_blockquote]:pl-4 [&_table]:w-full [&_table]:border-collapse [&_table]:my-4 [&_th]:border [&_th]:border-[#E2DFD7] dark:[&_th]:border-[#3A3835] [&_th]:p-2 [&_th]:text-left [&_th]:font-sans [&_th]:text-xs [&_td]:border [&_td]:border-[#E2DFD7] dark:[&_td]:border-[#3A3835] [&_td]:p-2 [&_td]:font-sans [&_td]:text-xs"
          />
        </div>
      </div>

      {/* AI Rewrite Bar */}
      <form
        onSubmit={handleAiDraft}
        className="flex items-center gap-2 px-3 py-2 border-t border-[#E2DFD7] dark:border-[#3A3835] bg-[#F4F2EC] dark:bg-[#262624]"
      >
        <input
          type="text"
          value={aiPrompt}
          onChange={(e) => setAiPrompt(e.target.value)}
          placeholder="Ask AI to rewrite concisely, add an executive summary, or draft a memo…"
          className="flex-1 min-w-0 px-3 py-1.5 rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] text-xs focus:outline-none focus:border-[#C96A3D]"
        />
        <button
          type="submit"
          disabled={!aiPrompt.trim() || isBusy}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c31] disabled:opacity-40 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
        >
          {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
          Apply
        </button>
      </form>
    </div>
  );
}
