/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { orchestrateGenerate } from "./aiOrchestrator.js";
import { runLiveWebSearch, formatLiveWebContextForPrompt } from "./webSearch.js";
import { searchRagChunks, formatRagContextForPrompt } from "./ragEngine.js";
import {
  generateShortId,
  readJsonStore,
  writeJsonStoreAtomic,
} from "./workspaceStore.js";

export type TaskCadence = "once" | "interval" | "daily" | "weekly";
export type TaskOutputTarget = "report" | "doc" | "sheet" | "slides";

export interface TaskRunLog {
  id: string;
  jobId: string;
  startedAt: string;
  finishedAt?: string;
  status: "running" | "completed" | "failed";
  summary: string;
  error?: string;
}

export interface ScheduledTaskRecord {
  id: string;
  owner: string;
  title: string;
  prompt: string;
  cadence: TaskCadence;
  intervalHours?: number;
  dailyTime?: string; // "HH:MM"
  weeklyDay?: number; // 0 (Sun) - 6 (Sat)
  useWebSearch: boolean;
  spaceId?: string | null;
  outputTarget: TaskOutputTarget;
  status: "active" | "paused";
  nextRunAt: string | null;
  lastRunAt: string | null;
  runHistory: TaskRunLog[];
  createdAt: string;
  updatedAt: string;
}

export interface CoworkJobStep {
  label: string;
  state: "pending" | "active" | "done" | "error";
  detail?: string;
}

export interface CoworkJobRecord {
  id: string;
  owner: string;
  title: string;
  prompt: string;
  outputTarget: TaskOutputTarget;
  useWebSearch: boolean;
  spaceId?: string | null;
  sourceTaskId?: string | null;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  steps: CoworkJobStep[];
  resultMarkdown: string;
  sources: Array<{ title: string; uri: string; siteName?: string }>;
  error?: string;
  isRead: boolean;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
}

const TASKS_DB_FILE = "imbris_tasks_db.json";
const COWORK_DB_FILE = "imbris_cowork_db.json";
const MAX_CONCURRENT_JOBS = 3;
const MAX_JOBS_PER_OWNER = 80;
const MAX_TASKS_PER_OWNER = 40;
const SCHEDULER_TICK_MS = 30_000;

let schedulerTimer: NodeJS.Timeout | null = null;
let schedulerTickRunning = false;
const activeAbortControllers = new Map<string, AbortController>();
let runningCount = 0;

function loadTasks(): ScheduledTaskRecord[] {
  const data = readJsonStore<{ tasks: ScheduledTaskRecord[] }>(TASKS_DB_FILE, { tasks: [] });
  return Array.isArray(data.tasks) ? data.tasks : [];
}

function saveTasks(tasks: ScheduledTaskRecord[]): void {
  writeJsonStoreAtomic(TASKS_DB_FILE, { tasks });
}

function loadJobs(): CoworkJobRecord[] {
  const data = readJsonStore<{ jobs: CoworkJobRecord[] }>(COWORK_DB_FILE, { jobs: [] });
  return Array.isArray(data.jobs) ? data.jobs : [];
}

function saveJobs(jobs: CoworkJobRecord[]): void {
  writeJsonStoreAtomic(COWORK_DB_FILE, { jobs });
}

function sanitizeErrorText(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || "Execution failed");
  return raw
    .replace(/AIza[A-Za-z0-9_-]{10,}/g, "[REDACTED]")
    .replace(/sk-ant-[A-Za-z0-9_-]{10,}/g, "[REDACTED]")
    .replace(/gsk_[A-Za-z0-9_-]{10,}/g, "[REDACTED]")
    .replace(/sk-or-v1-[A-Za-z0-9_-]{10,}/g, "[REDACTED]")
    .slice(0, 260);
}

