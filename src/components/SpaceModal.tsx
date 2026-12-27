import React, { useState, useEffect } from "react";
import {
  X,
  FolderKanban,
  Plus,
  Upload,
  FileText,
  Trash2,
  Check,
  StickyNote,
  ChevronDown,
  AlertCircle,
  Pin,
  Loader2,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { ChatSession, ProjectSpace, SpaceKnowledgeDoc } from "../types";
import {
  SPACE_CONTEXT_CHAR_BUDGET,
  SPACE_INSTRUCTIONS_CHAR_LIMIT,
  calculateActiveSpaceChars,
  formatBytesCompact,
  readFileAsSpaceDocument,
  sortSpaceDocsByPriority,
} from "../utils/spaceStorage";

interface SpaceModalProps {
  isOpen: boolean;
  editingSpace: ProjectSpace | null;
  onClose: () => void;
  onSave: (space: ProjectSpace) => void;
  onDelete?: (spaceId: string) => void;
}

const MODE_OPTIONS: Array<{ id: ChatSession["mode"]; label: string }> = [
  { id: "general", label: "General" },
  { id: "research", label: "Research" },
  { id: "study", label: "Study" },
  { id: "writing", label: "Writing" },
];

export function SpaceModal({
  isOpen,
  editingSpace,
  onClose,
  onSave,
  onDelete,
}: SpaceModalProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [instructions, setInstructions] = useState("");
  const [defaultMode, setDefaultMode] = useState<ChatSession["mode"]>("general");
  const [knowledgeDocs, setKnowledgeDocs] = useState<SpaceKnowledgeDoc[]>([]);
  const [isAddingNote, setIsAddingNote] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [expandedDocId, setExpandedDocId] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isParsingFiles, setIsParsingFiles] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (editingSpace) {
      setName(editingSpace.name);
      setDescription(editingSpace.description || "");
      setInstructions(editingSpace.instructions || "");
      setDefaultMode(editingSpace.defaultMode || "general");
      setKnowledgeDocs(editingSpace.knowledgeDocs || []);
    } else {
      setName("");
      setDescription("");
      setInstructions("");
      setDefaultMode("general");
      setKnowledgeDocs([]);
    }
    setIsAddingNote(false);
    setNoteTitle("");
    setNoteContent("");
    setExpandedDocId(null);
    setUploadError(null);
    setFormError(null);
    setConfirmDelete(false);
    setIsDragOver(false);
  }, [isOpen, editingSpace]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  const activeChars = calculateActiveSpaceChars(knowledgeDocs);
  const budgetPct = Math.min(100, Math.round((activeChars / SPACE_CONTEXT_CHAR_BUDGET) * 100));

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadError(null);
    setIsParsingFiles(true);
    const added: SpaceKnowledgeDoc[] = [];
    const errors: string[] = [];

    try {
      for (const file of Array.from(files)) {
        const res = await readFileAsSpaceDocument(file);
        if (res.doc) {
          added.push(res.doc);
        } else if (res.error) {
          errors.push(res.error);
        }
      }
    } finally {
      setIsParsingFiles(false);
    }

    if (added.length > 0) {
      setKnowledgeDocs((prev) => sortSpaceDocsByPriority([...prev, ...added]));
    }
    if (errors.length > 0) {
      setUploadError(errors[0]);
    }
  };

  const handleSaveQuickNote = () => {
    const cleanContent = noteContent.trim();
    if (!cleanContent) {
      setUploadError("Note content cannot be empty.");
      return;
    }
    const cleanTitle = noteTitle.trim() || `Reference Note ${knowledgeDocs.length + 1}`;
    const newDoc: SpaceKnowledgeDoc = {
      id: `sdoc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: cleanTitle,
      type: "note",
      size: formatBytesCompact(new Blob([cleanContent]).size),
      content: cleanContent.slice(0, SPACE_CONTEXT_CHAR_BUDGET),
      enabled: true,
      createdAt: new Date().toISOString(),
    };
    setKnowledgeDocs((prev) => [...prev, newDoc]);
    setNoteTitle("");
    setNoteContent("");
    setIsAddingNote(false);
    setUploadError(null);
  };

  const handleToggleDoc = (docId: string) => {
    setKnowledgeDocs((prev) =>
      prev.map((d) => (d.id === docId ? { ...d, enabled: !d.enabled } : d))
    );
  };

  const handleTogglePin = (docId: string) => {
    setKnowledgeDocs((prev) =>
      sortSpaceDocsByPriority(
        prev.map((d) => (d.id === docId ? { ...d, pinned: !d.pinned } : d))
      )
    );
  };

  const handleRemoveDoc = (docId: string) => {
    setKnowledgeDocs((prev) => prev.filter((d) => d.id !== docId));
    if (expandedDocId === docId) setExpandedDocId(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setFormError("Please enter a name for this Space.");
      return;
    }

    const nowIso = new Date().toISOString();
    const saved: ProjectSpace = {
      id: editingSpace?.id || `space-${Date.now()}`,
      name: cleanName.slice(0, 64),
      description: description.trim().slice(0, 140) || undefined,
      instructions: instructions.trim().slice(0, SPACE_INSTRUCTIONS_CHAR_LIMIT),
      defaultMode,
      knowledgeDocs,
      createdAt: editingSpace?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    onSave(saved);
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="space-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-[140] flex items-center justify-center p-4 bg-slate-900/60 dark:bg-black/80 backdrop-blur-sm"
          onClick={onClose}
        >
          <motion.div
            key="space-modal-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="imbris-space-modal-title"
            initial={{ opacity: 0, scale: 0.94, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ type: "spring", stiffness: 380, damping: 30, mass: 0.82 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white dark:bg-[#11192e] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden text-left will-change-transform"
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <motion.div
                  initial={{ scale: 0.85, rotate: -6 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={{ type: "spring", stiffness: 420, damping: 24, delay: 0.04 }}
                  className="w-8 h-8 rounded-xl bg-[#C96A3D]/12 text-[#C96A3D] flex items-center justify-center shrink-0"
                >
                  <FolderKanban className="w-4 h-4" />
                </motion.div>
                <div className="min-w-0">
                  <h2
                    id="imbris-space-modal-title"
                    className="text-sm font-bold text-slate-900 dark:text-white truncate"
                  >
                    {editingSpace ? `Edit Space · ${editingSpace.name}` : "Create Project Space"}
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Shared custom instructions and reference documents apply to every chat in this Space.
                  </p>
                </div>
              </div>

              <motion.button
                type="button"
                whileHover={{ rotate: 90, scale: 1.06 }}
                whileTap={{ scale: 0.9 }}
                transition={{ type: "spring", stiffness: 420, damping: 24 }}
                onClick={onClose}
                aria-label="Close Space Manager"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </motion.button>
            </div>

            {/* Scrollable Body */}
            <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-5">
                <AnimatePresence initial={false}>
                  {formError && (
                    <motion.div
                      initial={{ opacity: 0, height: 0, y: -4 }}
                      animate={{ opacity: 1, height: "auto", y: 0 }}
                      exit={{ opacity: 0, height: 0, y: -4 }}
                      transition={{ type: "spring", stiffness: 380, damping: 30 }}
                      className="overflow-hidden"
                    >
                      <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-500 text-xs font-medium">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{formError}</span>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

            {/* Basic Identity */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-200 block">
                  Space Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="e.g. SaaS Launch, React Codebase, UPSC Polity"
                  maxLength={64}
                  autoFocus
                  className="w-full text-xs px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0e1628] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-[#C96A3D] outline-none transition-colors"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-200 block">
                  Short Description
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional goal or scope summary"
                  maxLength={140}
                  className="w-full text-xs px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0e1628] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-[#C96A3D] outline-none transition-colors"
                />
              </div>
            </div>

            {/* Default Mode Selector */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Default Mode for New Chats
                </label>
                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                  Applies when starting a chat inside this Space
                </span>
              </div>
              <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0e1628] border border-slate-200 dark:border-slate-800">
                {MODE_OPTIONS.map((m) => {
                  const active = defaultMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setDefaultMode(m.id)}
                      className={`relative px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        active
                          ? "text-[#C96A3D]"
                          : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="space-default-mode-indicator"
                          transition={{ type: "spring", stiffness: 460, damping: 32 }}
                          className="absolute inset-0 rounded-lg bg-white dark:bg-[#1a243d] border border-slate-200/80 dark:border-slate-700 shadow-xs"
                        />
                      )}
                      <span className="relative z-10">{m.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom Instructions */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Custom Space Instructions
                </label>
                <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                  {instructions.length} / {SPACE_INSTRUCTIONS_CHAR_LIMIT}
                </span>
              </div>
              <textarea
                rows={4}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value.slice(0, SPACE_INSTRUCTIONS_CHAR_LIMIT))}
                placeholder="Tell Imbris how to behave in this Space (tone, formatting rules, tech stack, language preference, constraints)..."
                className="w-full text-xs p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0e1628] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-[#C96A3D] outline-none resize-y leading-relaxed transition-colors"
              />
            </div>

            {/* Shared Knowledge Docs & Notes */}
            <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    Shared Knowledge Documents & Notes
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                    {knowledgeDocs.filter((d) => d.enabled).length} active ·{" "}
                    {activeChars.toLocaleString()} / {SPACE_CONTEXT_CHAR_BUDGET.toLocaleString()} chars ({budgetPct}%)
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setIsAddingNote((prev) => !prev);
                      setUploadError(null);
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0e1628] hover:border-[#C96A3D] text-xs font-medium text-slate-700 dark:text-slate-200 hover:text-[#C96A3D] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <StickyNote className="w-3.5 h-3.5" />
                    <span>Add Note</span>
                  </button>

                  <label className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#C96A3D] hover:bg-[#b55b31] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0">
                    {isParsingFiles ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>{isParsingFiles ? "Reading..." : "Upload File"}</span>
                    <input
                      type="file"
                      multiple
                      disabled={isParsingFiles}
                      accept=".txt,.md,.markdown,.csv,.json,.pdf,.ts,.tsx,.js,.jsx,.py,.html,.css,.sql,.yaml,.yml,.xml,.log"
                      onChange={(e) => {
                        handleFilesSelected(e.target.files);
                        e.target.value = "";
                      }}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {/* Context Budget Bar */}
              <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-[#0e1628] overflow-hidden">
                <motion.div
                  initial={false}
                  animate={{ width: `${budgetPct}%` }}
                  transition={{ type: "spring", stiffness: 280, damping: 28 }}
                  className={`h-full transition-colors duration-200 ${
                    activeChars > SPACE_CONTEXT_CHAR_BUDGET
                      ? "bg-amber-500"
                      : "bg-[#C96A3D]"
                  }`}
                />
              </div>

              <AnimatePresence initial={false}>
                {uploadError && (
                  <motion.div
                    initial={{ opacity: 0, height: 0, y: -4 }}
                    animate={{ opacity: 1, height: "auto", y: 0 }}
                    exit={{ opacity: 0, height: 0, y: -4 }}
                    transition={{ type: "spring", stiffness: 380, damping: 30 }}
                    className="overflow-hidden"
                  >
                    <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-600 dark:text-amber-400 text-xs">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{uploadError}</span>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Quick Note Entry */}
              <AnimatePresence initial={false}>
                {isAddingNote && (
                  <motion.div
                    initial={{ opacity: 0, height: 0, y: -6 }}
                    animate={{ opacity: 1, height: "auto", y: 0 }}
                    exit={{ opacity: 0, height: 0, y: -6 }}
                    transition={{ type: "spring", stiffness: 360, damping: 30 }}
                    className="overflow-hidden"
                  >
                    <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0e1628] space-y-2.5">
                      <input
                        type="text"
                        value={noteTitle}
                        onChange={(e) => setNoteTitle(e.target.value)}
                        placeholder="Note title (e.g. Brand Guidelines, API Schema)"
                        maxLength={100}
                        className="w-full text-xs px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-[#C96A3D] outline-none"
                      />
                      <textarea
                        rows={4}
                        value={noteContent}
                        onChange={(e) => setNoteContent(e.target.value)}
                        placeholder="Paste specs, syllabus topics, coding conventions, or key facts here..."
                        className="w-full text-xs p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e] text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-[#C96A3D] outline-none resize-y"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setIsAddingNote(false);
                            setNoteTitle("");
                            setNoteContent("");
                          }}
                          className="px-3 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-white rounded-lg cursor-pointer"
                        >
                          Cancel
                        </button>
                        <motion.button
                          type="button"
                          whileTap={{ scale: 0.96 }}
                          onClick={handleSaveQuickNote}
                          className="flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-[#14213D] dark:bg-white text-white dark:text-[#14213D] hover:bg-[#C96A3D] dark:hover:bg-[#C96A3D] dark:hover:text-white rounded-lg transition-colors cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Save Note</span>
                        </motion.button>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Dropzone & Docs List */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragOver(true);
                }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragOver(false);
                  handleFilesSelected(e.dataTransfer.files);
                }}
                className={`rounded-xl border transition-colors ${
                  isDragOver
                    ? "border-dashed border-[#C96A3D] bg-[#C96A3D]/5"
                    : "border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-[#0e1628]/70"
                }`}
              >
                {knowledgeDocs.length === 0 ? (
                  <div className="px-4 py-6 text-center space-y-1">
                    <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      No documents or notes added yet
                    </p>
                    <p className="text-[11px] text-slate-400 dark:text-slate-500">
                      Drop .txt, .md, .csv, .json, code, or text PDF files here, or click Add Note above.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    <AnimatePresence initial={false}>
                      {knowledgeDocs.map((doc) => {
                        const isExpanded = expandedDocId === doc.id;
                        return (
                          <motion.div
                            key={doc.id}
                            layout
                            initial={{ opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, height: 0 }}
                            transition={{ type: "spring", stiffness: 380, damping: 30 }}
                            className="px-3.5 py-2.5 space-y-2 overflow-hidden"
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                <motion.button
                                  type="button"
                                  whileTap={{ scale: 0.86 }}
                                  transition={{ type: "spring", stiffness: 520, damping: 24 }}
                                  onClick={() => handleToggleDoc(doc.id)}
                                  aria-label={doc.enabled ? `Disable ${doc.title}` : `Enable ${doc.title}`}
                                  className={`w-4 h-4 rounded flex items-center justify-center border transition-colors cursor-pointer shrink-0 ${
                                    doc.enabled
                                      ? "bg-[#C96A3D] border-[#C96A3D] text-white"
                                      : "border-slate-300 dark:border-slate-700 bg-transparent"
                                  }`}
                                >
                                  {doc.enabled && <Check className="w-3 h-3" />}
                                </motion.button>

                                <FileText className="w-4 h-4 text-slate-400 shrink-0" />

                                <div className="min-w-0 flex-1">
                                  <div
                                    className={`text-xs font-medium truncate ${
                                      doc.enabled
                                        ? "text-slate-800 dark:text-slate-100"
                                        : "text-slate-400 dark:text-slate-500 line-through"
                                    }`}
                                  >
                                    {doc.title}
                                  </div>
                                  <div className="text-[11px] text-slate-400 dark:text-slate-500 font-mono tabular-nums truncate">
                                    {doc.pinned ? "Pinned · " : ""}
                                    {doc.type}
                                    {doc.pageCount ? ` · ${doc.pageCount}p` : ""} · {doc.size} · {doc.content.length.toLocaleString()} chars
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleTogglePin(doc.id)}
                                  className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                                    doc.pinned
                                      ? "text-[#C96A3D] bg-[#C96A3D]/10 hover:bg-[#C96A3D]/20"
                                      : "text-slate-400 hover:text-[#C96A3D] hover:bg-slate-200/60 dark:hover:bg-slate-800"
                                  }`}
                                  title={doc.pinned ? "Unpin priority doc" : "Pin to prioritize in context"}
                                  aria-label={doc.pinned ? `Unpin ${doc.title}` : `Pin ${doc.title}`}
                                >
                                  <Pin className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setExpandedDocId(isExpanded ? null : doc.id)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                                  title={isExpanded ? "Hide preview" : "Preview content"}
                                >
                                  <motion.span
                                    animate={{ rotate: isExpanded ? 180 : 0 }}
                                    transition={{ type: "spring", stiffness: 420, damping: 28 }}
                                    className="inline-flex"
                                  >
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  </motion.span>
                                </button>
                                <motion.button
                                  type="button"
                                  whileTap={{ scale: 0.88 }}
                                  onClick={() => handleRemoveDoc(doc.id)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                                  title="Remove document"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </motion.button>
                              </div>
                            </div>

                            <AnimatePresence initial={false}>
                              {isExpanded && (
                                <motion.pre
                                  initial={{ opacity: 0, height: 0 }}
                                  animate={{ opacity: 1, height: "auto" }}
                                  exit={{ opacity: 0, height: 0 }}
                                  transition={{ type: "spring", stiffness: 360, damping: 32 }}
                                  className="text-[11px] font-mono text-slate-600 dark:text-slate-300 bg-white dark:bg-[#11192e] border border-slate-200 dark:border-slate-800 rounded-lg p-2.5 max-h-36 overflow-y-auto whitespace-pre-wrap break-words"
                                >
                                  {doc.content}
                                </motion.pre>
                              )}
                            </AnimatePresence>
                          </motion.div>
                        );
                      })}
                    </AnimatePresence>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Modal Footer */}
          <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0e1628]/80 shrink-0">
            <div>
              {editingSpace && onDelete && (
                confirmDelete ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onDelete(editingSpace.id)}
                      className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Confirm Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="px-2 py-1.5 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                    >
                      Keep
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Space</span>
                  </button>
                )
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Cancel
              </motion.button>
              <motion.button
                type="submit"
                whileHover={{ scale: 1.015 }}
                whileTap={{ scale: 0.96 }}
                transition={{ type: "spring", stiffness: 460, damping: 28 }}
                className="px-4 py-2 rounded-xl bg-[#C96A3D] hover:bg-[#b55b31] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {editingSpace ? "Save Changes" : "Create Space"}
              </motion.button>
            </div>
          </div>
        </form>
      </motion.div>
    </motion.div>
      )}
    </AnimatePresence>
  );
}
