/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface SyntaxToken {
  text: string;
  color: string;
}

export interface CodeThemePalette {
  backdropStart: string;
  backdropEnd: string;
  windowBg: string;
  headerBg: string;
  border: string;
  text: string;
  muted: string;
  keyword: string;
  string: string;
  number: string;
  comment: string;
  fn: string;
  operator: string;
}

export const CODE_THEMES: Record<string, CodeThemePalette> = {
  sunset: {
    backdropStart: "#f97316",
    backdropEnd: "#db2777",
    windowBg: "#0f172a",
    headerBg: "#111c33",
    border: "rgba(255,255,255,0.14)",
    text: "#e2e8f0",
    muted: "#64748b",
    keyword: "#f472b6",
    string: "#fde047",
    number: "#fb923c",
    comment: "#64748b",
    fn: "#38bdf8",
    operator: "#94a3b8",
  },
  midnight: {
    backdropStart: "#0f172a",
    backdropEnd: "#1e1b4b",
    windowBg: "#070b14",
    headerBg: "#0d1526",
    border: "rgba(148,163,184,0.2)",
    text: "#e2e8f0",
    muted: "#64748b",
    keyword: "#c084fc",
    string: "#4ade80",
    number: "#fbbf24",
    comment: "#64748b",
    fn: "#60a5fa",
    operator: "#94a3b8",
  },
  ocean: {
    backdropStart: "#0284c7",
    backdropEnd: "#0f766e",
    windowBg: "#0b1322",
    headerBg: "#101b30",
    border: "rgba(186,230,253,0.22)",
    text: "#e0f2fe",
    muted: "#64748b",
    keyword: "#38bdf8",
    string: "#86efac",
    number: "#fcd34d",
    comment: "#64748b",
    fn: "#a5b4fc",
    operator: "#7dd3fc",
  },
  forest: {
    backdropStart: "#059669",
    backdropEnd: "#064e3b",
    windowBg: "#0b1614",
    headerBg: "#11211e",
    border: "rgba(167,243,208,0.18)",
    text: "#ecfdf5",
    muted: "#6b7280",
    keyword: "#34d399",
    string: "#fde68a",
    number: "#fb923c",
    comment: "#6b7280",
    fn: "#5eead4",
    operator: "#9ca3af",
  },
  nord: {
    backdropStart: "#3b4252",
    backdropEnd: "#2e3440",
    windowBg: "#2e3440",
    headerBg: "#3b4252",
    border: "rgba(216,222,233,0.18)",
    text: "#eceff4",
    muted: "#7b88a1",
    keyword: "#81a1c1",
    string: "#a3be8c",
    number: "#b48ead",
    comment: "#616e88",
    fn: "#88c0d0",
    operator: "#81a1c1",
  },
  monokai: {
    backdropStart: "#312e81",
    backdropEnd: "#1e1b4b",
    windowBg: "#1f2023",
    headerBg: "#28292e",
    border: "rgba(255,255,255,0.14)",
    text: "#f8f8f2",
    muted: "#75715e",
    keyword: "#f92672",
    string: "#e6db74",
    number: "#ae81ff",
    comment: "#75715e",
    fn: "#66d9ef",
    operator: "#f8f8f2",
  },
  mono: {
    backdropStart: "#e2e8f0",
    backdropEnd: "#cbd5e1",
    windowBg: "#0f172a",
    headerBg: "#1e293b",
    border: "rgba(15,23,42,0.2)",
    text: "#f8fafc",
    muted: "#94a3b8",
    keyword: "#f97316",
    string: "#a3e635",
    number: "#fbbf24",
    comment: "#64748b",
    fn: "#38bdf8",
    operator: "#cbd5e1",
  },
};

const KEYWORDS = new Set([
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "def",
  "default",
  "delete",
  "elif",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "fn",
  "for",
  "from",
  "func",
  "function",
  "if",
  "implements",
  "import",
  "in",
  "interface",
  "let",
  "match",
  "new",
  "null",
  "None",
  "package",
  "private",
  "public",
  "return",
  "select",
  "SELECT",
  "FROM",
  "WHERE",
  "struct",
  "switch",
  "throw",
  "true",
  "True",
  "False",
  "try",
  "type",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
]);