export function computeNextRunIso(task: {
  cadence: TaskCadence;
  intervalHours?: number;
  dailyTime?: string;
  weeklyDay?: number;
}, fromDate: Date = new Date()): string | null {
  const base = new Date(fromDate.getTime());

  if (task.cadence === "once") {
    return null;
  }
  if (task.cadence === "interval") {
    const hours = Math.max(1, Math.min(168, Number(task.intervalHours || 6)));
    return new Date(base.getTime() + hours * 3600_000).toISOString();
  }
  if (task.cadence === "daily") {
    const [hhRaw, mmRaw] = String(task.dailyTime || "09:00").split(":");
    const hh = Math.max(0, Math.min(23, parseInt(hhRaw || "9", 10) || 9));
    const mm = Math.max(0, Math.min(59, parseInt(mmRaw || "0", 10) || 0));
    const next = new Date(base);
    next.setHours(hh, mm, 0, 0);
    if (next.getTime() <= base.getTime() + 10_000) {
      next.setDate(next.getDate() + 1);
    }
    return next.toISOString();
  }
  if (task.cadence === "weekly") {
    const targetDay = Math.max(0, Math.min(6, Number(task.weeklyDay ?? 1)));
    const [hhRaw, mmRaw] = String(task.dailyTime || "09:00").split(":");
    const hh = Math.max(0, Math.min(23, parseInt(hhRaw || "9", 10) || 9));
    const mm = Math.max(0, Math.min(59, parseInt(mmRaw || "0", 10) || 0));
    const next = new Date(base);
    next.setHours(hh, mm, 0, 0);
    const diff = (targetDay - next.getDay() + 7) % 7;
    next.setDate(next.getDate() + (diff === 0 && next.getTime() <= base.getTime() + 10_000 ? 7 : diff));
    return next.toISOString();
  }
  return null;
}

// ---------------------------------------------------------------------------
// COWORK PARALLEL BACKGROUND JOB QUEUE
// ---------------------------------------------------------------------------

