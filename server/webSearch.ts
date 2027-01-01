/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { GroundingSource } from "./providers/types.js";

export interface LiveWebSearchResult {
  query: string;
  intent: string;
  sources: GroundingSource[];
  enginesUsed: string[];
  retrievedAt: string;
}

interface ScoredSource extends GroundingSource {
  score: number;
  engine: string;
}

const MAX_RESULTS_DEFAULT = 8;
const PER_ENGINE_TIMEOUT_MS = 3500;

const TECH_QUERY_PATTERN =
  /\b(code|coding|react|next\.?js|vite|vue|angular|svelte|node\.?js|python|typescript|javascript|rust|go|golang|java|sql|postgres|mysql|mongo|docker|kubernetes|aws|api|sdk|llm|ai|model|framework|library|npm|github|bug|error|typescript|css|html|tailwind|prisma|drizzle|benchmark|vs|compare|architecture|database|redis|graphql|rest|ide|agent)\b/i;

const RESEARCH_QUERY_PATTERN =
  /\b(paper|research|study|arxiv|algorithm|theorem|proof|neural|transformer|attention|diffusion|rlhf|benchmark|medicine|clinical|physics|quantum|biology|math|economics|survey|citation|literature)\b/i;

const INDIA_QUERY_PATTERN =
  /\b(india|indian|bharat|rupee|inr|₹|rbi|sebi|nifty|sensex|upi|gst|delhi|mumbai|bangalore|bengaluru|hyderabad|chennai|kolkata|pune|ipl|bcci|isro|hinglish|hindi|kya|kaise|kyun|batao|samjhao|taaza|aaj|2025|2026|scooter|ola|ather|tvs|bajaj)\b/i;

function decodeXmlAndHtml(raw: string): string {
  return (raw || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/\s+/g, " ")
    .trim();
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function getHostnameLabel(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "");
  } catch {
    return "Web Source";
  }
}

