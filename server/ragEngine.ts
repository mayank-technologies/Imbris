/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  generateShortId,
  readJsonStore,
  writeJsonStoreAtomic,
} from "./workspaceStore.js";
import type { ExtractedDocumentSegment } from "./officeParser.js";

export interface RagChunkRecord {
  id: string;
  docId: string;
  owner: string;
  spaceId: string | null;
  docTitle: string;
  citationLabel: string;
  text: string;
  tokenCount: number;
  termFreq: Record<string, number>;
}

export interface RagDocumentRecord {
  id: string;
  owner: string;
  spaceId: string | null;
  title: string;
  fileType: string;
  sizeBytes: number;
  chunkCount: number;
  pageOrUnitCount: number;
  status: "indexed" | "error";
  createdAt: string;
}

export interface RagSearchMatch {
  chunkId: string;
  docId: string;
  docTitle: string;
  citationLabel: string;
  snippet: string;
  score: number;
  matchType: "hybrid" | "semantic" | "lexical";
}

interface RagDatabase {
  documents: RagDocumentRecord[];
  chunks: RagChunkRecord[];
}

const RAG_DB_FILE = "imbris_rag_db.json";
const MAX_DOCS_PER_OWNER = 80;
const MAX_CHUNKS_PER_DOC = 240;
const CHUNK_CHAR_TARGET = 950;
const CHUNK_OVERLAP_CHARS = 150;
const VECTOR_DIM = 192;

const STOPWORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "are", "was", "were",
  "have", "has", "had", "not", "but", "you", "your", "can", "will", "what",
  "when", "where", "how", "why", "who", "all", "any", "into", "about", "more",
  "than", "then", "also", "been", "they", "them", "their", "its", "our", "out",
  "hai", "hain", "aur", "mein", "par", "se", "ka", "ki", "ke", "ko", "ne", "ye",
  "wo", "kya", "kaise", "karo", "kar", "bhi", "nahi",
]);

function loadRagDb(): RagDatabase {
  const db = readJsonStore<RagDatabase>(RAG_DB_FILE, { documents: [], chunks: [] });
  return {
    documents: Array.isArray(db.documents) ? db.documents : [],
    chunks: Array.isArray(db.chunks) ? db.chunks : [],
  };
}

function saveRagDb(db: RagDatabase): void {
  writeJsonStoreAtomic(RAG_DB_FILE, db);
}

function tokenize(text: string): string[] {
  const normalized = String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_.-]+/gu, " ")
    .trim();
  if (!normalized) return [];
  return normalized
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOPWORDS.has(tok));
}

function buildTermFreq(tokens: string[]): Record<string, number> {
  const freq: Record<string, number> = {};
  for (const t of tokens) {
    freq[t] = (freq[t] || 0) + 1;
  }
  return freq;
}

/**
 * Deterministic hashed subword-trigram + token dense vector for fast,
 * zero-cost local semantic similarity (captures paraphrases, stems, typos).
 */
function buildLocalVector(text: string): Float32Array {
  const vec = new Float32Array(VECTOR_DIM);
  const tokens = tokenize(text);
  const hashFeature = (feature: string, weight: number) => {
    let h = 2166136261;
    for (let i = 0; i < feature.length; i++) {
      h ^= feature.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = (h >>> 0) % VECTOR_DIM;
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  };

  for (const tok of tokens) {
    hashFeature(`w:${tok}`, 2.0);
    // Character 3-grams give robust morphological & fuzzy semantic similarity
    if (tok.length >= 4) {
      const padded = `_${tok}_`;
      for (let i = 0; i <= padded.length - 3; i++) {
        hashFeature(`g:${padded.slice(i, i + 3)}`, 0.55);
      }
    }
  }
  // Word bigrams preserve phrase semantics
  for (let i = 0; i < tokens.length - 1; i++) {
    hashFeature(`b:${tokens[i]}_${tokens[i + 1]}`, 1.25);
  }

  let norm = 0;
  for (let i = 0; i < VECTOR_DIM; i++) {
    norm += vec[i] * vec[i];
  }
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < VECTOR_DIM; i++) vec[i] /= norm;
  }
  return vec;
}

function cosineSim(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  for (let i = 0; i < VECTOR_DIM; i++) dot += a[i] * b[i];
  return dot;
}

