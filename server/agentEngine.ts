/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Type } from "@google/genai";
import {
  extractJsonFromText,
  generateUnifiedContent,
  isSearchGroundingAvailable,
  type GroundingSource,
} from "./aiProvider.js";
import {
  annotateContentWithInlineCitations,
  enrichSourcesWithIndexMap,
} from "./sourceEnricher.js";
import type {
  AgentRun,
  AgentStep,
  AgentStepKind,
  AgentVerification,
} from "../src/types.js";

export interface RunAgentParams {
  goal: string;
  historyContext?: string;
  spaceContext?: string;
  memoryContext?: string;
  personalizationContext?: string;
  writingStyle?: string;
  explainLikeIm10?: boolean;
  turboMode?: boolean;
  engineId?: string;
  requestedProvider?: any;
  requestedModel?: string;
  allowFallback?: boolean;
  signal?: AbortSignal;
  onProgress?: (evt: { stage: "agent"; message: string; agentRun: AgentRun }) => void;
  onDelta?: (text: string) => void;
}

export interface RunAgentResult {
  content: string;
  agentRun: AgentRun;
  sources: GroundingSource[];
  grounded: boolean;
  groundingUnavailableReason?: string;
  providerUsed: string;
  modelUsed: string;
  fallbackUsed: boolean;
  fallbackFrom?: { provider: string; model: string; reason: string };
  durationMs: number;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
}

interface PlannedStepRaw {
  title: string;
  kind: AgentStepKind;
  instruction: string;
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; message?: string };
  return (
    e.name === "AbortError" ||
    (typeof e.message === "string" && e.message.toLowerCase().includes("abort"))
  );
}

function cloneRun(run: AgentRun): AgentRun {
  return {
    ...run,
    steps: run.steps.map((s) => ({ ...s })),
    verification: run.verification
      ? {
          ...run.verification,
          checksPassed: [...run.verification.checksPassed],
          issuesFound: [...run.verification.issuesFound],
        }
      : undefined,
  };
}

function sanitizeStepKind(raw: unknown): AgentStepKind {
  const val = String(raw || "").toLowerCase().trim();
  if (val === "research" || val === "analyze" || val === "build") {
    return val;
  }
  return "analyze";
}

function isLikelyAppBuildGoal(goal: string): boolean {
  return /\b(build|create|make|design|code|banao|bana do|banana)\b[\s\S]{0,60}\b(website|web\s?app|app|dashboard|calculator|landing\s?page|portfolio|tracker|game|tool|ui|widget|html)\b/i.test(
    goal
  );
}

function buildFallbackPlan(goal: string, searchAvailable: boolean): PlannedStepRaw[] {
  const isBuild = isLikelyAppBuildGoal(goal);
  if (isBuild) {
    return [
      {
        title: "Design architecture & core features",
        kind: "analyze",
        instruction: "Outline the layout structure, interactive features, visual palette, and edge cases.",
      },
      {
        title: "Build complete interactive deliverable",
        kind: "build",
        instruction: "Produce the complete self-contained runnable HTML/CSS/JS app with real working interactions.",
      },
    ];
  }
  return [
    ...(searchAvailable
      ? [
          {
            title: "Research up-to-date facts & sources",
            kind: "research" as const,
            instruction: `Search for accurate, current information directly addressing: ${goal.slice(0, 140)}`,
          },
        ]
      : []),
    {
      title: "Analyze requirements & synthesize findings",
      kind: "analyze",
      instruction: "Weigh trade-offs, structure key insights, and prepare a clear evidence-backed outline.",
    },
    {
      title: "Draft complete final deliverable",
      kind: "build",
      instruction: "Write a crisp, well-structured, comprehensive final response in the user's exact language.",
    },
  ];
}