function cleanSearchQuery(raw: string): string {
  return (raw || "")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[^\p{L}\p{N}\s.+#:/-]/gu, " ")
    .replace(/\b(please|batao|samjhao|mujhe|mjhe|kya hai|kya hota|latest info|tell me about|search for|look up|fact check|verify)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

async function searchGoogleNewsRss(query: string, indiaLocale: boolean): Promise<ScoredSource[]> {
  const hl = indiaLocale ? "en-IN" : "en-US";
  const gl = indiaLocale ? "IN" : "US";
  const ceid = indiaLocale ? "IN:en" : "US:en";
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=${hl}&gl=${gl}&ceid=${ceid}`;

  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 ImbrisResearch/1.0" },
    signal: AbortSignal.timeout(PER_ENGINE_TIMEOUT_MS),
  });
  if (!res.ok) return [];
  const xml = await res.text();
  const items = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
  const results: ScoredSource[] = [];

  for (let i = 0; i < Math.min(items.length, 6); i++) {
    const item = items[i];
    const titleRaw = item.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "";
    const linkRaw = item.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] || "";
    const descRaw = item.match(/<description[^>]*>([\s\S]*?)<\/description>/i)?.[1] || "";
    const pubDate = item.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1]?.trim() || "";
    const sourceName = item.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] || "";

    const title = decodeXmlAndHtml(titleRaw);
    const link = decodeXmlAndHtml(linkRaw);
    if (!title || !isSafeHttpUrl(link)) continue;

    const cleanDesc = decodeXmlAndHtml(descRaw);
    const publisher = decodeXmlAndHtml(sourceName) || "Google News";
    const snippetParts = [cleanDesc !== title ? cleanDesc : "", pubDate ? `Published: ${pubDate}` : ""]
      .filter(Boolean)
      .join(" · ");

    results.push({
      title,
      uri: link,
      siteName: publisher,
      publisher,
      snippet: snippetParts.slice(0, 260) || title,
      score: 96 - i * 4,
      engine: "google_news",
    });
  }
  return results;
}

async function searchWikipedia(query: string): Promise<ScoredSource[]> {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query
  )}&format=json&srlimit=3`;

  const res = await fetch(url, {
    headers: { "User-Agent": "ImbrisResearch/1.0 (https://imbris.app)" },
    signal: AbortSignal.timeout(PER_ENGINE_TIMEOUT_MS),
  });
  if (!res.ok) return [];
  const data: any = await res.json();
  const hits: any[] = Array.isArray(data?.query?.search) ? data.query.search : [];

  return hits
    .map((h, i): ScoredSource | null => {
      const title = decodeXmlAndHtml(String(h?.title || ""));
      if (!title) return null;
      const uri = `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, "_"))}`;
      const snippet = decodeXmlAndHtml(String(h?.snippet || "")).slice(0, 260);
      return {
        title: `${title} — Wikipedia`,
        uri,
        siteName: "Wikipedia",
        publisher: "Wikimedia Foundation",
        snippet,
        score: 84 - i * 5,
        engine: "wikipedia",
      };
    })
    .filter((x): x is ScoredSource => x !== null);
}

async function searchDuckDuckGoInstant(query: string): Promise<ScoredSource[]> {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
  const res = await fetch(url, {
    headers: { "User-Agent": "ImbrisResearch/1.0" },
    signal: AbortSignal.timeout(2500),
  });
  if (!res.ok) return [];
  const data: any = await res.json();
  const abstract = String(data?.AbstractText || "").trim();
  const abstractUrl = String(data?.AbstractURL || "").trim();
  if (!abstract || !isSafeHttpUrl(abstractUrl)) return [];

  return [
    {
      title: String(data?.Heading || getHostnameLabel(abstractUrl)).trim(),
      uri: abstractUrl,
      siteName: String(data?.AbstractSource || getHostnameLabel(abstractUrl)).trim(),
      publisher: String(data?.AbstractSource || getHostnameLabel(abstractUrl)).trim(),
      snippet: abstract.slice(0, 280),
      score: 90,
      engine: "duckduckgo_instant",
    },
  ];
}

async function searchHackerNews(query: string): Promise<ScoredSource[]> {
  const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&hitsPerPage=4`;
  const res = await fetch(url, {
    headers: { "User-Agent": "ImbrisResearch/1.0" },
    signal: AbortSignal.timeout(PER_ENGINE_TIMEOUT_MS),
  });
  if (!res.ok) return [];
  const data: any = await res.json();
  const hits: any[] = Array.isArray(data?.hits) ? data.hits : [];

  return hits
    .map((h, i): ScoredSource | null => {
      const title = String(h?.title || h?.story_title || "").trim();
      const targetUrl =
        typeof h?.url === "string" && isSafeHttpUrl(h.url)
          ? h.url
          : h?.objectID
            ? `https://news.ycombinator.com/item?id=${encodeURIComponent(String(h.objectID))}`
            : "";
      if (!title || !targetUrl) return null;
      const pts = Number(h?.points || 0);
      const dateStr = typeof h?.created_at === "string" ? h.created_at.slice(0, 10) : "";
      const snippet = [
        dateStr ? `Date: ${dateStr}` : "",
        pts > 0 ? `${pts} HN points` : "",
        h?.num_comments ? `${h.num_comments} comments` : "",
      ]
        .filter(Boolean)
        .join(" · ");

      return {
        title,
        uri: targetUrl,
        siteName: getHostnameLabel(targetUrl),
        publisher: "Hacker News",
        snippet: snippet || title,
        score: 82 - i * 4,
        engine: "hacker_news",
      };
    })
    .filter((x): x is ScoredSource => x !== null);
}

async function searchStackOverflow(query: string): Promise<ScoredSource[]> {
  const url = `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&q=${encodeURIComponent(
    query
  )}&site=stackoverflow&pagesize=3`;
  const res = await fetch(url, {
    headers: { "User-Agent": "ImbrisResearch/1.0" },
    signal: AbortSignal.timeout(PER_ENGINE_TIMEOUT_MS),
  });
  if (!res.ok) return [];
  const data: any = await res.json();
  const items: any[] = Array.isArray(data?.items) ? data.items : [];

  return items
    .map((it, i): ScoredSource | null => {
      const title = decodeXmlAndHtml(String(it?.title || ""));
      const link = String(it?.link || "");
      if (!title || !isSafeHttpUrl(link)) return null;
      const tags = Array.isArray(it?.tags) ? it.tags.slice(0, 4).join(", ") : "";
      const score = Number(it?.score || 0);
      return {
        title,
        uri: link,
        siteName: "Stack Overflow",
        publisher: "Stack Overflow",
        snippet: `Score: ${score}${it?.is_answered ? " · Answered" : ""}${tags ? ` · Tags: ${tags}` : ""}`,
        score: 80 - i * 4,
        engine: "stackoverflow",
      };
    })
    .filter((x): x is ScoredSource => x !== null);
}

async function searchGitHubRepos(query: string): Promise<ScoredSource[]> {
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(
    query
  )}&sort=stars&order=desc&per_page=3`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": "ImbrisResearch/1.0",
      Accept: "application/vnd.github+json",
    },
    signal: AbortSignal.timeout(PER_ENGINE_TIMEOUT_MS),
  });
  if (!res.ok) return [];
  const data: any = await res.json();
  const items: any[] = Array.isArray(data?.items) ? data.items : [];

  return items
    .map((repo, i): ScoredSource | null => {
      const fullName = String(repo?.full_name || "").trim();
      const htmlUrl = String(repo?.html_url || "").trim();
      if (!fullName || !isSafeHttpUrl(htmlUrl)) return null;
      const stars = Number(repo?.stargazers_count || 0);
      const desc = String(repo?.description || "").trim();
      return {
        title: `${fullName} (GitHub)`,
        uri: htmlUrl,
        siteName: "GitHub",
        publisher: "GitHub",
        snippet: `${stars.toLocaleString("en-US")} stars${desc ? ` · ${desc}` : ""}`.slice(0, 260),
        score: 78 - i * 5,
        engine: "github",
      };
    })
    .filter((x): x is ScoredSource => x !== null);
}

async function searchArxiv(query: string): Promise<ScoredSource[]> {
  const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(
    query
  )}&start=0&max_results=3`;
  const res = await fetch(url, {
    headers: { "User-Agent": "ImbrisResearch/1.0" },
    signal: AbortSignal.timeout(PER_ENGINE_TIMEOUT_MS),
  });
  if (!res.ok) return [];
  const xml = await res.text();
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/gi) || [];
  const results: ScoredSource[] = [];

  for (let i = 0; i < Math.min(entries.length, 3); i++) {
    const entry = entries[i];
    const title = decodeXmlAndHtml(entry.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "");
    const idUrl = decodeXmlAndHtml(entry.match(/<id[^>]*>([\s\S]*?)<\/id>/i)?.[1] || "");
    const summary = decodeXmlAndHtml(
      entry.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i)?.[1] || ""
    );
    const published = (entry.match(/<published[^>]*>([\s\S]*?)<\/published>/i)?.[1] || "").slice(
      0,
      10
    );
    if (!title || !isSafeHttpUrl(idUrl)) continue;
    results.push({
      title,
      uri: idUrl,
      siteName: "arXiv",
      publisher: "arXiv.org",
      snippet: `${published ? `${published} · ` : ""}${summary}`.slice(0, 260),
      score: 86 - i * 4,
      engine: "arxiv",
    });
  }
  return results;
}

