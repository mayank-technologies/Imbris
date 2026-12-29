/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Type } from "@google/genai";
import { orchestrateGenerate } from "./aiOrchestrator.js";
import { ACTIVE_GEMINI_MODELS, getRegisteredModels } from "./modelRegistry.js";
import { getDiscoveredBackupModelsSnapshot } from "./providers/backupDiscovery.js";
import { extractJsonFromText } from "./providers/shared.js";
import { runLiveWebSearch } from "./webSearch.js";

export interface IdeToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, any>;
}

export const IDE_AGENT_TOOLS: IdeToolDefinition[] = [
  {
    name: "read_file",
    description: "Read a file from the local workspace with optional line range.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        startLine: { type: "number" },
        endLine: { type: "number" },
      },
      required: ["path"],
    },
  },
  {
    name: "write_file",
    description: "Create or overwrite a file in the workspace.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        content: { type: "string" },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "apply_patch",
    description: "Apply a targeted surgical replacement inside an existing file.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        target: { type: "string" },
        replacement: { type: "string" },
      },
      required: ["path", "target", "replacement"],
    },
  },
  {
    name: "search_code",
    description: "Search symbols or text across the workspace skipping generated directories.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        glob: { type: "string" },
      },
      required: ["query"],
    },
  },
  {
    name: "run_command",
    description: "Execute a build, lint, test, or shell verification command.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string" },
        cwd: { type: "string" },
      },
      required: ["command"],
    },
  },
  {
    name: "web_search",
    description: "Query Imbris real-time multi-source web research API for current docs or errors.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "number" },
      },
      required: ["query"],
    },
  },
];

export function getIdeAgentCapabilities() {
  const models = getRegisteredModels();
  const discovered = getDiscoveredBackupModelsSnapshot();
  return {
    apiVersion: "v1",
    activeModels: ACTIVE_GEMINI_MODELS,
    enabledModelCount: Object.values(models).filter((m) => m.enabled).length,
    routingTiers: ["fast", "balanced", "deep"],
    liveWebSearch: {
      available: true,
      engines: [
        "google_news",
        "wikipedia",
        "duckduckgo_instant",
        "hacker_news",
        "stackoverflow",
        "github",
        "arxiv",
      ],
    },
    backupDiscovery: {
      groqModels: discovered.groqChat.length,
      openrouterFreeModels: discovered.openrouterFree.length,
    },
    endpoints: {
      capabilities: "GET /api/ide/v1/capabilities",
      plan: "POST /api/ide/v1/plan",
      search: "POST /api/ide/v1/search",
    },
    tools: IDE_AGENT_TOOLS,
  };
}

export async function generateIdeCodingPlan(body: any, signal?: AbortSignal) {
  const task = typeof body?.task === "string" ? body.task.trim().slice(0, 4000) : "";
  if (!task || task.length < 4) {
    return {
      status: 400,
      payload: {
        success: false,
        error: "Please provide a 'task' string (at least 4 characters).",
      },
    };
  }

  const repoSummary =
    typeof body?.repoSummary === "string" ? body.repoSummary.trim().slice(0, 6000) : "";
  const constraints =
    typeof body?.constraints === "string" ? body.constraints.trim().slice(0, 2000) : "";
  const files = Array.isArray(body?.files)
    ? body.files
        .filter((f: unknown): f is string => typeof f === "string" && f.trim().length > 0)
        .map((f: string) => f.trim().slice(0, 240))
        .slice(0, 60)
    : [];

  const promptParts = [`TASK:\n${task}`];
  if (repoSummary) promptParts.push(`REPO SUMMARY:\n${repoSummary}`);
  if (files.length > 0) promptParts.push(`RELEVANT FILES:\n${files.map((f) => `- ${f}`).join("\n")}`);
  if (constraints) promptParts.push(`CONSTRAINTS:\n${constraints}`);

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      goal: { type: Type.STRING },
      steps: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            tool: { type: Type.STRING },
            targetFiles: { type: Type.ARRAY, items: { type: Type.STRING } },
            rationale: { type: Type.STRING },
          },
          required: ["title", "tool", "targetFiles", "rationale"],
        },
      },
      risks: { type: Type.ARRAY, items: { type: Type.STRING } },
      verificationCommands: { type: Type.ARRAY, items: { type: Type.STRING } },
    },
    required: ["goal", "steps", "risks", "verificationCommands"],
  };

  const result = await orchestrateGenerate({
    contents: [{ role: "user", parts: [{ text: promptParts.join("\n\n") }] }],
    systemInstruction:
      "You are Imbris IDE Coding Architect. Produce a minimal, surgical, step-by-step engineering plan strictly as JSON matching the schema. Use only tool names from: read_file, write_file, apply_patch, search_code, run_command, web_search. Never fabricate files or claim tests already passed.",
    mode: "agent",
    engineId: "reasoning",
    thinkingDepth: "high",
    responseSchema,
    signal,
    timeoutMs: 35000,
  });

  const parsed = extractJsonFromText<any>(result.text, {});
  return {
    status: 200,
    payload: {
      success: true,
      providerUsed: result.provider,
      modelUsed: result.model,
      durationMs: result.durationMs,
      plan: {
        goal: typeof parsed.goal === "string" && parsed.goal.trim() ? parsed.goal.trim() : task,
        steps: Array.isArray(parsed.steps) ? parsed.steps.slice(0, 16) : [],
        risks: Array.isArray(parsed.risks) ? parsed.risks.slice(0, 8) : [],
        verificationCommands: Array.isArray(parsed.verificationCommands)
          ? parsed.verificationCommands.slice(0, 6)
          : [],
      },
    },
  };
}

export async function handleIdeWebSearch(body: any, signal?: AbortSignal) {
  const query = typeof body?.query === "string" ? body.query.trim().slice(0, 200) : "";
  if (!query || query.length < 2) {
    return {
      status: 400,
      payload: {
        success: false,
        error: "Please provide a 'query' string (at least 2 characters).",
      },
    };
  }
  const rawLimit = Number(body?.limit);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(Math.round(rawLimit), 12)) : 8;
  const searchResult = await runLiveWebSearch({
    query,
    intent: typeof body?.intent === "string" ? body.intent.slice(0, 32) : "coding_learning",
    limit,
    signal,
  });
  return {
    status: 200,
    payload: {
      success: true,
      ...searchResult,
    },
  };
}
