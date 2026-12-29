/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express from "express";
import { orchestrateGenerate } from "./aiOrchestrator.js";
import { extractJsonFromText } from "./providers/shared.js";
import {
  generateShortId,
  readJsonStore,
  resolveWorkspaceOwner,
  writeJsonStoreAtomic,
} from "./workspaceStore.js";
import {
  MAX_UPLOAD_BYTES,
  parseUploadedDocument,
} from "./officeParser.js";
import {
  deleteRagDocument,
  indexRagDocument,
  listRagDocuments,
  searchRagChunks,
} from "./ragEngine.js";
import {
  cancelCoworkJob,
  createScheduledTask,
  deleteCoworkJob,
  deleteScheduledTask,
  enqueueCoworkJob,
  getUnreadAutomationCount,
  listCoworkJobs,
  listScheduledTasks,
  markAllCoworkRead,
  retryCoworkJob,
  triggerScheduledTaskNow,
  updateScheduledTask,
} from "./automationEngine.js";
import { organizeMemoriesFromMessages } from "./memoryOrganizer.js";
import {
  createPersona,
  deletePersona,
  listPersonas,
  pruneDocFromPersonas,
  updatePersona,
} from "./personaStore.js";
import {
  deleteRagStudyPack,
  generateRagStudyPack,
  listRagStudyPacks,
  saveRagStudyPackProgress,
} from "./ragStudyPackService.js";
import {
  BUILTIN_COUNCIL_ARCHETYPES,
  deleteCouncilDebate,
  listCouncilDebates,
  runCouncilDebate,
} from "./councilService.js";
import {
  deleteWeakSpot,
  generateWeakSpotRecoveryDrill,
  listWeakSpots,
  logWeakSpot,
  pruneWeakSpotsForDoc,
  resolveWeakSpotByTag,
  setWeakSpotResolved,
} from "./weakSpotService.js";
import {
  deleteVoiceStudioCapture,
  listVoiceStudioCaptures,
  toggleVoiceStudioActionItem,
  transformRawThought,
} from "./voiceStudioService.js";

export type WorkspaceArtifactKind = "sheet" | "slides" | "doc" | "whiteboard" | "notebook";

export interface SavedWorkspaceRecord {
  id: string;
  owner: string;
  sessionId?: string;
  kind: WorkspaceArtifactKind;
  title: string;
  payload: Record<string, any>;
  spaceId?: string | null;
  createdAt: string;
  updatedAt: string;
}

const WORKSPACES_DB_FILE = "imbris_workspaces_db.json";
const MAX_WORKSPACES_PER_OWNER = 100;

function loadWorkspaces(): SavedWorkspaceRecord[] {
  const data = readJsonStore<{ workspaces: SavedWorkspaceRecord[] }>(WORKSPACES_DB_FILE, {
    workspaces: [],
  });
  return Array.isArray(data.workspaces) ? data.workspaces : [];
}

function saveWorkspaces(workspaces: SavedWorkspaceRecord[]): void {
  writeJsonStoreAtomic(WORKSPACES_DB_FILE, { workspaces });
}

function decodeBase64File(raw: unknown): Buffer {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new Error("File content is required.");
  }
  const cleaned = raw.includes(",") ? raw.split(",")[1] : raw;
  const buf = Buffer.from(cleaned.trim(), "base64");
  if (buf.length === 0) throw new Error("Empty file payload.");
  if (buf.length > MAX_UPLOAD_BYTES) throw new Error("File exceeds the 10 MB limit.");
  return buf;
}