export function listCoworkJobs(owner: string): CoworkJobRecord[] {
  return loadJobs()
    .filter((j) => j.owner === owner)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getUnreadAutomationCount(owner: string): number {
  return loadJobs().filter(
    (j) => j.owner === owner && !j.isRead && (j.status === "completed" || j.status === "failed")
  ).length;
}

export function enqueueCoworkJob(params: {
  owner: string;
  title: string;
  prompt: string;
  outputTarget?: TaskOutputTarget;
  useWebSearch?: boolean;
  spaceId?: string | null;
  sourceTaskId?: string | null;
}): CoworkJobRecord {
  const jobs = loadJobs();
  const ownerJobs = jobs.filter((j) => j.owner === params.owner);
  if (ownerJobs.length >= MAX_JOBS_PER_OWNER) {
    const oldest = [...ownerJobs]
      .filter((j) => j.status !== "running" && j.status !== "queued")
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    if (oldest) {
      const idx = jobs.findIndex((j) => j.id === oldest.id);
      if (idx >= 0) jobs.splice(idx, 1);
    }
  }

  const job: CoworkJobRecord = {
    id: generateShortId("job"),
    owner: params.owner,
    title: String(params.title || "Background Task").trim().slice(0, 90),
    prompt: String(params.prompt || "").trim().slice(0, 4000),
    outputTarget: params.outputTarget || "report",
    useWebSearch: Boolean(params.useWebSearch),
    spaceId: params.spaceId || null,
    sourceTaskId: params.sourceTaskId || null,
    status: "queued",
    steps: [
      { label: "Gather context & sources", state: "pending" },
      { label: "Draft deliverable with AI", state: "pending" },
      { label: "Finalize & store output", state: "pending" },
    ],
    resultMarkdown: "",
    sources: [],
    isRead: false,
    createdAt: new Date().toISOString(),
  };

  jobs.unshift(job);
  saveJobs(jobs);

  // Kick worker pump immediately without blocking caller
  setImmediate(() => drainCoworkQueue());
  return job;
}

function updateJob(jobId: string, updater: (job: CoworkJobRecord) => void): CoworkJobRecord | null {
  const jobs = loadJobs();
  const found = jobs.find((j) => j.id === jobId);
  if (!found) return null;
  updater(found);
  saveJobs(jobs);
  return found;
}

function appendTaskLog(taskId: string, jobId: string, status: TaskRunLog["status"], summary: string, error?: string) {
  const tasks = loadTasks();
  const task = tasks.find((t) => t.id === taskId);
  if (!task) return;
  const existing = task.runHistory.find((r) => r.jobId === jobId);
  if (existing) {
    existing.status = status;
    existing.summary = summary.slice(0, 220);
    existing.finishedAt = status !== "running" ? new Date().toISOString() : undefined;
    existing.error = error;
  } else {
    task.runHistory.unshift({
      id: generateShortId("run"),
      jobId,
      startedAt: new Date().toISOString(),
      finishedAt: status !== "running" ? new Date().toISOString() : undefined,
      status,
      summary: summary.slice(0, 220),
      error,
    });
    task.runHistory = task.runHistory.slice(0, 20);
  }
  task.updatedAt = new Date().toISOString();
  saveTasks(tasks);
}

async function runSingleCoworkJob(jobId: string): Promise<void> {
  const controller = new AbortController();
  activeAbortControllers.set(jobId, controller);
  runningCount++;

  const snapshot = updateJob(jobId, (j) => {
    j.status = "running";
    j.startedAt = new Date().toISOString();
    j.steps[0] = { label: "Gather context & sources", state: "active" };
  });

  if (!snapshot) {
    activeAbortControllers.delete(jobId);
    runningCount--;
    return;
  }

  try {
    // 1. Gather RAG chunks + optional real-time web research in parallel
    const [ragMatches, webResult] = await Promise.all([
      Promise.resolve(
        searchRagChunks({
          owner: snapshot.owner,
          query: snapshot.prompt,
          spaceId: snapshot.spaceId,
          topK: 5,
        })
      ),
      snapshot.useWebSearch
        ? runLiveWebSearch({ query: snapshot.prompt, limit: 6 }).catch(() => null)
        : Promise.resolve(null),
    ]);

    if (controller.signal.aborted) {
      throw new Error("Cancelled by user.");
    }

    const webSources = (webResult?.sources || []).map((s: any) => ({
      title: String(s.title || "Source"),
      uri: String(s.uri || ""),
      siteName: s.siteName ? String(s.siteName) : undefined,
    }));

    updateJob(jobId, (j) => {
      j.sources = webSources;
      j.steps[0] = {
        label: "Gather context & sources",
        state: "done",
        detail: `${ragMatches.length} file excerpts · ${webSources.length} web sources`,
      };
      j.steps[1] = { label: "Draft deliverable with AI", state: "active" };
    });

    const ragPromptBlock = formatRagContextForPrompt(ragMatches);
    const webPromptBlock =
      webResult && webResult.sources.length > 0
        ? `\n\n${formatLiveWebContextForPrompt(webResult)}\n`
        : "";

    const formatDirective =
      snapshot.outputTarget === "sheet"
        ? "Format the key structured data as a crisp Markdown table with clear column headers and numeric values ready to import into Sheets."
        : snapshot.outputTarget === "slides"
          ? "Organize the deliverable as numbered presentation slides (## Slide 1: Title, concise bullets, and Speaker Notes)."
          : snapshot.outputTarget === "doc"
            ? "Write a polished, executive-ready document with clear headings, scannable sections, and concrete takeaways."
            : "Provide a thorough, direct, zero-fluff analytical briefing with concise executive summary, key findings, and next actions.";

    const aiRes = await orchestrateGenerate({
      taskType: "chat",
      mode: snapshot.useWebSearch ? "research" : "general",
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `${snapshot.prompt}\n\n${formatDirective}${ragPromptBlock}${webPromptBlock}`,
            },
          ],
        },
      ],
      systemInstruction:
        "You are Imbris executing a delegated background Cowork task. Be direct, thorough, factually grounded, and cite [R1]/[1] sources inline when provided. Never include filler greetings.",
      thinkingDepth: "medium",
      signal: controller.signal,
    });

    if (controller.signal.aborted) {
      throw new Error("Cancelled by user.");
    }

    const finalMarkdown = String(aiRes.text || "").trim() || "Task completed with no text output.";
    const summaryLine = finalMarkdown
      .replace(/[#*_>`-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160);

    updateJob(jobId, (j) => {
      j.status = "completed";
      j.resultMarkdown = finalMarkdown;
      j.completedAt = new Date().toISOString();
      j.isRead = false;
      j.steps[1] = { label: "Draft deliverable with AI", state: "done" };
      j.steps[2] = { label: "Finalize & store output", state: "done" };
    });

    if (snapshot.sourceTaskId) {
      appendTaskLog(snapshot.sourceTaskId, jobId, "completed", summaryLine);
    }
  } catch (err) {
    const isCancel = controller.signal.aborted || String(err).toLowerCase().includes("cancelled");
    const safeErr = sanitizeErrorText(err);
    updateJob(jobId, (j) => {
      j.status = isCancel ? "cancelled" : "failed";
      j.error = isCancel ? "Cancelled by user." : safeErr;
      j.completedAt = new Date().toISOString();
      j.isRead = isCancel ? true : false;
      const activeIdx = j.steps.findIndex((s) => s.state === "active");
      if (activeIdx >= 0) {
        j.steps[activeIdx].state = "error";
        j.steps[activeIdx].detail = j.error;
      }
    });
    if (snapshot.sourceTaskId && !isCancel) {
      appendTaskLog(snapshot.sourceTaskId, jobId, "failed", "Execution failed", safeErr);
    }
  } finally {
    activeAbortControllers.delete(jobId);
    runningCount = Math.max(0, runningCount - 1);
    setImmediate(() => drainCoworkQueue());
  }
}

