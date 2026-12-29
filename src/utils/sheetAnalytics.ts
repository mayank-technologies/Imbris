/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { evaluateSheetCell } from "./sheetFormula";

export type DetectedColumnType = "number" | "currency" | "date" | "boolean" | "text";
export type AggregationMode = "sum" | "avg" | "count" | "min" | "max";
export type ChartKind = "bar" | "line" | "area" | "scatter" | "donut";
export type ChartSortOrder = "natural" | "desc" | "asc";
export type ChartTopN = 0 | 5 | 10 | 20;

export interface ColumnProfile {
  index: number;
  name: string;
  type: DetectedColumnType;
  nonEmptyCount: number;
  missingCount: number;
  uniqueCount: number;
  // Numeric / currency stats
  sum?: number;
  mean?: number;
  median?: number;
  min?: number;
  max?: number;
  stdDev?: number;
  outlierCount?: number;
  currencySymbol?: string;
  // Text / categorical / boolean stats
  topValues?: Array<{ value: string; count: number }>;
  // Date stats
  earliestDate?: string;
  latestDate?: string;
}

export interface EvaluatedDataset {
  headers: string[];
  bodyRows: string[][];
  rowCount: number;
  columnCount: number;
  missingCells: number;
  duplicateRows: number;
  emptyRows: number;
  numericColumnIndices: number[];
  profiles: ColumnProfile[];
}

export interface ChartSeriesPoint {
  label: string;
  xValue?: number;
  values: number[];
  count: number;
}

export interface ChartDataset {
  labels: string[];
  seriesNames: string[];
  points: ChartSeriesPoint[];
  totalValue: number;
  isScatter: boolean;
}