/**
 * Real-time zero-key multi-source web research engine.
 * Works reliably even when Gemini Google Search grounding hits 429 quota limits.
 */
export async function runLiveWebSearch(params: {
  query: string;
  intent?: string;
  limit?: number;
  trendPulse?: boolean;
  signal?: AbortSignal;
}): Promise<LiveWebSearchResult> {
  const cleanQuery = cleanSearchQuery(params.query);
  const limit = Math.max(1, Math.min(params.limit ?? MAX_RESULTS_DEFAULT, 12));
  const retrievedAt = new Date().toISOString();
  const isTrendPulse = Boolean(params.trendPulse);

  if (!cleanQuery || cleanQuery.length < 2 || params.signal?.aborted) {
    return {
      query: cleanQuery,
      intent: params.intent || "general",
      sources: [],
      enginesUsed: [],
      retrievedAt,
    };
  }

  const isIndia = INDIA_QUERY_PATTERN.test(params.query);
  const isTech = TECH_QUERY_PATTERN.test(cleanQuery) || params.intent === "coding_learning";
  const isResearch = RESEARCH_QUERY_PATTERN.test(cleanQuery) || params.intent === "research";

  const tasks: Array<{ name: string; run: () => Promise<ScoredSource[]> }> = isTrendPulse
    ? [
        { name: "google_news_live", run: () => searchGoogleNewsRss(`${cleanQuery} breaking latest`, isIndia) },
        { name: "social_pulse", run: () => searchGoogleNewsRss(`${cleanQuery} (reaction OR X OR reddit OR launch)`, isIndia) },
        { name: "hacker_news", run: () => searchHackerNews(cleanQuery) },
        { name: "duckduckgo_instant", run: () => searchDuckDuckGoInstant(cleanQuery) },
      ]
    : [
        { name: "google_news", run: () => searchGoogleNewsRss(cleanQuery, isIndia) },
        { name: "wikipedia", run: () => searchWikipedia(cleanQuery) },
        { name: "duckduckgo_instant", run: () => searchDuckDuckGoInstant(cleanQuery) },
      ];

  if (!isTrendPulse && isTech) {
    tasks.push(
      { name: "hacker_news", run: () => searchHackerNews(cleanQuery) },
      { name: "stackoverflow", run: () => searchStackOverflow(cleanQuery) },
      { name: "github", run: () => searchGitHubRepos(cleanQuery) }
    );
  }
  if (!isTrendPulse && isResearch) {
    tasks.push({ name: "arxiv", run: () => searchArxiv(cleanQuery) });
  }

  const settled = await Promise.race([
    Promise.allSettled(tasks.map((t) => t.run())),
    new Promise<PromiseSettledResult<ScoredSource[]>[]>((resolve) =>
      setTimeout(() => resolve([]), 4500)
    ),
  ]);

  const candidates: ScoredSource[] = [];
  const enginesUsed: string[] = [];

  settled.forEach((res, idx) => {
    if (res.status === "fulfilled" && res.value.length > 0) {
      enginesUsed.push(tasks[idx].name);
      candidates.push(...res.value);
    }
  });

  // Deduplicate by normalized URI and rank by score
  const seenUrls = new Set<string>();
  const deduped = candidates
    .sort((a, b) => b.score - a.score)
    .filter((src) => {
      const normalized = src.uri.split("#")[0].replace(/\/$/, "").toLowerCase();
      if (seenUrls.has(normalized)) return false;
      seenUrls.add(normalized);
      return true;
    })
    .slice(0, limit);

  const sources: GroundingSource[] = deduped.map(({ score: _score, engine: _engine, ...rest }) => rest);

  return {
    query: cleanQuery,
    intent: params.intent || (isResearch ? "research" : isTech ? "coding_learning" : "news_factual"),
    sources,
    enginesUsed,
    retrievedAt,
  };
}

