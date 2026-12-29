/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from "react";
import {
  BarChart3,
  Copy,
  FilePlus2,
  Loader2,
  Sparkles,
  Undo2,
  Upload,
} from "lucide-react";
import {
  analyzeSheetRows,
  applyCleaningAction,
  buildChartDataset,
  formatCompactNumber,
  type AggregationMode,
  type ChartKind,
  type ChartSortOrder,
  type ChartTopN,
  type CleanAction,
} from "../../utils/sheetAnalytics";
import { safeFetchJson } from "../../utils/safeFetch";
import { SheetChartView } from "./SheetChartView";

export interface SheetChartConfig {
  chartKind: ChartKind;
  xColIndex: number;
  yColIndices: number[];
  aggregation: AggregationMode;
  sortOrder: ChartSortOrder;
  topN: ChartTopN;
  hasHeaderRow: boolean;
}

interface SheetInsightResult {
  headline: string;
  insights: string[];
  anomalies: string[];
  nextSteps: string[];
}

interface SheetAnalyzePanelProps {
  sheetName: string;
  rows: string[][];
  config: SheetChartConfig;
  onChangeConfig: (next: SheetChartConfig) => void;
  onApplyCleanRows: (nextRows: string[][], summary: string) => void;
  canUndoClean: boolean;
  onUndoClean: () => void;
  onSaveSummarySheet: (name: string, summaryRows: string[][]) => void;
  onTriggerUpload: () => void;
  onNotice?: (msg: string) => void;
}

const CHART_TYPES: Array<{ id: ChartKind; label: string }> = [
  { id: "bar", label: "Bar" },
  { id: "line", label: "Line" },
  { id: "area", label: "Area" },
  { id: "scatter", label: "Scatter" },
  { id: "donut", label: "Donut" },
];

const AGG_OPTIONS: Array<{ id: AggregationMode; label: string }> = [
  { id: "sum", label: "Sum" },
  { id: "avg", label: "Average" },
  { id: "count", label: "Count" },
  { id: "min", label: "Min" },
  { id: "max", label: "Max" },
];

