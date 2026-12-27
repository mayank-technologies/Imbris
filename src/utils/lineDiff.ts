/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type DiffLineKind = "context" | "add" | "remove";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  oldLineNo: number | null;
  newLineNo: number | null;
}

export interface LineDiffResult {
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  truncated: boolean;
}

const MAX_LCS_CELLS = 180_000;

/**
 * Pure client-side unified line diff using LCS with graceful fallback for very large files.
 */
export function computeLineDiff(previousCode: string, currentCode: string): LineDiffResult {
  const a = (previousCode ?? "").replace(/\r\n/g, "\n").split("\n");
  const b = (currentCode ?? "").replace(/\r\n/g, "\n").split("\n");

  // Trim identical prefix & suffix to keep DP matrix tiny and fast
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    start++;
  }

  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }

  const lines: DiffLine[] = [];
  let addedCount = 0;
  let removedCount = 0;

  // Push identical prefix
  for (let i = 0; i < start; i++) {
    lines.push({
      kind: "context",
      text: a[i],
      oldLineNo: i + 1,
      newLineNo: i + 1,
    });
  }

  const midA = a.slice(start, endA + 1);
  const midB = b.slice(start, endB + 1);
  let truncated = false;

  if (midA.length * midB.length > MAX_LCS_CELLS) {
    truncated = true;
    for (let i = 0; i < midA.length; i++) {
      lines.push({
        kind: "remove",
        text: midA[i],
        oldLineNo: start + i + 1,
        newLineNo: null,
      });
      removedCount++;
    }
    for (let j = 0; j < midB.length; j++) {
      lines.push({
        kind: "add",
        text: midB[j],
        oldLineNo: null,
        newLineNo: start + j + 1,
      });
      addedCount++;
    }
  } else {
    const n = midA.length;
    const m = midB.length;
    const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));

    for (let i = n - 1; i >= 0; i--) {
      const row = dp[i];
      const nextRow = dp[i + 1];
      for (let j = m - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          row[j] = nextRow[j + 1] + 1;
        } else {
          const down = nextRow[j];
          const right = row[j + 1];
          row[j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        lines.push({
          kind: "context",
          text: midA[i],
          oldLineNo: start + i + 1,
          newLineNo: start + j + 1,
        });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        lines.push({
          kind: "remove",
          text: midA[i],
          oldLineNo: start + i + 1,
          newLineNo: null,
        });
        removedCount++;
        i++;
      } else {
        lines.push({
          kind: "add",
          text: midB[j],
          oldLineNo: null,
          newLineNo: start + j + 1,
        });
        addedCount++;
        j++;
      }
    }

    while (i < n) {
      lines.push({
        kind: "remove",
        text: midA[i],
        oldLineNo: start + i + 1,
        newLineNo: null,
      });
      removedCount++;
      i++;
    }

    while (j < m) {
      lines.push({
        kind: "add",
        text: midB[j],
        oldLineNo: null,
        newLineNo: start + j + 1,
      });
      addedCount++;
      j++;
    }
  }

  // Push identical suffix
  const suffixLen = a.length - 1 - endA;
  for (let k = 0; k < suffixLen; k++) {
    const oldIdx = endA + 1 + k;
    const newIdx = endB + 1 + k;
    lines.push({
      kind: "context",
      text: a[oldIdx],
      oldLineNo: oldIdx + 1,
      newLineNo: newIdx + 1,
    });
  }

  return { lines, addedCount, removedCount, truncated };
}
