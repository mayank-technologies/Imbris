/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ChevronDown,
  ChevronUp,
  Download,
  Loader2,
  Play,
  Plus,
  Send,
  Trash2,
  Upload,
} from "lucide-react";
import type { NotebookCell, NotebookData, NotebookOutput } from "../../types";
import { exportNotebookToIpynb, readFileAsBase64 } from "../../utils/officeExporters";
import { safeFetchJson } from "../../utils/safeFetch";

interface NotebookCanvasProps {
  title: string;
  rawJson: string;
  onChangeJson: (nextJson: string) => void;
  onNotice?: (msg: string) => void;
}

function parseNotebook(raw: string, title: string): NotebookData {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.cells) && parsed.cells.length > 0) {
      return {
        notebookTitle: String(parsed.notebookTitle || parsed.title || title),
        kernel: String(parsed.kernel || "JavaScript Sandbox / Python 3 Export"),
        cells: parsed.cells.map((c: any, idx: number) => ({
          id: String(c?.id || `cell_${idx + 1}`),
          type: c?.type === "markdown" ? "markdown" : "code",
          language: String(c?.language || (c?.type === "markdown" ? "markdown" : "javascript")),
          source: String(c?.source || ""),
          outputs: Array.isArray(c?.outputs) ? c.outputs : [],
        })),
      };
    }
  } catch {
    // default
  }
  return {
    notebookTitle: title || "Analysis Notebook",
    kernel: "JavaScript Sandbox / Python 3 Export",
    cells: [
      {
        id: "c1",
        type: "markdown",
        language: "markdown",
        source: `# ${title || "Data Analysis Notebook"}\nRun JavaScript cells safely right here, or edit Python cells and download as **.ipynb** for Jupyter or Colab.`,
        outputs: [],
      },
      {
        id: "c2",
        type: "code",
        language: "javascript",
        source: `const revenue = [120, 145, 168, 210];\nconst total = revenue.reduce((a, b) => a + b, 0);\nconst avg = (total / revenue.length).toFixed(2);\nconsole.log("Total:", total, "| Average:", avg);`,
        outputs: [],
      },
    ],
  };
}

/**
 * Executes JavaScript code safely inside an isolated sandboxed iframe (zero DOM/cookie/network access).
 */