export function SheetAnalyzePanel({
  sheetName,
  rows,
  config,
  onChangeConfig,
  onApplyCleanRows,
  canUndoClean,
  onUndoClean,
  onSaveSummarySheet,
  onTriggerUpload,
  onNotice,
}: SheetAnalyzePanelProps) {
  const dataset = useMemo(
    () => analyzeSheetRows(rows, config.hasHeaderRow),
    [rows, config.hasHeaderRow]
  );

  // Keep selected columns safely within bounds
  const safeX = Math.min(Math.max(0, config.xColIndex), Math.max(0, dataset.headers.length - 1));
  const safeYCols = useMemo(() => {
    const valid = config.yColIndices.filter((i) => i >= 0 && i < dataset.headers.length);
    if (valid.length > 0) return valid;
    if (dataset.numericColumnIndices.length > 0) return [dataset.numericColumnIndices[0]];
    return [];
  }, [config.yColIndices, dataset.headers.length, dataset.numericColumnIndices]);

  const effectiveAgg: AggregationMode =
    safeYCols.length === 0 || (config.chartKind !== "scatter" && dataset.numericColumnIndices.length === 0)
      ? "count"
      : config.aggregation;

  const chartData = useMemo(
    () =>
      buildChartDataset({
        dataset,
        chartKind: config.chartKind,
        xColIndex: safeX,
        yColIndices: safeYCols,
        aggregation: effectiveAgg,
        sortOrder: config.sortOrder,
        topN: config.topN,
      }),
    [dataset, config.chartKind, safeX, safeYCols, effectiveAgg, config.sortOrder, config.topN]
  );

  const [insightQuestion, setInsightQuestion] = useState("");
  const [isExplaining, setIsExplaining] = useState(false);
  const [insightResult, setInsightResult] = useState<SheetInsightResult | null>(null);
  const [insightError, setInsightError] = useState<string | null>(null);

  const primaryYProfile = safeYCols.length > 0 ? dataset.profiles[safeYCols[0]] : undefined;

  const handleClean = (action: CleanAction) => {
    const res = applyCleaningAction(rows, action, config.hasHeaderRow);
    if (res.changedCount > 0) {
      onApplyCleanRows(res.rows, res.summary);
    } else {
      onNotice?.(res.summary);
    }
  };

  const toggleYCol = (colIdx: number) => {
    const exists = safeYCols.includes(colIdx);
    if (exists) {
      if (safeYCols.length === 1) return;
      onChangeConfig({ ...config, yColIndices: safeYCols.filter((i) => i !== colIdx) });
    } else {
      const next = config.chartKind === "donut" || config.chartKind === "scatter"
        ? [colIdx]
        : [...safeYCols.slice(-2), colIdx];
      onChangeConfig({ ...config, yColIndices: next });
    }
  };

  const handleSaveSummaryTab = () => {
    const headers = [dataset.headers[safeX] || "Category", ...chartData.seriesNames, "Row count"];
    const body = chartData.points.map((pt) => [
      pt.label,
      ...pt.values.map((v) => String(Number(v.toFixed(2)))),
      String(pt.count),
    ]);
    const tabTitle = `${sheetName} Summary`.slice(0, 28);
    onSaveSummarySheet(tabTitle, [headers, ...body]);
  };

  const handleExplainData = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isExplaining || dataset.rowCount === 0) return;
    setIsExplaining(true);
    setInsightError(null);
    try {
      const compactProfiles = dataset.profiles.map((p) => ({
        name: p.name,
        type: p.type,
        missing: p.missingCount,
        unique: p.uniqueCount,
        ...(p.sum !== undefined
          ? {
              sum: Number(p.sum.toFixed(2)),
              mean: Number((p.mean ?? 0).toFixed(2)),
              median: Number((p.median ?? 0).toFixed(2)),
              min: Number((p.min ?? 0).toFixed(2)),
              max: Number((p.max ?? 0).toFixed(2)),
              outliers: p.outlierCount ?? 0,
            }
          : {}),
        ...(p.topValues ? { top: p.topValues.slice(0, 3) } : {}),
        ...(p.earliestDate ? { range: `${p.earliestDate} to ${p.latestDate}` } : {}),
      }));

      const res = await safeFetchJson<any>("/api/workspaces/sheet-insights", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sheetName,
          rowCount: dataset.rowCount,
          columnCount: dataset.columnCount,
          missingCells: dataset.missingCells,
          duplicateRows: dataset.duplicateRows,
          profiles: compactProfiles,
          chartSummary: {
            chartKind: config.chartKind,
            xColumn: dataset.headers[safeX],
            series: chartData.seriesNames,
            aggregation: effectiveAgg,
            topPoints: chartData.points.slice(0, 12).map((p) => ({
              label: p.label,
              values: p.values.map((v) => Number(v.toFixed(2))),
              count: p.count,
            })),
          },
          question: insightQuestion.trim(),
        }),
      });

      if (!res.ok || !res.data?.ok) {
        throw new Error(res.data?.error || res.error || "Could not analyze data right now.");
      }

      setInsightResult({
        headline: res.data.headline,
        insights: res.data.insights || [],
        anomalies: res.data.anomalies || [],
        nextSteps: res.data.nextSteps || [],
      });
    } catch (err: any) {
      setInsightError(err?.message || "Failed to generate insights.");
    } finally {
      setIsExplaining(false);
    }
  };

  const handleCopyInsights = async () => {
    if (!insightResult) return;
    const text = [
      insightResult.headline,
      "",
      ...insightResult.insights.map((s) => `- ${s}`),
      ...(insightResult.anomalies.length > 0
        ? ["", "Data notes:", ...insightResult.anomalies.map((s) => `- ${s}`)]
        : []),
      ...(insightResult.nextSteps.length > 0
        ? ["", "Next steps:", ...insightResult.nextSteps.map((s) => `- ${s}`)]
        : []),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      onNotice?.("Insights copied to clipboard.");
    } catch {
      onNotice?.("Could not access clipboard.");
    }
  };

  if (dataset.rowCount === 0 || dataset.columnCount === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <BarChart3 className="w-8 h-8 text-slate-400 dark:text-[#8E8A81] mb-3" />
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Add data to analyze this sheet
        </h3>
        <p className="text-xs text-slate-500 dark:text-[#A8A49B] mt-1 max-w-sm">
          Import a CSV or Excel file (or enter at least two rows in Grid view) to view column statistics, cleaning tools, and interactive charts.
        </p>
        <button
          type="button"
          onClick={onTriggerUpload}
          className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#C96A3D] hover:bg-[#b55c31] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
        >
          <Upload className="w-3.5 h-3.5" /> Upload CSV / Excel
        </button>
      </div>
    );
  }

  const chartTitle =
    config.chartKind === "scatter"
      ? `${dataset.headers[safeYCols[0]] || "Y"} vs ${dataset.headers[safeX] || "X"}`
      : effectiveAgg === "count"
      ? `Row count by ${dataset.headers[safeX] || "Category"}`
      : `${AGG_OPTIONS.find((a) => a.id === effectiveAgg)?.label || "Sum"} of ${chartData.seriesNames.join(", ")} by ${dataset.headers[safeX] || "Category"}`;

  const hasNumericMissing = dataset.profiles.some(
    (p) => (p.type === "number" || p.type === "currency") && p.missingCount > 0
  );

  return (
    <div className="flex-1 overflow-y-auto px-4 py-4 space-y-6">
      {/* Top KPI Summary Strip — Single flat row separated by hairline dividers */}
      <section aria-label="Sheet summary metrics">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Data summary
          </div>
          <label className="inline-flex items-center gap-1.5 text-[11.5px] text-slate-500 dark:text-[#A8A49B] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={config.hasHeaderRow}
              onChange={(e) => onChangeConfig({ ...config, hasHeaderRow: e.target.checked })}
              className="rounded border-slate-300 dark:border-[#4A4742] accent-[#C96A3D] cursor-pointer"
            />
            <span>First row is header</span>
          </label>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 border-y border-[#E2DFD7] dark:border-[#3A3835] divide-x divide-[#E2DFD7]/80 dark:divide-[#3A3835]/80">
          {[
            { label: "Rows", value: dataset.rowCount.toLocaleString() },
            { label: "Columns", value: dataset.columnCount.toLocaleString() },
            { label: "Numeric cols", value: dataset.numericColumnIndices.length.toLocaleString() },
            {
              label: "Missing cells",
              value: dataset.missingCells.toLocaleString(),
              warn: dataset.missingCells > 0,
            },
            {
              label: "Duplicate rows",
              value: dataset.duplicateRows.toLocaleString(),
              warn: dataset.duplicateRows > 0,
            },
          ].map((item) => (
            <div key={item.label} className="px-3 py-2.5 first:pl-1">
              <div className="text-[11px] text-slate-500 dark:text-[#A8A49B]">{item.label}</div>
              <div
                className={`mt-0.5 text-base font-semibold font-mono tabular-nums ${
                  item.warn
                    ? "text-[#C96A3D]"
                    : "text-slate-900 dark:text-slate-100"
                }`}
              >
                {item.value}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Interactive Chart Builder */}
      <section className="space-y-3" aria-label="Interactive chart builder">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#EFECE4] dark:bg-[#2C2B28]">
            {CHART_TYPES.map((t) => {
              const active = config.chartKind === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() =>
                    onChangeConfig({
                      ...config,
                      chartKind: t.id,
                      yColIndices:
                        (t.id === "donut" || t.id === "scatter") && safeYCols.length > 1
                          ? [safeYCols[0]]
                          : safeYCols,
                    })
                  }
                  className={`px-2.5 py-1 text-[11.5px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? "bg-white dark:bg-[#1A1918] text-slate-900 dark:text-slate-100 shadow-xs"
                      : "text-slate-600 dark:text-[#A8A49B] hover:text-slate-900 dark:hover:text-slate-100"
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleSaveSummaryTab}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
          >
            <FilePlus2 className="w-3.5 h-3.5" /> Save summary tab
          </button>
        </div>

        {/* Axis & Aggregation controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <label className="block space-y-1">
            <span className="text-[11px] text-slate-500 dark:text-[#A8A49B]">
              {config.chartKind === "scatter" ? "X axis (numeric)" : "Category / X axis"}
            </span>
            <select
              value={safeX}
              onChange={(e) => onChangeConfig({ ...config, xColIndex: Number(e.target.value) })}
              className="w-full h-8 px-2 rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] text-xs focus:outline-none focus:border-[#C96A3D]"
            >
              {dataset.profiles.map((p) => (
                <option key={p.index} value={p.index}>
                  {p.name} ({p.type})
                </option>
              ))}
            </select>
          </label>

          {config.chartKind !== "scatter" && (
            <label className="block space-y-1">
              <span className="text-[11px] text-slate-500 dark:text-[#A8A49B]">Aggregation</span>
              <select
                value={effectiveAgg}
                onChange={(e) =>
                  onChangeConfig({ ...config, aggregation: e.target.value as AggregationMode })
                }
                className="w-full h-8 px-2 rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] text-xs focus:outline-none focus:border-[#C96A3D]"
              >
                {AGG_OPTIONS.map((opt) => (
                  <option
                    key={opt.id}
                    value={opt.id}
                    disabled={opt.id !== "count" && dataset.numericColumnIndices.length === 0}
                  >
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          )}

          {config.chartKind !== "scatter" && (
            <label className="block space-y-1">
              <span className="text-[11px] text-slate-500 dark:text-[#A8A49B]">Sort</span>
              <select
                value={config.sortOrder}
                onChange={(e) =>
                  onChangeConfig({ ...config, sortOrder: e.target.value as ChartSortOrder })
                }
                className="w-full h-8 px-2 rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] text-xs focus:outline-none focus:border-[#C96A3D]"
              >
                <option value="natural">Sheet order</option>
                <option value="desc">High to low</option>
                <option value="asc">Low to high</option>
              </select>
            </label>
          )}

          <label className="block space-y-1">
            <span className="text-[11px] text-slate-500 dark:text-[#A8A49B]">Limit slices</span>
            <select
              value={config.topN}
              onChange={(e) =>
                onChangeConfig({ ...config, topN: Number(e.target.value) as ChartTopN })
              }
              className="w-full h-8 px-2 rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] text-xs focus:outline-none focus:border-[#C96A3D]"
            >
              <option value={0}>All (up to 40)</option>
              <option value={5}>Top 5</option>
              <option value={10}>Top 10</option>
              <option value={20}>Top 20</option>
            </select>
          </label>
        </div>

        {/* Numeric Series Selector */}
        {effectiveAgg !== "count" && dataset.numericColumnIndices.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
            <span className="text-slate-500 dark:text-[#A8A49B] mr-1">
              {config.chartKind === "scatter" ? "Y axis:" : "Values:"}
            </span>
            {dataset.numericColumnIndices.map((colIdx) => {
              const profile = dataset.profiles[colIdx];
              const selected = safeYCols.includes(colIdx);
              return (
                <button
                  key={colIdx}
                  type="button"
                  onClick={() => toggleYCol(colIdx)}
                  className={`px-2 py-0.5 rounded-md border text-[11.5px] transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    selected
                      ? "border-[#C96A3D] bg-[#C96A3D]/12 text-[#C96A3D] font-medium"
                      : "border-[#E2DFD7] dark:border-[#3A3835] text-slate-600 dark:text-[#A8A49B] hover:border-slate-400"
                  }`}
                >
                  {profile?.name}
                </button>
              );
            })}
          </div>
        )}

        {/* Single-Elevation Chart Container */}
        <div className="rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] p-3.5">
          <SheetChartView
            chartKind={config.chartKind}
            data={chartData}
            title={chartTitle}
            xLabel={dataset.headers[safeX] || "Category"}
            yCurrencySymbol={effectiveAgg === "count" ? undefined : primaryYProfile?.currencySymbol}
            onNotice={onNotice}
          />
        </div>
      </section>

      {/* One-Click Reversible Data Cleaning */}
      <section className="space-y-2.5" aria-label="Data cleaning tools">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Clean spreadsheet
          </h4>
          {canUndoClean && (
            <button
              type="button"
              onClick={onUndoClean}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] hover:border-[#C96A3D] text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Undo2 className="w-3 h-3" /> Undo last clean
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "trim_whitespace", label: "Trim whitespace", disabled: false },
              {
                id: "remove_duplicates",
                label: `Remove duplicates (${dataset.duplicateRows})`,
                disabled: dataset.duplicateRows === 0,
              },
              {
                id: "drop_empty_rows",
                label: `Drop empty rows (${dataset.emptyRows})`,
                disabled: dataset.emptyRows === 0,
              },
              {
                id: "fill_numeric_zero",
                label: "Fill blanks with 0",
                disabled: !hasNumericMissing,
              },
              {
                id: "fill_numeric_median",
                label: "Fill blanks with median",
                disabled: !hasNumericMissing,
              },
              {
                id: "normalize_numbers",
                label: "Normalize numbers",
                disabled: dataset.numericColumnIndices.length === 0,
              },
              { id: "title_case_text", label: "Title Case text", disabled: false },
            ] as Array<{ id: CleanAction; label: string; disabled: boolean }>
          ).map((btn) => (
            <button
              key={btn.id}
              type="button"
              disabled={btn.disabled}
              onClick={() => handleClean(btn.id)}
              className="px-2.5 py-1.5 text-[11.5px] font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] hover:border-[#C96A3D] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {btn.label}
            </button>
          ))}
        </div>
      </section>

      {/* Column Profiling Table — High-density flat table with tabular numerals */}
      <section className="space-y-2.5" aria-label="Column profiling table">
        <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          Column profile
        </h4>
        <div className="overflow-x-auto border border-[#E2DFD7] dark:border-[#3A3835] rounded-lg">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-[#F4F2EC] dark:bg-[#2C2B28] text-[11px] text-slate-500 dark:text-[#A8A49B]">
              <tr className="border-b border-[#E2DFD7] dark:border-[#3A3835]">
                <th className="py-2 px-3 text-left font-medium">Column</th>
                <th className="py-2 px-3 text-left font-medium">Type</th>
                <th className="py-2 px-3 text-right font-medium">Unique</th>
                <th className="py-2 px-3 text-right font-medium">Missing</th>
                <th className="py-2 px-3 text-left font-medium">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2DFD7]/70 dark:divide-[#3A3835]/70 bg-white dark:bg-[#262624]">
              {dataset.profiles.map((p) => {
                let summary = "—";
                if (p.type === "number" || p.type === "currency") {
                  const parts = [
                    `Sum ${formatCompactNumber(p.sum ?? 0, p.currencySymbol)}`,
                    `Avg ${formatCompactNumber(p.mean ?? 0, p.currencySymbol)}`,
                    `Med ${formatCompactNumber(p.median ?? 0, p.currencySymbol)}`,
                    `Range ${formatCompactNumber(p.min ?? 0, p.currencySymbol)}–${formatCompactNumber(p.max ?? 0, p.currencySymbol)}`,
                  ];
                  if ((p.outlierCount ?? 0) > 0) {
                    parts.push(`${p.outlierCount} outlier${p.outlierCount === 1 ? "" : "s"}`);
                  }
                  summary = parts.join(" · ");
                } else if (p.type === "date" && p.earliestDate) {
                  summary = `${p.earliestDate} – ${p.latestDate}`;
                } else if (p.topValues && p.topValues.length > 0) {
                  summary = p.topValues
                    .slice(0, 3)
                    .map((tv) => `${tv.value} (${tv.count})`)
                    .join(" · ");
                }

                return (
                  <tr
                    key={p.index}
                    className="hover:bg-[#FAF9F5] dark:hover:bg-[#2C2B28]/60 transition-colors"
                  >
                    <td className="py-2 px-3 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {p.name}
                    </td>
                    <td className="py-2 px-3 text-slate-500 dark:text-[#A8A49B] capitalize whitespace-nowrap">
                      {p.type}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                      {p.uniqueCount}
                    </td>
                    <td
                      className={`py-2 px-3 text-right font-mono tabular-nums ${
                        p.missingCount > 0
                          ? "text-[#C96A3D] font-medium"
                          : "text-slate-500 dark:text-[#A8A49B]"
                      }`}
                    >
                      {p.missingCount}
                    </td>
                    <td className="py-2 px-3 text-slate-600 dark:text-[#B8B4AA] font-mono tabular-nums text-[11px]">
                      {summary}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* AI Grounded Insight Summary */}
      <section className="space-y-2.5 pb-2" aria-label="AI data insights">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Explain data
          </h4>
          {insightResult && (
            <button
              type="button"
              onClick={handleCopyInsights}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Copy className="w-3 h-3" /> Copy
            </button>
          )}
        </div>

        <form onSubmit={handleExplainData} className="flex items-center gap-2">
          <input
            type="text"
            value={insightQuestion}
            onChange={(e) => setInsightQuestion(e.target.value)}
            placeholder="Optional focus (e.g. Which segment drives growth or looks unusual?)"
            className="flex-1 min-w-0 px-3 py-1.5 rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] text-xs focus:outline-none focus:border-[#C96A3D]"
          />
          <button
            type="submit"
            disabled={isExplaining}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#C96A3D] hover:bg-[#b55c31] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            {isExplaining ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            Explain data
          </button>
        </form>

        {insightError && (
          <div className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-md px-3 py-2">
            {insightError}
          </div>
        )}

        {insightResult && (
          <div className="rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] p-3.5 space-y-2.5 text-xs">
            <p className="font-semibold text-slate-900 dark:text-slate-100 leading-snug">
              {insightResult.headline}
            </p>
            {insightResult.insights.length > 0 && (
              <ul className="list-disc pl-4 space-y-1 text-slate-700 dark:text-slate-200 leading-relaxed">
                {insightResult.insights.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            )}
            {insightResult.anomalies.length > 0 && (
              <div className="pt-2 border-t border-[#E2DFD7]/70 dark:border-[#3A3835]/70 space-y-1">
                <div className="text-[11px] font-medium text-[#C96A3D]">Data quality & outliers</div>
                <ul className="list-disc pl-4 space-y-0.5 text-slate-600 dark:text-[#B8B4AA]">
                  {insightResult.anomalies.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </div>
            )}
            {insightResult.nextSteps.length > 0 && (
              <div className="pt-2 border-t border-[#E2DFD7]/70 dark:border-[#3A3835]/70 space-y-1">
                <div className="text-[11px] font-medium text-slate-500 dark:text-[#A8A49B]">
                  Suggested next checks
                </div>
                <ul className="list-disc pl-4 space-y-0.5 text-slate-600 dark:text-[#B8B4AA]">
                  {insightResult.nextSteps.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
