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

export function sortSpaceDocsByPriority(docs: SpaceKnowledgeDoc[]): SpaceKnowledgeDoc[] {
  return [...docs].sort((a, b) => {
    const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    return 0;
  });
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

  // Pinned enabled docs always claim priority inside the context budget
  const prioritized = sortSpaceDocsByPriority(space.knowledgeDocs || []);

  for (const doc of prioritized) {
    if (!doc.enabled) continue;
    if (remainingBudget <= 0) break;
    const trimmed = (doc.content || "").trim();
    if (!trimmed) continue;
    const chunk = trimmed.slice(0, remainingBudget);
    remainingBudget -= chunk.length;
    knowledgeDocs.push({
      title: doc.pinned ? `[Pinned] ${doc.title || "Untitled Note"}` : doc.title || "Untitled Note",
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

export function createSpaceDocFromText(
  title: string,
  content: string,
  type: string = "note",
  options?: { pinned?: boolean; pageCount?: number }
): SpaceKnowledgeDoc {
  const trimmed = content.trim().slice(0, SPACE_CONTEXT_CHAR_BUDGET);
  return {
    id: `sdoc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: (title || "Saved Note").trim().slice(0, 120),
    type,
    size: formatBytesCompact(new Blob([trimmed]).size),
    content: trimmed,
    enabled: true,
    pinned: options?.pinned ?? false,
    pageCount: options?.pageCount,
    createdAt: new Date().toISOString(),
  };
}

function extractReadablePdfTextHeuristic(rawBinaryText: string): string {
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

async function extractPdfTextWithPdfJs(
  buffer: ArrayBuffer
): Promise<{ text: string; pageCount: number }> {
  const pdfjsLib = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const workerMod = await import("pdfjs-dist/legacy/build/pdf.worker.mjs?url");
  if (pdfjsLib.GlobalWorkerOptions && workerMod?.default) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
  }

  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  const maxPages = Math.min(pdf.numPages, 40);
  const pages: string[] = [];
  let charTotal = 0;

  for (let p = 1; p <= maxPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const pageStr = content.items
      .map((item: any) => (typeof item?.str === "string" ? item.str : ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (pageStr) {
      pages.push(`[Page ${p}]\n${pageStr}`);
      charTotal += pageStr.length;
    }
    if (charTotal >= SPACE_CONTEXT_CHAR_BUDGET) break;
  }

  return {
    text: pages.join("\n\n").trim(),
    pageCount: pdf.numPages,
  };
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
  const maxFileBytes = 10 * 1024 * 1024;
  if (file.size > maxFileBytes) {
    return {
      error: `${file.name} (${formatBytesCompact(file.size)}) exceeds the 10 MB Space document limit.`,
    };
  }

  const nowIso = new Date().toISOString();

  if (ext === "pdf") {
    try {
      const buffer = await file.arrayBuffer();
      let extracted = "";
      let pageCount: number | undefined;
      try {
        const res = await extractPdfTextWithPdfJs(buffer.slice(0));
        extracted = res.text;
        pageCount = res.pageCount;
      } catch {
        const latinText = new TextDecoder("latin1").decode(buffer);
        extracted = extractReadablePdfTextHeuristic(latinText);
      }

      if (extracted.length < 30) {
        return {
          error: `${file.name} appears to be a scanned/image-only PDF. Paste key text as a Quick Note or upload a searchable PDF / .txt / .md file.`,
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
          pinned: false,
          pageCount,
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
          pinned: false,
          createdAt: nowIso,
        },
      };
    } catch {
      return { error: `Failed to read ${file.name}.` };
    }
  }

  return {
    error: `Unsupported format (.${ext || "unknown"}). Upload .txt, .md, .csv, .json, code files, PDF, or add a Quick Note.`,
  };
}
