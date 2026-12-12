/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { GroundingSource, GroundingSupportSpan } from "./providers/types.js";
import { validatePublicUrlWithDns } from "./security.js";

export type SourceIntentCategory =
  | "casual"
  | "coding_learning"
  | "concept_knowledge"
  | "news_factual"
  | "research";

export interface SourceIntentResult {
  shouldUseSearch: boolean;
  intent: SourceIntentCategory;
  topicQuery: string;
  preferHinglishResources: boolean;
}

const KNOWN_PLATFORM_RULES: Array<{
  match: RegExp;
  siteName: string;
  publisher: string;
  kind?: "website" | "video";
}> = [
  { match: /(youtube\.com|youtu\.be)/i, siteName: "YouTube", publisher: "YouTube", kind: "video" },
  { match: /wikipedia\.org/i, siteName: "Wikipedia", publisher: "Wikimedia Foundation" },
  { match: /pw\.live/i, siteName: "Physics Wallah", publisher: "Physics Wallah" },
  { match: /byjus\.com/i, siteName: "BYJU'S", publisher: "BYJU'S" },
  { match: /khanacademy\.org/i, siteName: "Khan Academy", publisher: "Khan Academy" },
  { match: /vedantu\.com/i, siteName: "Vedantu", publisher: "Vedantu" },
  { match: /toppr\.com/i, siteName: "Toppr", publisher: "Toppr" },
  { match: /britannica\.com/i, siteName: "Britannica", publisher: "Encyclopaedia Britannica" },
  { match: /nationalgeographic\.com/i, siteName: "National Geographic", publisher: "National Geographic" },
  { match: /python\.org/i, siteName: "Python Docs", publisher: "Python Software Foundation" },
  { match: /developer\.mozilla\.org/i, siteName: "MDN Web Docs", publisher: "Mozilla" },
  { match: /react\.dev|reactjs\.org/i, siteName: "React Docs", publisher: "Meta Open Source" },
  { match: /typescriptlang\.org/i, siteName: "TypeScript Docs", publisher: "Microsoft" },
  { match: /nodejs\.org/i, siteName: "Node.js Docs", publisher: "OpenJS Foundation" },
  { match: /w3schools\.com/i, siteName: "W3Schools", publisher: "W3Schools" },
  { match: /geeksforgeeks\.org/i, siteName: "GeeksforGeeks", publisher: "GeeksforGeeks" },
  { match: /freecodecamp\.org/i, siteName: "freeCodeCamp", publisher: "freeCodeCamp" },
  { match: /github\.com/i, siteName: "GitHub", publisher: "GitHub" },
  { match: /stackoverflow\.com/i, siteName: "Stack Overflow", publisher: "Stack Overflow" },
  { match: /learn\.microsoft\.com/i, siteName: "Microsoft Learn", publisher: "Microsoft" },
  { match: /who\.int/i, siteName: "WHO", publisher: "World Health Organization" },
  { match: /nih\.gov/i, siteName: "NIH", publisher: "National Institutes of Health" },
];