function buildAiDraftPrompt(params: {
  kind: WorkspaceArtifactKind;
  instruction: string;
  currentPayload?: Record<string, any>;
}): { system: string; user: string } {
  const currentJson = params.currentPayload
    ? JSON.stringify(params.currentPayload).slice(0, 7000)
    : "{}";

  if (params.kind === "sheet") {
    return {
      system:
        "You are an expert spreadsheet analyst. Output ONLY valid JSON matching the exact schema requested.",
      user: `Update or create a structured multi-sheet workbook based on the instruction.
Use real Excel-compatible formulas (=SUM(B2:B5), =AVERAGE(C2:C5), =B2*C2) where calculated totals make sense.

INSTRUCTION: ${params.instruction}
CURRENT WORKBOOK JSON: ${currentJson}

Return STRICT JSON:
{
  "title": "Short workbook title",
  "activeSheetIndex": 0,
  "sheets": [
    {
      "name": "Sheet Name",
      "rows": [["Header 1", "Header 2", "Total"], ["Row 1", "100", "=B2*1.18"]]
    }
  ]
}`,
    };
  }

  if (params.kind === "slides") {
    return {
      system:
        "You are an executive presentation designer. Output ONLY crisp, punchy slide decks in valid JSON.",
      user: `Create or refine a presentation deck based on the instruction. Keep bullets sharp (max 14 words each, 3-5 per slide).

INSTRUCTION: ${params.instruction}
CURRENT DECK JSON: ${currentJson}

Return STRICT JSON:
{
  "deckTitle": "Presentation Title",
  "theme": "paper" | "charcoal" | "slate" | "sand",
  "slides": [
    {
      "id": "s1",
      "layout": "title" | "content" | "two-column" | "quote",
      "title": "Slide Title",
      "subtitle": "Optional subtitle for title slide",
      "bullets": ["Point 1", "Point 2", "Point 3"],
      "notes": "Concise speaker notes"
    }
  ]
}`,
    };
  }

  if (params.kind === "doc") {
    return {
      system:
        "You are a senior editorial writer. Output ONLY valid JSON containing polished semantic HTML suitable for a refined document.",
      user: `Draft or edit this Word-ready document according to the instruction. Use semantic HTML tags only (<h1>, <h2>, <h3>, <p>, <ul>, <ol>, <li>, <blockquote>, <table>, <thead>, <tbody>, <tr>, <th>, <td>, <strong>, <em>). Never include <script> or inline event handlers.

INSTRUCTION: ${params.instruction}
CURRENT DOCUMENT JSON: ${currentJson}

Return STRICT JSON:
{
  "title": "Document Title",
  "html": "<h1>Title</h1><p>Polished body content...</p>",
  "markdown": "Plain markdown version"
}`,
    };
  }

  if (params.kind === "whiteboard") {
    return {
      system:
        "You are a systems architect creating clear visual diagrams on a 2D whiteboard. Output ONLY valid JSON with non-overlapping coordinates.",
      user: `Generate clean editable whiteboard nodes and connectors arranged neatly on a 1000x620 board.

INSTRUCTION: ${params.instruction}
CURRENT BOARD JSON: ${currentJson}

Return STRICT JSON:
{
  "title": "Board Title",
  "nodes": [
    {
      "id": "n1",
      "type": "sticky" | "rect" | "diamond" | "text",
      "x": 80,
      "y": 120,
      "w": 190,
      "h": 92,
      "text": "Concise label",
      "color": "#F6E7B4" | "#DCE8F7" | "#E3F0DF" | "#F5DDD4" | "#ECEAE4"
    }
  ],
  "edges": [
    { "id": "e1", "from": "n1", "to": "n2", "label": "Optional short label" }
  ],
  "paths": []
}`,
    };
  }

  // notebook
  return {
    system:
      "You are a data science educator building clean Jupyter (.ipynb) notebooks. Output ONLY valid JSON.",
    user: `Create or edit a structured Jupyter notebook mixing clear markdown explanations and clean code cells (use JavaScript for runnable cells in Imbris or Python for standard Jupyter export).

INSTRUCTION: ${params.instruction}
CURRENT NOTEBOOK JSON: ${currentJson}

Return STRICT JSON:
{
  "notebookTitle": "Notebook Title",
  "kernel": "JavaScript Sandbox / Python 3 Export",
  "cells": [
    { "id": "c1", "type": "markdown", "language": "markdown", "source": "# Heading\\nExplanation...", "outputs": [] },
    { "id": "c2", "type": "code", "language": "javascript", "source": "const data = [10, 20, 30];\\nconsole.log('Sum:', data.reduce((a,b)=>a+b,0));", "outputs": [] }
  ]
}`,
  };
}