function chunkSegments(
  segments: ExtractedDocumentSegment[],
  docId: string,
  owner: string,
  spaceId: string | null,
  docTitle: string
): RagChunkRecord[] {
  const chunks: RagChunkRecord[] = [];

  for (const seg of segments) {
    const cleanText = String(seg.text || "").replace(/\r\n/g, "\n").trim();
    if (!cleanText) continue;

    if (cleanText.length <= CHUNK_CHAR_TARGET + 200) {
      const tokens = tokenize(cleanText);
      if (tokens.length === 0) continue;
      chunks.push({
        id: generateShortId("chk"),
        docId,
        owner,
        spaceId,
        docTitle,
        citationLabel: seg.citationLabel,
        text: cleanText,
        tokenCount: tokens.length,
        termFreq: buildTermFreq(tokens),
      });
    } else {
      let start = 0;
      let part = 1;
      while (start < cleanText.length && chunks.length < MAX_CHUNKS_PER_DOC) {
        let end = Math.min(start + CHUNK_CHAR_TARGET, cleanText.length);
        if (end < cleanText.length) {
          const breakIdx = cleanText.lastIndexOf("\n", end);
          const periodIdx = cleanText.lastIndexOf(". ", end);
          const bestBreak = Math.max(breakIdx, periodIdx);
          if (bestBreak > start + CHUNK_CHAR_TARGET * 0.55) {
            end = bestBreak + 1;
          }
        }
        const slice = cleanText.slice(start, end).trim();
        const tokens = tokenize(slice);
        if (tokens.length > 0) {
          chunks.push({
            id: generateShortId("chk"),
            docId,
            owner,
            spaceId,
            docTitle,
            citationLabel: `${seg.citationLabel} (part ${part})`,
            text: slice,
            tokenCount: tokens.length,
            termFreq: buildTermFreq(tokens),
          });
          part++;
        }
        if (end >= cleanText.length) break;
        start = Math.max(end - CHUNK_OVERLAP_CHARS, start + 1);
      }
    }

    if (chunks.length >= MAX_CHUNKS_PER_DOC) break;
  }

  return chunks;
}

export function indexRagDocument(params: {
  owner: string;
  spaceId?: string | null;
  title: string;
  fileType: string;
  sizeBytes: number;
  segments: ExtractedDocumentSegment[];
}): RagDocumentRecord {
  const db = loadRagDb();
  const ownerDocs = db.documents.filter((d) => d.owner === params.owner);

  // Enforce fair per-owner cap by pruning oldest docs if needed
  if (ownerDocs.length >= MAX_DOCS_PER_OWNER) {
    const oldest = [...ownerDocs].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    if (oldest) {
      db.documents = db.documents.filter((d) => d.id !== oldest.id);
      db.chunks = db.chunks.filter((c) => c.docId !== oldest.id);
    }
  }

  const docId = generateShortId("rag");
  const normalizedSpaceId = params.spaceId && params.spaceId.trim() ? params.spaceId.trim() : null;
  const newChunks = chunkSegments(
    params.segments,
    docId,
    params.owner,
    normalizedSpaceId,
    params.title
  );

  const record: RagDocumentRecord = {
    id: docId,
    owner: params.owner,
    spaceId: normalizedSpaceId,
    title: params.title,
    fileType: params.fileType,
    sizeBytes: params.sizeBytes,
    chunkCount: newChunks.length,
    pageOrUnitCount: params.segments.length,
    status: "indexed",
    createdAt: new Date().toISOString(),
  };

  db.documents.unshift(record);
  db.chunks.push(...newChunks);
  saveRagDb(db);
  return record;
}

export function listRagDocuments(owner: string, spaceId?: string | null): RagDocumentRecord[] {
  const db = loadRagDb();
  return db.documents.filter((d) => {
    if (d.owner !== owner) return false;
    if (spaceId === undefined || spaceId === null || spaceId === "") return true;
    return d.spaceId === spaceId || d.spaceId === null;
  });
}

export function deleteRagDocument(owner: string, docId: string): boolean {
  const db = loadRagDb();
  const before = db.documents.length;
  db.documents = db.documents.filter((d) => !(d.owner === owner && d.id === docId));
  db.chunks = db.chunks.filter((c) => !(c.owner === owner && c.docId === docId));
  if (db.documents.length !== before) {
    saveRagDb(db);
    return true;
  }
  return false;
}

export function getRagDocumentContent(
  owner: string,
  docId: string,
  maxChars: number = 9000
): { document: RagDocumentRecord; text: string } | null {
  const db = loadRagDb();
  const doc = db.documents.find((d) => d.owner === owner && d.id === docId);
  if (!doc) return null;
  const docChunks = db.chunks.filter((c) => c.owner === owner && c.docId === docId);
  if (docChunks.length === 0) return { document: doc, text: "" };

  // Sample evenly across the document so long PDFs/decks aren't truncated to page 1 only
  const maxSample = 14;
  let chosen = docChunks;
  if (docChunks.length > maxSample) {
    const step = (docChunks.length - 1) / (maxSample - 1);
    const seen = new Set<number>();
    chosen = [];
    for (let i = 0; i < maxSample; i++) {
      const idx = Math.round(i * step);
      if (!seen.has(idx) && docChunks[idx]) {
        seen.add(idx);
        chosen.push(docChunks[idx]);
      }
    }
  }

  let out = "";
  for (const ch of chosen) {
    const block = `[${ch.citationLabel}]\n${ch.text.trim()}\n\n`;
    if (out.length + block.length > maxChars) break;
    out += block;
  }
  return { document: doc, text: out.trim() };
}