export function drainCoworkQueue(): void {
  if (runningCount >= MAX_CONCURRENT_JOBS) return;
  const jobs = loadJobs();
  const queued = jobs
    .filter((j) => j.status === "queued")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  for (const job of queued) {
    if (runningCount >= MAX_CONCURRENT_JOBS) break;
    // Mark tentatively inside loop before launching
    if (activeAbortControllers.has(job.id)) continue;
    runSingleCoworkJob(job.id);
  }
}

export function cancelCoworkJob(owner: string, jobId: string): CoworkJobRecord | null {
  const controller = activeAbortControllers.get(jobId);
  const jobs = loadJobs();
  const job = jobs.find((j) => j.owner === owner && j.id === jobId);
  if (!job) return null;

  if (controller) {
    controller.abort();
    return job;
  }
  if (job.status === "queued") {
    job.status = "cancelled";
    job.completedAt = new Date().toISOString();
    job.isRead = true;
    saveJobs(jobs);
  }
  return job;
}

export function retryCoworkJob(owner: string, jobId: string): CoworkJobRecord | null {
  const jobs = loadJobs();
  const job = jobs.find((j) => j.owner === owner && j.id === jobId);
  if (!job) return null;
  job.status = "queued";
  job.error = undefined;
  job.isRead = false;
  job.completedAt = undefined;
  job.steps = [
    { label: "Gather context & sources", state: "pending" },
    { label: "Draft deliverable with AI", state: "pending" },
    { label: "Finalize & store output", state: "pending" },
  ];
  saveJobs(jobs);
  setImmediate(() => drainCoworkQueue());
  return job;
}

export function markAllCoworkRead(owner: string): void {
  const jobs = loadJobs();
  let changed = false;
  for (const j of jobs) {
    if (j.owner === owner && !j.isRead && (j.status === "completed" || j.status === "failed")) {
      j.isRead = true;
      changed = true;
    }
  }
  if (changed) saveJobs(jobs);
}