export function parseNumericValue(raw: string): { value: number | null; currency?: string } {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return { value: null };
  // Detect percentage (e.g., "14%")
  const isPct = trimmed.endsWith("%");
  const currencyMatch = trimmed.match(/^(₹|\$|€|£)/);
  const currency = currencyMatch?.[1];
  const cleaned = trimmed.replace(/[₹$€£,%\s]/g, "");
  if (!cleaned || !/^-?\d*(\.\d+)?$/.test(cleaned) || cleaned === "-" || cleaned === ".") {
    return { value: null };
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return { value: null };
  return { value: isPct ? num : num, currency };
}

function isBooleanToken(raw: string): boolean {
  const lower = String(raw ?? "").trim().toLowerCase();
  return lower === "true" || lower === "false" || lower === "yes" || lower === "no";
}

function parseDateMs(raw: string): number | null {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed || trimmed.length < 6) return null;
  // Avoid treating plain numbers as dates
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return null;
  // Require date-like separators or month name
  if (!/[-/,\s]/.test(trimmed)) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

function computeMedian(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function computeQuantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (sorted[base + 1] !== undefined) {
    return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
  }
  return sorted[base];
}

export function formatCompactNumber(value: number, currencySymbol?: string): string {
  if (!Number.isFinite(value)) return "—";
  const prefix = currencySymbol || "";
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1_000_000_000) return `${sign}${prefix}${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}${prefix}${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${sign}${prefix}${(abs / 1_000).toFixed(1)}K`;
  if (Number.isInteger(value)) return `${sign}${prefix}${abs.toLocaleString()}`;
  return `${sign}${prefix}${abs.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

export function analyzeSheetRows(rows: string[][], hasHeaderRow: boolean = true): EvaluatedDataset {
  const safeRows = Array.isArray(rows) ? rows : [];
  const columnCount = Math.max(0, ...safeRows.map((r) => (Array.isArray(r) ? r.length : 0)));
  if (columnCount === 0 || safeRows.length === 0) {
    return {
      headers: [],
      bodyRows: [],
      rowCount: 0,
      columnCount: 0,
      missingCells: 0,
      duplicateRows: 0,
      emptyRows: 0,
      numericColumnIndices: [],
      profiles: [],
    };
  }

  // Evaluate formulas once for deterministic analytics
  const evaluated = safeRows.map((row, rIdx) =>
    Array.from({ length: columnCount }, (_, cIdx) => {
      const raw = row?.[cIdx] ?? "";
      if (typeof raw === "string" && raw.startsWith("=")) {
        return evaluateSheetCell(raw, safeRows, new Set(), `${rIdx}:${cIdx}`);
      }
      return String(raw ?? "");
    })
  );

  const headers = hasHeaderRow
    ? evaluated[0].map((cell, idx) => cell.trim() || `Column ${idx + 1}`)
    : Array.from({ length: columnCount }, (_, idx) => `Column ${idx + 1}`);
  const bodyRows = hasHeaderRow ? evaluated.slice(1) : evaluated;

  let missingCells = 0;
  let emptyRows = 0;
  const seenRowKeys = new Set<string>();
  let duplicateRows = 0;

  for (const row of bodyRows) {
    const isRowEmpty = row.every((c) => !String(c ?? "").trim());
    if (isRowEmpty) {
      emptyRows += 1;
    } else {
      const key = row.map((c) => String(c ?? "").trim().toLowerCase()).join("\u001f");
      if (seenRowKeys.has(key)) duplicateRows += 1;
      else seenRowKeys.add(key);
    }
    for (const c of row) {
      if (!String(c ?? "").trim()) missingCells += 1;
    }
  }

  const profiles: ColumnProfile[] = headers.map((name, cIdx) => {
    const values = bodyRows.map((r) => String(r[cIdx] ?? "").trim());
    const nonEmpty = values.filter((v) => v.length > 0);
    const missingCount = values.length - nonEmpty.length;
    const freq = new Map<string, number>();
    for (const v of nonEmpty) {
      freq.set(v, (freq.get(v) || 0) + 1);
    }

    let numericCount = 0;
    let currencyCount = 0;
    let currencySymbol: string | undefined;
    const numericVals: number[] = [];
    let dateCount = 0;
    const dateVals: Array<{ ms: number; label: string }> = [];
    let boolCount = 0;

    for (const v of nonEmpty) {
      const parsedNum = parseNumericValue(v);
      if (parsedNum.value !== null) {
        numericCount += 1;
        numericVals.push(parsedNum.value);
        if (parsedNum.currency) {
          currencyCount += 1;
          if (!currencySymbol) currencySymbol = parsedNum.currency;
        }
        continue;
      }
      if (isBooleanToken(v)) {
        boolCount += 1;
        continue;
      }
      const dMs = parseDateMs(v);
      if (dMs !== null) {
        dateCount += 1;
        dateVals.push({ ms: dMs, label: v });
      }
    }

    const total = nonEmpty.length || 1;
    let type: DetectedColumnType = "text";
    if (nonEmpty.length > 0 && numericCount / total >= 0.75) {
      type = currencyCount / Math.max(1, numericCount) >= 0.5 ? "currency" : "number";
    } else if (nonEmpty.length > 0 && dateCount / total >= 0.75) {
      type = "date";
    } else if (nonEmpty.length > 0 && boolCount / total >= 0.85) {
      type = "boolean";
    }

    const profile: ColumnProfile = {
      index: cIdx,
      name,
      type,
      nonEmptyCount: nonEmpty.length,
      missingCount,
      uniqueCount: freq.size,
      currencySymbol: type === "currency" ? currencySymbol : undefined,
    };

    if (type === "number" || type === "currency") {
      const sorted = [...numericVals].sort((a, b) => a - b);
      const sum = sorted.reduce((acc, n) => acc + n, 0);
      const mean = sorted.length > 0 ? sum / sorted.length : 0;
      const variance =
        sorted.length > 1
          ? sorted.reduce((acc, n) => acc + (n - mean) ** 2, 0) / sorted.length
          : 0;
      const stdDev = Math.sqrt(variance);
      let outlierCount = 0;
      if (sorted.length >= 4) {
        const q1 = computeQuantile(sorted, 0.25);
        const q3 = computeQuantile(sorted, 0.75);
        const iqr = q3 - q1;
        if (iqr > 0) {
          const low = q1 - 1.5 * iqr;
          const high = q3 + 1.5 * iqr;
          outlierCount = sorted.filter((n) => n < low || n > high).length;
        }
      }
      profile.sum = sum;
      profile.mean = mean;
      profile.median = computeMedian(sorted);
      profile.min = sorted[0];
      profile.max = sorted[sorted.length - 1];
      profile.stdDev = stdDev;
      profile.outlierCount = outlierCount;
    } else if (type === "date" && dateVals.length > 0) {
      dateVals.sort((a, b) => a.ms - b.ms);
      profile.earliestDate = dateVals[0].label;
      profile.latestDate = dateVals[dateVals.length - 1].label;
    } else {
      profile.topValues = Array.from(freq.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([value, count]) => ({ value, count }));
    }

    return profile;
  });

  const numericColumnIndices = profiles
    .filter((p) => p.type === "number" || p.type === "currency")
    .map((p) => p.index);

  return {
    headers,
    bodyRows,
    rowCount: bodyRows.length,
    columnCount,
    missingCells,
    duplicateRows,
    emptyRows,
    numericColumnIndices,
    profiles,
  };
}

export function buildChartDataset(params: {
  dataset: EvaluatedDataset;
  chartKind: ChartKind;
  xColIndex: number;
  yColIndices: number[];
  aggregation: AggregationMode;
  sortOrder: ChartSortOrder;
  topN: ChartTopN;
}): ChartDataset {
  const { dataset, chartKind, xColIndex, yColIndices, aggregation, sortOrder, topN } = params;
  if (dataset.bodyRows.length === 0 || dataset.headers.length === 0) {
    return { labels: [], seriesNames: [], points: [], totalValue: 0, isScatter: false };
  }

  const safeX = Math.min(Math.max(0, xColIndex), dataset.headers.length - 1);

  if (chartKind === "scatter") {
    const safeY =
      yColIndices.length > 0
        ? Math.min(Math.max(0, yColIndices[0]), dataset.headers.length - 1)
        : dataset.numericColumnIndices[0] ?? 0;
    const points: ChartSeriesPoint[] = [];
    for (let i = 0; i < dataset.bodyRows.length; i++) {
      const row = dataset.bodyRows[i];
      const xv = parseNumericValue(row[safeX] || "").value;
      const yv = parseNumericValue(row[safeY] || "").value;
      if (xv === null || yv === null) continue;
      points.push({
        label: row[0]?.trim() || `Row ${i + 1}`,
        xValue: xv,
        values: [yv],
        count: 1,
      });
    }
    const capped = topN > 0 ? points.slice(0, topN * 5) : points.slice(0, 250);
    return {
      labels: capped.map((p) => p.label),
      seriesNames: [dataset.headers[safeY] || "Y"],
      points: capped,
      totalValue: capped.reduce((acc, p) => acc + p.values[0], 0),
      isScatter: true,
    };
  }

  const effectiveYCols =
    aggregation === "count"
      ? [safeX]
      : yColIndices.length > 0
      ? yColIndices.slice(0, chartKind === "donut" ? 1 : 3)
      : dataset.numericColumnIndices.slice(0, 1);

  const seriesNames =
    aggregation === "count"
      ? ["Row count"]
      : effectiveYCols.map((idx) => dataset.headers[idx] || `Col ${idx + 1}`);

  type GroupBucket = {
    label: string;
    order: number;
    count: number;
    seriesVals: number[][];
  };
  const buckets = new Map<string, GroupBucket>();

  for (let i = 0; i < dataset.bodyRows.length; i++) {
    const row = dataset.bodyRows[i];
    const rawLabel = (row[safeX] || "").trim() || "(Blank)";
    let bucket = buckets.get(rawLabel);
    if (!bucket) {
      bucket = {
        label: rawLabel,
        order: i,
        count: 0,
        seriesVals: effectiveYCols.map(() => []),
      };
      buckets.set(rawLabel, bucket);
    }
    bucket.count += 1;
    effectiveYCols.forEach((colIdx, sIdx) => {
      const parsed = parseNumericValue(row[colIdx] || "");
      if (parsed.value !== null) {
        bucket!.seriesVals[sIdx].push(parsed.value);
      }
    });
  }

  const aggregateValues = (vals: number[], count: number): number => {
    if (aggregation === "count") return count;
    if (vals.length === 0) return 0;
    if (aggregation === "sum") return vals.reduce((a, b) => a + b, 0);
    if (aggregation === "avg") return vals.reduce((a, b) => a + b, 0) / vals.length;
    if (aggregation === "min") return Math.min(...vals);
    if (aggregation === "max") return Math.max(...vals);
    return 0;
  };

  let points: ChartSeriesPoint[] = Array.from(buckets.values()).map((b) => ({
    label: b.label,
    values: b.seriesVals.map((vals) => aggregateValues(vals, b.count)),
    count: b.count,
  }));

  if (sortOrder === "desc") {
    points.sort((a, b) => (b.values[0] ?? 0) - (a.values[0] ?? 0));
  } else if (sortOrder === "asc") {
    points.sort((a, b) => (a.values[0] ?? 0) - (b.values[0] ?? 0));
  }

  if (topN > 0 && points.length > topN) {
    if (chartKind === "donut") {
      const top = points.slice(0, topN);
      const rest = points.slice(topN);
      const restSum = rest.reduce((acc, p) => acc + (p.values[0] ?? 0), 0);
      const restCount = rest.reduce((acc, p) => acc + p.count, 0);
      points = [...top, { label: "Other", values: [restSum], count: restCount }];
    } else {
      points = points.slice(0, topN);
    }
  } else if (points.length > 40) {
    points = points.slice(0, 40);
  }

  const totalValue = points.reduce((acc, p) => acc + (p.values[0] ?? 0), 0);

  return {
    labels: points.map((p) => p.label),
    seriesNames,
    points,
    totalValue,
    isScatter: false,
  };
}

export type CleanAction =
  | "trim_whitespace"
  | "remove_duplicates"
  | "drop_empty_rows"
  | "fill_numeric_zero"
  | "fill_numeric_median"
  | "normalize_numbers"
  | "title_case_text";

export interface CleanResult {
  rows: string[][];
  summary: string;
  changedCount: number;
}

function toTitleCase(input: string): string {
  return input
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

export function applyCleaningAction(
  rows: string[][],
  action: CleanAction,
  hasHeaderRow: boolean = true
): CleanResult {
  if (!rows || rows.length === 0) {
    return { rows, summary: "No rows to clean.", changedCount: 0 };
  }
  const header = hasHeaderRow ? [...rows[0]] : null;
  const body = (hasHeaderRow ? rows.slice(1) : rows).map((r) => [...r]);
  const analysis = analyzeSheetRows(rows, hasHeaderRow);
  let changed = 0;

  let nextBody = body;

  switch (action) {
    case "trim_whitespace": {
      nextBody = body.map((row) =>
        row.map((cell) => {
          if (cell.startsWith("=")) return cell;
          const cleaned = cell.replace(/\s+/g, " ").trim();
          if (cleaned !== cell) changed += 1;
          return cleaned;
        })
      );
      if (header) {
        header.forEach((cell, idx) => {
          const cleaned = cell.replace(/\s+/g, " ").trim();
          if (cleaned !== cell) {
            header[idx] = cleaned;
            changed += 1;
          }
        });
      }
      return {
        rows: header ? [header, ...nextBody] : nextBody,
        summary: changed > 0 ? `Trimmed whitespace in ${changed} cell${changed === 1 ? "" : "s"}.` : "No extra whitespace found.",
        changedCount: changed,
      };
    }

    case "drop_empty_rows": {
      nextBody = body.filter((row) => {
        const empty = row.every((c) => !String(c ?? "").trim());
        if (empty) changed += 1;
        return !empty;
      });
      return {
        rows: header ? [header, ...nextBody] : nextBody,
        summary: changed > 0 ? `Removed ${changed} empty row${changed === 1 ? "" : "s"}.` : "No empty rows found.",
        changedCount: changed,
      };
    }

    case "remove_duplicates": {
      const seen = new Set<string>();
      nextBody = body.filter((row) => {
        const isEmpty = row.every((c) => !String(c ?? "").trim());
        if (isEmpty) return true;
        const key = row.map((c) => String(c ?? "").trim().toLowerCase()).join("\u001f");
        if (seen.has(key)) {
          changed += 1;
          return false;
        }
        seen.add(key);
        return true;
      });
      return {
        rows: header ? [header, ...nextBody] : nextBody,
        summary: changed > 0 ? `Removed ${changed} duplicate row${changed === 1 ? "" : "s"}.` : "No duplicate rows found.",
        changedCount: changed,
      };
    }

    case "fill_numeric_zero":
    case "fill_numeric_median": {
      const useMedian = action === "fill_numeric_median";
      const numCols = new Set(analysis.numericColumnIndices);
      nextBody = body.map((row) =>
        row.map((cell, cIdx) => {
          if (!numCols.has(cIdx)) return cell;
          if (String(cell ?? "").trim() !== "") return cell;
          const profile = analysis.profiles[cIdx];
          const replacement = useMedian
            ? String(Number((profile?.median ?? 0).toFixed(2)))
            : "0";
          changed += 1;
          return replacement;
        })
      );
      return {
        rows: header ? [header, ...nextBody] : nextBody,
        summary:
          changed > 0
            ? `Filled ${changed} blank numeric cell${changed === 1 ? "" : "s"} with ${useMedian ? "column median" : "0"}.`
            : "No blank numeric cells found.",
        changedCount: changed,
      };
    }

    case "normalize_numbers": {
      const numCols = new Set(analysis.numericColumnIndices);
      nextBody = body.map((row) =>
        row.map((cell, cIdx) => {
          if (!numCols.has(cIdx) || cell.startsWith("=")) return cell;
          const parsed = parseNumericValue(cell);
          if (parsed.value === null) return cell;
          const normalized = String(parsed.value);
          if (normalized !== cell) changed += 1;
          return normalized;
        })
      );
      return {
        rows: header ? [header, ...nextBody] : nextBody,
        summary:
          changed > 0
            ? `Normalized ${changed} numeric cell${changed === 1 ? "" : "s"} (removed symbols/commas).`
            : "Numeric cells are already normalized.",
        changedCount: changed,
      };
    }

    case "title_case_text": {
      const textCols = new Set(
        analysis.profiles.filter((p) => p.type === "text").map((p) => p.index)
      );
      nextBody = body.map((row) =>
        row.map((cell, cIdx) => {
          if (!textCols.has(cIdx) || cell.startsWith("=")) return cell;
          const trimmed = cell.trim();
          if (!trimmed || trimmed.includes("@") || trimmed.startsWith("http")) return cell;
          const converted = toTitleCase(trimmed);
          if (converted !== cell) changed += 1;
          return converted;
        })
      );
      return {
        rows: header ? [header, ...nextBody] : nextBody,
        summary:
          changed > 0
            ? `Converted ${changed} text cell${changed === 1 ? "" : "s"} to Title Case.`
            : "Text cells are already formatted.",
        changedCount: changed,
      };
    }
  }
}