export function createWorkspaceRouter(rateLimiter: express.RequestHandler): express.Router {
  const router = express.Router();

  // ---- Workspace Artifacts CRUD ----
  router.get("/workspaces/artifacts", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const items = loadWorkspaces()
      .filter((w) => w.owner === owner)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    res.json({ ok: true, artifacts: items });
  });

  router.post("/workspaces/artifacts", rateLimiter, (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const { kind, title, payload, sessionId, spaceId } = req.body || {};
    const validKinds = new Set(["sheet", "slides", "doc", "whiteboard", "notebook"]);
    if (!validKinds.has(kind)) {
      return res.status(400).json({ ok: false, error: "Invalid workspace kind." });
    }
    const items = loadWorkspaces();
    const ownerCount = items.filter((w) => w.owner === owner).length;
    if (ownerCount >= MAX_WORKSPACES_PER_OWNER) {
      return res.status(400).json({ ok: false, error: "Workspace limit reached (100 files)." });
    }
    const now = new Date().toISOString();
    const record: SavedWorkspaceRecord = {
      id: generateShortId("ws"),
      owner,
      sessionId: typeof sessionId === "string" ? sessionId : undefined,
      kind,
      title: String(title || `Untitled ${kind}`).trim().slice(0, 90),
      payload: payload && typeof payload === "object" ? payload : {},
      spaceId: typeof spaceId === "string" ? spaceId : null,
      createdAt: now,
      updatedAt: now,
    };
    items.unshift(record);
    saveWorkspaces(items);
    res.json({ ok: true, artifact: record });
  });

  router.put("/workspaces/artifacts/:id", rateLimiter, (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const items = loadWorkspaces();
    const found = items.find((w) => w.owner === owner && w.id === req.params.id);
    if (!found) {
      return res.status(404).json({ ok: false, error: "Workspace artifact not found." });
    }
    if (typeof req.body?.title === "string") {
      found.title = req.body.title.trim().slice(0, 90) || found.title;
    }
    if (req.body?.payload && typeof req.body.payload === "object") {
      found.payload = req.body.payload;
    }
    found.updatedAt = new Date().toISOString();
    saveWorkspaces(items);
    res.json({ ok: true, artifact: found });
  });

  router.delete("/workspaces/artifacts/:id", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const items = loadWorkspaces();
    const next = items.filter((w) => !(w.owner === owner && w.id === req.params.id));
    if (next.length === items.length) {
      return res.status(404).json({ ok: false, error: "Not found." });
    }
    saveWorkspaces(next);
    res.json({ ok: true });
  });

  // ---- Multi-Format Office Upload (opens in Canvas + optional RAG index) ----
  router.post("/workspaces/upload", rateLimiter, async (req, res) => {
    try {
      const owner = resolveWorkspaceOwner(req);
      const filename = String(req.body?.filename || "document");
      const buffer = decodeBase64File(req.body?.dataBase64);
      const alsoIndexRag = req.body?.indexRag !== false;
      const spaceId = typeof req.body?.spaceId === "string" ? req.body.spaceId : null;

      const parsed = await parseUploadedDocument({ filename, buffer });

      let ragDoc = null;
      if (alsoIndexRag && parsed.segments.length > 0) {
        ragDoc = indexRagDocument({
          owner,
          spaceId,
          title: parsed.title,
          fileType: parsed.fileType,
          sizeBytes: buffer.length,
          segments: parsed.segments,
        });
      }

      let workspaceKind: WorkspaceArtifactKind | null = null;
      if (parsed.fileType === "xlsx" || parsed.fileType === "csv") workspaceKind = "sheet";
      else if (parsed.fileType === "pptx") workspaceKind = "slides";
      else if (parsed.fileType === "docx" || parsed.fileType === "markdown") workspaceKind = "doc";
      else if (parsed.fileType === "ipynb") workspaceKind = "notebook";

      let artifact: SavedWorkspaceRecord | null = null;
      if (workspaceKind && parsed.workspacePayload) {
        const items = loadWorkspaces();
        const now = new Date().toISOString();
        artifact = {
          id: generateShortId("ws"),
          owner,
          kind: workspaceKind,
          title: parsed.title.replace(/\.[^.]+$/, "") || parsed.title,
          payload: parsed.workspacePayload,
          spaceId,
          createdAt: now,
          updatedAt: now,
        };
        items.unshift(artifact);
        saveWorkspaces(items);
      }

      res.json({
        ok: true,
        parsed: {
          title: parsed.title,
          fileType: parsed.fileType,
          pageOrUnitCount: parsed.pageOrUnitCount,
        },
        artifact,
        ragDocument: ragDoc,
      });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || "Failed to process uploaded file." });
    }
  });

  // ---- AI Draft / Refine for any of the 5 Canvas types ----
  router.post("/workspaces/ai-draft", rateLimiter, async (req, res) => {
    try {
      const { kind, instruction, currentPayload } = req.body || {};
      const validKinds = new Set(["sheet", "slides", "doc", "whiteboard", "notebook"]);
      if (!validKinds.has(kind)) {
        return res.status(400).json({ ok: false, error: "Invalid workspace kind." });
      }
      const cleanInstruction = String(instruction || "").trim().slice(0, 2500);
      if (!cleanInstruction) {
        return res.status(400).json({ ok: false, error: "Please enter an instruction." });
      }

      const promptSpec = buildAiDraftPrompt({
        kind,
        instruction: cleanInstruction,
        currentPayload,
      });

      const aiRes = await orchestrateGenerate({
        taskType: "chat",
        mode: "general",
        contents: [{ role: "user", parts: [{ text: promptSpec.user }] }],
        systemInstruction: promptSpec.system,
        thinkingDepth: "medium",
      });

      const parsed = extractJsonFromText(aiRes.text || "");
      if (!parsed || typeof parsed !== "object") {
        return res.status(502).json({
          ok: false,
          error: "AI returned an unreadable structure. Please try again with a clearer prompt.",
        });
      }

      res.json({
        ok: true,
        payload: parsed,
        modelUsed: aiRes.model,
        providerUsed: aiRes.provider,
      });
    } catch (err: any) {
      res.status(500).json({
        ok: false,
        error: err?.message || "Failed to draft workspace content.",
      });
    }
  });

  router.post("/workspaces/sheet-insights", rateLimiter, async (req, res) => {
    try {
      const { sheetName, rowCount, columnCount, missingCells, duplicateRows, profiles, chartSummary, question } = req.body || {};
      const safeSheet = String(sheetName || "Sheet").slice(0, 120);
      const compactStats = JSON.stringify({
        sheetName: safeSheet,
        rowCount: Number(rowCount || 0),
        columnCount: Number(columnCount || 0),
        missingCells: Number(missingCells || 0),
        duplicateRows: Number(duplicateRows || 0),
        profiles: Array.isArray(profiles) ? profiles.slice(0, 16) : [],
        chartSummary: chartSummary && typeof chartSummary === "object" ? chartSummary : null,
      }).slice(0, 6500);
      const userQuestion = String(question || "").trim().slice(0, 400);

      const aiRes = await orchestrateGenerate({
        taskType: "chat",
        mode: "general",
        thinkingDepth: "medium",
        systemInstruction:
          "You are a concise data analyst. Base every number STRICTLY on the provided computed statistics JSON—never invent numbers. Output ONLY valid JSON.",
        contents: [
          {
            role: "user",
            parts: [
              {
                text: `Analyze this spreadsheet profile and write sharp, actionable findings.
${userQuestion ? `FOCUS QUESTION: ${userQuestion}\n` : ""}COMPUTED STATS JSON: ${compactStats}

Return STRICT JSON:
{
  "headline": "One sharp summary sentence citing real figures",
  "insights": ["3 to 5 concise data-backed observations"],
  "anomalies": ["0 to 3 data quality issues or outliers found in stats"],
  "nextSteps": ["2 to 3 practical actions or chart checks to run next"]
}`,
              },
            ],
          },
        ],
      });

      const parsed = extractJsonFromText(aiRes.text || "");
      if (!parsed || typeof parsed !== "object") {
        return res.status(502).json({
          ok: false,
          error: "Could not parse AI insight response. Please try again.",
        });
      }

      const toStrArr = (v: unknown, max: number) =>
        Array.isArray(v)
          ? v.map((x) => String(x || "").trim()).filter(Boolean).slice(0, max)
          : [];

      res.json({
        ok: true,
        headline: String(parsed.headline || "Analysis complete").slice(0, 260),
        insights: toStrArr(parsed.insights, 6),
        anomalies: toStrArr(parsed.anomalies, 4),
        nextSteps: toStrArr(parsed.nextSteps, 4),
        modelUsed: aiRes.model,
      });
    } catch (err: any) {
      res.status(500).json({
        ok: false,
        error: err?.message || "Failed to generate sheet insights.",
      });
    }
  });

  // ---- Semantic RAG Endpoints ----
  router.get("/rag/documents", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const spaceId = typeof req.query.spaceId === "string" ? req.query.spaceId : undefined;
    res.json({ ok: true, documents: listRagDocuments(owner, spaceId) });
  });

  router.post("/rag/upload", rateLimiter, async (req, res) => {
    try {
      const owner = resolveWorkspaceOwner(req);
      const filename = String(req.body?.filename || "document.txt");
      const buffer = decodeBase64File(req.body?.dataBase64);
      const spaceId = typeof req.body?.spaceId === "string" ? req.body.spaceId : null;

      const parsed = await parseUploadedDocument({ filename, buffer });
      const doc = indexRagDocument({
        owner,
        spaceId,
        title: parsed.title,
        fileType: parsed.fileType,
        sizeBytes: buffer.length,
        segments: parsed.segments,
      });
      res.json({ ok: true, document: doc });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || "RAG indexing failed." });
    }
  });

  router.post("/rag/search", rateLimiter, (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const query = String(req.body?.query || "").trim();
    const spaceId = typeof req.body?.spaceId === "string" ? req.body.spaceId : null;
    const topK = Number(req.body?.topK || 6);
    const matches = searchRagChunks({ owner, query, spaceId, topK });
    res.json({ ok: true, matches });
  });

  router.delete("/rag/documents/:id", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const deleted = deleteRagDocument(owner, req.params.id);
    if (!deleted) return res.status(404).json({ ok: false, error: "Document not found." });
    deleteRagStudyPack(owner, req.params.id);
    pruneDocFromPersonas(owner, req.params.id);
    pruneWeakSpotsForDoc(owner, req.params.id);
    res.json({ ok: true });
  });

  // ---- RAG Study Pack Endpoints ----
  router.get("/rag/study-packs", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    res.json({ ok: true, packs: listRagStudyPacks(owner) });
  });

  router.post("/rag/study-pack", rateLimiter, async (req, res) => {
    try {
      const owner = resolveWorkspaceOwner(req);
      const result = await generateRagStudyPack({
        owner,
        docId: String(req.body?.docId || ""),
        language: req.body?.language === "hinglish" ? "hinglish" : "english",
        difficulty:
          req.body?.difficulty === "easy" || req.body?.difficulty === "hard"
            ? req.body.difficulty
            : "medium",
      });
      res.status(result.status).json(result.payload);
    } catch (err: any) {
      res.status(500).json({
        ok: false,
        error: err?.message || "Failed to generate Study Pack.",
      });
    }
  });

  router.patch("/rag/study-pack/:docId", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const studyPack = req.body?.studyPack;
    if (!studyPack || typeof studyPack !== "object") {
      return res.status(400).json({ ok: false, error: "Study pack payload required." });
    }
    const updated = saveRagStudyPackProgress(owner, req.params.docId, studyPack);
    if (!updated) {
      return res.status(404).json({ ok: false, error: "Study pack not found." });
    }
    res.json({ ok: true, record: updated });
  });

  router.delete("/rag/study-pack/:docId", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const removed = deleteRagStudyPack(owner, req.params.docId);
    if (!removed) return res.status(404).json({ ok: false, error: "Study pack not found." });
    res.json({ ok: true });
  });

  // ---- Custom AI Personas (Gems / GPTs) Endpoints ----
  router.get("/personas", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    res.json({ ok: true, personas: listPersonas(owner) });
  });

  router.post("/personas", rateLimiter, (req, res) => {
    try {
      const owner = resolveWorkspaceOwner(req);
      const persona = createPersona(owner, req.body || {});
      res.status(201).json({ ok: true, persona });
    } catch (err: any) {
      res.status(400).json({
        ok: false,
        error: err?.message || "Could not create persona.",
      });
    }
  });

  router.patch("/personas/:id", rateLimiter, (req, res) => {
    try {
      const owner = resolveWorkspaceOwner(req);
      const updated = updatePersona(owner, req.params.id, req.body || {});
      if (!updated) {
        return res.status(404).json({ ok: false, error: "Persona not found." });
      }
      res.json({ ok: true, persona: updated });
    } catch (err: any) {
      res.status(400).json({
        ok: false,
        error: err?.message || "Could not update persona.",
      });
    }
  });

  router.delete("/personas/:id", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const deleted = deletePersona(owner, req.params.id);
    if (!deleted) {
      return res.status(404).json({ ok: false, error: "Persona not found." });
    }
    res.json({ ok: true });
  });

  // ---- AI Council (Multi-Persona Debate) Endpoints ----
  router.get("/council/debates", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    res.json({
      ok: true,
      debates: listCouncilDebates(owner),
      builtinDebaters: BUILTIN_COUNCIL_ARCHETYPES.map((b) => ({
        id: b.id,
        name: b.name,
        tone: b.tone,
        accent: b.accent,
        roleSummary: b.roleSummary,
        source: b.source,
      })),
    });
  });

  router.post("/council/run", rateLimiter, async (req, res) => {
    try {
      const owner = resolveWorkspaceOwner(req);
      const result = await runCouncilDebate({
        owner,
        question: String(req.body?.question || ""),
        context: String(req.body?.context || ""),
        debaterIds: Array.isArray(req.body?.debaterIds) ? req.body.debaterIds : [],
        language:
          req.body?.language === "hi-IN" || req.body?.language === "en-US"
            ? req.body.language
            : "en-IN",
      });
      res.status(result.status).json(result.payload);
    } catch (err: any) {
      res.status(500).json({
        ok: false,
        error: err?.message || "AI Council debate failed.",
      });
    }
  });

  router.delete("/council/debates/:id", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const deleted = deleteCouncilDebate(owner, req.params.id);
    if (!deleted) return res.status(404).json({ ok: false, error: "Debate not found." });
    res.json({ ok: true });
  });

  // ---- Weak-Spot Radar Endpoints ----
  router.get("/weak-spots", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    res.json({ ok: true, spots: listWeakSpots(owner) });
  });

  router.post("/weak-spots/log", (req, res) => {
    try {
      const owner = resolveWorkspaceOwner(req);
      const spot = logWeakSpot(owner, {
        label: String(req.body?.label || ""),
        docId: req.body?.docId || null,
        docTitle: req.body?.docTitle || null,
        source: req.body?.source,
        question: req.body?.question,
        answerHint: req.body?.answerHint,
      });
      res.status(201).json({ ok: true, spot });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || "Could not log weak spot." });
    }
  });

  router.post("/weak-spots/resolve-tag", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const label = String(req.body?.label || "").trim();
    if (!label) return res.status(400).json({ ok: false, error: "Topic label required." });
    const changed = resolveWeakSpotByTag(owner, req.body?.docId || null, label);
    res.json({ ok: true, changed });
  });

  router.patch("/weak-spots/:id", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const resolved = Boolean(req.body?.resolved);
    const updated = setWeakSpotResolved(owner, req.params.id, resolved);
    if (!updated) return res.status(404).json({ ok: false, error: "Weak spot not found." });
    res.json({ ok: true, spot: updated });
  });

  router.delete("/weak-spots/:id", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const deleted = deleteWeakSpot(owner, req.params.id);
    if (!deleted) return res.status(404).json({ ok: false, error: "Weak spot not found." });
    res.json({ ok: true });
  });

  router.post("/weak-spots/drill", rateLimiter, async (req, res) => {
    try {
      const owner = resolveWorkspaceOwner(req);
      const result = await generateWeakSpotRecoveryDrill({
        owner,
        spotIds: Array.isArray(req.body?.spotIds) ? req.body.spotIds : undefined,
        language: req.body?.language === "hinglish" ? "hinglish" : "english",
      });
      res.status(result.status).json(result.payload);
    } catch (err: any) {
      res.status(500).json({
        ok: false,
        error: err?.message || "Could not generate recovery drill.",
      });
    }
  });

  // ---- Bilingual Raw Thought -> Clean Output Voice Studio Endpoints ----
  router.get("/voice-studio/captures", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    res.json({ ok: true, captures: listVoiceStudioCaptures(owner) });
  });

  router.post("/voice-studio/transform", rateLimiter, async (req, res) => {
    try {
      const owner = resolveWorkspaceOwner(req);
      const result = await transformRawThought({
        owner,
        rawText: String(req.body?.rawText || ""),
        language:
          req.body?.language === "hi-IN" ||
          req.body?.language === "en-IN" ||
          req.body?.language === "en-US"
            ? req.body.language
            : "hi-IN",
        tone:
          req.body?.tone === "friendly" || req.body?.tone === "direct"
            ? req.body.tone
            : "professional",
        audience: String(req.body?.audience || ""),
      });
      res.status(result.status).json(result.payload);
    } catch (err: any) {
      res.status(500).json({
        ok: false,
        error: err?.message || "Could not transform thought.",
      });
    }
  });

  router.patch("/voice-studio/captures/:id", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const updated = toggleVoiceStudioActionItem(
      owner,
      req.params.id,
      Array.isArray(req.body?.actionItems) ? req.body.actionItems : []
    );
    if (!updated) return res.status(404).json({ ok: false, error: "Capture not found." });
    res.json({ ok: true, capture: updated });
  });

  router.delete("/voice-studio/captures/:id", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const deleted = deleteVoiceStudioCapture(owner, req.params.id);
    if (!deleted) return res.status(404).json({ ok: false, error: "Capture not found." });
    res.json({ ok: true });
  });

  // ---- Scheduled Tasks Endpoints ----
  router.get("/tasks", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    res.json({
      ok: true,
      tasks: listScheduledTasks(owner),
      unreadCount: getUnreadAutomationCount(owner),
    });
  });

  router.post("/tasks", rateLimiter, (req, res) => {
    try {
      const owner = resolveWorkspaceOwner(req);
      const {
        title,
        prompt,
        cadence,
        intervalHours,
        dailyTime,
        weeklyDay,
        useWebSearch,
        spaceId,
        outputTarget,
        firstRunAt,
      } = req.body || {};

      if (!String(prompt || "").trim()) {
        return res.status(400).json({ ok: false, error: "Task prompt is required." });
      }
      const validCadence = ["once", "interval", "daily", "weekly"].includes(cadence)
        ? cadence
        : "daily";
      const task = createScheduledTask({
        owner,
        title: String(title || "Scheduled Task"),
        prompt: String(prompt),
        cadence: validCadence,
        intervalHours: intervalHours ? Number(intervalHours) : undefined,
        dailyTime: typeof dailyTime === "string" ? dailyTime : "09:00",
        weeklyDay: weeklyDay !== undefined ? Number(weeklyDay) : 1,
        useWebSearch: Boolean(useWebSearch),
        spaceId: typeof spaceId === "string" ? spaceId : null,
        outputTarget: ["report", "doc", "sheet", "slides"].includes(outputTarget)
          ? outputTarget
          : "report",
        firstRunAt: typeof firstRunAt === "string" ? firstRunAt : null,
      });
      res.json({ ok: true, task });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || "Failed to create task." });
    }
  });

  router.patch("/tasks/:id", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const updated = updateScheduledTask(owner, req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ ok: false, error: "Task not found." });
    res.json({ ok: true, task: updated });
  });

  router.post("/tasks/:id/run", rateLimiter, (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const job = triggerScheduledTaskNow(owner, req.params.id);
    if (!job) return res.status(404).json({ ok: false, error: "Task not found." });
    res.json({ ok: true, job });
  });

  router.delete("/tasks/:id", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const ok = deleteScheduledTask(owner, req.params.id);
    if (!ok) return res.status(404).json({ ok: false, error: "Task not found." });
    res.json({ ok: true });
  });

  // ---- Cowork Parallel Background Jobs Endpoints ----
  router.get("/cowork/jobs", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    res.json({
      ok: true,
      jobs: listCoworkJobs(owner),
      unreadCount: getUnreadAutomationCount(owner),
    });
  });

  router.post("/cowork/jobs", rateLimiter, (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const { title, prompt, outputTarget, useWebSearch, spaceId } = req.body || {};
    if (!String(prompt || "").trim()) {
      return res.status(400).json({ ok: false, error: "Job prompt is required." });
    }
    const job = enqueueCoworkJob({
      owner,
      title: String(title || "Cowork Job"),
      prompt: String(prompt),
      outputTarget: ["report", "doc", "sheet", "slides"].includes(outputTarget)
        ? outputTarget
        : "report",
      useWebSearch: Boolean(useWebSearch),
      spaceId: typeof spaceId === "string" ? spaceId : null,
    });
    res.json({ ok: true, job });
  });

  router.post("/cowork/jobs/:id/cancel", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const job = cancelCoworkJob(owner, req.params.id);
    if (!job) return res.status(404).json({ ok: false, error: "Job not found." });
    res.json({ ok: true, job });
  });

  router.post("/cowork/jobs/:id/retry", rateLimiter, (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const job = retryCoworkJob(owner, req.params.id);
    if (!job) return res.status(404).json({ ok: false, error: "Job not found." });
    res.json({ ok: true, job });
  });

  router.post("/cowork/jobs/mark-read", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    markAllCoworkRead(owner);
    res.json({ ok: true });
  });

  router.delete("/cowork/jobs/:id", (req, res) => {
    const owner = resolveWorkspaceOwner(req);
    const ok = deleteCoworkJob(owner, req.params.id);
    if (!ok) return res.status(404).json({ ok: false, error: "Job not found." });
    res.json({ ok: true });
  });

  // ---- Auto-Organized Memory Synthesis ----
  router.post("/memory/organize", rateLimiter, async (req, res) => {
    try {
      const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
      const existingMemories = Array.isArray(req.body?.existingMemories)
        ? req.body.existingMemories
        : [];
      const proposals = await organizeMemoriesFromMessages({ messages, existingMemories });
      res.json({ ok: true, proposals });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || "Memory organization failed." });
    }
  });

  return router;
}