function runDeterministicChecks(content: string, goal: string): {
  checksPassed: string[];
  issues: string[];
} {
  const checksPassed: string[] = [];
  const issues: string[] = [];
  const trimmed = (content || "").trim();

  if (trimmed.length >= 80) {
    checksPassed.push("Complete response length");
  } else {
    issues.push("Draft response is too short or incomplete.");
  }

  // Check balanced fenced code blocks
  const fenceMatches = trimmed.match(/```/g) || [];
  if (fenceMatches.length % 2 === 0) {
    checksPassed.push("Balanced code blocks");
  } else {
    issues.push("Contains an unclosed Markdown code fence (```).");
  }

  // Check HTML deliverable completeness if present
  const htmlBlockMatch = trimmed.match(/```html\s*([\s\S]*?)```/i);
  if (htmlBlockMatch) {
    const html = htmlBlockMatch[1] || "";
    const openScripts = (html.match(/<script\b/gi) || []).length;
    const closeScripts = (html.match(/<\/script>/gi) || []).length;
    const openStyles = (html.match(/<style\b/gi) || []).length;
    const closeStyles = (html.match(/<\/style>/gi) || []).length;

    if (openScripts === closeScripts && openStyles === closeStyles) {
      checksPassed.push("Balanced HTML/CSS/JS tags");
    } else {
      issues.push("HTML artifact has unbalanced <script> or <style> tags.");
    }

    if (/\balert\s*\(|\bconfirm\s*\(|\bprompt\s*\(/i.test(html)) {
      issues.push("HTML artifact uses blocking alert()/confirm()/prompt() dialogs.");
    } else {
      checksPassed.push("No blocking browser dialogs");
    }
  } else if (isLikelyAppBuildGoal(goal)) {
    issues.push("User requested an interactive app/website, but no ```html deliverable block was included.");
  }

  // Check obvious unfinished placeholders
  if (/\bTODO:\s|\bFIXME:\s|\[insert\s+[^\]]+\]|lorem ipsum/i.test(trimmed)) {
    issues.push("Draft contains unfinished placeholder text (TODO/FIXME/lorem ipsum).");
  } else {
    checksPassed.push("No placeholder text");
  }

  return { checksPassed, issues };
}

function dedupeSources(list: GroundingSource[]): GroundingSource[] {
  const seen = new Set<string>();
  const out: GroundingSource[] = [];
  for (const s of list) {
    if (!s || !s.uri) continue;
    const key = s.uri.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= 12) break;
  }
  return out;
}