export function tokenizeCodeLine(line: string, palette: CodeThemePalette): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  if (!line) return tokens;

  const trimmed = line.trimStart();
  if (trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("--")) {
    return [{ text: line, color: palette.comment }];
  }

  const regex =
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/.*$|#.*$|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b(?=\s*\()|\b[A-Za-z_][A-Za-z0-9_]*\b|[{}()[\].,:;+-/*=<>!&|]+|\s+)/g;

  let match: RegExpExecArray | null;
  let lastIdx = 0;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIdx) {
      tokens.push({ text: line.slice(lastIdx, match.index), color: palette.text });
    }
    const tok = match[0];
    let color = palette.text;

    if (tok.startsWith("//") || tok.startsWith("#")) {
      color = palette.comment;
    } else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith("`")) {
      color = palette.string;
    } else if (/^\d/.test(tok)) {
      color = palette.number;
    } else if (KEYWORDS.has(tok)) {
      color = palette.keyword;
    } else if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(tok)) {
      const nextChar = line[regex.lastIndex];
      color = nextChar === "(" ? palette.fn : palette.text;
    } else if (/^[{}()[\].,:;+-/*=<>!&|]+$/.test(tok)) {
      color = palette.operator;
    }

    tokens.push({ text: tok, color });
    lastIdx = regex.lastIndex;
  }

  if (lastIdx < line.length) {
    tokens.push({ text: line.slice(lastIdx), color: palette.text });
  }

  return tokens;
}

export function escapeXml(text: string): string {
  return (text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export type TokenKind =
  | "plain"
  | "keyword"
  | "string"
  | "comment"
  | "number"
  | "fn"
  | "type"
  | "boolean"
  | "operator"
  | "decorator"
  | "param";

export interface HighlightSegment {
  text: string;
  kind: TokenKind;
}

/**
 * Dual Light/Dark IDE syntax token classes (VS Code Light+ / One Dark Pro palette).
 * Uses Tailwind `dark:` variants so theme switching is instant with zero React rerenders.
 */
export const TOKEN_CLASS_MAP: Record<TokenKind, string> = {
  plain: "text-slate-800 dark:text-[#d4d4d8]",
  keyword: "text-[#7c3aed] dark:text-[#c678dd] font-medium",
  string: "text-[#15803d] dark:text-[#98c379]",
  comment: "text-[#64748b] dark:text-[#7f848e] italic",
  number: "text-[#0e7490] dark:text-[#56b6c2]",
  fn: "text-[#1d4ed8] dark:text-[#61afef]",
  type: "text-[#b45309] dark:text-[#e5c07b]",
  boolean: "text-[#0369a1] dark:text-[#56b6c2] font-medium",
  operator: "text-slate-600 dark:text-[#abb2bf]",
  decorator: "text-[#c2410c] dark:text-[#e5c07b]",
  param: "text-[#b45309] dark:text-[#d19a66]",
};

const BLOCK_KEYWORDS = new Set([
  "as", "async", "await", "break", "case", "catch", "class", "const", "continue",
  "def", "default", "del", "delete", "do", "elif", "else", "enum", "except",
  "export", "extends", "finally", "fn", "for", "from", "func", "function",
  "global", "go", "if", "implements", "import", "in", "interface", "is",
  "lambda", "let", "match", "new", "nonlocal", "not", "or", "and", "package",
  "pass", "private", "protected", "public", "raise", "readonly", "return",
  "select", "SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE",
  "SET", "DELETE", "CREATE", "TABLE", "DROP", "POLICY", "ALTER", "JOIN", "ON",
  "static", "struct", "switch", "throw", "throws", "try", "type", "typeof",
  "var", "void", "while", "with", "yield",
]);

const BOOLEAN_LITERALS = new Set([
  "true", "false", "True", "False", "None", "null", "undefined", "NaN", "Infinity",
]);

const BUILTIN_TYPES = new Set([
  "int", "str", "float", "bool", "list", "dict", "set", "tuple", "bytes", "any",
  "string", "number", "boolean", "object", "unknown", "never", "Promise", "Array",
  "Record", "Map", "Set", "Error", "OSError", "ValueError", "TypeError",
  "Exception", "React", "HTMLElement", "Event", "File", "Blob",
]);

function normalizeLang(lang?: string): string {
  const l = (lang || "").toLowerCase().trim();
  if (l === "py" || l === "python3") return "python";
  if (l === "js" || l === "mjs" || l === "cjs") return "javascript";
  if (l === "ts") return "typescript";
  if (l === "sh" || l === "shell" || l === "zsh") return "bash";
  if (l === "htm" || l === "xml" || l === "svg") return "html";
  return l;
}

/**
 * Multi-line safe tokenizer returning per-line highlighted segments.
 * Preserves Python triple-quoted docstrings, JS/CSS block comments, and HTML comments.
 */
export function tokenizeCodeBlock(code: string, lang?: string): HighlightSegment[][] {
  const normalized = normalizeLang(lang);
  const isPython = normalized === "python";
  const isHtml = normalized === "html" || normalized === "jsx" || normalized === "tsx";
  const isHashComment =
    isPython || normalized === "bash" || normalized === "yaml" || normalized === "toml";

  const lines = (code || "").split("\n");
  const result: HighlightSegment[][] = [];

  let inTripleQuote: '"""' | "'''" | null = null;
  let inBlockComment = false;
  let inHtmlComment = false;

  for (const line of lines) {
    const segs: HighlightSegment[] = [];
    let i = 0;
    const len = line.length;

    const push = (text: string, kind: TokenKind) => {
      if (!text) return;
      const last = segs[segs.length - 1];
      if (last && last.kind === kind) {
        last.text += text;
      } else {
        segs.push({ text, kind });
      }
    };

    while (i < len) {
      // Continuation of Python triple-quoted docstring/string
      if (inTripleQuote) {
        const endIdx = line.indexOf(inTripleQuote, i);
        if (endIdx === -1) {
          push(line.slice(i), "string");
          i = len;
        } else {
          push(line.slice(i, endIdx + 3), "string");
          i = endIdx + 3;
          inTripleQuote = null;
        }
        continue;
      }

      // Continuation of /* ... */ block comment
      if (inBlockComment) {
        const endIdx = line.indexOf("*/", i);
        if (endIdx === -1) {
          push(line.slice(i), "comment");
          i = len;
        } else {
          push(line.slice(i, endIdx + 2), "comment");
          i = endIdx + 2;
          inBlockComment = false;
        }
        continue;
      }

      // Continuation of <!-- ... --> comment
      if (inHtmlComment) {
        const endIdx = line.indexOf("-->", i);
        if (endIdx === -1) {
          push(line.slice(i), "comment");
          i = len;
        } else {
          push(line.slice(i, endIdx + 3), "comment");
          i = endIdx + 3;
          inHtmlComment = false;
        }
        continue;
      }

      const ch = line[i];

      // Whitespace
      if (/\s/.test(ch)) {
        let j = i + 1;
        while (j < len && /\s/.test(line[j])) j++;
        push(line.slice(i, j), "plain");
        i = j;
        continue;
      }

      // HTML comment
      if (isHtml && line.startsWith("<!--", i)) {
        const endIdx = line.indexOf("-->", i + 4);
        if (endIdx === -1) {
          push(line.slice(i), "comment");
          inHtmlComment = true;
          i = len;
        } else {
          push(line.slice(i, endIdx + 3), "comment");
          i = endIdx + 3;
        }
        continue;
      }

      // Block comment /* ... */
      if (!isPython && line.startsWith("/*", i)) {
        const endIdx = line.indexOf("*/", i + 2);
        if (endIdx === -1) {
          push(line.slice(i), "comment");
          inBlockComment = true;
          i = len;
        } else {
          push(line.slice(i, endIdx + 2), "comment");
          i = endIdx + 2;
        }
        continue;
      }

      // Line comment // or -- or #
      if (
        (!isPython && line.startsWith("//", i)) ||
        (normalized === "sql" && line.startsWith("--", i)) ||
        (isHashComment && ch === "#")
      ) {
        push(line.slice(i), "comment");
        i = len;
        continue;
      }

      // Python triple-quoted strings / docstrings
      if (isPython && (line.startsWith('"""', i) || line.startsWith("'''", i))) {
        const delim = line.slice(i, i + 3) as '"""' | "'''";
        const endIdx = line.indexOf(delim, i + 3);
        if (endIdx === -1) {
          push(line.slice(i), "string");
          inTripleQuote = delim;
          i = len;
        } else {
          push(line.slice(i, endIdx + 3), "string");
          i = endIdx + 3;
        }
        continue;
      }

      // Prefixed strings (Python f"...", r"...", b"...")
      if (
        (ch === "f" || ch === "r" || ch === "b" || ch === "u") &&
        (line[i + 1] === '"' || line[i + 1] === "'")
      ) {
        const quote = line[i + 1];
        push(ch, "keyword");
        let j = i + 2;
        while (j < len) {
          if (line[j] === "\\") {
            j += 2;
            continue;
          }
          if (line[j] === quote) {
            j++;
            break;
          }
          j++;
        }
        push(line.slice(i + 1, j), "string");
        i = j;
        continue;
      }

      // Single, double, or template strings
      if (ch === '"' || ch === "'" || ch === "`") {
        let j = i + 1;
        while (j < len) {
          if (line[j] === "\\") {
            j += 2;
            continue;
          }
          if (line[j] === ch) {
            j++;
            break;
          }
          j++;
        }
        push(line.slice(i, j), "string");
        i = j;
        continue;
      }

      // Decorator @foo
      if (ch === "@" && /[A-Za-z_]/.test(line[i + 1] || "")) {
        let j = i + 1;
        while (j < len && /[A-Za-z0-9_.]/.test(line[j])) j++;
        push(line.slice(i, j), "decorator");
        i = j;
        continue;
      }

      // Number literal
      if (/\d/.test(ch)) {
        let j = i + 1;
        while (j < len && /[0-9._xXa-fA-F]/.test(line[j])) j++;
        push(line.slice(i, j), "number");
        i = j;
        continue;
      }

      // Identifiers / Keywords / Functions / Types / Named args
      if (/[A-Za-z_]/.test(ch)) {
        let j = i + 1;
        while (j < len && /[A-Za-z0-9_]/.test(line[j])) j++;
        const word = line.slice(i, j);
        // Look ahead past optional spaces
        let k = j;
        while (k < len && line[k] === " ") k++;
        const nextChar = line[k];

        if (BOOLEAN_LITERALS.has(word)) {
          push(word, "boolean");
        } else if (BLOCK_KEYWORDS.has(word)) {
          push(word, "keyword");
        } else if (BUILTIN_TYPES.has(word) || (/^[A-Z][A-Za-z0-9_]*$/.test(word) && word.includes("_") === false && /[a-z]/.test(word))) {
          push(word, "type");
        } else if (nextChar === "(") {
          push(word, "fn");
        } else if (nextChar === "=" && line[k + 1] !== "=") {
          // Highlight keyword argument names slightly warm (e.g. timeout=0.5)
          const prevSlice = line.slice(0, i).trimEnd();
          const isArg = prevSlice.endsWith("(") || prevSlice.endsWith(",");
          push(word, isArg ? "param" : "plain");
        } else {
          push(word, "plain");
        }
        i = j;
        continue;
      }

      // Operators / Punctuation
      if (/[{}()[\].,:;+\-*/=<>!&|?~%^]/.test(ch)) {
        push(ch, "operator");
        i++;
        continue;
      }

      push(ch, "plain");
      i++;
    }

    result.push(segs);
  }

  return result;
}