export function searchRagChunks(params: {
  owner: string;
  query: string;
  spaceId?: string | null;
  docIds?: string[];
  topK?: number;
}): RagSearchMatch[] {
  const query = String(params.query || "").trim();
  if (!query) return [];
  const topK = Math.max(1, Math.min(params.topK ?? 6, 12));
  const db = loadRagDb();
  const docIdSet =
    Array.isArray(params.docIds) && params.docIds.length > 0
      ? new Set(params.docIds)
      : null;

  const pool = db.chunks.filter((c) => {
    if (c.owner !== params.owner) return false;
    if (docIdSet) {
      return docIdSet.has(c.docId);
    }
    if (params.spaceId) {
      return c.spaceId === params.spaceId || c.spaceId === null;
    }
    return true;
  });
  if (pool.length === 0) return [];

  const qTokens = tokenize(query);
  if (qTokens.length === 0) return [];
  const qVec = buildLocalVector(query);

  // Compute IDF across owner's candidate pool
  const N = pool.length;
  const avgDocLen = pool.reduce((sum, c) => sum + c.tokenCount, 0) / Math.max(1, N);
  const docFreq: Record<string, number> = {};
  for (const tok of qTokens) {
    let df = 0;
    for (const c of pool) {
      if ((c.termFreq[tok] || 0) > 0) df++;
    }
    docFreq[tok] = df;
  }

  const k1 = 1.4;
  const b = 0.72;

  const bm25Scores: Array<{ chunk: RagChunkRecord; score: number }> = [];
  const vecScores: Array<{ chunk: RagChunkRecord; score: number }> = [];

  for (const chunk of pool) {
    let bm25 = 0;
    for (const tok of qTokens) {
      const tf = chunk.termFreq[tok] || 0;
      if (tf === 0) continue;
      const df = docFreq[tok] || 0;
      const idf = Math.log((N - df + 0.5) / (df + 0.5) + 1);
      const denom = tf + k1 * (1 - b + b * (chunk.tokenCount / Math.max(1, avgDocLen)));
      bm25 += idf * ((tf * (k1 + 1)) / denom);
    }
    if (bm25 > 0) bm25Scores.push({ chunk, score: bm25 });

    const cVec = buildLocalVector(chunk.text);
    const sim = cosineSim(qVec, cVec);
    if (sim > 0.08) vecScores.push({ chunk, score: sim });
  }

  bm25Scores.sort((a, b) => b.score - a.score);
  vecScores.sort((a, b) => b.score - a.score);

  // Reciprocal Rank Fusion (RRF) merges lexical precision + trigram semantic recall
  const RRF_K = 40;
  const fused = new Map<
    string,
    { chunk: RagChunkRecord; rrf: number; hasLex: boolean; hasSem: boolean }
  >();

  bm25Scores.slice(0, 30).forEach((entry, rank) => {
    const existing = fused.get(entry.chunk.id);
    if (existing) {
      existing.rrf += 1 / (RRF_K + rank + 1);
      existing.hasLex = true;
    } else {
      fused.set(entry.chunk.id, {
        chunk: entry.chunk,
        rrf: 1 / (RRF_K + rank + 1),
        hasLex: true,
        hasSem: false,
      });
    }
  });

  vecScores.slice(0, 30).forEach((entry, rank) => {
    const existing = fused.get(entry.chunk.id);
    if (existing) {
      existing.rrf += 1 / (RRF_K + rank + 1);
      existing.hasSem = true;
    } else {
      fused.set(entry.chunk.id, {
        chunk: entry.chunk,
        rrf: 1 / (RRF_K + rank + 1),
        hasLex: false,
        hasSem: true,
      });
    }
  });

  const ranked = Array.from(fused.values())
    .sort((a, b) => b.rrf - a.rrf)
    .slice(0, topK);

  return ranked.map((entry) => ({
    chunkId: entry.chunk.id,
    docId: entry.chunk.docId,
    docTitle: entry.chunk.docTitle,
    citationLabel: entry.chunk.citationLabel,
    snippet: entry.chunk.text.slice(0, 900),
    score: Number((entry.rrf * 100).toFixed(2)),
    matchType:
      entry.hasLex && entry.hasSem ? "hybrid" : entry.hasSem ? "semantic" : "lexical",
  }));
}

export function formatRagContextForPrompt(matches: RagSearchMatch[]): string {
  if (!matches || matches.length === 0) return "";
  const lines = matches.map(
    (m, i) => `[R${i + 1}] Source: ${m.citationLabel}\n${m.snippet}`
  );
  return [
    "\n\n<RELEVANT_KNOWLEDGE_RAG>",
    "The user has indexed the following relevant excerpts from their uploaded files. Cite them inline as [R1], [R2], etc. whenever you rely on them. Do not invent facts outside the excerpts.",
    lines.join("\n\n---\n\n"),
    "</RELEVANT_KNOWLEDGE_RAG>\n",
  ].join("\n");
}