/**
 * Formats live retrieved web sources into a clean numbered grounding context block
 * so the model cites verified real URLs inline with [1], [2], etc.
 */
export function formatLiveWebContextForPrompt(
  result: LiveWebSearchResult,
  options?: { trendPulse?: boolean }
): string {
  if (!result.sources || result.sources.length === 0) return "";
  const lines = result.sources.map((src, idx) => {
    const label = src.publisher || src.siteName || getHostnameLabel(src.uri);
    const snippet = (src.snippet || "").replace(/\s+/g, " ").trim();
    return `[${idx + 1}] ${src.title} (${label})\n    URL: ${src.uri}${
      snippet ? `\n    Snippet: ${snippet}` : ""
    }`;
  });

  if (options?.trendPulse) {
    return `\n\n[LIVE TREND PULSE — BREAKING NEWS & COMMUNITY BUZZ — Retrieved ${result.retrievedAt.slice(0, 16)}Z via ${
      result.enginesUsed.join(", ") || "live web"
    }]:\n${lines.join("\n")}\n\nTREND PULSE RULES:\n- Lead with a crisp bullet summary of the freshest updates, key reactions, and prevailing sentiment across the verified sources above.\n- Distinguish confirmed facts from early community reactions or rumors.\n- Cite supporting sources inline using bracketed numbers like [1] or [2].\n- Never fabricate X posts, usernames, quotes, or timestamps not present in the sources above.`;
  }

  return `\n\n[LIVE WEB RESEARCH SOURCES — Retrieved ${result.retrievedAt.slice(0, 10)} via ${
    result.enginesUsed.join(", ") || "web"
  }]:\n${lines.join("\n")}\n\nCITATION RULES:\n- Ground factual, time-sensitive, and market claims strictly in the sources above whenever relevant.\n- Cite supporting sources inline using bracketed numbers like [1] or [2] matching the list above.\n- Never fabricate URLs, statistics, dates, or citations beyond what is verified in these sources or the user's input.\n- If the retrieved snippets do not fully confirm a specific detail (such as exact current pricing), say so plainly.`;
}
