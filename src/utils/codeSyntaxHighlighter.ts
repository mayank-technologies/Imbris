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
