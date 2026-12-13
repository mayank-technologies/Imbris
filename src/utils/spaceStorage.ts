import { ProjectSpace, SpaceContextPayload, SpaceKnowledgeDoc } from "../types";
import { safeStorage } from "./storage";

export const SPACE_CONTEXT_CHAR_BUDGET = 18000;
export const SPACE_INSTRUCTIONS_CHAR_LIMIT = 2000;

function getSpacesKey(uid?: string): string {
  return `nexa_spaces_${uid || "guest@nexa.ai"}`;
}

function getSpaceBindingsKey(uid?: string): string {
  return `nexa_space_bindings_${uid || "guest@nexa.ai"}`;
}

export function loadSpacesForUser(uid?: string): ProjectSpace[] {
  try {
    const raw = safeStorage.getItem(getSpacesKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is ProjectSpace =>
        Boolean(s && typeof s.id === "string" && typeof s.name === "string")
    );
  } catch {
    return [];
  }
}

export function saveSpacesForUser(uid: string | undefined, spaces: ProjectSpace[]): void {
  try {
    safeStorage.setItem(getSpacesKey(uid), JSON.stringify(spaces));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadChatSpaceBindings(uid?: string): Record<string, string> {
  try {
    const raw = safeStorage.getItem(getSpaceBindingsKey(uid));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, string>;
  } catch {
    return {};
  }
}

export function saveChatSpaceBindings(
  uid: string | undefined,
  bindings: Record<string, string>
): void {
  try {
    safeStorage.setItem(getSpaceBindingsKey(uid), JSON.stringify(bindings));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function formatBytesCompact(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function calculateActiveSpaceChars(docs: SpaceKnowledgeDoc[]): number {
  return docs
    .filter((d) => d.enabled && d.content.trim().length > 0)
    .reduce((sum, d) => sum + d.content.trim().length, 0);
}

export function buildSpaceContextPayload(
  space?: ProjectSpace | null
): SpaceContextPayload | undefined {
  if (!space || !space.name?.trim()) return undefined;

  const instructions = (space.instructions || "")
    .trim()
    .slice(0, SPACE_INSTRUCTIONS_CHAR_LIMIT);

  let remainingBudget = SPACE_CONTEXT_CHAR_BUDGET;
  const knowledgeDocs: Array<{ title: string; type?: string; content: string }> = [];

  for (const doc of space.knowledgeDocs || []) {
    if (!doc.enabled) continue;
    if (remainingBudget <= 0) break;
    const trimmed = (doc.content || "").trim();
    if (!trimmed) continue;
    const chunk = trimmed.slice(0, remainingBudget);
    remainingBudget -= chunk.length;
    knowledgeDocs.push({
      title: doc.title || "Untitled Note",
      type: doc.type || "note",
      content: chunk,
    });
  }

  return {
    id: space.id,
    name: space.name.trim(),
    instructions: instructions || undefined,
    knowledgeDocs: knowledgeDocs.length > 0 ? knowledgeDocs : undefined,
  };
}

function extractReadablePdfTextHeuristic(rawBinaryText: string): string {
  // Extract uncompressed PDF text operator strings inside parentheses: (text) Tj / [(text)] TJ
  const fragments: string[] = [];
  const parenRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")/g;
  let match: RegExpExecArray | null;
  while ((match = parenRegex.exec(rawBinaryText)) !== null) {
    const decoded = match[1]
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, " ")
      .replace(/\\t/g, " ")
      .replace(/\\\(/g, "(")
      .replace(/\\\)/g, ")")
      .replace(/\\\\/g, "\\")
      .trim();
    if (decoded && /[a-zA-Z0-9\u0900-\u097F]/.test(decoded)) {
      fragments.push(decoded);
    }
  }
  return fragments.join(" ").replace(/\s+/g, " ").trim();
}

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "csv",
  "json",
  "xml",
  "html",
  "htm",
  "css",
  "js",
  "jsx",
  "ts",
  "tsx",
  "py",
  "java",
  "c",
  "cpp",
  "h",
  "go",
  "rs",
  "sql",
  "yaml",
  "yml",
  "toml",
  "ini",
  "env",
  "log",
  "sh",
]);

export async function readFileAsSpaceDocument(
  file: File
): Promise<{ doc?: SpaceKnowledgeDoc; error?: string }> {
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  const maxFileBytes = 5 * 1024 * 1024;
  if (file.size > maxFileBytes) {
    return {
      error: `${file.name} (${formatBytesCompact(file.size)}) exceeds the 5 MB Space document limit.`,
    };
  }

  const nowIso = new Date().toISOString();

  if (ext === "pdf") {
    try {
      const buffer = await file.arrayBuffer();
      const latinText = new TextDecoder("latin1").decode(buffer);
      const extracted = extractReadablePdfTextHeuristic(latinText);
      if (extracted.length < 40) {
        return {
          error: `${file.name} uses compressed or scanned PDF pages. Paste its key text as a Quick Note or upload a .txt / .md export.`,
        };
      }
      return {
        doc: {
          id: `sdoc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: file.name,
          type: "pdf",
          size: formatBytesCompact(file.size),
          content: extracted.slice(0, SPACE_CONTEXT_CHAR_BUDGET),
          enabled: true,
          createdAt: nowIso,
        },
      };
    } catch {
      return { error: `Failed to read PDF file ${file.name}.` };
    }
  }

  if (TEXT_EXTENSIONS.has(ext) || file.type?.startsWith("text/")) {
    try {
      const text = await file.text();
      const trimmed = text.trim();
      if (!trimmed) {
        return { error: `${file.name} is empty.` };
      }
      return {
        doc: {
          id: `sdoc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: file.name,
          type: ext || "txt",
          size: formatBytesCompact(file.size),
          content: trimmed.slice(0, SPACE_CONTEXT_CHAR_BUDGET),
          enabled: true,
          createdAt: nowIso,
        },
      };
    } catch {
      return { error: `Failed to read ${file.name}.` };
    }
  }

  return {
    error: `Unsupported format (.${ext || "unknown"}). Upload .txt, .md, .csv, .json, code files, or add a Quick Note.`,
  };
}