export function deleteCoworkJob(owner: string, jobId: string): boolean {
  const controller = activeAbortControllers.get(jobId);
  if (controller) controller.abort();
  const jobs = loadJobs();
  const before = jobs.length;
  const next = jobs.filter((j) => !(j.owner === owner && j.id === jobId));
  if (next.length !== before) {
    saveJobs(next);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// SCHEDULED & RECURRING TASKS
// ---------------------------------------------------------------------------

export function listScheduledTasks(owner: string): ScheduledTaskRecord[] {
  return loadTasks()
    .filter((t) => t.owner === owner)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function createScheduledTask(params: {
  owner: string;
  title: string;
  prompt: string;
  cadence: TaskCadence;
  intervalHours?: number;
  dailyTime?: string;
  weeklyDay?: number;
  useWebSearch?: boolean;
  spaceId?: string | null;
  outputTarget?: TaskOutputTarget;
  firstRunAt?: string | null;
}): ScheduledTaskRecord {
  const tasks = loadTasks();
  const ownerTasks = tasks.filter((t) => t.owner === params.owner);
  if (ownerTasks.length >= MAX_TASKS_PER_OWNER) {
    throw new Error("Task limit reached (40 tasks). Please remove an old scheduled task first.");
  }

  const now = new Date();
  let nextRunAt: string | null;
  if (params.firstRunAt && !Number.isNaN(Date.parse(params.firstRunAt))) {
    nextRunAt = new Date(params.firstRunAt).toISOString();
  } else if (params.cadence === "once") {
    nextRunAt = new Date(now.getTime() + 60_000).toISOString();
  } else {
    nextRunAt = computeNextRunIso(params, now);
  }

  const record: ScheduledTaskRecord = {
    id: generateShortId("tsk"),
    owner: params.owner,
    title: String(params.title || "Scheduled Task").trim().slice(0, 90),
    prompt: String(params.prompt || "").trim().slice(0, 4000),
    cadence: params.cadence,
    intervalHours: params.intervalHours,
    dailyTime: params.dailyTime || "09:00",
    weeklyDay: params.weeklyDay ?? 1,
    useWebSearch: Boolean(params.useWebSearch),
    spaceId: params.spaceId || null,
    outputTarget: params.outputTarget || "report",
    status: "active",
    nextRunAt,
    lastRunAt: null,
    runHistory: [],
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };

  tasks.unshift(record);
  saveTasks(tasks);
  return record;
}

export function updateScheduledTask(
  owner: string,
  taskId: string,
  patch: Partial<ScheduledTaskRecord>
): ScheduledTaskRecord | null {
  const tasks = loadTasks();
  const task = tasks.find((t) => t.owner === owner && t.id === taskId);
  if (!task) return null;

  if (typeof patch.title === "string") task.title = patch.title.trim().slice(0, 90) || task.title;
  if (typeof patch.prompt === "string") task.prompt = patch.prompt.trim().slice(0, 4000) || task.prompt;
  if (patch.cadence) task.cadence = patch.cadence;
  if (patch.intervalHours !== undefined) task.intervalHours = patch.intervalHours;
  if (patch.dailyTime) task.dailyTime = patch.dailyTime;
  if (patch.weeklyDay !== undefined) task.weeklyDay = patch.weeklyDay;
  if (typeof patch.useWebSearch === "boolean") task.useWebSearch = patch.useWebSearch;
  if (patch.outputTarget) task.outputTarget = patch.outputTarget;
  if (patch.status === "active" || patch.status === "paused") {
    task.status = patch.status;
    if (task.status === "active" && !task.nextRunAt && task.cadence !== "once") {
      task.nextRunAt = computeNextRunIso(task);
    }
  }
  task.updatedAt = new Date().toISOString();
  saveTasks(tasks);
  return task;
}

export function triggerScheduledTaskNow(owner: string, taskId: string): CoworkJobRecord | null {
  const tasks = loadTasks();
  const task = tasks.find((t) => t.owner === owner && t.id === taskId);
  if (!task) return null;

  const job = enqueueCoworkJob({
    owner: task.owner,
    title: task.title,
    prompt: task.prompt,
    outputTarget: task.outputTarget,
    useWebSearch: task.useWebSearch,
    spaceId: task.spaceId,
    sourceTaskId: task.id,
  });

  task.lastRunAt = new Date().toISOString();
  task.runHistory.unshift({
    id: generateShortId("run"),
    jobId: job.id,
    startedAt: task.lastRunAt,
    status: "running",
    summary: "Queued in Cowork background runner…",
  });
  task.runHistory = task.runHistory.slice(0, 20);
  task.updatedAt = task.lastRunAt;
  saveTasks(tasks);
  return job;
}

export function deleteScheduledTask(owner: string, taskId: string): boolean {
  const tasks = loadTasks();
  const next = tasks.filter((t) => !(t.owner === owner && t.id === taskId));
  if (next.length !== tasks.length) {
    saveTasks(next);
    return true;
  }
  return false;
}

export function startAutomationScheduler(): void {
  if (schedulerTimer) return;

  // Recover any jobs left "running" from an unexpected server restart
  const jobs = loadJobs();
  let recovered = false;
  for (const j of jobs) {
    if (j.status === "running") {
      j.status = "queued";
      recovered = true;
    }
  }
  if (recovered) {
    saveJobs(jobs);
    setImmediate(() => drainCoworkQueue());
  }

  schedulerTimer = setInterval(() => {
    if (schedulerTickRunning) return;
    schedulerTickRunning = true;
    try {
      const now = new Date();
      const tasks = loadTasks();
      let changed = false;

      for (const task of tasks) {
        if (task.status !== "active" || !task.nextRunAt) continue;
        const dueMs = Date.parse(task.nextRunAt);
        if (Number.isNaN(dueMs) || dueMs > now.getTime()) continue;

        const job = enqueueCoworkJob({
          owner: task.owner,
          title: task.title,
          prompt: task.prompt,
          outputTarget: task.outputTarget,
          useWebSearch: task.useWebSearch,
          spaceId: task.spaceId,
          sourceTaskId: task.id,
        });

        task.lastRunAt = now.toISOString();
        task.nextRunAt = computeNextRunIso(task, now);
        if (task.cadence === "once") {
          task.status = "paused";
        }
        task.runHistory.unshift({
          id: generateShortId("run"),
          jobId: job.id,
          startedAt: now.toISOString(),
          status: "running",
          summary: "Scheduled run started in Cowork queue…",
        });
        task.runHistory = task.runHistory.slice(0, 20);
        task.updatedAt = now.toISOString();
        changed = true;
      }

      if (changed) saveTasks(tasks);
      drainCoworkQueue();
    } catch (err) {
      console.error("[Imbris Scheduler] Tick error:", sanitizeErrorText(err));
    } finally {
      schedulerTickRunning = false;
    }
  }, SCHEDULER_TICK_MS);

  // Allow graceful Node exit if needed
  if (typeof schedulerTimer.unref === "function") {
    schedulerTimer.unref();
  }
  console.info("[Imbris Automation] Scheduler active (30s tick, max 3 parallel Cowork jobs).");
}
