/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Headphones,
  Layers,
  Loader2,
  Mic,
  Pause,
  PenTool,
  Play,
  Plus,
  Presentation,
  RotateCw,
  Scale,
  Search,
  Sparkles,
  Target,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type {
  CoworkJobItem,
  CustomPersonaItem,
  ProjectSpace,
  RagDocumentItem,
  RagSearchMatchItem,
  SavedWorkspaceItem,
  ScheduledTaskItem,
  StudyPack,
  WorkspaceCanvasKind,
} from "../types";
import { safeFetchJson } from "../utils/safeFetch";
import { readFileAsBase64 } from "../utils/officeExporters";
import { AudioOverviewPlayer, evictAudioOverviewCache } from "./AudioOverviewPlayer";
import { PersonasPanel } from "./PersonasPanel";
import { RagStudyPackPanel } from "./RagStudyPackPanel";
import { AiCouncilPanel } from "./AiCouncilPanel";
import { WeakSpotRadarPanel } from "./WeakSpotRadarPanel";
import { VoiceStudioPanel } from "./VoiceStudioPanel";

export type WorkspacesHubTab =
  | "canvases"
  | "tasks"
  | "cowork"
  | "knowledge"
  | "personas"
  | "council"
  | "weakspots"
  | "voice";

interface WorkspacesHubModalProps {
  isOpen: boolean;
  initialTab?: WorkspacesHubTab;
  onClose: () => void;
  spaces?: ProjectSpace[];
  activeSpaceId?: string | null;
  onOpenWorkspace: (item: SavedWorkspaceItem) => void;
  onOpenMarkdownDeliverable: (title: string, markdown: string, target: string) => void;
  onUnreadCountChange?: (count: number) => void;
  onNotice?: (msg: string) => void;
  personas?: CustomPersonaItem[];
  activePersonaId?: string | null;
  onPersonasChange?: (next: CustomPersonaItem[]) => void;
  onSelectPersona?: (persona: CustomPersonaItem | null, closeAfter?: boolean) => void;
  onAskCoach?: (prompt: string) => void;
}

const CANVAS_TEMPLATES: Array<{
  kind: WorkspaceCanvasKind;
  label: string;
  desc: string;
  icon: React.ReactNode;
}> = [
  {
    kind: "sheet",
    label: "Sheet (.xlsx)",
    desc: "Formulas, tables, CSV/Excel",
    icon: <FileSpreadsheet className="w-4 h-4 text-[#C96A3D]" />,
  },
  {
    kind: "slides",
    label: "Slides (.pptx)",
    desc: "16:9 decks & speaker notes",
    icon: <Presentation className="w-4 h-4 text-[#C96A3D]" />,
  },
  {
    kind: "doc",
    label: "Doc (.docx)",
    desc: "Editorial prose & Word export",
    icon: <FileText className="w-4 h-4 text-[#C96A3D]" />,
  },
  {
    kind: "whiteboard",
    label: "Whiteboard",
    desc: "Stickies, flows & diagrams",
    icon: <PenTool className="w-4 h-4 text-[#C96A3D]" />,
  },
  {
    kind: "notebook",
    label: "Notebook (.ipynb)",
    desc: "Markdown, JS sandbox, Python",
    icon: <BookOpen className="w-4 h-4 text-[#C96A3D]" />,
  },
];

