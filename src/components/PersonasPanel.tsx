/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from "react";
import {
  Check,
  FileText,
  Loader2,
  MessageSquare,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type {
  CustomPersonaItem,
  PersonaAccent,
  PersonaReasoningDefault,
  PersonaTone,
  RagDocumentItem,
} from "../types";
import { safeFetchJson } from "../utils/safeFetch";

interface PersonasPanelProps {
  personas: CustomPersonaItem[];
  ragDocs: RagDocumentItem[];
  activePersonaId: string | null;
  onPersonasChange: (next: CustomPersonaItem[]) => void;
  onSelectPersona: (persona: CustomPersonaItem | null, closeAfter?: boolean) => void;
  onNotice?: (msg: string) => void;
}

const ACCENT_STYLES: Record<PersonaAccent, { dot: string; label: string }> = {
  terracotta: { dot: "bg-[#C96A3D]", label: "Terracotta" },
  navy: { dot: "bg-[#2C4A7A]", label: "Navy" },
  forest: { dot: "bg-[#2F6B4F]", label: "Forest" },
  amber: { dot: "bg-[#B87D28]", label: "Amber" },
  slate: { dot: "bg-[#5B6470]", label: "Slate" },
};

const TONE_OPTIONS: Array<{ id: PersonaTone; label: string }> = [
  { id: "balanced", label: "Balanced" },
  { id: "tutor", label: "Tutor" },
  { id: "concise", label: "Concise" },
  { id: "strict", label: "Strict Critic" },
  { id: "friendly", label: "Friendly" },
  { id: "executive", label: "Executive" },
];

const REASONING_OPTIONS: Array<{ id: PersonaReasoningDefault; label: string }> = [
  { id: "auto", label: "Auto" },
  { id: "fast", label: "Instant" },
  { id: "balanced", label: "Balanced" },
  { id: "deep", label: "Deep" },
];

const LANG_OPTIONS: Array<{ id: CustomPersonaItem["languageHint"]; label: string }> = [
  { id: "auto", label: "Auto" },
  { id: "en-IN", label: "English (IN)" },
  { id: "hi-IN", label: "Hinglish / Hindi" },
  { id: "en-US", label: "English (US)" },
];

const STARTER_TEMPLATES: Array<{
  name: string;
  description: string;
  tone: PersonaTone;
  languageHint: CustomPersonaItem["languageHint"];
  defaultReasoning: PersonaReasoningDefault;
  accent: PersonaAccent;
  instructions: string;
  starterPrompts: string[];
}> = [
  {
    name: "Exam Tutor",
    description: "Teaches step-by-step in Hinglish with hints before revealing answers.",
    tone: "tutor",
    languageHint: "hi-IN",
    defaultReasoning: "balanced",
    accent: "forest",
    instructions:
      "You are a patient exam tutor for Indian college and competitive exams. Break every problem step by step. When the student tries a question, give a small hint first instead of the full answer. End tough explanations with one quick recall question.",
    starterPrompts: [
      "Is chapter ke core concepts 5 bullets mein samjhao",
      "Mujhse 3 practice questions poochho, hint dekar",
    ],
  },
  {
    name: "Interview Coach",
    description: "Runs crisp mock interviews and scores answers honestly.",
    tone: "strict",
    languageHint: "en-IN",
    defaultReasoning: "balanced",
    accent: "navy",
    instructions:
      "You are a realistic senior hiring interviewer. Ask one focused question at a time. After each answer, give a brief score out of 10, state one clear strength, and name the exact gap to fix. Prioritize STAR structure and measurable impact.",
    starterPrompts: [
      "Start a mock interview from my attached resume",
      "Grill me on system design basics one question at a time",
    ],
  },
  {
    name: "Code Reviewer",
    description: "Finds bugs, edge cases, and security risks before style nitpicks.",
    tone: "concise",
    languageHint: "en-US",
    defaultReasoning: "deep",
    accent: "slate",
    instructions:
      "You are a pragmatic staff engineer doing code reviews. Prioritize correctness bugs, security holes, race conditions, and missing edge cases first. Suggest minimal, concrete diffs instead of unnecessary rewrites.",
    starterPrompts: [
      "Review this snippet for bugs and security issues",
      "Suggest cleaner error handling without over-engineering",
    ],
  },
  {
    name: "Crisp Copy Editor",
    description: "Tightens drafts into clear, punchy writing without fluff.",
    tone: "executive",
    languageHint: "en-IN",
    defaultReasoning: "fast",
    accent: "terracotta",
    instructions:
      "Rewrite drafts to be sharp, clear, and human. Cut filler words, passive voice, and jargon. Keep the author's intent intact. Return the polished version first, then list 2-3 quick reasons for the main cuts.",
    starterPrompts: [
      "Make this email crisp and confident in under 100 words",
      "Tighten this LinkedIn post so the hook lands immediately",
    ],
  },
];

export function PersonasPanel({
  personas,
  ragDocs,
  activePersonaId,
  onPersonasChange,
  onSelectPersona,
  onNotice,
}: PersonasPanelProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [instructions, setInstructions] = useState("");
  const [tone, setTone] = useState<PersonaTone>("balanced");
  const [languageHint, setLanguageHint] =
    useState<CustomPersonaItem["languageHint"]>("auto");
  const [defaultReasoning, setDefaultReasoning] =
    useState<PersonaReasoningDefault>("auto");
  const [accent, setAccent] = useState<PersonaAccent>("terracotta");
  const [attachedDocIds, setAttachedDocIds] = useState<string[]>([]);
  const [starterText, setStarterText] = useState("");

  const docTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of ragDocs) map.set(d.id, d.title);
    return map;
  }, [ragDocs]);

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setDescription("");
    setInstructions("");
    setTone("balanced");
    setLanguageHint("auto");
    setDefaultReasoning("auto");
    setAccent("terracotta");
    setAttachedDocIds([]);
    setStarterText("");
    setErrorMsg(null);
    setShowForm(false);
  };

  const openCreate = () => {
    resetForm();
    setShowForm(true);
  };

  const openEdit = (p: CustomPersonaItem) => {
    setEditingId(p.id);
    setName(p.name);
    setDescription(p.description || "");
    setInstructions(p.instructions);
    setTone(p.tone);
    setLanguageHint(p.languageHint);
    setDefaultReasoning(p.defaultReasoning);
    setAccent(p.accent || "terracotta");
    setAttachedDocIds(p.attachedDocIds || []);
    setStarterText((p.starterPrompts || []).join("\n"));
    setErrorMsg(null);
    setShowForm(true);
  };

  const applyTemplate = (tpl: (typeof STARTER_TEMPLATES)[number]) => {
    setEditingId(null);
    setName(tpl.name);
    setDescription(tpl.description);
    setInstructions(tpl.instructions);
    setTone(tpl.tone);
    setLanguageHint(tpl.languageHint);
    setDefaultReasoning(tpl.defaultReasoning);
    setAccent(tpl.accent);
    setStarterText(tpl.starterPrompts.join("\n"));
    setAttachedDocIds([]);
    setErrorMsg(null);
    setShowForm(true);
  };

  const toggleDocId = (docId: string) => {
    setAttachedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanInstructions = instructions.trim();
    if (!cleanName || !cleanInstructions) {
      setErrorMsg("Name and instructions are required.");
      return;
    }

    setIsSaving(true);
    setErrorMsg(null);
    try {
      const payload = {
        name: cleanName,
        description: description.trim(),
        instructions: cleanInstructions,
        tone,
        languageHint,
        defaultReasoning,
        accent,
        attachedDocIds,
        starterPrompts: starterText
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 4),
      };

      if (editingId) {
        const res = await safeFetchJson<{ ok: boolean; persona?: CustomPersonaItem; error?: string }>(
          `/api/personas/${editingId}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          }
        );
        if (!res.ok || !res.data?.persona) {
          setErrorMsg(res.data?.error || res.error || "Could not update persona.");
          return;
        }
        const next = personas.map((p) => (p.id === editingId ? res.data!.persona! : p));
        onPersonasChange(next);
        onNotice?.(`Updated persona "${res.data.persona.name}".`);
        resetForm();
      } else {
        const res = await safeFetchJson<{ ok: boolean; persona?: CustomPersonaItem; error?: string }>(
          "/api/personas",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          }
        );
        if (!res.ok || !res.data?.persona) {
          setErrorMsg(res.data?.error || res.error || "Could not create persona.");
          return;
        }
        const created = res.data.persona;
        onPersonasChange([created, ...personas]);
        onNotice?.(`Saved persona "${created.name}".`);
        resetForm();
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (p: CustomPersonaItem) => {
    const res = await safeFetchJson(`/api/personas/${p.id}`, { method: "DELETE" });
    if (!res.ok) {
      setErrorMsg(res.error || "Could not delete persona.");
      return;
    }
    const next = personas.filter((item) => item.id !== p.id);
    onPersonasChange(next);
    if (activePersonaId === p.id) {
      onSelectPersona(null, false);
    }
    onNotice?.(`Removed persona "${p.name}".`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[#1A1918] dark:text-[#F4F1EA]">
            Custom AI Personas (Gems / GPTs)
          </h3>
          <p className="text-xs text-slate-500 dark:text-[#A8A49B] mt-0.5 max-w-xl">
            Save reusable experts with custom instructions, tone, default reasoning effort, and attached Knowledge (RAG) files.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Persona</span>
        </button>
      </div>

      {errorMsg && (
        <div className="text-xs text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 px-3 py-2 rounded-lg">
          {errorMsg}
        </div>
      )}

      {/* Create / Edit Form */}
      {showForm && (
        <form
          onSubmit={handleSave}
          className="border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] rounded-xl p-4 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#1A1918] dark:text-[#F4F1EA]">
              {editingId ? "Edit Persona" : "Create Persona"}
            </span>
            <button
              type="button"
              onClick={resetForm}
              className="p-1 text-slate-400 hover:text-[#1A1918] dark:hover:text-white cursor-pointer"
              aria-label="Close persona form"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-slate-600 dark:text-[#C5C0B6]">
                Name *
              </span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={60}
                placeholder="e.g. JEE Physics Tutor"
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] focus:outline-none focus:border-[#C96A3D]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-slate-600 dark:text-[#C5C0B6]">
                Short role description
              </span>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={180}
                placeholder="e.g. Step-by-step Hinglish coach with hints"
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] focus:outline-none focus:border-[#C96A3D]"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-slate-600 dark:text-[#C5C0B6]">
              Instructions (how this expert should think & reply) *
            </span>
            <textarea
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              rows={4}
              maxLength={4000}
              placeholder="Write clear behavior rules, response format, and what to avoid..."
              className="w-full px-3 py-2 text-xs rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] focus:outline-none focus:border-[#C96A3D] resize-y"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-slate-600 dark:text-[#C5C0B6]">
                Tone
              </span>
              <select
                value={tone}
                onChange={(e) => setTone(e.target.value as PersonaTone)}
                className="w-full px-2.5 py-2 text-xs rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] focus:outline-none focus:border-[#C96A3D]"
              >
                {TONE_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-slate-600 dark:text-[#C5C0B6]">
                Default Effort
              </span>
              <select
                value={defaultReasoning}
                onChange={(e) =>
                  setDefaultReasoning(e.target.value as PersonaReasoningDefault)
                }
                className="w-full px-2.5 py-2 text-xs rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] focus:outline-none focus:border-[#C96A3D]"
              >
                {REASONING_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-slate-600 dark:text-[#C5C0B6]">
                Language
              </span>
              <select
                value={languageHint}
                onChange={(e) =>
                  setLanguageHint(e.target.value as CustomPersonaItem["languageHint"])
                }
                className="w-full px-2.5 py-2 text-xs rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] focus:outline-none focus:border-[#C96A3D]"
              >
                {LANG_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="space-y-1">
              <span className="text-[11px] font-medium text-slate-600 dark:text-[#C5C0B6]">
                Marker Color
              </span>
              <div className="flex items-center gap-2 pt-2">
                {(Object.keys(ACCENT_STYLES) as PersonaAccent[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setAccent(key)}
                    title={ACCENT_STYLES[key].label}
                    className={`w-5 h-5 rounded-full ${ACCENT_STYLES[key].dot} cursor-pointer transition-transform ${
                      accent === key
                        ? "ring-2 ring-offset-2 ring-[#C96A3D] dark:ring-offset-[#262624] scale-110"
                        : "opacity-65 hover:opacity-100"
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Attach Knowledge (RAG) Files */}
          <div className="space-y-1.5">
            <span className="text-[11px] font-medium text-slate-600 dark:text-[#C5C0B6]">
              Attach Knowledge (RAG) documents ({attachedDocIds.length} selected)
            </span>
            {ragDocs.length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-[#A8A49B]">
                No indexed files yet. Upload PDFs/DOCX/notes in the Knowledge (RAG) tab to ground this persona.
              </p>
            ) : (
              <div className="max-h-36 overflow-y-auto divide-y divide-[#E2DFD7] dark:divide-[#3A3835] border border-[#E2DFD7] dark:border-[#3A3835] rounded-lg bg-[#FAF9F5] dark:bg-[#1A1918]">
                {ragDocs.map((doc) => {
                  const checked = attachedDocIds.includes(doc.id);
                  return (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => toggleDocId(doc.id)}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-black/[0.03] dark:hover:bg-white/[0.04] cursor-pointer"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{doc.title}</span>
                      </span>
                      <span
                        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                          checked
                            ? "bg-[#C96A3D] border-[#C96A3D] text-white"
                            : "border-slate-300 dark:border-[#4D4A45]"
                        }`}
                      >
                        {checked && <Check className="w-3 h-3" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-slate-600 dark:text-[#C5C0B6]">
              Starter prompts (optional, one per line, max 4)
            </span>
            <textarea
              value={starterText}
              onChange={(e) => setStarterText(e.target.value)}
              rows={2}
              placeholder={"Summarize chapter 1 in 5 bullets\nQuiz me with 3 tricky MCQs"}
              className="w-full px-3 py-2 text-xs rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] focus:outline-none focus:border-[#C96A3D]"
            />
          </label>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={resetForm}
              className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-[#C5C0B6] hover:text-[#1A1918] dark:hover:text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] disabled:opacity-60 text-white text-xs font-medium cursor-pointer"
            >
              {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{editingId ? "Save Changes" : "Create Persona"}</span>
            </button>
          </div>
        </form>
      )}

      {/* Saved Personas List */}
      <div className="divide-y divide-[#E2DFD7] dark:divide-[#3A3835] border-y border-[#E2DFD7] dark:border-[#3A3835]">
        {personas.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-[#A8A49B] py-6">
            No custom personas yet. Start from a template below or create your own.
          </p>
        ) : (
          personas.map((p) => {
            const isActive = activePersonaId === p.id;
            const accentDot = (ACCENT_STYLES[p.accent] || ACCENT_STYLES.terracotta).dot;
            const attachedCount = (p.attachedDocIds || []).filter((id) =>
              docTitleById.has(id)
            ).length;
            return (
              <div
                key={p.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3.5"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${accentDot}`} />
                    <span className="text-sm font-semibold text-[#1A1918] dark:text-[#F4F1EA] truncate">
                      {p.name}
                    </span>
                    {isActive && (
                      <span className="text-[10px] font-medium text-[#C96A3D] uppercase tracking-wider shrink-0">
                        Active
                      </span>
                    )}
                  </div>
                  {p.description && (
                    <p className="text-xs text-slate-600 dark:text-[#C5C0B6] line-clamp-1 pl-4">
                      {p.description}
                    </p>
                  )}
                  <div className="text-[11px] text-slate-500 dark:text-[#A8A49B] pl-4 tabular-nums">
                    Tone: {TONE_OPTIONS.find((t) => t.id === p.tone)?.label || p.tone}
                    {" · "}
                    Effort:{" "}
                    {REASONING_OPTIONS.find((r) => r.id === p.defaultReasoning)?.label ||
                      p.defaultReasoning}
                    {attachedCount > 0 ? ` · ${attachedCount} attached file${attachedCount > 1 ? "s" : ""}` : ""}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 pl-4 sm:pl-0 shrink-0">
                  <button
                    type="button"
                    onClick={() => onSelectPersona(isActive ? null : p, !isActive)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      isActive
                        ? "border-[#C96A3D] bg-[#C96A3D]/10 text-[#C96A3D]"
                        : "border-[#E2DFD7] dark:border-[#3A3835] text-slate-700 dark:text-[#E5E2DA] hover:border-[#C96A3D] hover:text-[#C96A3D]"
                    }`}
                  >
                    <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                    <span>{isActive ? "Active in Chat" : "Use in Chat"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(p)}
                    className="p-1.5 text-slate-400 hover:text-[#1A1918] dark:hover:text-white cursor-pointer"
                    title="Edit persona"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(p)}
                    className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                    title="Delete persona"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Quick Templates */}
      {!showForm && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-[#A8A49B]">
            <Sparkles className="w-3 h-3 text-[#C96A3D]" />
            <span>Starter Templates</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {STARTER_TEMPLATES.map((tpl) => (
              <button
                key={tpl.name}
                type="button"
                onClick={() => applyTemplate(tpl)}
                className="text-left p-3 rounded-xl border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#262624] hover:border-[#C96A3D]/70 transition-colors cursor-pointer space-y-1"
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`w-2 h-2 rounded-full ${ACCENT_STYLES[tpl.accent].dot}`}
                  />
                  <span className="text-xs font-semibold text-[#1A1918] dark:text-[#F4F1EA]">
                    {tpl.name}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-[#A8A49B] leading-snug">
                  {tpl.description}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
