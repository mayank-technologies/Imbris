/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { orchestrateGenerate } from "./aiOrchestrator.js";
import { extractJsonFromText } from "./providers/shared.js";
import {
  getPersona,
  type PersonaAccent,
  type PersonaTone,
} from "./personaStore.js";
import { getRagDocumentContent, searchRagChunks } from "./ragEngine.js";
import {
  generateShortId,
  readJsonStore,
  writeJsonStoreAtomic,
} from "./workspaceStore.js";

export interface CouncilDebaterSnapshot {
  id: string;
  name: string;
  tone: PersonaTone;
  accent: PersonaAccent;
  roleSummary: string;
  instructions: string;
  attachedDocIds: string[];
  source: "custom" | "builtin";
}

export interface CouncilDebaterPublic {
  id: string;
  name: string;
  tone: PersonaTone;
  accent: PersonaAccent;
  roleSummary: string;
  source: "custom" | "builtin";
}

export interface CouncilTurn {
  debaterId: string;
  speaker: string;
  stance: string;
  points: string[];
  target?: string;
}

export interface CouncilVerdict {
  headline: string;
  recommendation: string;
  why: string[];
  biggestRisk: string;
  nextStep: string;
  tradeOffs: Array<{
    criterion: string;
    scores: Record<string, string>;
  }>;
}

export interface CouncilDebateRecord {
  id: string;
  owner: string;
  question: string;
  context: string;
  language: "en-IN" | "hi-IN" | "en-US";
  debaters: CouncilDebaterPublic[];
  round1: CouncilTurn[];
  round2: CouncilTurn[];
  verdict: CouncilVerdict;
  createdAt: string;
}

export const BUILTIN_COUNCIL_ARCHETYPES: CouncilDebaterSnapshot[] = [
  {
    id: "builtin_risk",
    name: "Risk Analyst",
    tone: "strict",
    accent: "navy",
    roleSummary: "Stress-tests downside risks, blind spots, and failure modes.",
    instructions:
      "You ruthlessly evaluate downside risk, opportunity cost, reversibility, and worst-case scenarios. Demand evidence before optimism.",
    attachedDocIds: [],
    source: "builtin",
  },
  {
    id: "builtin_growth",
    name: "Growth Strategist",
    tone: "executive",
    accent: "terracotta",
    roleSummary: "Spots asymmetric upside, speed, and long-term leverage.",
    instructions:
      "You focus on upside potential, compounding advantage, momentum, and asymmetric bets that unlock bigger future options.",
    attachedDocIds: [],
    source: "builtin",
  },
  {
    id: "builtin_pragmatist",
    name: "Budget Pragmatist",
    tone: "concise",
    accent: "forest",
    roleSummary: "Grounds choices in cash flow, time budget, and execution reality.",
    instructions:
      "You optimize for practical constraints: money, runway, daily bandwidth, energy, and the smallest testable step before committing fully.",
    attachedDocIds: [],
    source: "builtin",
  },
];

const COUNCIL_DB_FILE = "imbris_council_db.json";
const MAX_DEBATES_PER_OWNER = 30;

function loadDebates(): CouncilDebateRecord[] {
  const data = readJsonStore<{ debates: CouncilDebateRecord[] }>(COUNCIL_DB_FILE, {
    debates: [],
  });
  return Array.isArray(data.debates) ? data.debates : [];
}

function saveDebates(debates: CouncilDebateRecord[]): void {
  writeJsonStoreAtomic(COUNCIL_DB_FILE, { debates });
}