export async function runImbrisAutonomousAgent(
  params: RunAgentParams
): Promise<RunAgentResult> {
  const startedAt = Date.now();
  const goal = params.goal.trim();
  const searchAvailable = isSearchGroundingAvailable();
  const isBuildMission = isLikelyAppBuildGoal(goal);

  const contextLines: string[] = [];
  if (params.historyContext?.trim()) {
    contextLines.push(`RECENT CONVERSATION CONTEXT:\n${params.historyContext.trim().slice(0, 3000)}`);
  }
  if (params.spaceContext?.trim()) {
    contextLines.push(`WORKSPACE CONTEXT:\n${params.spaceContext.trim().slice(0, 2000)}`);
  }
  if (params.memoryContext?.trim()) {
    contextLines.push(`USER MEMORY:\n${params.memoryContext.trim().slice(0, 1200)}`);
  }
  if (params.personalizationContext?.trim()) {
    contextLines.push(`USER PREFERENCES:\n${params.personalizationContext.trim().slice(0, 800)}`);
  }
  const sharedContext = contextLines.join("\n\n");

  const totalUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  const addUsage = (u?: { inputTokens?: number; outputTokens?: number; totalTokens?: number }) => {
    if (!u) return;
    totalUsage.inputTokens += u.inputTokens || 0;
    totalUsage.outputTokens += u.outputTokens || 0;
    totalUsage.totalTokens += u.totalTokens || 0;
  };

  let lastProvider = "gemini";
  let lastModel = "gemini-3.5-flash-lite";
  let anyFallbackUsed = false;
  let lastFallbackFrom: { provider: string; model: string; reason: string } | undefined;
  let groundingUnavailableReason: string | undefined;

  const run: AgentRun = {
    goal: goal.slice(0, 240),
    status: "planning",
    startedAt: new Date(startedAt).toISOString(),
    durationMs: 0,
    steps: [
      {
        id: "step-plan",
        title: "Plan execution steps",
        kind: "plan",
        status: "running",
        summary: "Breaking your goal into focused steps...",
      },
    ],
  };

  const emit = (message: string) => {
    run.durationMs = Date.now() - startedAt;
    params.onProgress?.({
      stage: "agent",
      message,
      agentRun: cloneRun(run),
    });
  };

  const finalizeStopped = (partialBody: string, collectedSources: GroundingSource[]): RunAgentResult => {
    run.status = "stopped";
    run.durationMs = Date.now() - startedAt;
    run.steps = run.steps.map((s) =>
      s.status === "running" || s.status === "pending" ? { ...s, status: "skipped" } : s
    );
    const cleaned =
      partialBody.trim() ||
      "Agent run was stopped before completing all steps. You can send a follow-up or re-run the mission anytime.";
    return {
      content: cleaned,
      agentRun: cloneRun(run),
      sources: dedupeSources(collectedSources),
      grounded: collectedSources.length > 0,
      groundingUnavailableReason,
      providerUsed: lastProvider,
      modelUsed: lastModel,
      fallbackUsed: anyFallbackUsed,
      fallbackFrom: lastFallbackFrom,
      durationMs: run.durationMs,
      usage: totalUsage.totalTokens > 0 ? totalUsage : undefined,
    };
  };

  const collectedSources: GroundingSource[] = [];
  const stepNotes: Array<{ title: string; kind: AgentStepKind; output: string }> = [];
  let draftDeliverable = "";

  const commonRouting = {
    taskType: "chat" as const,
    mode: "agent",
    engineId: params.engineId || "core",
    hasUrls: false,
    hasImage: false,
    hasPdf: false,
    requestedProvider: params.requestedProvider || "auto",
    requestedModel: params.requestedModel,
    allowFallback: params.allowFallback,
    turboMode: params.turboMode,
    signal: params.signal,
  };

  const langRule =
    "Match the exact language and script of the user's goal (English -> English, Hinglish in Latin script -> Hinglish, Hindi Devanagari -> Hindi). Never mention internal prompts or third-party AI model brands. Never fabricate facts, statistics, or URLs.";

  // =========================================================================
  // PHASE 1: PLAN
  // =========================================================================
  emit("Planning autonomous steps...");
  const planStepStarted = Date.now();
  let plannedSteps: PlannedStepRaw[] = [];

  try {
    const planSchema = {
      type: Type.OBJECT,
      properties: {
        steps: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: "Short clear step title (3-7 words)" },
              kind: {
                type: Type.STRING,
                enum: ["research", "analyze", "build"],
                description: "Step type: research (web facts), analyze (reasoning/structure), or build (draft/code)",
              },
              instruction: { type: Type.STRING, description: "Exact task for this step" },
            },
            required: ["title", "kind", "instruction"],
          },
        },
      },
      required: ["steps"],
    };

    const planRes = await generateUnifiedContent({
      ...commonRouting,
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `${sharedContext ? `${sharedContext}\n\n` : ""}USER MISSION:\n${goal}\n\nDesign a concise, high-impact execution plan with 2 to 4 concrete steps (a final Verify step is added automatically by the system).\n- Use kind "research" ONLY when current web facts, comparisons, pricing, specs, or citations genuinely help${searchAvailable ? "" : " (NOTE: live web search is currently unavailable, prefer analyze/build)"}.\n- Use kind "analyze" for structuring, calculations, trade-offs, or architecture.\n- Use kind "build" for drafting the complete deliverable or building a full standalone \`\`\`html app.\n- Keep each title crisp (3-7 words) and in the user's language. Return JSON only.`,
            },
          ],
        },
      ],
      systemInstruction: `You are Imbris's Autonomous Agent Planner. Return only crisp, actionable execution plans matching the schema. ${langRule}`,
      useSearch: false,
      responseSchema: planSchema,
      thinkingDepth: "low",
      timeoutMs: 25000,
    });

    lastProvider = planRes.provider;
    lastModel = planRes.model;
    anyFallbackUsed = anyFallbackUsed || planRes.fallbackUsed;
    if (planRes.fallbackFrom) lastFallbackFrom = planRes.fallbackFrom;
    addUsage(planRes.usage);

    const parsedPlan = extractJsonFromText<{ steps?: PlannedStepRaw[] }>(planRes.text, {});
    if (Array.isArray(parsedPlan.steps) && parsedPlan.steps.length > 0) {
      plannedSteps = parsedPlan.steps
        .filter((s) => s && typeof s.title === "string" && s.title.trim().length > 0)
        .slice(0, 4)
        .map((s) => ({
          title: s.title.trim().slice(0, 80),
          kind:
            !searchAvailable && sanitizeStepKind(s.kind) === "research"
              ? "analyze"
              : sanitizeStepKind(s.kind),
          instruction: (s.instruction || s.title).trim().slice(0, 400),
        }));
    }
  } catch (err) {
    if (isAbortError(err, params.signal)) {
      return finalizeStopped("", collectedSources);
    }
  }

  if (plannedSteps.length === 0) {
    plannedSteps = buildFallbackPlan(goal, searchAvailable);
  }

  // Ensure the final planned step produces a deliverable if none is marked build
  if (!plannedSteps.some((s) => s.kind === "build")) {
    plannedSteps.push({
      title: isBuildMission ? "Build interactive app deliverable" : "Compose final deliverable",
      kind: "build",
      instruction: isBuildMission
        ? "Write the complete self-contained ```html interactive app with real functionality and clean styling."
        : "Synthesize all findings into one clear, complete, directly useful response.",
    });
  }

  run.steps[0].status = "completed";
  run.steps[0].durationMs = Date.now() - planStepStarted;
  run.steps[0].summary = `Planned ${plannedSteps.length} execution step${plannedSteps.length === 1 ? "" : "s"} plus automatic verification.`;

  const execSteps: AgentStep[] = plannedSteps.map((s, idx) => ({
    id: `step-${idx + 1}`,
    title: s.title,
    kind: s.kind,
    status: "pending",
  }));

  const verifyStep: AgentStep = {
    id: "step-verify",
    title: "Verify accuracy & completeness",
    kind: "verify",
    status: "pending",
  };

  run.steps.push(...execSteps, verifyStep);
  run.status = "running";
  emit(`Executing ${plannedSteps.length} steps...`);

  // =========================================================================
  // PHASE 2: EXECUTE SEQUENTIAL STEPS
  // =========================================================================
  for (let i = 0; i < plannedSteps.length; i++) {
    if (params.signal?.aborted) {
      return finalizeStopped(draftDeliverable, collectedSources);
    }

    const planSpec = plannedSteps[i];
    const stepState = run.steps[1 + i];
    const stepStart = Date.now();
    stepState.status = "running";
    stepState.summary =
      planSpec.kind === "research"
        ? "Searching & gathering verified information..."
        : planSpec.kind === "build"
        ? "Building the final deliverable..."
        : "Analyzing findings & structuring insights...";
    emit(`Step ${i + 1}/${plannedSteps.length}: ${planSpec.title}`);

    const priorNotesText =
      stepNotes.length > 0
        ? stepNotes
            .map((n, nIdx) => `--- STEP ${nIdx + 1} (${n.title}) ---\n${n.output.slice(0, 4500)}`)
            .join("\n\n")
        : "";

    const isLastExecStep = i === plannedSteps.length - 1;

    try {
      const stepPrompt =
        planSpec.kind === "build" && isLastExecStep
          ? `${sharedContext ? `${sharedContext}\n\n` : ""}USER MISSION:\n${goal}\n\n${
              priorNotesText ? `RESEARCH & ANALYSIS FROM PRIOR STEPS:\n${priorNotesText}\n\n` : ""
            }CURRENT STEP (${planSpec.title}):\n${planSpec.instruction}\n\nDeliver the COMPLETE, polished, ready-to-use final response directly to the user.${
              params.writingStyle ? ` Writing tone: ${params.writingStyle}.` : ""
            }${
              params.explainLikeIm10
                ? " Keep explanations intuitive and easy to grasp for a curious 10-year-old without losing accuracy."
                : ""
            }${
              isBuildMission
                ? "\n\nWhen building a website/app/tool, output ONE complete self-contained ```html fenced code block with inline <style> CSS and inline <script> JavaScript (no external local files, no alert/confirm/prompt, wrap localStorage in try/catch), followed by a crisp 2–3 line summary."
                : "\n\nUse clean Markdown headings, crisp bullets, and comparison tables where genuinely useful. Cite only facts verified in prior steps or search results—never invent URLs."
            }`
          : `${sharedContext ? `${sharedContext}\n\n` : ""}USER MISSION:\n${goal}\n\n${
              priorNotesText ? `PRIOR STEP FINDINGS:\n${priorNotesText}\n\n` : ""
            }CURRENT STEP (${planSpec.title}):\n${planSpec.instruction}\n\nWrite concise, high-signal, factual working notes (bullet points, key metrics, trade-offs, or architecture outline) for the next step. Do not add greetings or fluff.`;

      const stepRes = await generateUnifiedContent({
        ...commonRouting,
        contents: [{ role: "user", parts: [{ text: stepPrompt }] }],
        systemInstruction: `You are Imbris executing step "${planSpec.title}" (${planSpec.kind}) inside an autonomous multi-step mission. ${langRule}`,
        useSearch: planSpec.kind === "research" && searchAvailable,
        thinkingDepth: planSpec.kind === "build" ? "medium" : "low",
        timeoutMs: 50000,
      });

      lastProvider = stepRes.provider;
      lastModel = stepRes.model;
      anyFallbackUsed = anyFallbackUsed || stepRes.fallbackUsed;
      if (stepRes.fallbackFrom) lastFallbackFrom = stepRes.fallbackFrom;
      if (stepRes.groundingUnavailableReason) {
        groundingUnavailableReason = stepRes.groundingUnavailableReason;
      }
      addUsage(stepRes.usage);

      const stepSources = Array.isArray(stepRes.sources) ? stepRes.sources : [];
      if (stepSources.length > 0) {
        collectedSources.push(...stepSources);
      }

      const stepText = (stepRes.text || "").trim();
      stepNotes.push({
        title: planSpec.title,
        kind: planSpec.kind,
        output: stepText,
      });

      if (planSpec.kind === "build" || isLastExecStep) {
        draftDeliverable = stepText;
      }

      stepState.status = "completed";
      stepState.durationMs = Date.now() - stepStart;
      if (stepSources.length > 0) {
        stepState.sourceCount = stepSources.length;
      }
      stepState.summary =
        planSpec.kind === "research"
          ? stepSources.length > 0
            ? `Gathered insights from ${stepSources.length} web source${stepSources.length === 1 ? "" : "s"}.`
            : "Completed analysis using verified general knowledge (no live web citations returned)."
          : planSpec.kind === "build"
          ? `Drafted complete deliverable (${stepText.length.toLocaleString()} chars).`
          : `Synthesized structured notes for the next step.`;
    } catch (err: any) {
      if (isAbortError(err, params.signal)) {
        return finalizeStopped(draftDeliverable, collectedSources);
      }
      stepState.status = "error";
      stepState.durationMs = Date.now() - stepStart;
      stepState.summary = err?.message
        ? String(err.message).slice(0, 120)
        : "Step failed; continuing with remaining steps.";
    }
  }

  if (!draftDeliverable.trim() && stepNotes.length > 0) {
    draftDeliverable = stepNotes[stepNotes.length - 1].output;
  }

  if (params.signal?.aborted) {
    return finalizeStopped(draftDeliverable, collectedSources);
  }

  // =========================================================================
  // PHASE 3: VERIFY (Deterministic Checks + AI Rubric Audit)
  // =========================================================================
  run.status = "verifying";
  verifyStep.status = "running";
  verifyStep.summary = "Checking goal coverage, structure & sanity...";
  emit("Verifying result against your goal...");
  const verifyStart = Date.now();

  const detChecks = runDeterministicChecks(draftDeliverable, goal);
  let aiNeedsRepair = false;
  let aiIssues: string[] = [];
  let aiPassed: string[] = [];
  let aiRepairInstruction = "";

  try {
    const verifySchema = {
      type: Type.OBJECT,
      properties: {
        passed: { type: Type.BOOLEAN, description: "True only if draft satisfies the goal well with no major gaps" },
        checksPassed: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "2-4 short crisp checks that passed",
        },
        issuesFound: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "Concrete gaps, missing requirements, or bugs found (empty if clean)",
        },
        repairInstruction: {
          type: Type.STRING,
          description: "Specific concise instructions to fix the issues if passed is false",
        },
      },
      required: ["passed", "checksPassed", "issuesFound"],
    };

    const verifyRes = await generateUnifiedContent({
      ...commonRouting,
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `USER MISSION:\n${goal}\n\nDETERMINISTIC CHECKS PASSED:\n${detChecks.checksPassed.join(", ") || "None"}\n\nDETERMINISTIC ISSUES FOUND:\n${detChecks.issues.join("\n") || "None"}\n\nDRAFT DELIVERABLE (excerpt):\n${draftDeliverable.slice(0, 7500)}\n\nAudit strictly:\n1. Does the draft answer every important part of the user's mission in the right language?\n2. Are there factual inconsistencies, missing sections, broken logic, or incomplete code?\nSet passed=false only for real, meaningful defects worth fixing in a single refinement pass. Return JSON only.`,
            },
          ],
        },
      ],
      systemInstruction: `You are Imbris's Quality Verifier. Be honest, crisp, and objective. Never invent issues just to trigger a rewrite.`,
      useSearch: false,
      responseSchema: verifySchema,
      thinkingDepth: "low",
      timeoutMs: 25000,
    });

    addUsage(verifyRes.usage);
    const parsedVerify = extractJsonFromText<{
      passed?: boolean;
      checksPassed?: string[];
      issuesFound?: string[];
      repairInstruction?: string;
    }>(verifyRes.text, {});

    aiPassed = Array.isArray(parsedVerify.checksPassed)
      ? parsedVerify.checksPassed.filter((s) => typeof s === "string" && s.trim()).slice(0, 4)
      : [];
    aiIssues = Array.isArray(parsedVerify.issuesFound)
      ? parsedVerify.issuesFound.filter((s) => typeof s === "string" && s.trim()).slice(0, 4)
      : [];
    aiNeedsRepair = parsedVerify.passed === false && aiIssues.length > 0;
    aiRepairInstruction = (parsedVerify.repairInstruction || "").trim();
  } catch (err) {
    if (isAbortError(err, params.signal)) {
      return finalizeStopped(draftDeliverable, collectedSources);
    }
  }

  const allIssues = Array.from(new Set([...detChecks.issues, ...aiIssues])).slice(0, 5);
  const allPassed = Array.from(new Set([...detChecks.checksPassed, ...aiPassed])).slice(0, 5);
  const needsRepair = detChecks.issues.length > 0 || aiNeedsRepair;

  verifyStep.status = "completed";
  verifyStep.durationMs = Date.now() - verifyStart;
  verifyStep.summary = needsRepair
    ? `Spotted ${allIssues.length} issue${allIssues.length === 1 ? "" : "s"} — running automatic refinement.`
    : `All ${Math.max(1, allPassed.length)} quality checks passed.`;

  let finalContent = draftDeliverable;
  let repaired = false;
  let repairNote: string | undefined;

  // =========================================================================
  // PHASE 4: AUTOMATIC 1-PASS REPAIR (only when real issues were detected)
  // =========================================================================
  if (needsRepair && !params.signal?.aborted) {
    run.status = "repairing";
    const repairStep: AgentStep = {
      id: "step-repair",
      title: "Refine & fix detected gaps",
      kind: "repair",
      status: "running",
      summary: "Applying targeted improvements...",
    };
    run.steps.push(repairStep);
    emit("Refining deliverable to fix detected issues...");
    const repairStart = Date.now();

    try {
      const repairRes = await generateUnifiedContent({
        ...commonRouting,
        contents: [
          {
            role: "user",
            parts: [
              {
                text: `USER MISSION:\n${goal}\n\nISSUES TO FIX:\n${allIssues.map((iss) => `- ${iss}`).join("\n")}\n${aiRepairInstruction ? `\nSPECIFIC GUIDANCE:\n${aiRepairInstruction}\n` : ""}\nCURRENT DRAFT:\n${draftDeliverable.slice(0, 12000)}\n\nRewrite and output ONLY the improved, complete final deliverable with every issue above cleanly resolved. Preserve strong working sections.`,
              },
            ],
          },
        ],
        systemInstruction: `You are Imbris refining a verified agent deliverable. Fix every listed issue cleanly without meta-commentary about your rewrite. ${langRule}`,
        useSearch: false,
        thinkingDepth: "medium",
        timeoutMs: 55000,
      });

      lastProvider = repairRes.provider;
      lastModel = repairRes.model;
      anyFallbackUsed = anyFallbackUsed || repairRes.fallbackUsed;
      if (repairRes.fallbackFrom) lastFallbackFrom = repairRes.fallbackFrom;
      addUsage(repairRes.usage);

      const candidate = (repairRes.text || "").trim();
      if (candidate.length >= 80) {
        finalContent = candidate;
        repaired = true;
        repairNote = `Auto-refined to address ${allIssues.length} verification item${allIssues.length === 1 ? "" : "s"}.`;
        repairStep.status = "completed";
        repairStep.summary = repairNote;
      } else {
        repairStep.status = "skipped";
        repairStep.summary = "Kept original draft (refinement returned shorter output).";
      }
      repairStep.durationMs = Date.now() - repairStart;
    } catch (err) {
      if (isAbortError(err, params.signal)) {
        return finalizeStopped(finalContent, collectedSources);
      }
      repairStep.status = "error";
      repairStep.durationMs = Date.now() - repairStart;
      repairStep.summary = "Auto-refinement skipped; returning best completed draft.";
    }
  }

  // Re-run deterministic checks on final output for truthful verification summary
  const finalDetChecks = repaired ? runDeterministicChecks(finalContent, goal) : detChecks;
  const verification: AgentVerification = {
    passed: finalDetChecks.issues.length === 0 && (!needsRepair || repaired),
    checksPassed: Array.from(
      new Set([...finalDetChecks.checksPassed, ...aiPassed])
    ).slice(0, 5),
    issuesFound: repaired ? finalDetChecks.issues : allIssues,
    repaired,
    repairNote,
  };

  // Enrich sources & inline citations
  const uniqueSources = dedupeSources(collectedSources);
  let enrichedSources: GroundingSource[] = [];
  if (uniqueSources.length > 0) {
    const enriched = await enrichSourcesWithIndexMap({
      rawSources: uniqueSources,
      prompt: goal,
      intentResult: {
        intent: "research",
        shouldSearch: true,
        needsRecentSources: true,
        reason: "agent-research-mission",
      } as any,
      resolveRedirects: uniqueSources.some((s) =>
        s.uri.includes("vertexaisearch.cloud.google.com")
      ),
      signal: params.signal,
    });
    enrichedSources = enriched.sources;
    finalContent = annotateContentWithInlineCitations({
      content: finalContent,
      sources: enrichedSources,
      rawToEnrichedIndex: enriched.rawToEnrichedIndex,
    });
  }

  run.verification = verification;
  run.status = "completed";
  run.durationMs = Date.now() - startedAt;
  emit("Mission completed.");

  // Emit final text once via delta so the streaming UI reveals it immediately
  if (params.onDelta && finalContent) {
    params.onDelta(finalContent);
  }

  return {
    content: finalContent,
    agentRun: cloneRun(run),
    sources: enrichedSources,
    grounded: enrichedSources.length > 0,
    groundingUnavailableReason,
    providerUsed: lastProvider,
    modelUsed: lastModel,
    fallbackUsed: anyFallbackUsed,
    fallbackFrom: lastFallbackFrom,
    durationMs: run.durationMs,
    usage: totalUsage.totalTokens > 0 ? totalUsage : undefined,
  };
}