export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "youtu.be") {
      const id = parsed.pathname.split("/").filter(Boolean)[0] || "";
      return /^[A-Za-z0-9_-]{6,15}$/.test(id) ? id : null;
    }
    if (host.endsWith("youtube.com")) {
      if (parsed.pathname === "/watch") {
        const v = parsed.searchParams.get("v") || "";
        return /^[A-Za-z0-9_-]{6,15}$/.test(v) ? v : null;
      }
      const segments = parsed.pathname.split("/").filter(Boolean);
      if ((segments[0] === "shorts" || segments[0] === "embed" || segments[0] === "live") && segments[1]) {
        return /^[A-Za-z0-9_-]{6,15}$/.test(segments[1]) ? segments[1] : null;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function extractTopicQuery(prompt: string): string {
  const cleaned = (prompt || "")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[?!.,;:"'()[\]{}]/g, " ")
    .replace(
      /\b(what is|what are|who is|who are|explain|define|definition of|meaning of|tell me about|how does|how do|how to|why does|why do|learn|study|want to learn|i want to learn|please|mujhe|mjhe|seekhni|seekhna|sikhna|sikhni|sikho|h|hai|hain|kya|hota|hoti|ka|ki|ke|ko|ya|aur|and|in hindi|hinglish|step by step|beginner|beginners|from scratch|batao|samjhao|guide|roadmap)\b/gi,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length >= 2) {
    return cleaned.slice(0, 80);
  }
  return (prompt || "").replace(/\s+/g, " ").trim().slice(0, 80);
}

export function classifySourceIntent(
  prompt: string,
  mode: string,
  engineId: string,
  hasUrls: boolean
): SourceIntentResult {
  const trimmed = (prompt || "").trim();
  const lower = trimmed.toLowerCase();
  const topicQuery = extractTopicQuery(trimmed);
  const preferHinglishResources =
    /\b(mujhe|seekhni|seekhna|sikhna|sikhni|hindi|hinglish|batao|samjhao|kaise|kya hota|kya hai|padhna)\b/i.test(
      lower
    );

  if (mode === "research" || mode === "factcheck" || hasUrls) {
    return {
      shouldUseSearch: true,
      intent: "research",
      topicQuery,
      preferHinglishResources,
    };
  }

  if (mode === "writing" || mode === "quiz") {
    return {
      shouldUseSearch: false,
      intent: "casual",
      topicQuery,
      preferHinglishResources,
    };
  }

  const greetingOnlyPattern =
    /^(hi+|hello+|hey+|hii+|namaste|hola|yo|ok+|okay|thanks|thank you|thx|bye|good morning|good evening|good night|kaise ho|kya haal hai|how are you|who are you|tum kaun ho|test|ping)[!.? ]*$/i;
  if (!trimmed || greetingOnlyPattern.test(trimmed)) {
    return {
      shouldUseSearch: false,
      intent: "casual",
      topicQuery,
      preferHinglishResources,
    };
  }

  if (/^[\d\s+\-*/^().=%]+$/.test(trimmed)) {
    return {
      shouldUseSearch: false,
      intent: "casual",
      topicQuery,
      preferHinglishResources,
    };
  }

  const timeSensitivePattern =
    /\b(search|latest|news|current|today|yesterday|recent|update|weather|score|price|release|version|who is the current|ceo of|2025|2026|taaza|aaj ka|abhi ka|khabar)\b/i;
  if (timeSensitivePattern.test(lower)) {
    return {
      shouldUseSearch: true,
      intent: "news_factual",
      topicQuery,
      preferHinglishResources,
    };
  }

  const codingLearningPattern =
    /\b(coding|code|programming|python|javascript|typescript|java|c\+\+|cpp|c#|golang|rust|html|css|react|nextjs|next\.js|node\.?js|sql|mysql|postgres|mongodb|dsa|data structure|algorithm|web dev|web development|app development|software engineering|machine learning|deep learning|ai engineering|seekhni|seekhna|sikhna|sikhni|tutorial|course|roadmap|learn\s+[a-z0-9+#.-]+)\b/i;
  if (codingLearningPattern.test(lower)) {
    return {
      shouldUseSearch: true,
      intent: "coding_learning",
      topicQuery,
      preferHinglishResources,
    };
  }

  const knowledgeConceptPattern =
    /\b(what is|what are|who is|who invented|who discovered|explain|define|definition|meaning of|how does|how do|why does|why do|difference between|compare|vs|versus|kya hai|kya hota|samjhao|batao|ncert|cbse|icse|jee|neet|upsc|photosynthesis|mitosis|meiosis|osmosis|thermodynamics|relativity|gravity|newton|evolution|ecosystem|atom|molecule|cell|dna|rna|constitution|democracy|history of|geography|biology|chemistry|physics|economics)\b/i;
  if (
    mode === "study" ||
    engineId === "learning" ||
    knowledgeConceptPattern.test(lower)
  ) {
    return {
      shouldUseSearch: true,
      intent: "concept_knowledge",
      topicQuery,
      preferHinglishResources,
    };
  }

  return {
    shouldUseSearch: false,
    intent: "casual",
    topicQuery,
    preferHinglishResources,
  };
}

export function normalizeSourceMetadata(source: GroundingSource): GroundingSource {
  const uri = (source.uri || "").trim();
  const title = (source.title || "").trim() || uri;
  const haystacks = [uri, title];

  let siteName = source.siteName;
  let publisher = source.publisher;
  let kind: "website" | "video" = source.kind || "website";

  for (const rule of KNOWN_PLATFORM_RULES) {
    if (haystacks.some((h) => rule.match.test(h))) {
      siteName = siteName || rule.siteName;
      publisher = publisher || rule.publisher;
      if (rule.kind) kind = rule.kind;
      break;
    }
  }

  const ytId = extractYouTubeVideoId(uri);
  const thumbnailUrl =
    source.thumbnailUrl ||
    (ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : undefined);
  if (ytId) {
    kind = "video";
    siteName = "YouTube";
    publisher = "YouTube";
  }

  if (!siteName) {
    try {
      const host = new URL(uri).hostname.replace(/^www\./i, "");
      if (!host.includes("vertexaisearch.cloud.google.com")) {
        const base = host.split(".")[0] || host;
        siteName = base.charAt(0).toUpperCase() + base.slice(1);
      } else if (title && !/^https?:/i.test(title)) {
        siteName = title;
      } else {
        siteName = "Web Source";
      }
    } catch {
      siteName = "Web Source";
    }
  }

  return {
    ...source,
    title,
    uri,
    kind,
    siteName,
    publisher: publisher || siteName,
    thumbnailUrl,
    sourceOrigin: "web_grounding",
  };
}

function isGroundingRedirectUrl(uri: string): boolean {
  try {
    const host = new URL(uri).hostname.toLowerCase();
    return host === "vertexaisearch.cloud.google.com";
  } catch {
    return false;
  }
}

async function fetchRedirectLocation(
  url: string,
  method: "HEAD" | "GET",
  signal: AbortSignal
): Promise<string | null> {
  const res = await fetch(url, {
    method,
    redirect: "manual",
    signal,
  });
  const location = res.headers.get("location");
  try {
    await res.body?.cancel();
  } catch {
    // ignore stream cancellation errors
  }
  return location;
}

async function resolveSingleGroundingRedirect(
  source: GroundingSource,
  signal?: AbortSignal
): Promise<GroundingSource> {
  if (!isGroundingRedirectUrl(source.uri)) {
    return normalizeSourceMetadata(source);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1600);
  const onParentAbort = () => controller.abort();
  signal?.addEventListener("abort", onParentAbort, { once: true });

  try {
    let location = await fetchRedirectLocation(source.uri, "HEAD", controller.signal);
    if (!location && !controller.signal.aborted) {
      location = await fetchRedirectLocation(source.uri, "GET", controller.signal);
    }

    if (location) {
      const resolvedUrl = new URL(location, source.uri).toString();
      const safety = await validatePublicUrlWithDns(resolvedUrl);
      if (safety.safe) {
        return normalizeSourceMetadata({
          ...source,
          uri: resolvedUrl,
        });
      }
    }
  } catch {
    // Gracefully retain original redirect URI when offline or blocked
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onParentAbort);
  }

  return normalizeSourceMetadata(source);
}

/**
 * Normalizes, safely resolves redirect URLs, and deduplicates strictly live
 * web grounding citations while tracking raw-to-final 0-based index mappings.
 */
export async function enrichSourcesWithIndexMap(params: {
  rawSources: GroundingSource[];
  prompt: string;
  intentResult: SourceIntentResult;
  resolveRedirects?: boolean;
  signal?: AbortSignal;
}): Promise<{
  sources: GroundingSource[];
  rawToEnrichedIndex: Map<number, number>;
}> {
  const validEntries: Array<{ rawIndex: number; source: GroundingSource }> = [];
  (params.rawSources || []).forEach((s, rawIndex) => {
    if (typeof s?.uri === "string" && /^https?:\/\//i.test(s.uri.trim())) {
      validEntries.push({ rawIndex, source: s });
    }
  });

  if (validEntries.length === 0) {
    return { sources: [], rawToEnrichedIndex: new Map() };
  }

  const capped = validEntries.slice(0, 12);
  const normalizedLive = params.resolveRedirects
    ? await Promise.all(
        capped.map(async (entry) => ({
          rawIndex: entry.rawIndex,
          source: await resolveSingleGroundingRedirect(entry.source, params.signal),
        }))
      )
    : capped.map((entry) => ({
        rawIndex: entry.rawIndex,
        source: normalizeSourceMetadata(entry.source),
      }));

  const uriToFinalIndex = new Map<string, number>();
  const rawToEnrichedIndex = new Map<number, number>();
  const finalSources: GroundingSource[] = [];

  for (const entry of normalizedLive) {
    const cleanUri = (entry.source.uri || "").trim();
    if (!/^https?:\/\//i.test(cleanUri)) continue;
    let finalIdx = uriToFinalIndex.get(cleanUri);
    if (finalIdx === undefined) {
      finalIdx = finalSources.length;
      uriToFinalIndex.set(cleanUri, finalIdx);
      finalSources.push(entry.source);
    }
    rawToEnrichedIndex.set(entry.rawIndex, finalIdx);
  }

  return { sources: finalSources, rawToEnrichedIndex };
}

/**
 * Normalizes, safely resolves redirect URLs, and deduplicates strictly live
 * web grounding citations. Never injects static/hardcoded fallback links.
 */
export async function enrichSourcesForQuery(params: {
  rawSources: GroundingSource[];
  prompt: string;
  intentResult: SourceIntentResult;
  resolveRedirects?: boolean;
  signal?: AbortSignal;
}): Promise<GroundingSource[]> {
  const { sources } = await enrichSourcesWithIndexMap(params);
  return sources;
}

const CITATION_STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "about", "what",
  "when", "where", "which", "your", "have", "will", "they", "their", "been",
  "more", "than", "also", "such", "only", "over", "most", "some", "how", "why",
  "youtube", "wikipedia", "video", "tutorial", "guide", "official", "docs",
  "website", "article", "learn", "overview", "introduction",
]);

function extractKeywordTokens(text: string): string[] {
  return (text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !CITATION_STOPWORDS.has(w));
}

function splitMarkdownProtectedRegions(
  markdown: string
): Array<{ text: string; protected: boolean }> {
  const tokens: Array<{ text: string; protected: boolean }> = [];
  const pattern = /(```[\s\S]*?```|`[^`\n]+`|\[[^\]]+\]\([^)]+\)|https?:\/\/\S+)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(markdown)) !== null) {
    if (match.index > lastIdx) {
      tokens.push({ text: markdown.slice(lastIdx, match.index), protected: false });
    }
    tokens.push({ text: match[0], protected: true });
    lastIdx = pattern.lastIndex;
  }

  if (lastIdx < markdown.length) {
    tokens.push({ text: markdown.slice(lastIdx), protected: false });
  }

  return tokens;
}

function formatCitationTag(oneBasedNumbers: number[]): string {
  const uniqueSorted = Array.from(new Set(oneBasedNumbers)).slice(0, 3);
  return uniqueSorted.map((n) => `[${n}]`).join("");
}

/**
 * Attaches Perplexity-style [1], [2] inline citations to grounded claims while
 * preserving fenced code blocks, inline code, links, and existing valid markers.
 */
export function annotateContentWithInlineCitations(params: {
  content: string;
  sources: GroundingSource[];
  groundingSupports?: GroundingSupportSpan[];
  rawToEnrichedIndex?: Map<number, number>;
}): string {
  const content = params.content || "";
  const sources = params.sources || [];
  if (!content.trim() || sources.length === 0) return content;

  // Strip any invalid out-of-range [N] markers or keep valid existing ones
  const existingValidMatches: string[] = content.match(/\[(\d{1,2})\](?!\()/g) ?? [];
  const hasValidExistingCitations = existingValidMatches.some((token) => {
    const num = Number(token.slice(1, -1));
    return num >= 1 && num <= sources.length;
  });

  if (hasValidExistingCitations && (!params.groundingSupports || params.groundingSupports.length === 0)) {
    return content;
  }

  const regions = splitMarkdownProtectedRegions(content);
  let insertedAny = false;

  // 1. Primary path: map Gemini's groundingSupports segments accurately to enriched source indices
  const supports = params.groundingSupports || [];
  if (supports.length > 0) {
    const usedSegments = new Set<string>();

    for (const sup of supports) {
      const seg = (sup.segmentText || "").trim();
      if (seg.length < 8) continue;

      const mappedNums: number[] = [];
      for (const rawIdx of sup.sourceIndices) {
        const enrichedIdx = params.rawToEnrichedIndex
          ? params.rawToEnrichedIndex.get(rawIdx)
          : rawIdx;
        if (
          typeof enrichedIdx === "number" &&
          enrichedIdx >= 0 &&
          enrichedIdx < sources.length
        ) {
          mappedNums.push(enrichedIdx + 1);
        }
      }
      if (mappedNums.length === 0) continue;

      const tag = formatCitationTag(mappedNums);
      const dedupeKey = `${seg.slice(0, 60)}::${tag}`;
      if (usedSegments.has(dedupeKey)) continue;

      // Try locating exact or short suffix/prefix anchor inside unprotected prose
      const candidates = [seg];
      if (seg.length > 40) {
        candidates.push(seg.slice(-Math.min(48, seg.length)).trim());
      }

      let matched = false;
      for (const region of regions) {
        if (region.protected) continue;
        for (const candidate of candidates) {
          if (candidate.length < 8) continue;
          const idx = region.text.indexOf(candidate);
          if (idx === -1) continue;
          const insertPos = idx + candidate.length;
          const afterSlice = region.text.slice(insertPos, insertPos + 16);
          if (/^\s*\[\d{1,2}\]/.test(afterSlice)) {
            matched = true;
            break;
          }
          region.text =
            region.text.slice(0, insertPos) +
            ` ${tag}` +
            region.text.slice(insertPos);
          usedSegments.add(dedupeKey);
          insertedAny = true;
          matched = true;
          break;
        }
        if (matched) break;
      }
    }
  }

  // 2. Conservative fallback when search sources exist but groundingSupports didn't match prose
  if (!insertedAny && !hasValidExistingCitations) {
    const sourceKeywords = sources.map((src) => ({
      keywords: extractKeywordTokens(`${src.title || ""} ${src.siteName || ""}`),
    }));

    for (const region of regions) {
      if (region.protected) continue;
      const lines = region.text.split("\n");
      let changedLine = false;

      const updatedLines = lines.map((line) => {
        const trimmed = line.trim();
        // Skip headings, empty lines, tables, blockquotes, horizontal rules, or short fragments
        if (
          trimmed.length < 35 ||
          trimmed.startsWith("#") ||
          trimmed.startsWith("|") ||
          trimmed.startsWith(">") ||
          /^[-*_]{3,}$/.test(trimmed) ||
          /\[\d{1,2}\]\s*$/.test(trimmed)
        ) {
          return line;
        }

        const lineLower = trimmed.toLowerCase();
        const scored: Array<{ num: number; hits: number }> = [];
        sourceKeywords.forEach((sk, idx) => {
          let hits = 0;
          for (const kw of sk.keywords) {
            if (lineLower.includes(kw)) hits++;
          }
          if (hits >= 2) {
            scored.push({ num: idx + 1, hits });
          }
        });

        if (scored.length === 0) return line;
        scored.sort((a, b) => b.hits - a.hits);
        const tag = formatCitationTag(scored.slice(0, 2).map((s) => s.num));
        changedLine = true;
        insertedAny = true;
        return `${line.replace(/\s+$/, "")} ${tag}`;
      });

      if (changedLine) {
        region.text = updatedLines.join("\n");
      }
    }
  }

  return regions.map((r) => r.text).join("");
}