export function listCouncilDebates(owner: string): CouncilDebateRecord[] {
  return loadDebates()
    .filter((d) => d.owner === owner)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function deleteCouncilDebate(owner: string, id: string): boolean {
  const all = loadDebates();
  const next = all.filter((d) => !(d.owner === owner && d.id === id));
  if (next.length === all.length) return false;
  saveDebates(next);
  return true;
}

function toStrArr(v: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => String(x || "").trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function getLangInstruction(lang: "en-IN" | "hi-IN" | "en-US"): string {
  if (lang === "hi-IN") {
    return "Write all debate arguments, rebuttals, and verdict in natural conversational Hinglish (Roman script, keeping technical/business terms in English).";
  }
  if (lang === "en-IN") {
    return "Write in crisp, direct Indian English.";
  }
  return "Write in crisp, direct American English.";
}

function resolveDebaters(owner: string, ids: string[]): CouncilDebaterSnapshot[] {
  const out: CouncilDebaterSnapshot[] = [];
  const seen = new Set<string>();
  for (const rawId of ids) {
    const id = String(rawId || "").trim();
    if (!id || seen.has(id)) continue;
    const builtin = BUILTIN_COUNCIL_ARCHETYPES.find((b) => b.id === id);
    if (builtin) {
      seen.add(id);
      out.push(builtin);
    } else {
      const custom = getPersona(owner, id);
      if (custom) {
        seen.add(id);
        out.push({
          id: custom.id,
          name: custom.name,
          tone: custom.tone,
          accent: custom.accent,
          roleSummary: custom.description || `Custom persona (${custom.tone} tone)`,
          instructions: custom.instructions.slice(0, 800),
          attachedDocIds: custom.attachedDocIds || [],
          source: "custom",
        });
      }
    }
    if (out.length >= 3) break;
  }
  return out;
}

function buildPersonaKnowledgeSnippet(
  owner: string,
  debaters: CouncilDebaterSnapshot[],
  question: string
): string {
  const docIds = Array.from(
    new Set(debaters.flatMap((d) => d.attachedDocIds || []))
  ).slice(0, 4);
  if (docIds.length === 0) return "";
  const hits = searchRagChunks({
    owner,
    query: question,
    docIds,
    topK: 4,
  });
  if (hits.length > 0) {
    return `\n\nRELEVANT ATTACHED DOCUMENT EXCERPTS:\n${hits
      .map((h) => `[${h.citationLabel}] ${h.snippet.slice(0, 450)}`)
      .join("\n---\n")}`;
  }
  const excerpts: string[] = [];
  for (const did of docIds.slice(0, 2)) {
    const d = getRagDocumentContent(owner, did, 1200);
    if (d && d.text) excerpts.push(`${d.document.title}: ${d.text.slice(0, 800)}`);
  }
  return excerpts.length > 0
    ? `\n\nATTACHED DOCUMENT CONTEXT:\n${excerpts.join("\n---\n")}`
    : "";
}

export async function runCouncilDebate(params: {
  owner: string;
  question: string;
  context?: string;
  debaterIds: string[];
  language?: "en-IN" | "hi-IN" | "en-US";
}): Promise<{
  status: number;
  payload:
    | { ok: true; debate: CouncilDebateRecord; modelUsed?: string }
    | { ok: false; error: string };
}> {
  const question = String(params.question || "").trim().slice(0, 700);
  if (question.length < 10) {
    return {
      status: 400,
      payload: {
        ok: false,
        error: "Please write a clear decision question (at least 10 characters).",
      },
    };
  }

  const debaters = resolveDebaters(params.owner, params.debaterIds || []);
  if (debaters.length < 2) {
    return {
      status: 400,
      payload: {
        ok: false,
        error: "Select 2 or 3 personas to run an AI Council debate.",
      },
    };
  }

  const context = String(params.context || "").trim().slice(0, 1800);
  const language: "en-IN" | "hi-IN" | "en-US" =
    params.language === "hi-IN" || params.language === "en-US"
      ? params.language
      : "en-IN";
  const langRule = getLangInstruction(language);
  const docContext = buildPersonaKnowledgeSnippet(params.owner, debaters, question);

  const rosterBlock = debaters
    .map(
      (d, i) =>
        `${i + 1}. ID="${d.id}" | NAME="${d.name}" | TONE="${d.tone}" | ROLE: ${d.roleSummary} | DIRECTIVES: ${d.instructions}`
    )
    .join("\n");

  // Round 1: Opening stances (distinct, opinionated, non-sycophantic)
  const r1Res = await orchestrateGenerate({
    taskType: "chat",
    mode: "general",
    thinkingDepth: "medium",
    systemInstruction:
      "You moderate a structured, sharp multi-persona decision council. Each persona must argue honestly from its distinct role—avoid generic middle-ground answers. Output ONLY valid JSON.",
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `Run ROUND 1 (Opening Positions) for this decision council.
${langRule}

QUESTION: ${question}
${context ? `EXTRA CONTEXT: ${context}\n` : ""}${docContext}

COUNCIL MEMBERS:
${rosterBlock}

Return STRICT JSON:
{
  "round1": [
    {
      "debaterId": "exact ID from roster",
      "speaker": "exact NAME from roster",
      "stance": "Sharp 1-sentence opening stance (max 24 words)",
      "points": ["2 to 3 crisp, specific arguments backing this stance"]
    }
  ]
}
Include every council member exactly once.`,
          },
        ],
      },
    ],
  });

  const r1Parsed = extractJsonFromText<any>(r1Res.text || "", null);
  const rawRound1 = Array.isArray(r1Parsed?.round1) ? r1Parsed.round1 : [];
  const round1: CouncilTurn[] = debaters.map((d) => {
    const match = rawRound1.find(
      (t: any) => t?.debaterId === d.id || String(t?.speaker || "").toLowerCase() === d.name.toLowerCase()
    );
    return {
      debaterId: d.id,
      speaker: d.name,
      stance: String(match?.stance || `${d.name} focuses on ${d.roleSummary}`)
        .trim()
        .slice(0, 260),
      points: toStrArr(match?.points, 3, 240),
    };
  });

  if (round1.every((t) => t.points.length === 0)) {
    return {
      status: 502,
      payload: {
        ok: false,
        error: "Could not generate Round 1 opening arguments. Please retry.",
      },
    };
  }

  // Round 2: Direct cross-rebuttals referencing Round 1 + Neutral Verdict & Trade-Off Matrix
  const r2Res = await orchestrateGenerate({
    taskType: "chat",
    mode: "general",
    thinkingDepth: "medium",
    systemInstruction:
      "You run Round 2 (direct rebuttals) and then deliver an objective, practical Chair's Verdict with a concrete trade-off matrix. Each debater must directly challenge at least one specific claim made by an opponent in Round 1. Output ONLY valid JSON.",
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `Continue the decision council into ROUND 2 (Direct Rebuttals) and FINAL VERDICT.
${langRule}

QUESTION: ${question}
${context ? `EXTRA CONTEXT: ${context}\n` : ""}
ROUND 1 POSITIONS:
${JSON.stringify(round1)}

COUNCIL MEMBERS:
${rosterBlock}

Return STRICT JSON:
{
  "round2": [
    {
      "debaterId": "exact ID from roster",
      "speaker": "exact NAME from roster",
      "target": "Name of opponent challenged",
      "stance": "1-sentence counter-punch or refined position",
      "points": ["2 crisp rebuttal points directly addressing the opponent's Round 1 claim"]
    }
  ],
  "verdict": {
    "headline": "Sharp 1-line decision headline",
    "recommendation": "Clear balanced recommendation (2-3 sentences)",
    "why": ["3 concrete reasons synthesizing the best points from both rounds"],
    "biggestRisk": "Single biggest failure risk to watch out for",
    "nextStep": "Smallest practical action the user can take in the next 48 hours",
    "tradeOffs": [
      {
        "criterion": "Criterion name (e.g. Risk, Upside, Cost, Speed)",
        "scores": {
          "<exact debater NAME>": "Concise 2-4 word assessment"
        }
      }
    ]
  }
}
Provide 4 trade-off criteria rows covering every council member.`,
          },
        ],
      },
    ],
  });

  const r2Parsed = extractJsonFromText<any>(r2Res.text || "", null);
  const rawRound2 = Array.isArray(r2Parsed?.round2) ? r2Parsed.round2 : [];
  const round2: CouncilTurn[] = debaters.map((d) => {
    const match = rawRound2.find(
      (t: any) => t?.debaterId === d.id || String(t?.speaker || "").toLowerCase() === d.name.toLowerCase()
    );
    const fallbackTarget = debaters.find((x) => x.id !== d.id)?.name || "";
    return {
      debaterId: d.id,
      speaker: d.name,
      target: String(match?.target || fallbackTarget).trim().slice(0, 60),
      stance: String(match?.stance || "Rebuttal summary").trim().slice(0, 260),
      points: toStrArr(match?.points, 3, 240),
    };
  });

  const v = r2Parsed?.verdict || {};
  const rawTradeOffs = Array.isArray(v?.tradeOffs) ? v.tradeOffs : [];
  const tradeOffs = rawTradeOffs
    .slice(0, 5)
    .map((row: any) => {
      const scores: Record<string, string> = {};
      const srcScores = row?.scores && typeof row.scores === "object" ? row.scores : {};
      for (const d of debaters) {
        scores[d.name] = String(srcScores[d.name] || "—").trim().slice(0, 48);
      }
      return {
        criterion: String(row?.criterion || "Factor").trim().slice(0, 48),
        scores,
      };
    })
    .filter((r: any) => r.criterion);

  const verdict: CouncilVerdict = {
    headline: String(v?.headline || "Council synthesis ready").trim().slice(0, 180),
    recommendation: String(
      v?.recommendation || "Weigh the highest-leverage risk before committing fully."
    )
      .trim()
      .slice(0, 560),
    why: toStrArr(v?.why, 4, 220),
    biggestRisk: String(v?.biggestRisk || "Unexamined assumptions during execution.")
      .trim()
      .slice(0, 240),
    nextStep: String(v?.nextStep || "Run a small, reversible 1-week test first.")
      .trim()
      .slice(0, 240),
    tradeOffs,
  };

  const record: CouncilDebateRecord = {
    id: generateShortId("cnc"),
    owner: params.owner,
    question,
    context,
    language,
    debaters: debaters.map((d) => ({
      id: d.id,
      name: d.name,
      tone: d.tone,
      accent: d.accent,
      roleSummary: d.roleSummary,
      source: d.source,
    })),
    round1,
    round2,
    verdict,
    createdAt: new Date().toISOString(),
  };

  let all = loadDebates();
  all.unshift(record);
  const mine = all.filter((d) => d.owner === params.owner);
  if (mine.length > MAX_DEBATES_PER_OWNER) {
    const keepIds = new Set(mine.slice(0, MAX_DEBATES_PER_OWNER).map((d) => d.id));
    all = all.filter((d) => d.owner !== params.owner || keepIds.has(d.id));
  }
  saveDebates(all);

  return {
    status: 200,
    payload: {
      ok: true,
      debate: record,
      modelUsed: r2Res.model || r1Res.model,
    },
  };
}
