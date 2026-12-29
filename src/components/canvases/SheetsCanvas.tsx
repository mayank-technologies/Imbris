/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useRef, useState } from "react";
import {
  ArrowUpDown,
  BarChart3,
  Download,
  Grid3x3,
  Loader2,
  Plus,
  Send,
  Trash2,
  Upload,
} from "lucide-react";
import type { SheetWorkbookData } from "../../types";
import { colIndexToLetter, evaluateSheetCell } from "../../utils/sheetFormula";
import {
  exportActiveSheetToCsv,
  exportWorkbookToXlsx,
  readFileAsBase64,
} from "../../utils/officeExporters";
import { safeFetchJson } from "../../utils/safeFetch";
import {
  SheetAnalyzePanel,
  type SheetChartConfig,
} from "./SheetAnalyzePanel";

interface SheetsCanvasProps {
  title: string;
  rawJson: string;
  onChangeJson: (nextJson: string) => void;
  onNotice?: (msg: string) => void;
}

function parseWorkbook(raw: string, title: string): SheetWorkbookData {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.sheets) && parsed.sheets.length > 0) {
      return {
        title: parsed.title || title,
        activeSheetIndex: Math.min(
          Math.max(0, Number(parsed.activeSheetIndex || 0)),
          parsed.sheets.length - 1
        ),
        sheets: parsed.sheets.map((s: any, idx: number) => ({
          name: String(s?.name || `Sheet ${idx + 1}`),
          rows:
            Array.isArray(s?.rows) && s.rows.length > 0
              ? s.rows.map((r: any) =>
                  Array.isArray(r) ? r.map((c: any) => String(c ?? "")) : [String(r ?? "")]
                )
              : [
                  ["Item", "Qty", "Price", "Total"],
                  ["Sample Item", "2", "450", "=B2*C2"],
                  ["Total", "", "", "=SUM(D2:D2)"],
                ],
        })),
      };
    }
  } catch {
    // fallback default
  }
  return {
    title,
    activeSheetIndex: 0,
    sheets: [
      {
        name: "Budget",
        rows: [
          ["Category", "Qty", "Unit Cost", "Total"],
          ["Product Design", "1", "25000", "=B2*C2"],
          ["Cloud Hosting", "3", "4500", "=B3*C3"],
          ["Marketing", "1", "15000", "=B4*C4"],
          ["Grand Total", "", "", "=SUM(D2:D4)"],
        ],
      },
    ],
  };
}

