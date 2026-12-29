/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Pure, safe recursive-descent spreadsheet formula evaluator.
 * Supports: + - * / ^ parentheses, cell refs (A1, $B$2), ranges (A1:C5),
 * and functions: SUM, AVERAGE, AVG, MIN, MAX, COUNT, ROUND, ABS, IF.
 * Never uses eval() or new Function().
 */

export function colIndexToLetter(index: number): string {
  let n = index;
  let result = "";
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

export function letterToColIndex(letters: string): number {
  let col = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    col = col * 26 + (upper.charCodeAt(i) - 64);
  }
  return col - 1;
}

function parseCellRef(ref: string): { row: number; col: number } | null {
  const match = ref.trim().toUpperCase().match(/^\$?([A-Z]{1,3})\$?(\d{1,5})$/);
  if (!match) return null;
  const col = letterToColIndex(match[1]);
  const row = parseInt(match[2], 10) - 1;
  if (col < 0 || row < 0) return null;
  return { row, col };
}

function toNumber(val: string | number | boolean): number {
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (typeof val === "boolean") return val ? 1 : 0;
  const cleaned = String(val || "").replace(/[$,₹%\s,]/g, "");
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function formatNum(num: number): string {
  if (!Number.isFinite(num)) return "#ERR";
  const rounded = Math.round(num * 10000) / 10000;
  return String(rounded);
}

export function evaluateSheetCell(
  rawValue: string,
  rows: string[][],
  visited: Set<string> = new Set(),
  selfKey?: string
): string {
  const text = String(rawValue ?? "");
  if (!text.startsWith("=")) return text;
  if (selfKey && visited.has(selfKey)) return "#CYCLE";
  const nextVisited = new Set(visited);
  if (selfKey) nextVisited.add(selfKey);

  const expr = text.slice(1).trim();
  if (!expr) return "";

  const getCellNumeric = (r: number, c: number): number => {
    const key = `${r}:${c}`;
    const raw = rows[r]?.[c] ?? "";
    const resolved = evaluateSheetCell(raw, rows, nextVisited, key);
    return toNumber(resolved);
  };

  const expandRange = (rangeStr: string): number[] => {
    const parts = rangeStr.split(":");
    if (parts.length !== 2) return [];
    const a = parseCellRef(parts[0]);
    const b = parseCellRef(parts[1]);
    if (!a || !b) return [];
    const rMin = Math.min(a.row, b.row);
    const rMax = Math.min(Math.max(a.row, b.row), rows.length - 1);
    const cMin = Math.min(a.col, b.col);
    const cMax = Math.max(a.col, b.col);
    const vals: number[] = [];
    for (let r = rMin; r <= rMax; r++) {
      for (let c = cMin; c <= cMax; c++) {
        const raw = rows[r]?.[c] ?? "";
        if (String(raw).trim() !== "") {
          vals.push(getCellNumeric(r, c));
        }
      }
    }
    return vals;
  };

  // Tokenize formula safely
  type Token =
    | { type: "num"; value: number }
    | { type: "op"; value: string }
    | { type: "lparen" }
    | { type: "rparen" }
    | { type: "comma" }
    | { type: "ident"; value: string }
    | { type: "range"; value: string }
    | { type: "str"; value: string };

  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '"') {
      let s = "";
      i++;
      while (i < expr.length && expr[i] !== '"') {
        s += expr[i++];
      }
      i++;
      tokens.push({ type: "str", value: s });
      continue;
    }
    if (ch === "(") {
      tokens.push({ type: "lparen" });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen" });
      i++;
      continue;
    }
    if (ch === ",") {
      tokens.push({ type: "comma" });
      i++;
      continue;
    }
    if (/[<>!=]/.test(ch)) {
      const two = expr.slice(i, i + 2);
      if (two === ">=" || two === "<=" || two === "<>" || two === "!=") {
        tokens.push({ type: "op", value: two });
        i += 2;
      } else {
        tokens.push({ type: "op", value: ch });
        i++;
      }
      continue;
    }
    if (/[+\-*/^]/.test(ch)) {
      tokens.push({ type: "op", value: ch });
      i++;
      continue;
    }
    if (/\d|\./.test(ch)) {
      let numStr = "";
      while (i < expr.length && /[\d.]/.test(expr[i])) numStr += expr[i++];
      tokens.push({ type: "num", value: Number(numStr) });
      continue;
    }
    if (/[$A-Za-z_]/.test(ch)) {
      let id = "";
      while (i < expr.length && /[$A-Za-z0-9_:]/.test(expr[i])) id += expr[i++];
      if (id.includes(":")) {
        tokens.push({ type: "range", value: id });
      } else {
        tokens.push({ type: "ident", value: id });
      }
      continue;
    }
    return "#SYNTAX";
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseComparison = (): number | string => {
    let left = parseAddSub();
    while (peek()?.type === "op" && ["=", ">", "<", ">=", "<=", "<>", "!="].includes((peek() as any).value)) {
      const op = (consume() as any).value as string;
      const right = parseAddSub();
      const ln = typeof left === "number" ? left : toNumber(left);
      const rn = typeof right === "number" ? right : toNumber(right);
      if (op === "=") left = ln === rn ? 1 : 0;
      else if (op === "<>" || op === "!=") left = ln !== rn ? 1 : 0;
      else if (op === ">") left = ln > rn ? 1 : 0;
      else if (op === "<") left = ln < rn ? 1 : 0;
      else if (op === ">=") left = ln >= rn ? 1 : 0;
      else if (op === "<=") left = ln <= rn ? 1 : 0;
    }
    return left;
  };

  const parseAddSub = (): number | string => {
    let left = parseMulDiv();
    while (peek()?.type === "op" && ((peek() as any).value === "+" || (peek() as any).value === "-")) {
      const op = (consume() as any).value;
      const right = parseMulDiv();
      left = op === "+" ? toNumber(left) + toNumber(right) : toNumber(left) - toNumber(right);
    }
    return left;
  };

  const parseMulDiv = (): number | string => {
    let left = parsePower();
    while (peek()?.type === "op" && ((peek() as any).value === "*" || (peek() as any).value === "/")) {
      const op = (consume() as any).value;
      const right = parsePower();
      if (op === "*") left = toNumber(left) * toNumber(right);
      else {
        const d = toNumber(right);
        if (d === 0) return "#DIV/0";
        left = toNumber(left) / d;
      }
    }
    return left;
  };

  const parsePower = (): number | string => {
    let left = parseUnary();
    while (peek()?.type === "op" && (peek() as any).value === "^") {
      consume();
      const right = parseUnary();
      left = Math.pow(toNumber(left), toNumber(right));
    }
    return left;
  };

  const parseUnary = (): number | string => {
    if (peek()?.type === "op" && (peek() as any).value === "-") {
      consume();
      return -toNumber(parseUnary());
    }
    if (peek()?.type === "op" && (peek() as any).value === "+") {
      consume();
      return toNumber(parseUnary());
    }
    return parsePrimary();
  };

  const parseArgList = (): Array<number | string | number[]> => {
    const args: Array<number | string | number[]> = [];
    if (peek()?.type === "rparen") {
      consume();
      return args;
    }
    while (pos < tokens.length) {
      if (peek()?.type === "range") {
        const tok = consume() as { type: "range"; value: string };
        args.push(expandRange(tok.value));
      } else {
        args.push(parseComparison());
      }
      if (peek()?.type === "comma") {
        consume();
      } else {
        break;
      }
    }
    if (peek()?.type === "rparen") consume();
    return args;
  };

  const flattenNums = (args: Array<number | string | number[]>): number[] => {
    const out: number[] = [];
    for (const a of args) {
      if (Array.isArray(a)) out.push(...a);
      else out.push(toNumber(a));
    }
    return out;
  };

  const parsePrimary = (): number | string => {
    const tok = peek();
    if (!tok) return 0;
    if (tok.type === "num") {
      consume();
      return tok.value;
    }
    if (tok.type === "str") {
      consume();
      return tok.value;
    }
    if (tok.type === "lparen") {
      consume();
      const val = parseComparison();
      if (peek()?.type === "rparen") consume();
      return val;
    }
    if (tok.type === "ident") {
      consume();
      if (peek()?.type === "lparen") {
        consume();
        const fn = tok.value.toUpperCase();
        const args = parseArgList();
        const nums = flattenNums(args);
        if (fn === "SUM") return nums.reduce((s, n) => s + n, 0);
        if (fn === "AVERAGE" || fn === "AVG") {
          return nums.length ? nums.reduce((s, n) => s + n, 0) / nums.length : 0;
        }
        if (fn === "MIN") return nums.length ? Math.min(...nums) : 0;
        if (fn === "MAX") return nums.length ? Math.max(...nums) : 0;
        if (fn === "COUNT") return nums.length;
        if (fn === "ABS") return Math.abs(nums[0] ?? 0);
        if (fn === "ROUND") {
          const factor = Math.pow(10, Math.max(0, Math.min(8, nums[1] ?? 0)));
          return Math.round((nums[0] ?? 0) * factor) / factor;
        }
        if (fn === "IF") {
          const cond = Array.isArray(args[0]) ? args[0].length > 0 : toNumber(args[0] ?? 0) !== 0;
          const result = cond ? args[1] ?? "" : args[2] ?? "";
          return Array.isArray(result) ? result[0] ?? 0 : result;
        }
        return "#NAME?";
      }
      const ref = parseCellRef(tok.value);
      if (ref) {
        return getCellNumeric(ref.row, ref.col);
      }
      return "#REF!";
    }
    return "#ERR";
  };

  try {
    const val = parseComparison();
    if (typeof val === "string") return val;
    return formatNum(val);
  } catch {
    return "#ERR";
  }
}