function getDefaultPayload(kind: WorkspaceCanvasKind, title: string): Record<string, any> {
  if (kind === "sheet") {
    return {
      title,
      activeSheetIndex: 0,
      sheets: [
        {
          name: "Sheet 1",
          rows: [
            ["Item", "Qty", "Price", "Total"],
            ["Design", "1", "18000", "=B2*C2"],
            ["Hosting", "3", "3500", "=B3*C3"],
            ["Total", "", "", "=SUM(D2:D3)"],
          ],
        },
      ],
    };
  }
  if (kind === "slides") {
    return {
      deckTitle: title,
      theme: "paper",
      slides: [
        {
          id: "s1",
          layout: "title",
          title,
          subtitle: "Drafted inside Imbris Slides",
          bullets: [],
          notes: "",
        },
        {
          id: "s2",
          layout: "content",
          title: "Key Takeaways",
          bullets: ["Edit bullets live here", "Ask AI to expand any slide", "Export real .pptx"],
          notes: "",
        },
      ],
    };
  }
  if (kind === "doc") {
    return {
      title,
      html: `<h1>${title}</h1><p>Start writing here or use the AI bar below to draft, summarize, or polish.</p>`,
      markdown: `# ${title}\n\nStart writing here or use the AI bar below.`,
    };
  }
  if (kind === "whiteboard") {
    return {
      title,
      nodes: [
        { id: "n1", type: "sticky", x: 100, y: 140, w: 190, h: 92, text: "Start Here", color: "#F6E7B4" },
        { id: "n2", type: "rect", x: 390, y: 140, w: 200, h: 92, text: "Key Step", color: "#DCE8F7" },
      ],
      edges: [{ id: "e1", from: "n1", to: "n2", label: "next" }],
      paths: [],
    };
  }
  return {
    notebookTitle: title,
    kernel: "JavaScript Sandbox / Python 3 Export",
    cells: [
      { id: "c1", type: "markdown", language: "markdown", source: `# ${title}\nAdd analysis cells below.`, outputs: [] },
      {
        id: "c2",
        type: "code",
        language: "javascript",
        source: "const nums = [12, 18, 24, 30];\nconsole.log('Sum:', nums.reduce((a,b)=>a+b,0));",
        outputs: [],
      },
    ],
  };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function WorkspacesHubModal({
  isOpen,
  initialTab = "canvases",
  onClose,
  spaces = [],
  activeSpaceId = null,
  onOpenWorkspace,
  onOpenMarkdownDeliverable,
  onUnreadCountChange,
  onNotice,
  personas: externalPersonas,
  activePersonaId = null,
  onPersonasChange,
  onSelectPersona,
  onAskCoach,
}: WorkspacesHubModalProps) {
  const [tab, setTab] = useState<WorkspacesHubTab>(initialTab);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [workspaces, setWorkspaces] = useState<SavedWorkspaceItem[]>([]);
  const [tasks, setTasks] = useState<ScheduledTaskItem[]>([]);
  const [jobs, setJobs] = useState<CoworkJobItem[]>([]);
  const [ragDocs, setRagDocs] = useState<RagDocumentItem[]>([]);

  // Upload & RAG Search state
  const [isUploading, setIsUploading] = useState(false);
  const [ragQuery, setRagQuery] = useState("");
  const [ragMatches, setRagMatches] = useState<RagSearchMatchItem[]>([]);
  const [isSearchingRag, setIsSearchingRag] = useState(false);
  const [activeAudioDocId, setActiveAudioDocId] = useState<string | null>(null);
  const [activeStudyDocId, setActiveStudyDocId] = useState<string | null>(null);
  const [studyPacksByDoc, setStudyPacksByDoc] = useState<Record<string, StudyPack>>({});
  const [localPersonas, setLocalPersonas] = useState<CustomPersonaItem[]>(externalPersonas || []);
  const uploadRef = useRef<HTMLInputElement | null>(null);

  const personasList = externalPersonas ?? localPersonas;
  const updatePersonasList = useCallback(
    (next: CustomPersonaItem[]) => {
      setLocalPersonas(next);
      onPersonasChange?.(next);
    },
    [onPersonasChange]
  );

  // New Task Form
  const [taskTitle, setTaskTitle] = useState("");
  const [taskPrompt, setTaskPrompt] = useState("");
  const [taskCadence, setTaskCadence] = useState<"once" | "interval" | "daily" | "weekly">("daily");
  const [taskIntervalHrs, setTaskIntervalHrs] = useState(6);
  const [taskDailyTime, setTaskDailyTime] = useState("09:00");
  const [taskWebSearch, setTaskWebSearch] = useState(true);
  const [taskTarget, setTaskTarget] = useState<"report" | "doc" | "sheet" | "slides">("report");
  const [taskSpaceId, setTaskSpaceId] = useState<string>(activeSpaceId || "");

  // New Cowork Job Form
  const [jobTitle, setJobTitle] = useState("");
  const [jobPrompt, setJobPrompt] = useState("");
  const [jobWebSearch, setJobWebSearch] = useState(true);
  const [jobTarget, setJobTarget] = useState<"report" | "doc" | "sheet" | "slides">("report");

  useEffect(() => {
    if (isOpen) setTab(initialTab);
  }, [isOpen, initialTab]);

  const loadAll = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setErrorMsg(null);
    try {
      const [wsRes, tRes, jRes, rRes, spRes, pRes] = await Promise.all([
        safeFetchJson<any>("/api/workspaces/artifacts"),
        safeFetchJson<any>("/api/tasks"),
        safeFetchJson<any>("/api/cowork/jobs"),
        safeFetchJson<any>("/api/rag/documents"),
        safeFetchJson<any>("/api/rag/study-packs"),
        safeFetchJson<any>("/api/personas"),
      ]);
      if (wsRes.ok && Array.isArray(wsRes.data?.artifacts)) setWorkspaces(wsRes.data.artifacts);
      if (tRes.ok && Array.isArray(tRes.data?.tasks)) setTasks(tRes.data.tasks);
      if (jRes.ok && Array.isArray(jRes.data?.jobs)) {
        setJobs(jRes.data.jobs);
        onUnreadCountChange?.(Number(jRes.data.unreadCount || 0));
      }
      if (rRes.ok && Array.isArray(rRes.data?.documents)) setRagDocs(rRes.data.documents);
      if (spRes.ok && Array.isArray(spRes.data?.packs)) {
        const mapped: Record<string, StudyPack> = {};
        for (const entry of spRes.data.packs) {
          if (entry?.docId && entry?.studyPack) mapped[entry.docId] = entry.studyPack;
        }
        setStudyPacksByDoc(mapped);
      }
      if (pRes.ok && Array.isArray(pRes.data?.personas)) {
        updatePersonasList(pRes.data.personas);
      }
    } catch (err: any) {
      if (!silent) setErrorMsg(err?.message || "Could not load workspace data.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [onUnreadCountChange, updatePersonasList]);

  useEffect(() => {
    if (!isOpen) return;
    loadAll();
    const timer = window.setInterval(() => loadAll(true), 4500);
    return () => window.clearInterval(timer);
  }, [isOpen, loadAll]);

  useEffect(() => {
    if (isOpen && tab === "cowork") {
      safeFetchJson("/api/cowork/jobs/mark-read", { method: "POST" }).then(() => {
        onUnreadCountChange?.(0);
      });
    }
  }, [isOpen, tab, onUnreadCountChange]);

  if (!isOpen) return null;

  const createCanvas = async (kind: WorkspaceCanvasKind, label: string) => {
    setErrorMsg(null);
    const title = `New ${label.split(" ")[0]}`;
    const res = await safeFetchJson<any>("/api/workspaces/artifacts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind,
        title,
        payload: getDefaultPayload(kind, title),
        spaceId: activeSpaceId || null,
      }),
    });
    if (!res.ok || !res.data?.artifact) {
      setErrorMsg(res.data?.error || res.error || "Failed to create workspace.");
      return;
    }
    setWorkspaces((prev) => [res.data.artifact, ...prev]);
    onOpenWorkspace(res.data.artifact);
    onClose();
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>, openInCanvas = true) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    setIsUploading(true);
    setErrorMsg(null);
    try {
      const dataBase64 = await readFileAsBase64(file);
      const endpoint = openInCanvas ? "/api/workspaces/upload" : "/api/rag/upload";
      const res = await safeFetchJson<any>(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: file.name,
          dataBase64,
          spaceId: activeSpaceId || null,
          indexRag: true,
        }),
      });
      if (!res.ok || !res.data?.ok) {
        throw new Error(res.data?.error || res.error || "Upload failed.");
      }
      await loadAll(true);
      if (openInCanvas && res.data?.artifact) {
        onNotice?.(`Opened ${file.name} and indexed it for search.`);
        onOpenWorkspace(res.data.artifact);
        onClose();
      } else {
        onNotice?.(`Indexed ${file.name} for Semantic RAG.`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "Upload failed.");
    } finally {
      setIsUploading(false);
    }
  };

  const deleteWorkspace = async (id: string) => {
    await safeFetchJson(`/api/workspaces/artifacts/${id}`, { method: "DELETE" });
    setWorkspaces((prev) => prev.filter((w) => w.id !== id));
  };

  const createTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskPrompt.trim()) return;
    const res = await safeFetchJson<any>("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: taskTitle.trim() || taskPrompt.trim().slice(0, 48),
        prompt: taskPrompt.trim(),
        cadence: taskCadence,
        intervalHours: taskIntervalHrs,
        dailyTime: taskDailyTime,
        useWebSearch: taskWebSearch,
        outputTarget: taskTarget,
        spaceId: taskSpaceId || null,
      }),
    });
    if (!res.ok || !res.data?.task) {
      setErrorMsg(res.data?.error || res.error || "Could not schedule task.");
      return;
    }
    setTasks((prev) => [res.data.task, ...prev]);
    setTaskTitle("");
    setTaskPrompt("");
    onNotice?.("Scheduled task saved.");
  };

  const toggleTaskStatus = async (task: ScheduledTaskItem) => {
    const nextStatus = task.status === "active" ? "paused" : "active";
    const res = await safeFetchJson<any>(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: nextStatus }),
    });
    if (res.ok && res.data?.task) {
      setTasks((prev) => prev.map((t) => (t.id === task.id ? res.data.task : t)));
    }
  };

  const runTaskNow = async (taskId: string) => {
    const res = await safeFetchJson<any>(`/api/tasks/${taskId}/run`, { method: "POST" });
    if (res.ok) {
      onNotice?.("Task queued in Cowork runner.");
      await loadAll(true);
      setTab("cowork");
    }
  };

  const deleteTask = async (taskId: string) => {
    await safeFetchJson(`/api/tasks/${taskId}`, { method: "DELETE" });
    setTasks((prev) => prev.filter((t) => t.id !== taskId));
  };

  const createCoworkJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!jobPrompt.trim()) return;
    const res = await safeFetchJson<any>("/api/cowork/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: jobTitle.trim() || jobPrompt.trim().slice(0, 48),
        prompt: jobPrompt.trim(),
        useWebSearch: jobWebSearch,
        outputTarget: jobTarget,
        spaceId: activeSpaceId || null,
      }),
    });
    if (!res.ok || !res.data?.job) {
      setErrorMsg(res.data?.error || res.error || "Could not start job.");
      return;
    }
    setJobs((prev) => [res.data.job, ...prev]);
    setJobTitle("");
    setJobPrompt("");
    onNotice?.("Job queued in parallel Cowork runner.");
  };

  const handleRagSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ragQuery.trim()) return;
    setIsSearchingRag(true);
    try {
      const res = await safeFetchJson<any>("/api/rag/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: ragQuery.trim(), topK: 6 }),
      });
      if (res.ok && Array.isArray(res.data?.matches)) {
        setRagMatches(res.data.matches);
      }
    } finally {
      setIsSearchingRag(false);
    }
  };

  const deleteRagDoc = async (id: string) => {
    await safeFetchJson(`/api/rag/documents/${id}`, { method: "DELETE" });
    evictAudioOverviewCache(`rag:${id}|`);
    setActiveAudioDocId((prev) => (prev === id ? null : prev));
    setActiveStudyDocId((prev) => (prev === id ? null : prev));
    setStudyPacksByDoc((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setRagDocs((prev) => prev.filter((d) => d.id !== id));
    setRagMatches((prev) => prev.filter((m) => m.docId !== id));
  };

  const tabs: Array<{ id: WorkspacesHubTab; label: string; icon: React.ReactNode }> = [
    { id: "canvases", label: "Canvases", icon: <Layers className="w-3.5 h-3.5" /> },
    { id: "tasks", label: "Scheduled Tasks", icon: <CalendarClock className="w-3.5 h-3.5" /> },
    { id: "cowork", label: "Cowork Queue", icon: <Play className="w-3.5 h-3.5" /> },
    { id: "knowledge", label: "Knowledge (RAG)", icon: <Database className="w-3.5 h-3.5" /> },
    { id: "personas", label: "Personas", icon: <Sparkles className="w-3.5 h-3.5" /> },
    { id: "council", label: "AI Council", icon: <Scale className="w-3.5 h-3.5" /> },
    { id: "weakspots", label: "Weak-Spot Radar", icon: <Target className="w-3.5 h-3.5" /> },
    { id: "voice", label: "Voice Studio", icon: <Mic className="w-3.5 h-3.5" /> },
  ];

  const activeJobsCount = jobs.filter((j) => j.status === "queued" || j.status === "running").length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-2xl border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-[#E2DFD7] dark:border-[#3A3835] bg-[#F4F2EC] dark:bg-[#262624]">
          <div>
            <h2 className="text-base font-semibold tracking-tight imbris-serif-reading">
              Workspaces & Automation
            </h2>
            <p className="text-xs text-slate-500 dark:text-[#A8A49B] mt-0.5">
              {workspaces.length} canvases · {tasks.filter((t) => t.status === "active").length} active tasks · {activeJobsCount} running · {ragDocs.length} indexed files
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Workspaces"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Segmented Tabs */}
        <div className="flex items-center gap-1 px-4 py-2 border-b border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] overflow-x-auto">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                tab === t.id
                  ? "bg-[#262624] dark:bg-[#FAF9F5] text-white dark:text-[#1A1918]"
                  : "text-slate-600 dark:text-[#A8A49B] hover:bg-[#F4F2EC] dark:hover:bg-[#262624]"
              }`}
            >
              {t.icon}
              {t.label}
              {t.id === "cowork" && activeJobsCount > 0 && (
                <span className="tabular-nums opacity-80">({activeJobsCount})</span>
              )}
            </button>
          ))}
        </div>

        {errorMsg && (
          <div className="px-5 py-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border-b border-red-200 dark:border-red-900/40">
            {errorMsg}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {loading && (
            <div className="flex items-center justify-center py-8 text-xs text-slate-500 gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading workspace data…
            </div>
          )}

          {/* TAB 1: CANVASES */}
          {!loading && tab === "canvases" && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-[#A8A49B]">
                  Create New Canvas
                </h3>
                <div>
                  <input
                    ref={uploadRef}
                    type="file"
                    accept=".xlsx,.xls,.csv,.pptx,.docx,.ipynb,.pdf,.md,.txt"
                    className="hidden"
                    onChange={(e) => handleUploadFile(e, true)}
                  />
                  <button
                    type="button"
                    onClick={() => uploadRef.current?.click()}
                    disabled={isUploading}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c31] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {isUploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                    Upload Office / PDF File
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {CANVAS_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.kind}
                    type="button"
                    onClick={() => createCanvas(tpl.kind, tpl.label)}
                    className="text-left p-4 rounded-xl border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] hover:border-[#C96A3D] transition-colors cursor-pointer space-y-1.5"
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      {tpl.icon}
                      <span>{tpl.label}</span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-[#A8A49B]">{tpl.desc}</p>
                  </button>
                ))}
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-[#A8A49B]">
                  Saved Files ({workspaces.length})
                </h3>
                {workspaces.length === 0 ? (
                  <p className="text-xs text-slate-500 py-6 border-t border-[#E2DFD7] dark:border-[#3A3835]">
                    No saved canvases yet. Create a Sheet, Slides deck, Doc, Whiteboard, or Notebook above — or upload an existing file.
                  </p>
                ) : (
                  <div className="divide-y divide-[#E2DFD7] dark:divide-[#3A3835] border-y border-[#E2DFD7] dark:border-[#3A3835]">
                    {workspaces.map((ws) => (
                      <div key={ws.id} className="flex items-center justify-between gap-3 py-3">
                        <button
                          type="button"
                          onClick={() => {
                            onOpenWorkspace(ws);
                            onClose();
                          }}
                          className="text-left min-w-0 flex-1 cursor-pointer hover:text-[#C96A3D]"
                        >
                          <div className="text-sm font-medium truncate">{ws.title}</div>
                          <div className="text-[11px] text-slate-500 dark:text-[#A8A49B] tabular-nums">
                            {ws.kind} · Updated {new Date(ws.updatedAt).toLocaleDateString()}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteWorkspace(ws.id)}
                          className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                          title="Delete canvas"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: SCHEDULED TASKS */}
          {!loading && tab === "tasks" && (
            <div className="space-y-6">
              <form
                onSubmit={createTask}
                className="p-4 rounded-xl border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    placeholder="Task name (e.g. Daily AI Briefing)"
                    className="px-3 py-2 rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] text-xs focus:outline-none focus:border-[#C96A3D]"
                  />
                  <div className="flex items-center gap-2">
                    <select
                      value={taskCadence}
                      onChange={(e) => setTaskCadence(e.target.value as any)}
                      className="flex-1 px-2.5 py-2 rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] text-xs"
                    >
                      <option value="daily">Daily</option>
                      <option value="weekly">Weekly</option>
                      <option value="interval">Every N hours</option>
                      <option value="once">Run once</option>
                    </select>
                    {taskCadence === "interval" ? (
                      <input
                        type="number"
                        min={1}
                        max={168}
                        value={taskIntervalHrs}
                        onChange={(e) => setTaskIntervalHrs(Number(e.target.value || 6))}
                        className="w-20 px-2.5 py-2 rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] text-xs tabular-nums"
                      />
                    ) : taskCadence !== "once" ? (
                      <input
                        type="time"
                        value={taskDailyTime}
                        onChange={(e) => setTaskDailyTime(e.target.value)}
                        className="px-2.5 py-2 rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] text-xs tabular-nums"
                      />
                    ) : null}
                  </div>
                </div>

                <textarea
                  value={taskPrompt}
                  onChange={(e) => setTaskPrompt(e.target.value)}
                  rows={2}
                  placeholder="What should Imbris research, analyze, or draft automatically?"
                  className="w-full px-3 py-2 rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] text-xs focus:outline-none focus:border-[#C96A3D] resize-none"
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-[#A8A49B]">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={taskWebSearch}
                        onChange={(e) => setTaskWebSearch(e.target.checked)}
                      />
                      Live web search
                    </label>
                    <select
                      value={taskTarget}
                      onChange={(e) => setTaskTarget(e.target.value as any)}
                      className="px-2 py-1 rounded border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] text-xs"
                    >
                      <option value="report">Output: Briefing</option>
                      <option value="doc">Output: Doc</option>
                      <option value="sheet">Output: Table</option>
                      <option value="slides">Output: Slide outline</option>
                    </select>
                    {spaces.length > 0 && (
                      <select
                        value={taskSpaceId}
                        onChange={(e) => setTaskSpaceId(e.target.value)}
                        className="px-2 py-1 rounded border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] text-xs"
                      >
                        <option value="">All knowledge</option>
                        {spaces.map((s) => (
                          <option key={s.id} value={s.id}>
                            Project: {s.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={!taskPrompt.trim()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c31] disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Schedule
                  </button>
                </div>
              </form>

              <div className="divide-y divide-[#E2DFD7] dark:divide-[#3A3835] border-y border-[#E2DFD7] dark:border-[#3A3835]">
                {tasks.length === 0 ? (
                  <p className="text-xs text-slate-500 py-6">
                    No scheduled tasks yet. Recurring tasks run on the server automatically and deliver alerts when finished.
                  </p>
                ) : (
                  tasks.map((t) => (
                    <div key={t.id} className="py-3.5 space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-medium">{t.title}</div>
                          <div className="text-xs text-slate-500 dark:text-[#A8A49B] mt-0.5 tabular-nums">
                            {t.status === "active" ? "Active" : "Paused"} · {t.cadence}
                            {t.nextRunAt ? ` · Next: ${new Date(t.nextRunAt).toLocaleString()}` : ""}
                            {t.useWebSearch ? " · Web search" : ""}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => runTaskNow(t.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded border border-[#E2DFD7] dark:border-[#3A3835] hover:border-[#C96A3D] cursor-pointer"
                          >
                            <Play className="w-3 h-3" /> Run now
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleTaskStatus(t)}
                            className="p-1.5 rounded border border-[#E2DFD7] dark:border-[#3A3835] cursor-pointer"
                            title={t.status === "active" ? "Pause" : "Resume"}
                          >
                            {t.status === "active" ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteTask(t.id)}
                            className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      {t.runHistory.length > 0 && (
                        <div className="text-[11px] text-slate-500 dark:text-[#A8A49B] tabular-nums">
                          Last run ({t.runHistory[0].status}): {t.runHistory[0].summary}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 3: COWORK PARALLEL JOBS */}
          {!loading && tab === "cowork" && (
            <div className="space-y-6">
              <form
                onSubmit={createCoworkJob}
                className="p-4 rounded-xl border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] space-y-3"
              >
                <input
                  type="text"
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  placeholder="Job title (e.g. Q4 Competitor Matrix)"
                  className="w-full px-3 py-2 rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] text-xs focus:outline-none focus:border-[#C96A3D]"
                />
                <textarea
                  value={jobPrompt}
                  onChange={(e) => setJobPrompt(e.target.value)}
                  rows={2}
                  placeholder="Delegate a task to run in the background (up to 3 run simultaneously while you keep chatting)…"
                  className="w-full px-3 py-2 rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] text-xs focus:outline-none focus:border-[#C96A3D] resize-none"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-[#A8A49B]">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={jobWebSearch}
                        onChange={(e) => setJobWebSearch(e.target.checked)}
                      />
                      Live web search
                    </label>
                    <select
                      value={jobTarget}
                      onChange={(e) => setJobTarget(e.target.value as any)}
                      className="px-2 py-1 rounded border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] text-xs"
                    >
                      <option value="report">Briefing</option>
                      <option value="doc">Doc draft</option>
                      <option value="sheet">Table data</option>
                      <option value="slides">Slide outline</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    disabled={!jobPrompt.trim()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c31] disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" /> Queue Job
                  </button>
                </div>
              </form>

              <div className="divide-y divide-[#E2DFD7] dark:divide-[#3A3835] border-y border-[#E2DFD7] dark:border-[#3A3835]">
                {jobs.length === 0 ? (
                  <p className="text-xs text-slate-500 py-6">
                    No background Cowork jobs yet. Queue multiple tasks above to execute them in parallel.
                  </p>
                ) : (
                  jobs.map((job) => (
                    <div key={job.id} className="py-3.5 space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-medium">{job.title}</div>
                          <div className="text-[11px] text-slate-500 dark:text-[#A8A49B] mt-0.5 tabular-nums">
                            {job.status} · {job.outputTarget} · {new Date(job.createdAt).toLocaleTimeString()}
                            {job.sources.length > 0 ? ` · ${job.sources.length} sources` : ""}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {job.status === "completed" && (
                            <button
                              type="button"
                              onClick={() => {
                                onOpenMarkdownDeliverable(job.title, job.resultMarkdown, job.outputTarget);
                                onClose();
                              }}
                              className="px-2.5 py-1 text-xs font-semibold rounded bg-[#C96A3D] text-white cursor-pointer"
                            >
                              Open
                            </button>
                          )}
                          {(job.status === "queued" || job.status === "running") && (
                            <button
                              type="button"
                              onClick={() =>
                                safeFetchJson(`/api/cowork/jobs/${job.id}/cancel`, { method: "POST" }).then(() =>
                                  loadAll(true)
                                )
                              }
                              className="px-2 py-1 text-xs rounded border border-[#E2DFD7] dark:border-[#3A3835] cursor-pointer"
                            >
                              Cancel
                            </button>
                          )}
                          {(job.status === "failed" || job.status === "cancelled") && (
                            <button
                              type="button"
                              onClick={() =>
                                safeFetchJson(`/api/cowork/jobs/${job.id}/retry`, { method: "POST" }).then(() =>
                                  loadAll(true)
                                )
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded border border-[#E2DFD7] dark:border-[#3A3835] cursor-pointer"
                            >
                              <RotateCw className="w-3 h-3" /> Retry
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              safeFetchJson(`/api/cowork/jobs/${job.id}`, { method: "DELETE" }).then(() =>
                                setJobs((p) => p.filter((x) => x.id !== job.id))
                              )
                            }
                            className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                        {job.steps.map((s, idx) => (
                          <span key={idx} className="inline-flex items-center gap-1">
                            {s.state === "done" && <CheckCircle2 className="w-3 h-3 text-emerald-600" />}
                            {s.state === "active" && <Loader2 className="w-3 h-3 animate-spin text-[#C96A3D]" />}
                            {s.label}
                            {s.detail ? ` (${s.detail})` : ""}
                          </span>
                        ))}
                      </div>
                      {job.error && <div className="text-xs text-red-600 dark:text-red-400">{job.error}</div>}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 4: SEMANTIC RAG KNOWLEDGE VAULT */}
          {!loading && tab === "knowledge" && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-medium">Indexed Large-File Knowledge</h3>
                  <p className="text-xs text-slate-500 dark:text-[#A8A49B]">
                    Hybrid semantic + lexical retrieval runs automatically in chat, Agent Mode, Tasks, and Cowork — with exact page/sheet/slide citations.
                  </p>
                </div>
                <div>
                  <input
                    id="rag-upload-input"
                    type="file"
                    accept=".pdf,.docx,.xlsx,.xls,.csv,.pptx,.ipynb,.md,.txt,.json,.ts,.tsx,.js,.py"
                    className="hidden"
                    onChange={(e) => handleUploadFile(e, false)}
                  />
                  <label
                    htmlFor="rag-upload-input"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#C96A3D] hover:bg-[#b55c31] text-white text-xs font-semibold cursor-pointer"
                  >
                    {isUploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                    Index File (up to 10 MB)
                  </label>
                </div>
              </div>

              {/* Test Retrieval */}
              <form onSubmit={handleRagSearch} className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={ragQuery}
                    onChange={(e) => setRagQuery(e.target.value)}
                    placeholder="Test semantic search across your indexed files…"
                    className="w-full pl-8 pr-3 py-2 rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] text-xs focus:outline-none focus:border-[#C96A3D]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!ragQuery.trim() || isSearchingRag}
                  className="px-3.5 py-2 rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] text-xs font-medium hover:border-[#C96A3D] cursor-pointer"
                >
                  {isSearchingRag ? "Searching…" : "Search"}
                </button>
              </form>

              {ragMatches.length > 0 && (
                <div className="space-y-2 border-t border-[#E2DFD7] dark:border-[#3A3835] pt-4">
                  <h4 className="text-xs font-semibold text-slate-500">Top Retrieved Excerpts</h4>
                  <div className="space-y-2">
                    {ragMatches.map((m) => (
                      <div
                        key={m.chunkId}
                        className="p-3 rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] space-y-1"
                      >
                        <div className="text-[11px] font-medium text-[#C96A3D] tabular-nums">
                          {m.citationLabel} · {m.matchType} · score {m.score}
                        </div>
                        <p className="text-xs text-slate-700 dark:text-[#D9D5CC] whitespace-pre-wrap line-clamp-4">
                          {m.snippet}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="divide-y divide-[#E2DFD7] dark:divide-[#3A3835] border-y border-[#E2DFD7] dark:border-[#3A3835]">
                {ragDocs.length === 0 ? (
                  <p className="text-xs text-slate-500 py-6">
                    No files indexed yet. Upload a PDF, Word doc, Excel sheet, PowerPoint deck, Notebook, or code file.
                  </p>
                ) : (
                  ragDocs.map((d) => (
                    <div key={d.id} className="py-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-medium truncate">{d.title}</div>
                          <div className="text-[11px] text-slate-500 dark:text-[#A8A49B] tabular-nums">
                            {d.fileType.toUpperCase()} · {formatBytes(d.sizeBytes)} · {d.chunkCount} chunks · {new Date(d.createdAt).toLocaleDateString()}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveAudioDocId(null);
                              setActiveStudyDocId((prev) => (prev === d.id ? null : d.id));
                            }}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              activeStudyDocId === d.id
                                ? "border-[#C96A3D] bg-[#C96A3D]/10 text-[#C96A3D]"
                                : "border-[#E2DFD7] dark:border-[#3A3835] text-slate-600 dark:text-[#D1CDC4] hover:border-[#C96A3D]/60 hover:text-[#C96A3D]"
                            }`}
                            title={
                              activeStudyDocId === d.id
                                ? "Hide Study Pack"
                                : studyPacksByDoc[d.id]
                                ? "Open saved Study Pack (Flashcards, Quiz & Guide)"
                                : "Generate Study Pack from document (Flashcards, Quiz & Guide)"
                            }
                            aria-expanded={activeStudyDocId === d.id}
                          >
                            <GraduationCap className="w-3.5 h-3.5 shrink-0" />
                            <span className="hidden sm:inline">Study Pack</span>
                            {studyPacksByDoc[d.id] && (
                              <span
                                className="w-1.5 h-1.5 rounded-full bg-[#C96A3D] shrink-0"
                                aria-label="Saved"
                              />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveStudyDocId(null);
                              setActiveAudioDocId((prev) => (prev === d.id ? null : d.id));
                            }}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              activeAudioDocId === d.id
                                ? "border-[#C96A3D] bg-[#C96A3D]/10 text-[#C96A3D]"
                                : "border-[#E2DFD7] dark:border-[#3A3835] text-slate-600 dark:text-[#D1CDC4] hover:border-[#C96A3D]/60 hover:text-[#C96A3D]"
                            }`}
                            title={
                              activeAudioDocId === d.id
                                ? "Hide Audio Overview"
                                : "Generate 2-host Audio Overview (Aarav & Meera)"
                            }
                            aria-expanded={activeAudioDocId === d.id}
                          >
                            <Headphones className="w-3.5 h-3.5 shrink-0" />
                            <span className="hidden sm:inline">Audio Overview</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteRagDoc(d.id)}
                            className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                            title="Delete indexed file"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      {activeStudyDocId === d.id && (
                        <RagStudyPackPanel
                          docId={d.id}
                          docTitle={d.title}
                          initialPack={studyPacksByDoc[d.id] || null}
                          onPackSaved={(docId, pack) => {
                            setStudyPacksByDoc((prev) => {
                              const next = { ...prev };
                              if (pack) next[docId] = pack;
                              else delete next[docId];
                              return next;
                            });
                          }}
                          onAskCoach={
                            onAskCoach
                              ? (prompt) => {
                                  onAskCoach(prompt);
                                  onClose();
                                }
                              : undefined
                          }
                          onClose={() => setActiveStudyDocId(null)}
                          onNotice={onNotice}
                        />
                      )}
                      {activeAudioDocId === d.id && (
                        <AudioOverviewPlayer
                          sourceKey={`rag:${d.id}`}
                          sourceType="rag"
                          sourceTitle={d.title}
                          docId={d.id}
                          onClose={() => setActiveAudioDocId(null)}
                          onNotice={onNotice}
                        />
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === "personas" && (
            <PersonasPanel
              personas={personasList}
              ragDocs={ragDocs}
              activePersonaId={activePersonaId}
              onPersonasChange={updatePersonasList}
              onSelectPersona={(persona, closeAfter) => {
                onSelectPersona?.(persona, closeAfter);
                if (closeAfter) onClose();
              }}
              onNotice={onNotice}
            />
          )}

          {tab === "council" && (
            <AiCouncilPanel
              personas={personasList}
              onSaveToDocs={(title, markdown) => {
                onOpenMarkdownDeliverable(title, markdown, "doc");
                onClose();
              }}
              onNotice={onNotice}
            />
          )}

          {tab === "weakspots" && (
            <WeakSpotRadarPanel
              onOpenKnowledge={() => setTab("knowledge")}
              onAskCoach={
                onAskCoach
                  ? (prompt) => {
                      onAskCoach(prompt);
                      onClose();
                    }
                  : undefined
              }
              onNotice={onNotice}
            />
          )}

          {tab === "voice" && (
            <VoiceStudioPanel
              onSaveToDocs={(title, markdown) => {
                onOpenMarkdownDeliverable(title, markdown, "doc");
                onClose();
              }}
              onNotice={onNotice}
            />
          )}
        </div>
      </div>
    </div>
  );
}