export function SheetsCanvas({ title, rawJson, onChangeJson, onNotice }: SheetsCanvasProps) {
  const workbook = useMemo(() => parseWorkbook(rawJson, title), [rawJson, title]);
  const activeSheet = workbook.sheets[workbook.activeSheetIndex] || workbook.sheets[0];

  const [selectedCell, setSelectedCell] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
  const [viewMode, setViewMode] = useState<"grid" | "analyze">("grid");
  const [chartConfigs, setChartConfigs] = useState<Record<number, SheetChartConfig>>({});
  const [cleanUndoStacks, setCleanUndoStacks] = useState<Record<number, string[][][]>>({});
  const [aiInstruction, setAiInstruction] = useState("");
  const [isAiBusy, setIsAiBusy] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sortAsc, setSortAsc] = useState(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const commit = (next: SheetWorkbookData) => {
    onChangeJson(JSON.stringify(next, null, 2));
  };

  const activeChartConfig: SheetChartConfig = chartConfigs[workbook.activeSheetIndex] || {
    chartKind: "bar",
    xColIndex: 0,
    yColIndices: [],
    aggregation: "sum",
    sortOrder: "natural",
    topN: 0,
    hasHeaderRow: true,
  };

  const activeUndoStack = cleanUndoStacks[workbook.activeSheetIndex] || [];

  const handleApplyCleanRows = (nextRows: string[][], summary: string) => {
    const sheetIdx = workbook.activeSheetIndex;
    const prevSnapshot = activeSheet.rows.map((r) => [...r]);
    setCleanUndoStacks((prev) => ({
      ...prev,
      [sheetIdx]: [...(prev[sheetIdx] || []).slice(-9), prevSnapshot],
    }));
    const nextSheets = workbook.sheets.map((s, idx) =>
      idx === sheetIdx ? { ...s, rows: nextRows } : s
    );
    commit({ ...workbook, sheets: nextSheets });
    onNotice?.(summary);
  };

  const handleUndoClean = () => {
    const sheetIdx = workbook.activeSheetIndex;
    const stack = cleanUndoStacks[sheetIdx] || [];
    if (stack.length === 0) return;
    const priorRows = stack[stack.length - 1];
    setCleanUndoStacks((prev) => ({
      ...prev,
      [sheetIdx]: stack.slice(0, -1),
    }));
    const nextSheets = workbook.sheets.map((s, idx) =>
      idx === sheetIdx ? { ...s, rows: priorRows } : s
    );
    commit({ ...workbook, sheets: nextSheets });
    onNotice?.("Undid last spreadsheet cleaning action.");
  };

  const handleSaveSummarySheet = (tabName: string, summaryRows: string[][]) => {
    const existingNames = new Set(workbook.sheets.map((s) => s.name));
    let finalName = tabName || "Summary";
    let suffix = 2;
    while (existingNames.has(finalName)) {
      finalName = `${tabName} ${suffix}`.slice(0, 31);
      suffix += 1;
    }
    const nextIndex = workbook.sheets.length;
    commit({
      ...workbook,
      activeSheetIndex: nextIndex,
      sheets: [...workbook.sheets, { name: finalName, rows: summaryRows }],
    });
    setViewMode("grid");
    setSelectedCell({ r: 0, c: 0 });
    onNotice?.(`Saved "${finalName}" tab.`);
  };

  const maxCols = useMemo(() => {
    return Math.max(4, ...activeSheet.rows.map((r) => r.length));
  }, [activeSheet.rows]);

  const updateCell = (r: number, c: number, value: string) => {
    const nextSheets = workbook.sheets.map((s, sIdx) => {
      if (sIdx !== workbook.activeSheetIndex) return s;
      const nextRows = s.rows.map((row) => [...row]);
      while (nextRows.length <= r) nextRows.push(new Array(maxCols).fill(""));
      while (nextRows[r].length <= c) nextRows[r].push("");
      nextRows[r][c] = value;
      return { ...s, rows: nextRows };
    });
    commit({ ...workbook, sheets: nextSheets });
  };

  const addRow = () => {
    const nextSheets = workbook.sheets.map((s, sIdx) =>
      sIdx === workbook.activeSheetIndex
        ? { ...s, rows: [...s.rows, new Array(maxCols).fill("")] }
        : s
    );
    commit({ ...workbook, sheets: nextSheets });
  };

  const addColumn = () => {
    const nextSheets = workbook.sheets.map((s, sIdx) =>
      sIdx === workbook.activeSheetIndex
        ? { ...s, rows: s.rows.map((row, idx) => [...row, idx === 0 ? `Col ${maxCols + 1}` : ""]) }
        : s
    );
    commit({ ...workbook, sheets: nextSheets });
  };

  const deleteSelectedRow = () => {
    if (activeSheet.rows.length <= 1) return;
    const nextSheets = workbook.sheets.map((s, sIdx) =>
      sIdx === workbook.activeSheetIndex
        ? { ...s, rows: s.rows.filter((_, idx) => idx !== selectedCell.r) }
        : s
    );
    setSelectedCell({ r: Math.max(0, selectedCell.r - 1), c: selectedCell.c });
    commit({ ...workbook, sheets: nextSheets });
  };

  const sortBySelectedColumn = () => {
    const [header, ...body] = activeSheet.rows;
    if (!header || body.length < 2) return;
    const col = selectedCell.c;
    const sorted = [...body].sort((a, b) => {
      const av = evaluateSheetCell(a[col] || "", activeSheet.rows);
      const bv = evaluateSheetCell(b[col] || "", activeSheet.rows);
      const an = Number(String(av).replace(/[$,₹,\s]/g, ""));
      const bn = Number(String(bv).replace(/[$,₹,\s]/g, ""));
      if (!Number.isNaN(an) && !Number.isNaN(bn) && av !== "" && bv !== "") {
        return sortAsc ? an - bn : bn - an;
      }
      return sortAsc ? av.localeCompare(bv) : bv.localeCompare(av);
    });
    const nextSheets = workbook.sheets.map((s, sIdx) =>
      sIdx === workbook.activeSheetIndex ? { ...s, rows: [header, ...sorted] } : s
    );
    setSortAsc(!sortAsc);
    commit({ ...workbook, sheets: nextSheets });
  };

  const addSheetTab = () => {
    const nextIndex = workbook.sheets.length;
    commit({
      ...workbook,
      activeSheetIndex: nextIndex,
      sheets: [
        ...workbook.sheets,
        { name: `Sheet ${nextIndex + 1}`, rows: [["Item", "Value"], ["", ""]] },
      ],
    });
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    setIsUploading(true);
    setErrorMsg(null);
    try {
      const dataBase64 = await readFileAsBase64(file);
      const res = await safeFetchJson<any>("/api/workspaces/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, dataBase64, indexRag: true }),
      });
      if (!res.ok || !res.data?.ok || !res.data?.artifact?.payload) {
        throw new Error(res.data?.error || res.error || "Failed to import spreadsheet.");
      }
      commit({
        title: res.data.artifact.title || file.name,
        ...res.data.artifact.payload,
      });
      onNotice?.(`Imported ${file.name} and indexed for search.`);
    } catch (err: any) {
      setErrorMsg(err?.message || "Import failed.");
    } finally {
      setIsUploading(false);
    }
  };

  const handleAiTransform = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = aiInstruction.trim();
    if (!q || isAiBusy) return;
    setIsAiBusy(true);
    setErrorMsg(null);
    try {
      const res = await safeFetchJson<any>("/api/workspaces/ai-draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "sheet", instruction: q, currentPayload: workbook }),
      });
      if (!res.ok || !res.data?.ok || !res.data?.payload?.sheets) {
        throw new Error(res.data?.error || res.error || "AI could not update the sheet.");
      }
      commit(res.data.payload);
      setAiInstruction("");
      onNotice?.("Sheet updated by AI.");
    } catch (err: any) {
      setErrorMsg(err?.message || "AI draft failed.");
    } finally {
      setIsAiBusy(false);
    }
  };

  const activeFormulaVal = activeSheet.rows[selectedCell.r]?.[selectedCell.c] ?? "";
  const activeCoord = `${colIndexToLetter(selectedCell.c)}${selectedCell.r + 1}`;

  return (
    <div className="flex flex-col h-full bg-[#FAF9F5] dark:bg-[#1A1918] text-slate-900 dark:text-slate-100">
      {/* Compact Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#E2DFD7] dark:border-[#3A3835] bg-[#F4F2EC] dark:bg-[#262624]">
        <div className="flex items-center gap-1.5 flex-wrap">
          {/* Grid | Analyze mode switch */}
          <div
            className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#E7E4DC] dark:bg-[#1A1918] border border-[#E2DFD7] dark:border-[#3A3835] mr-1"
            role="tablist"
            aria-label="Sheet view mode"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "grid"}
              onClick={() => setViewMode("grid")}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === "grid"
                  ? "bg-white dark:bg-[#2C2B28] text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-600 dark:text-[#A8A49B] hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              <Grid3x3 className="w-3.5 h-3.5" /> Grid
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "analyze"}
              onClick={() => setViewMode("analyze")}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === "analyze"
                  ? "bg-white dark:bg-[#2C2B28] text-[#C96A3D] shadow-xs"
                  : "text-slate-600 dark:text-[#A8A49B] hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" /> Analyze
            </button>
          </div>

          {viewMode === "grid" && (
            <>
              <button
                type="button"
                onClick={addRow}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" /> Row
              </button>
              <button
                type="button"
                onClick={addColumn}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" /> Col
              </button>
              <button
                type="button"
                onClick={sortBySelectedColumn}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
                title="Sort rows by selected column"
              >
                <ArrowUpDown className="w-3.5 h-3.5" /> Sort
              </button>
              <button
                type="button"
                onClick={deleteSelectedRow}
                className="inline-flex items-center gap-1 px-2 py-1.5 text-xs text-slate-500 hover:text-red-600 rounded-md border border-transparent hover:border-[#E2DFD7] dark:hover:border-[#3A3835] cursor-pointer whitespace-nowrap shrink-0"
                title="Delete selected row"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv,.tsv"
            className="hidden"
            onChange={handleUpload}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploading}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {isUploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            Import
          </button>
          <button
            type="button"
            onClick={() => exportActiveSheetToCsv(workbook, title)}
            className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
          >
            CSV
          </button>
          <button
            type="button"
            onClick={() => exportWorkbookToXlsx(workbook, title)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-[#C96A3D] hover:bg-[#b55c31] text-white cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" /> .xlsx
          </button>
        </div>
      </div>

      {/* Formula Bar (Grid mode only) */}
      {viewMode === "grid" && (
        <div className="flex items-center gap-2 px-3 py-1.5 border-b border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918]">
          <span className="w-12 text-center font-mono text-xs font-semibold text-[#C96A3D] tabular-nums shrink-0">
            {activeCoord}
          </span>
          <span className="text-xs font-mono text-slate-400 select-none">fx</span>
          <input
            type="text"
            value={activeFormulaVal}
            onChange={(e) => updateCell(selectedCell.r, selectedCell.c, e.target.value)}
            placeholder="Value or formula (e.g. =SUM(B2:B5))"
            className="flex-1 min-w-0 bg-transparent text-xs font-mono text-slate-800 dark:text-slate-100 focus:outline-none"
          />
          <span className="hidden sm:inline text-[11px] text-slate-400 tabular-nums whitespace-nowrap shrink-0">
            {activeSheet.rows.length} rows · {maxCols} cols
          </span>
        </div>
      )}

      {errorMsg && (
        <div className="px-3 py-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border-b border-red-200 dark:border-red-900/50">
          {errorMsg}
        </div>
      )}

      {/* Main Content: Spreadsheet Grid or Data Analysis Studio */}
      {viewMode === "analyze" ? (
        <SheetAnalyzePanel
          sheetName={activeSheet.name}
          rows={activeSheet.rows}
          config={activeChartConfig}
          onChangeConfig={(next) =>
            setChartConfigs((prev) => ({
              ...prev,
              [workbook.activeSheetIndex]: next,
            }))
          }
          onApplyCleanRows={handleApplyCleanRows}
          canUndoClean={activeUndoStack.length > 0}
          onUndoClean={handleUndoClean}
          onSaveSummarySheet={handleSaveSummarySheet}
          onTriggerUpload={() => fileInputRef.current?.click()}
          onNotice={onNotice}
        />
      ) : (
        <div className="flex-1 overflow-auto">
          <table className="w-full border-collapse table-fixed font-sans text-xs">
            <thead className="sticky top-0 z-10 bg-[#F4F2EC] dark:bg-[#2C2B28]">
              <tr>
                <th className="w-10 border-b border-r border-[#E2DFD7] dark:border-[#3A3835] text-[10px] font-medium text-slate-400" />
                {Array.from({ length: maxCols }).map((_, cIdx) => (
                  <th
                    key={cIdx}
                    className="w-32 h-8 border-b border-r border-[#E2DFD7] dark:border-[#3A3835] text-[11px] font-medium text-slate-500 dark:text-[#A8A49B] text-center font-mono"
                  >
                    {colIndexToLetter(cIdx)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {activeSheet.rows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-[#F4F2EC]/50 dark:hover:bg-[#262624]/60">
                  <td className="w-10 h-9 border-b border-r border-[#E2DFD7] dark:border-[#3A3835] bg-[#F4F2EC]/70 dark:bg-[#262624] text-center text-[11px] font-mono tabular-nums text-slate-400 select-none">
                    {rIdx + 1}
                  </td>
                  {Array.from({ length: maxCols }).map((_, cIdx) => {
                    const raw = row[cIdx] ?? "";
                    const isSelected = selectedCell.r === rIdx && selectedCell.c === cIdx;
                    const evaluated =
                      !isSelected && raw.startsWith("=")
                        ? evaluateSheetCell(raw, activeSheet.rows, new Set(), `${rIdx}:${cIdx}`)
                        : raw;
                    const isNumeric =
                      evaluated !== "" &&
                      !Number.isNaN(Number(String(evaluated).replace(/[$,₹,\s]/g, ""))) &&
                      rIdx > 0;
                    return (
                      <td
                        key={cIdx}
                        onClick={() => setSelectedCell({ r: rIdx, c: cIdx })}
                        className={`h-9 p-0 border-b border-r border-[#E2DFD7] dark:border-[#3A3835] ${
                          isSelected
                            ? "ring-2 ring-inset ring-[#C96A3D] bg-white dark:bg-[#262624]"
                            : "bg-white dark:bg-[#1A1918]"
                        }`}
                      >
                        <input
                          type="text"
                          value={isSelected ? raw : evaluated}
                          onFocus={() => setSelectedCell({ r: rIdx, c: cIdx })}
                          onChange={(e) => updateCell(rIdx, cIdx, e.target.value)}
                          className={`w-full h-full px-2.5 bg-transparent focus:outline-none text-xs ${
                            rIdx === 0 ? "font-semibold text-slate-900 dark:text-white" : ""
                          } ${isNumeric ? "text-right font-mono tabular-nums" : "text-left"}`}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Sheet Tabs + AI Transform Bar */}
      <div className="border-t border-[#E2DFD7] dark:border-[#3A3835] bg-[#F4F2EC] dark:bg-[#262624]">
        <div className="flex items-center gap-1 px-2 py-1.5 border-b border-[#E2DFD7] dark:border-[#3A3835] overflow-x-auto">
          {workbook.sheets.map((s, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => {
                commit({ ...workbook, activeSheetIndex: idx });
                setSelectedCell({ r: 0, c: 0 });
              }}
              className={`px-2.5 py-1 text-xs rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                idx === workbook.activeSheetIndex
                  ? "bg-white dark:bg-[#1A1918] text-slate-900 dark:text-white font-semibold border border-[#E2DFD7] dark:border-[#3A3835]"
                  : "text-slate-600 dark:text-[#A8A49B] hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {s.name}
            </button>
          ))}
          <button
            type="button"
            onClick={addSheetTab}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" /> Sheet
          </button>
        </div>

        <form onSubmit={handleAiTransform} className="flex items-center gap-2 px-3 py-2">
          <input
            type="text"
            value={aiInstruction}
            onChange={(e) => setAiInstruction(e.target.value)}
            placeholder="Ask AI to add columns, formulas, sample rows, or build a budget…"
            className="flex-1 min-w-0 px-3 py-1.5 rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] text-xs focus:outline-none focus:border-[#C96A3D]"
          />
          <button
            type="submit"
            disabled={!aiInstruction.trim() || isAiBusy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c31] disabled:opacity-40 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            {isAiBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            Apply
          </button>
        </form>
      </div>
    </div>
  );
}