function runJsInSandbox(code: string): Promise<NotebookOutput[]> {
  return new Promise((resolve) => {
    const runId = `nb_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const iframe = document.createElement("iframe");
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.style.display = "none";

    let settled = false;
    const finish = (outputs: NotebookOutput[]) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      iframe.remove();
      resolve(outputs);
    };

    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== iframe.contentWindow) return;
      if (ev.data?.runId !== runId) return;
      const out: NotebookOutput[] = [];
      if (Array.isArray(ev.data.logs) && ev.data.logs.length > 0) {
        out.push({ type: "text", content: ev.data.logs.join("\n") });
      }
      if (ev.data.error) {
        out.push({ type: "error", content: String(ev.data.error) });
      } else if (ev.data.result !== undefined && ev.data.result !== "") {
        out.push({ type: "text", content: String(ev.data.result) });
      }
      finish(out.length > 0 ? out : [{ type: "text", content: "(Executed with no output)" }]);
    };

    const timer = setTimeout(() => {
      finish([{ type: "error", content: "Execution timed out (3s limit)." }]);
    }, 3000);

    window.addEventListener("message", onMessage);
    const safeJsonCode = JSON.stringify(code).replace(/<\/script/gi, "<\\/script");
    iframe.srcdoc = `<!doctype html><html><body><script>
      (function(){
        var logs = [];
        var fmt = function(v){ try { return typeof v === "object" ? JSON.stringify(v, null, 2) : String(v); } catch(e) { return String(v); } };
        var console = {
          log: function(){ logs.push(Array.prototype.map.call(arguments, fmt).join(" ")); },
          warn: function(){ logs.push("[warn] " + Array.prototype.map.call(arguments, fmt).join(" ")); },
          error: function(){ logs.push("[error] " + Array.prototype.map.call(arguments, fmt).join(" ")); }
        };
        try {
          var res = (0, eval)(${safeJsonCode});
          parent.postMessage({ runId: ${JSON.stringify(runId)}, logs: logs, result: res === undefined ? "" : fmt(res) }, "*");
        } catch(err) {
          parent.postMessage({ runId: ${JSON.stringify(runId)}, logs: logs, error: err && err.message ? err.message : String(err) }, "*");
        }
      })();
    </script></body></html>`;
    document.body.appendChild(iframe);
  });
}

export function NotebookCanvas({ title, rawJson, onChangeJson, onNotice }: NotebookCanvasProps) {
  const notebook = useMemo(() => parseNotebook(rawJson, title), [rawJson, title]);
  const [runningCellId, setRunningCellId] = useState<string | null>(null);
  const [aiPrompt, setAiPrompt] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const commit = (next: NotebookData) => {
    onChangeJson(JSON.stringify(next, null, 2));
  };

  const updateCell = (id: string, patch: Partial<NotebookCell>) => {
    commit({
      ...notebook,
      cells: notebook.cells.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    });
  };

  const addCell = (type: "markdown" | "code", language = "javascript") => {
    commit({
      ...notebook,
      cells: [
        ...notebook.cells,
        {
          id: `c_${Date.now().toString(36)}`,
          type,
          language: type === "markdown" ? "markdown" : language,
          source: type === "markdown" ? "## Note\nWrite your observation here." : "",
          outputs: [],
        },
      ],
    });
  };

  const deleteCell = (id: string) => {
    if (notebook.cells.length <= 1) return;
    commit({ ...notebook, cells: notebook.cells.filter((c) => c.id !== id) });
  };

  const moveCell = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= notebook.cells.length) return;
    const copy = [...notebook.cells];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    commit({ ...notebook, cells: copy });
  };

  const runCell = async (cell: NotebookCell) => {
    if (cell.type !== "code") return;
    if (cell.language.toLowerCase() !== "javascript" && cell.language.toLowerCase() !== "js") {
      updateCell(cell.id, {
        outputs: [
          {
            type: "text",
            content:
              "Python cells are stored cleanly for Jupyter/Colab export (.ipynb). Switch this cell to JavaScript to execute directly in the browser sandbox.",
          },
        ],
      });
      return;
    }
    setRunningCellId(cell.id);
    const outputs = await runJsInSandbox(cell.source);
    updateCell(cell.id, { outputs });
    setRunningCellId(null);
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
        throw new Error(res.data?.error || res.error || "Could not import notebook.");
      }
      commit(res.data.artifact.payload);
      onNotice?.(`Imported ${file.name} into Notebook.`);
    } catch (err: any) {
      setErrorMsg(err?.message || "Import failed.");
    } finally {
      setIsBusy(false);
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
        body: JSON.stringify({ kind: "notebook", instruction: q, currentPayload: notebook }),
      });
      if (!res.ok || !res.data?.ok || !Array.isArray(res.data?.payload?.cells)) {
        throw new Error(res.data?.error || res.error || "AI could not update notebook.");
      }
      commit(res.data.payload);
      setAiPrompt("");
      onNotice?.("Notebook updated by AI.");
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
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => addCell("code", "javascript")}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" /> JS Cell
          </button>
          <button
            type="button"
            onClick={() => addCell("code", "python")}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" /> Python Cell
          </button>
          <button
            type="button"
            onClick={() => addCell("markdown")}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" /> Markdown
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <input ref={fileRef} type="file" accept=".ipynb" className="hidden" onChange={handleUpload} />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={isBusy}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" /> Import
          </button>
          <button
            type="button"
            onClick={() => exportNotebookToIpynb(notebook, title)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-[#C96A3D] hover:bg-[#b55c31] text-white cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" /> .ipynb
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="px-3 py-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border-b border-red-200 dark:border-red-900/50">
          {errorMsg}
        </div>
      )}

      {/* Cells List */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {notebook.cells.map((cell, idx) => (
          <div
            key={cell.id}
            className="border border-[#E2DFD7] dark:border-[#3A3835] rounded-xl bg-white dark:bg-[#262624] overflow-hidden"
          >
            <div className="flex items-center justify-between px-3 py-1.5 border-b border-[#E2DFD7] dark:border-[#3A3835] bg-[#F4F2EC]/60 dark:bg-[#1A1918]/50 text-[11px] text-slate-500">
              <div className="flex items-center gap-2 font-mono tabular-nums">
                <span>[{idx + 1}]</span>
                <span>{cell.type === "markdown" ? "markdown" : cell.language}</span>
              </div>
              <div className="flex items-center gap-1">
                {cell.type === "code" && (
                  <button
                    type="button"
                    onClick={() => runCell(cell)}
                    disabled={runningCellId === cell.id}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium text-[#C96A3D] hover:bg-[#C96A3D]/10 cursor-pointer"
                  >
                    {runningCellId === cell.id ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Play className="w-3 h-3" />
                    )}
                    Run
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => moveCell(idx, -1)}
                  disabled={idx === 0}
                  className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-30 cursor-pointer"
                >
                  <ChevronUp className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => moveCell(idx, 1)}
                  disabled={idx === notebook.cells.length - 1}
                  className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-30 cursor-pointer"
                >
                  <ChevronDown className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => deleteCell(cell.id)}
                  disabled={notebook.cells.length <= 1}
                  className="p-1 rounded text-slate-400 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>

            {cell.type === "markdown" ? (
              <div className="p-3 space-y-2">
                <textarea
                  value={cell.source}
                  onChange={(e) => updateCell(cell.id, { source: e.target.value })}
                  rows={Math.max(2, cell.source.split("\n").length)}
                  className="w-full bg-transparent text-xs font-mono text-slate-600 dark:text-[#A8A49B] focus:outline-none resize-y"
                />
                {cell.source.trim() && (
                  <div className="pt-2 border-t border-[#E2DFD7]/60 dark:border-[#3A3835]/60 prose prose-sm dark:prose-invert max-w-none imbris-serif-reading text-sm">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{cell.source}</ReactMarkdown>
                  </div>
                )}
              </div>
            ) : (
              <div>
                <textarea
                  value={cell.source}
                  onChange={(e) => updateCell(cell.id, { source: e.target.value })}
                  rows={Math.max(3, cell.source.split("\n").length + 1)}
                  spellCheck={false}
                  placeholder={`Write ${cell.language} code…`}
                  className="w-full p-3 bg-[#FAF9F5]/60 dark:bg-[#1A1918] font-mono text-xs leading-relaxed focus:outline-none resize-y"
                />
                {cell.outputs && cell.outputs.length > 0 && (
                  <div className="border-t border-[#E2DFD7] dark:border-[#3A3835] px-3 py-2 bg-[#F4F2EC]/50 dark:bg-[#22211F] space-y-1">
                    {cell.outputs.map((out, oIdx) => (
                      <pre
                        key={oIdx}
                        className={`text-xs font-mono whitespace-pre-wrap break-words ${
                          out.type === "error"
                            ? "text-red-600 dark:text-red-400"
                            : "text-slate-700 dark:text-[#D9D5CC]"
                        }`}
                      >
                        {out.content}
                      </pre>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* AI Notebook Bar */}
      <form
        onSubmit={handleAiDraft}
        className="flex items-center gap-2 px-3 py-2 border-t border-[#E2DFD7] dark:border-[#3A3835] bg-[#F4F2EC] dark:bg-[#262624]"
      >
        <input
          type="text"
          value={aiPrompt}
          onChange={(e) => setAiPrompt(e.target.value)}
          placeholder="Ask AI to add analysis cells, explain results, or draft a Python notebook…"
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
