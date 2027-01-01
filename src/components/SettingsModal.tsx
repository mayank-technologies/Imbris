/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, useMemo } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Search,
  User,
  Gauge,
  Settings as SettingsIcon,
  Sun,
  Moon,
  Clock,
  Archive,
  Folder,
  Shield,
  X,
  Check,
  Sparkles,
  Trophy,
  Lock,
  MessageSquare,
  GraduationCap,
  Brain,
  Award,
  CheckCircle,
  LogOut,
  LogIn,
  HelpCircle,
  Download,
  Trash2,
  RotateCcw,
  FileText,
  Camera,
  Image as ImageIcon,
  Mic,
  Save,
  TrendingUp,
  Zap,
  Cpu,
  Gift,
  ChevronLeft,
  History,
  CornerDownLeft,
  Volume2,
  Square,
  Loader2,
} from "lucide-react";
import { AppSettings, ChatSession, GamificationState, SearchHistoryItem, UserProfile } from "../types";
import { playUiSound } from "../utils/sounds";
import { BADGES, getLevelAndProgress, INITIAL_GAMIFICATION_STATE } from "../utils/gamification";
import { isPremiumUser } from "../utils/premium";
import { safeStorage } from "../utils/storage";
import { PWAInstallButton } from "./PWAInstallButton";
import {
  VOICE_PRESETS,
  VOICE_LANGUAGE_OPTIONS,
  resolveNeuralVoiceId,
  resolveVoiceLanguage,
} from "../utils/voiceCatalog";
import {
  playNeuralVoice,
  setActiveVoicePlaybackRate,
  stopNeuralVoice,
  subscribeNeuralVoice,
  type NeuralVoiceSnapshot,
} from "../utils/neuralVoicePlayer";

export type SettingsSectionId =
  | "profile"
  | "account"
  | "usage"
  | "general"
  | "appearance"
  | "personalization"
  | "archived"
  | "recently-deleted"
  | "search-history"
  | "storage"
  | "data-controls";

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  user: UserProfile;
  onUpdateSettings: (newSettings: Partial<AppSettings>) => void;
  onUpdateUser: (newUser: Partial<UserProfile>) => void;
  onClearChats: () => void;
  permissions: {
    camera: boolean;
    photos: boolean;
    document: boolean;
    microphone: boolean;
  };
  onUpdatePermissions: (newPermissions: SettingsModalProps["permissions"]) => void;
  onLogout?: () => void;
  onOpenFeedback?: () => void;
  onOpenAuth?: () => void;
  focusSection?: SettingsSectionId | null;
  sessions?: ChatSession[];
  deletedSessions?: ChatSession[];
  searchHistory?: SearchHistoryItem[];
  onSelectSession?: (id: string) => void;
  onRestoreArchivedSession?: (id: string) => void;
  onDeleteArchivedSession?: (id: string) => void;
  onRestoreDeletedSession?: (id: string, session?: ChatSession) => void;
  onDeleteDeletedSessionForever?: (id: string) => void;
  onEmptyRecycleBin?: () => void;
  onRefreshDeletedChats?: () => void;
  onDeleteSearchQuery?: (id: string) => void;
  onClearSearchHistory?: () => void;
  onFilterChatsFromSearch?: (query: string) => void;
  onReRunSearchQuery?: (query: string) => void;
  onOpenPremium?: () => void;
}

interface NavItemConfig {
  id: SettingsSectionId;
  label: string;
  group: "Account" | "App" | "Data & Privacy";
  keywords: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItemConfig[] = [
  {
    id: "account",
    label: "Account",
    group: "Account",
    keywords: "account email plan membership premium feedback logout sign in session",
    icon: User,
  },
  {
    id: "usage",
    label: "Usage",
    group: "Account",
    keywords: "usage xp level stats messages deep research quizzes study engines activity",
    icon: Gauge,
  },
  {
    id: "general",
    label: "General",
    group: "App",
    keywords: "general language sound effects turbo speed default mode camera photos docs mic permissions",
    icon: SettingsIcon,
  },
  {
    id: "appearance",
    label: "Appearance",
    group: "App",
    keywords: "appearance theme light dark mode color",
    icon: Sun,
  },
  {
    id: "personalization",
    label: "Personalization",
    group: "App",
    keywords: "personalization memory context custom instructions bio notes",
    icon: Clock,
  },
  {
    id: "archived",
    label: "Archived chats",
    group: "Data & Privacy",
    keywords: "archived chats unarchive restore conversations",
    icon: Archive,
  },
  {
    id: "recently-deleted",
    label: "Recently deleted",
    group: "Data & Privacy",
    keywords: "recently deleted trash recycle bin restore permanent delete empty",
    icon: Trash2,
  },
  {
    id: "search-history",
    label: "Search history",
    group: "Data & Privacy",
    keywords: "search history recent queries filter re-run clear",
    icon: History,
  },
  {
    id: "storage",
    label: "Imbris storage",
    group: "Data & Privacy",
    keywords: "imbris storage local cache attachments bytes search history recycle bin",
    icon: Folder,
  },
  {
    id: "data-controls",
    label: "Data controls",
    group: "Data & Privacy",
    keywords: "data controls privacy history export json purge delete all chats",
    icon: Shield,
  },
];

const LANGUAGES_LIST = [
  "English",
  "Hindi (हिन्दी)",
  "Hinglish",
  "Urdu (اردو)",
  "Punjabi (ਪੰਜਾਬੀ)",
  "Gujarati (ગુજરાતી)",
  "Marathi (मराठी)",
  "Bengali (বাংলা)",
  "Tamil (தமிழ்)",
  "Telugu (తెలుగు)",
  "Malayalam (മലയാളം)",
  "Kannada (ಕನ್ನಡ)",
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getBadgeIcon(iconName: string, rarity: string, isUnlocked: boolean) {
  const iconProps = {
    className: `w-5 h-5 ${
      isUnlocked
        ? rarity === "legendary"
          ? "text-amber-500"
          : rarity === "gold"
            ? "text-yellow-500"
            : rarity === "silver"
              ? "text-slate-500 dark:text-slate-300"
              : "text-[#C96A3D]"
        : "text-slate-400"
    }`,
  };

  switch (iconName) {
    case "Sparkles":
      return <Sparkles {...iconProps} />;
    case "MessageSquare":
      return <MessageSquare {...iconProps} />;
    case "Search":
      return <Search {...iconProps} />;
    case "GraduationCap":
      return <GraduationCap {...iconProps} />;
    case "Brain":
      return <Brain {...iconProps} />;
    case "Award":
      return <Award {...iconProps} />;
    case "Trophy":
      return <Trophy {...iconProps} />;
    case "CheckCircle":
      return <CheckCircle {...iconProps} />;
    default:
      return <Trophy {...iconProps} />;
  }
}

function getBadgeRequirementText(badgeId: string): string {
  switch (badgeId) {
    case "first-chat":
      return "Complete your first conversational prompt thread with Imbris.";
    case "completed-10":
      return "Send 10 or more prompt messages across your conversations.";
    case "deep-researcher":
      return "Run a Deep Research synthesis report.";
    case "study-master":
      return "Use Study Mode to review concepts or generate study notes.";
    case "all-engines":
      return "Explore all 5 Imbris engines (Core, Reasoning, Vision, Language, Learning).";
    case "quiz-graduate":
      return "Complete an interactive test in MCQ Quiz mode.";
    case "perfect-quiz":
      return "Score 100% on any generated MCQ Quiz session.";
    case "fact-checker":
      return "Verify a claim in the Fact Checker workspace.";
    default:
      return "Continue exploring Imbris capabilities.";
  }
}

function formatRelativeTime(isoString: string): string {
  try {
    const d = new Date(isoString);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffSecs = Math.floor(diffMs / 1000);
    const diffMins = Math.floor(diffSecs / 60);
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);

    if (diffSecs < 30) return "Just now";
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays === 1) return "Yesterday";
    if (diffDays < 7) return `${diffDays}d ago`;
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
  } catch {
    return "";
  }
}

function getRemainingRetentionDays(deletedAtStr?: string, autoDeleteAtStr?: string): number {
  const baseDate = deletedAtStr ? new Date(deletedAtStr) : new Date();
  const autoDeleteAt = autoDeleteAtStr
    ? new Date(autoDeleteAtStr).getTime()
    : baseDate.getTime() + 30 * 24 * 60 * 60 * 1000;
  const diffDays = Math.ceil((autoDeleteAt - Date.now()) / (1000 * 60 * 60 * 24));
  return Math.max(0, diffDays);
}

export function SettingsModal({
  isOpen,
  onClose,
  settings,
  user,
  onUpdateSettings,
  onUpdateUser,
  onClearChats,
  permissions,
  onUpdatePermissions,
  onLogout,
  onOpenFeedback,
  onOpenAuth,
  focusSection = null,
  sessions = [],
  deletedSessions = [],
  searchHistory = [],
  onSelectSession,
  onRestoreArchivedSession,
  onDeleteArchivedSession,
  onRestoreDeletedSession,
  onDeleteDeletedSessionForever,
  onEmptyRecycleBin,
  onRefreshDeletedChats,
  onDeleteSearchQuery,
  onClearSearchHistory,
  onFilterChatsFromSearch,
  onReRunSearchQuery,
  onOpenPremium,
}: SettingsModalProps) {
  const [voicePlayback, setVoicePlayback] = useState<NeuralVoiceSnapshot>({
    speakerId: null,
    phase: "idle",
    error: null,
  });
  const [voicePreviewError, setVoicePreviewError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = subscribeNeuralVoice(setVoicePlayback);
    return () => {
      unsub();
    };
  }, []);

  useEffect(() => {
    if (!isOpen && voicePlayback.speakerId?.startsWith("preview:")) {
      stopNeuralVoice();
    }
  }, [isOpen, voicePlayback.speakerId]);
  const [activeSection, setActiveSection] = useState<SettingsSectionId>("general");
  const [mobileShowDetail, setMobileShowDetail] = useState(false);
  const [navSearch, setNavSearch] = useState("");
  const [archiveSearch, setArchiveSearch] = useState("");
  const [deletedSearch, setDeletedSearch] = useState("");
  const [historySearch, setHistorySearch] = useState("");
  const [confirmDeleteForeverId, setConfirmDeleteForeverId] = useState<string | null>(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);

  // Editable Profile & Personalization states
  const [profileName, setProfileName] = useState(user?.fullName || "");
  const [avatarUrlState, setAvatarUrlState] = useState<string | undefined>(user?.avatarUrl);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [profileSaved, setProfileSaved] = useState(false);

  const [personalization, setPersonalization] = useState(settings.personalizationNotes);
  const [personalizationSaved, setPersonalizationSaved] = useState(false);

  // Badges expansion in Profile
  const [selectedBadgeId, setSelectedBadgeId] = useState<string | null>(null);

  // Storage & Data Control feedbacks & confirmations
  const [storageTick, setStorageTick] = useState(0);
  const [storageActionMsg, setStorageActionMsg] = useState<string | null>(null);
  const [confirmEmptyBin, setConfirmEmptyBin] = useState(false);
  const [confirmPurgeAll, setConfirmPurgeAll] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const personalizationTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setProfileName(user?.fullName || "");
    setAvatarUrlState(user?.avatarUrl);
    setAvatarError(null);
    setPersonalization(settings.personalizationNotes);
    setConfirmEmptyBin(false);
    setConfirmPurgeAll(false);
    setConfirmDeleteForeverId(null);
    setConfirmClearHistory(false);
    setNavSearch("");
    setDeletedSearch("");
    setHistorySearch("");

    const initialSection: SettingsSectionId = focusSection || "general";
    setActiveSection(initialSection);
    setMobileShowDetail(Boolean(focusSection));

    if (initialSection === "personalization") {
      const t = setTimeout(() => personalizationTextareaRef.current?.focus(), 80);
      return () => clearTimeout(t);
    }
  }, [isOpen, focusSection, user?.fullName, user?.avatarUrl, settings.personalizationNotes]);

  useEffect(() => {
    if (isOpen && activeSection === "recently-deleted") {
      onRefreshDeletedChats?.();
    }
  }, [isOpen, activeSection]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (navSearch.trim()) {
          setNavSearch("");
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, navSearch, onClose]);

  const isPremium = isPremiumUser(user);

  const gamification: GamificationState = user?.gamification || INITIAL_GAMIFICATION_STATE;
  const points = gamification.points || 0;
  const unlockedBadges = gamification.unlockedBadges || [];
  const stats = gamification.stats || INITIAL_GAMIFICATION_STATE.stats;
  const enginesUsed = stats.enginesUsed || [];
  const { level, xpInCurrentLevel, xpNeededForNext, progressPct, pointsToNext } =
    getLevelAndProgress(points);

  const archivedSessions = useMemo(
    () => sessions.filter((s) => Boolean((s as ChatSession & { isArchived?: boolean }).isArchived) && !s.isDeleted),
    [sessions]
  );

  const activeSessionsCount = useMemo(
    () => sessions.filter((s) => !s.isArchived && !s.isDeleted).length,
    [sessions]
  );

  const filteredArchived = useMemo(() => {
    const q = archiveSearch.trim().toLowerCase();
    if (!q) return archivedSessions;
    return archivedSessions.filter(
      (s) => s.title.toLowerCase().includes(q) || s.mode.toLowerCase().includes(q)
    );
  }, [archivedSessions, archiveSearch]);

  const filteredDeleted = useMemo(() => {
    const q = deletedSearch.trim().toLowerCase();
    const sorted = [...deletedSessions].sort((a, b) => {
      const tA = a.deletedAt ? new Date(a.deletedAt).getTime() : 0;
      const tB = b.deletedAt ? new Date(b.deletedAt).getTime() : 0;
      return tB - tA;
    });
    if (!q) return sorted;
    return sorted.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.messages?.some((m) => m.content.toLowerCase().includes(q))
    );
  }, [deletedSessions, deletedSearch]);

  const filteredSearchHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return searchHistory;
    return searchHistory.filter((item) => item.query.toLowerCase().includes(q));
  }, [searchHistory, historySearch]);

  const attachmentsList = useMemo(() => {
    const items: Array<{
      id: string;
      sessionId: string;
      sessionTitle: string;
      name: string;
      type: string;
      size: string;
    }> = [];
    sessions.forEach((s) => {
      s.messages.forEach((m) => {
        if (m.attachment) {
          items.push({
            id: `${s.id}-${m.id}`,
            sessionId: s.id,
            sessionTitle: s.title,
            name: m.attachment.name,
            type: m.attachment.type,
            size: m.attachment.size,
          });
        }
      });
    });
    return items;
  }, [sessions]);

  const storageBreakdown = useMemo(() => {
    let sessionsBytes = 0;
    let searchBytes = 0;
    let preferencesBytes = 0;
    let otherBytes = 0;

    try {
      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i);
        if (!key) continue;
        const val = window.localStorage.getItem(key) || "";
        const byteLen = (key.length + val.length) * 2;
        if (key.includes("search_history")) {
          searchBytes += byteLen;
        } else if (key.includes("session") || key.includes("deleted")) {
          sessionsBytes += byteLen;
        } else if (
          key.includes("settings") ||
          key.includes("user") ||
          key.includes("permission") ||
          key.includes("theme") ||
          key.includes("sidebar")
        ) {
          preferencesBytes += byteLen;
        } else if (key.includes("nexa") || key.includes("imbris")) {
          otherBytes += byteLen;
        }
      }
    } catch {
      // Ignore storage access errors in restricted frames
    }

    const totalBytes = sessionsBytes + searchBytes + preferencesBytes + otherBytes;
    return {
      totalBytes,
      sessionsBytes,
      searchBytes,
      preferencesBytes,
      otherBytes,
    };
  }, [storageTick, sessions, deletedSessions, isOpen]);

  const normalizedQuery = navSearch.trim().toLowerCase();
  const showProfileInNav =
    !normalizedQuery ||
    "profile avatar name badges achievements".includes(normalizedQuery) ||
    (user.isGuest ? "guest user" : user.fullName).toLowerCase().includes(normalizedQuery);

  const visibleGroups = useMemo(() => {
    const groups: Array<"Account" | "App" | "Data & Privacy"> = [
      "Account",
      "App",
      "Data & Privacy",
    ];
    return groups
      .map((group) => ({
        group,
        items: NAV_ITEMS.filter(
          (item) =>
            item.group === group &&
            (!normalizedQuery ||
              item.label.toLowerCase().includes(normalizedQuery) ||
              item.keywords.includes(normalizedQuery))
        ),
      }))
      .filter((g) => g.items.length > 0);
  }, [normalizedQuery]);

  if (!isOpen) return null;

  const handleSelectNav = (id: SettingsSectionId) => {
    setActiveSection(id);
    setMobileShowDetail(true);
    setConfirmEmptyBin(false);
    setConfirmPurgeAll(false);
    setConfirmDeleteForeverId(null);
    setConfirmClearHistory(false);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setAvatarError("Image size must be under 2 MB.");
      return;
    }
    setAvatarError(null);
    const reader = new FileReader();
    reader.onloadend = () => {
      setAvatarUrlState(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const handleSaveProfile = () => {
    onUpdateUser({
      fullName: profileName.trim() || user.fullName,
      avatarUrl: avatarUrlState,
    });
    setProfileSaved(true);
    try {
      playUiSound("success");
    } catch {}
    setTimeout(() => setProfileSaved(false), 2000);
  };

  const handleSavePersonalization = () => {
    onUpdateSettings({
      personalizationNotes: personalization,
    });
    setPersonalizationSaved(true);
    try {
      playUiSound("success");
    } catch {}
    setTimeout(() => setPersonalizationSaved(false), 2000);
  };

  const handleClearSearchHistory = () => {
    if (onClearSearchHistory) {
      onClearSearchHistory();
    } else {
      safeStorage.removeItem("nexa_search_history");
    }
    setStorageTick((t) => t + 1);
    setStorageActionMsg("Search history cleared from browser storage.");
    try {
      playUiSound("success");
    } catch {}
    setTimeout(() => setStorageActionMsg(null), 2600);
  };

  const handleExportConversations = () => {
    try {
      const payload = {
        exportedAt: new Date().toISOString(),
        app: "Imbris",
        userEmail: user.email,
        conversations: sessions,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `imbris-conversations-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
      setExportMsg(`Exported ${sessions.length} conversation${sessions.length === 1 ? "" : "s"}.`);
      try {
        playUiSound("success");
      } catch {}
      setTimeout(() => setExportMsg(null), 3000);
    } catch {
      setExportMsg("Unable to export conversations right now.");
    }
  };

  const activeNavMeta =
    activeSection === "profile"
      ? { label: "Profile" }
      : NAV_ITEMS.find((i) => i.id === activeSection) || { label: "Settings" };

  return (
    <div
      id="nexa-settings-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center md:p-6 bg-black/55 backdrop-blur-[2px]"
    >
      {/* Centered Floating Settings Popup */}
      <div className="relative w-full h-full md:h-[min(86vh,720px)] md:max-w-[960px] flex flex-col md:rounded-2xl border-0 md:border md:border-slate-200/90 md:dark:border-white/[0.1] bg-white dark:bg-[#1b1b1d] text-slate-900 dark:text-slate-100 md:shadow-[0_24px_80px_rgba(0,0,0,0.45)] overflow-hidden">
        {/* Unified Top Header Bar */}
        <header className="flex items-center justify-between px-5 md:px-6 h-13 border-b border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#1b1b1d] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {mobileShowDetail ? (
              <button
                type="button"
                onClick={() => setMobileShowDetail(false)}
                className="md:hidden inline-flex items-center gap-1 py-1 px-1.5 -ml-1.5 rounded-lg text-[14px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4 shrink-0" />
                <span>Settings</span>
              </button>
            ) : (
              <h2 className="md:hidden text-[15px] font-semibold tracking-tight text-slate-900 dark:text-white">
                Settings
              </h2>
            )}
            {mobileShowDetail && (
              <span className="md:hidden text-[14px] font-semibold text-slate-900 dark:text-white truncate">
                · {activeNavMeta.label}
              </span>
            )}
            <h2 className="hidden md:block text-[15px] font-semibold tracking-tight text-slate-900 dark:text-white">
              Settings
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-[#A8A49B] dark:hover:text-white dark:hover:bg-white/[0.08] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
          >
            <X className="w-[18px] h-[18px]" />
          </button>
        </header>

        {/* Two-Column Popup Body */}
        <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
          {/* Left Navigation Rail */}
          <aside
            className={`${
              mobileShowDetail ? "hidden md:flex" : "flex"
            } w-full md:w-[232px] lg:w-[244px] shrink-0 h-full flex-col border-r border-slate-200/80 dark:border-white/[0.08] bg-slate-50/80 dark:bg-[#171719] select-none`}
          >
            {/* Compact Search Input */}
            <div className="px-3 pt-3.5 pb-2.5 shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={navSearch}
                  onChange={(e) => setNavSearch(e.target.value)}
                  placeholder="Search"
                  aria-label="Search settings"
                  className="w-full h-9 pl-9 pr-8 rounded-lg text-[13px] bg-white dark:bg-[#232326] border border-slate-200 dark:border-white/[0.08] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#C96A3D] transition-colors"
                />
                {navSearch && (
                  <button
                    type="button"
                    onClick={() => setNavSearch("")}
                    aria-label="Clear settings search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Scrollable Navigation Sections */}
            <nav
              aria-label="Settings sections"
              className="flex-1 overflow-y-auto px-2.5 pb-4 space-y-3 scrollbar-thin"
            >
              {/* Profile Section */}
              {showProfileInNav && (
                <div className="space-y-0.5 pb-2.5 border-b border-slate-200/70 dark:border-white/[0.07]">
                  <button
                    type="button"
                    onClick={() => handleSelectNav("profile")}
                    className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
                      activeSection === "profile"
                        ? "bg-slate-200/80 dark:bg-white/[0.1] text-slate-950 dark:text-white"
                        : "text-slate-700 dark:text-slate-300 hover:bg-slate-200/50 dark:hover:bg-white/[0.06]"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      {user.isGuest ? (
                        <span className="w-5 h-5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-200 flex items-center justify-center font-semibold text-[10px] shrink-0">
                          G
                        </span>
                      ) : user.avatarUrl ? (
                        <img
                          src={user.avatarUrl}
                          alt={user.fullName}
                          className="w-5 h-5 rounded-full object-cover border border-slate-200 dark:border-[#4A4742] shrink-0"
                        />
                      ) : (
                        <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center font-semibold text-[10px] shrink-0">
                          {(user.fullName?.[0] || "U").toUpperCase()}
                        </span>
                      )}
                      <span className="text-[13px] font-medium truncate">
                        {user.isGuest ? "Guest User" : user.fullName}
                      </span>
                    </div>
                    <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </button>
                </div>
              )}

              {/* Account, App, Data & Privacy Groups */}
              {visibleGroups.map(({ group, items }, gIdx) => (
                <div
                  key={group}
                  className={`space-y-0.5 ${
                    gIdx < visibleGroups.length - 1
                      ? "pb-2.5 border-b border-slate-200/70 dark:border-white/[0.07]"
                      : ""
                  }`}
                >
                  <div className="px-2.5 pb-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                    {group}
                  </div>
                  {items.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeSection === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectNav(item.id)}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
                          isActive
                            ? "bg-slate-200/80 dark:bg-white/[0.1] text-slate-950 dark:text-white font-medium"
                            : "text-slate-700 dark:text-slate-300 hover:bg-slate-200/50 dark:hover:bg-white/[0.06]"
                        }`}
                      >
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isActive
                              ? "text-slate-900 dark:text-white"
                              : "text-slate-500 dark:text-[#A8A49B]"
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              ))}

              {!showProfileInNav && visibleGroups.length === 0 && (
                <div className="px-3 py-8 text-center space-y-2">
                  <p className="text-xs text-slate-500 dark:text-[#A8A49B]">
                    No matching settings found.
                  </p>
                  <button
                    type="button"
                    onClick={() => setNavSearch("")}
                    className="text-xs font-medium text-[#C96A3D] hover:underline cursor-pointer"
                  >
                    Clear search
                  </button>
                </div>
              )}
            </nav>
          </aside>

          {/* Right Detail Content Area */}
          <main
            className={`${
              mobileShowDetail ? "flex" : "hidden md:flex"
            } flex-1 flex-col min-w-0 h-full bg-white dark:bg-[#1b1b1d] overflow-hidden`}
          >
            {/* Scrollable Pane Body */}
            <div className="flex-1 overflow-y-auto px-5 py-6 md:px-9 md:py-7 scrollbar-thin">
              <div className="max-w-2xl w-full">
            {/* ==================== PROFILE ==================== */}
            {activeSection === "profile" && (
              <section className="space-y-8">
                <header className="border-b border-slate-200/80 dark:border-[#3A3835] pb-4">
                  <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
                    Profile
                  </h2>
                  <p className="text-[13px] text-slate-500 dark:text-[#A8A49B] mt-1">
                    Customize your Imbris identity and explore your unlocked badges.
                  </p>
                </header>

                {user.isGuest ? (
                  <div className="p-6 rounded-2xl border border-slate-200 dark:border-[#3A3835] bg-slate-50/70 dark:bg-[#262624] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Sign in to customize your profile
                      </h3>
                      <p className="text-[12.5px] text-slate-500 dark:text-[#A8A49B]">
                        Profile editing, avatar uploads, and persistent badges require a signed-in account.
                      </p>
                    </div>
                    {onOpenAuth && (
                      <button
                        type="button"
                        onClick={() => {
                          onOpenAuth();
                          onClose();
                        }}
                        className="inline-flex items-center justify-center gap-2 py-2 px-4 rounded-xl bg-[#C96A3D] hover:bg-[#b55c31] text-white text-[13px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                      >
                        <LogIn className="w-4 h-4" />
                        <span>Sign in</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-6">
                    {/* Avatar Row */}
                    <div className="flex flex-wrap items-center gap-4">
                      {avatarUrlState ? (
                        <img
                          src={avatarUrlState}
                          alt={profileName}
                          className="w-16 h-16 rounded-full object-cover border border-slate-200 dark:border-[#4A4742] shrink-0"
                        />
                      ) : (
                        <div className="w-16 h-16 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 text-white flex items-center justify-center font-semibold text-xl shrink-0">
                          {profileName ? profileName[0].toUpperCase() : "U"}
                        </div>
                      )}
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="py-1.5 px-3.5 rounded-xl border border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#262624] hover:bg-slate-50 dark:hover:bg-[#302F2C] text-[12.5px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer transition-colors"
                          >
                            Upload photo
                          </button>
                          {avatarUrlState && (
                            <button
                              type="button"
                              onClick={() => {
                                setAvatarUrlState(undefined);
                                setAvatarError(null);
                              }}
                              className="py-1.5 px-3 rounded-xl border border-rose-200 dark:border-rose-900/40 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/20 text-[12.5px] font-medium cursor-pointer transition-colors"
                            >
                              Reset
                            </button>
                          )}
                        </div>
                        <p className="text-[11.5px] text-slate-400">
                          JPG, PNG, or WebP up to 2 MB.
                        </p>
                        {avatarError && (
                          <p className="text-[12px] text-rose-500 font-medium">{avatarError}</p>
                        )}
                        <input
                          type="file"
                          ref={fileInputRef}
                          accept="image/*"
                          onChange={handleFileChange}
                          className="hidden"
                        />
                      </div>
                    </div>

                    {/* Display Name + Save */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <label
                          htmlFor="settings-profile-name"
                          className="block text-[13px] font-medium text-slate-700 dark:text-slate-300"
                        >
                          Display name
                        </label>
                        <input
                          id="settings-profile-name"
                          type="text"
                          value={profileName}
                          onChange={(e) => setProfileName(e.target.value)}
                          className="w-full py-2 px-3 rounded-xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624] text-[13.5px] text-slate-900 dark:text-white focus:outline-none focus:border-[#C96A3D]"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <span className="block text-[13px] font-medium text-slate-700 dark:text-slate-300">
                          Email address
                        </span>
                        <div className="w-full py-2 px-3 rounded-xl border border-slate-200/80 dark:border-[#3A3835]/80 bg-slate-50 dark:bg-[#262624]/60 text-[13.5px] text-slate-500 dark:text-[#A8A49B] truncate">
                          {user.email || "Active User"}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={handleSaveProfile}
                        className="inline-flex items-center gap-2 py-2 px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:bg-[#C96A3D] dark:hover:bg-[#C96A3D] dark:hover:text-white text-[13px] font-medium cursor-pointer transition-colors"
                      >
                        <Save className="w-4 h-4" />
                        <span>Save profile</span>
                      </button>
                      {profileSaved && (
                        <span className="text-[12.5px] font-medium text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                          <Check className="w-3.5 h-3.5" />
                          Saved
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Achievements & Badges Section inside Profile */}
                <div className="pt-6 border-t border-slate-200/80 dark:border-[#3A3835] space-y-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                        Badges
                      </h3>
                      <p className="text-[12.5px] text-slate-500 dark:text-[#A8A49B] mt-0.5">
                        Unlock badges as you chat, research, study, and complete quizzes.
                      </p>
                    </div>
                    <span className="text-[12.5px] text-slate-500 dark:text-[#A8A49B] tabular-nums">
                      {unlockedBadges.length} / {BADGES.length} unlocked
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {BADGES.map((badge) => {
                      const isUnlocked = unlockedBadges.includes(badge.id);
                      const isSelected = selectedBadgeId === badge.id;
                      return (
                        <button
                          key={badge.id}
                          type="button"
                          onClick={() => setSelectedBadgeId(isSelected ? null : badge.id)}
                          className={`p-4 rounded-2xl border text-left transition-colors cursor-pointer ${
                            isUnlocked
                              ? "border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624] hover:border-slate-300 dark:hover:border-slate-700"
                              : "border-slate-200/60 dark:border-[#3A3835]/60 bg-slate-50/60 dark:bg-[#090e1a]/50 opacity-75"
                          }`}
                        >
                          <div className="flex items-start gap-3">
                            <div
                              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                                isUnlocked
                                  ? "bg-[#C96A3D]/10"
                                  : "bg-slate-200/70 dark:bg-slate-800/80"
                              }`}
                            >
                              {isUnlocked ? (
                                getBadgeIcon(badge.icon, badge.rarity, true)
                              ) : (
                                <Lock className="w-4 h-4 text-slate-400" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[13px] font-semibold text-slate-900 dark:text-white truncate">
                                  {badge.title}
                                </span>
                                <span className="text-[11px] text-slate-400 capitalize tabular-nums shrink-0">
                                  {badge.rarity} · +{badge.pointsAwarded} XP
                                </span>
                              </div>
                              <p className="text-[12px] text-slate-500 dark:text-[#A8A49B] leading-snug">
                                {isUnlocked ? badge.description : "Locked badge — click to view requirement."}
                              </p>
                              {isSelected && (
                                <p className="text-[11.5px] text-slate-600 dark:text-slate-300 pt-2 mt-2 border-t border-slate-100 dark:border-[#3A3835]">
                                  {getBadgeRequirementText(badge.id)}
                                </p>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>
            )}

            {/* ==================== ACCOUNT ==================== */}
            {activeSection === "account" && (
              <section className="space-y-6">
                <header className="border-b border-slate-200/80 dark:border-[#3A3835] pb-4">
                  <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
                    Account
                  </h2>
                  <p className="text-[13px] text-slate-500 dark:text-[#A8A49B] mt-1">
                    Review your active account identity, plan tier, and support options.
                  </p>
                </header>

                <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                  <div className="py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                        Account holder
                      </div>
                      <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B] mt-0.5">
                        {user.isGuest ? "Guest User (Local session)" : user.fullName}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSelectNav("profile")}
                      className="py-1.5 px-3 rounded-xl border border-slate-200 dark:border-[#4A4742] text-[12.5px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#302F2C] cursor-pointer transition-colors whitespace-nowrap shrink-0"
                    >
                      Edit profile
                    </button>
                  </div>

                  <div className="py-4 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                        Email
                      </div>
                      <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B] mt-0.5 truncate">
                        {user.email || "guest@nexa.ai"}
                      </div>
                    </div>
                  </div>

                  <div className="py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                        Imbris plan
                      </div>
                      <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B] mt-0.5">
                        {isPremium
                          ? "Imbris Premium — Full waitlist & sharing access"
                          : "Free plan — Upgrade for priority access and sharing"}
                      </div>
                    </div>
                    {!isPremium && onOpenPremium && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenPremium();
                        }}
                        className="inline-flex items-center gap-1.5 py-2 px-3.5 rounded-xl border border-slate-200 dark:border-[#4A4742] bg-slate-50 dark:bg-[#262624] hover:bg-slate-100 dark:hover:bg-[#302F2C] text-[12.5px] font-medium text-slate-800 dark:text-slate-100 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                      >
                        <Gift className="w-3.5 h-3.5 text-[#C96A3D]" />
                        <span>Upgrade to Premium</span>
                      </button>
                    )}
                  </div>

                  {onOpenFeedback && (
                    <div className="py-4 flex items-center justify-between gap-4">
                      <div>
                        <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                          Feedback & support
                        </div>
                        <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B] mt-0.5">
                          Share suggestions or report an issue directly to the team.
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={onOpenFeedback}
                        className="inline-flex items-center gap-1.5 py-2 px-3.5 rounded-xl border border-slate-200 dark:border-[#4A4742] text-[12.5px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#302F2C] cursor-pointer transition-colors whitespace-nowrap shrink-0"
                      >
                        <HelpCircle className="w-3.5 h-3.5 text-slate-400" />
                        <span>Send feedback</span>
                      </button>
                    </div>
                  )}

                  <div className="py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                        {user.isGuest ? "Sign in to sync" : "Session"}
                      </div>
                      <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B] mt-0.5">
                        {user.isGuest
                          ? "Sign in to save your chats, badges, and preferences across devices."
                          : "Sign out of Imbris on this browser."}
                      </div>
                    </div>
                    {user.isGuest ? (
                      onOpenAuth && (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenAuth();
                            onClose();
                          }}
                          className="inline-flex items-center gap-1.5 py-2 px-4 rounded-xl bg-[#C96A3D] hover:bg-[#b55c31] text-white text-[13px] font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0"
                        >
                          <LogIn className="w-4 h-4" />
                          <span>Sign in</span>
                        </button>
                      )
                    ) : (
                      onLogout && (
                        <button
                          type="button"
                          onClick={() => {
                            onLogout();
                            onClose();
                          }}
                          className="inline-flex items-center gap-1.5 py-2 px-4 rounded-xl border border-rose-200 dark:border-rose-900/40 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/25 text-[13px] font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0"
                        >
                          <LogOut className="w-4 h-4" />
                          <span>Log out</span>
                        </button>
                      )
                    )}
                  </div>
                </div>
              </section>
            )}

            {/* ==================== USAGE ==================== */}
            {activeSection === "usage" && (
              <section className="space-y-6">
                <header className="border-b border-slate-200/80 dark:border-[#3A3835] pb-4">
                  <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
                    Usage
                  </h2>
                  <p className="text-[13px] text-slate-500 dark:text-[#A8A49B] mt-1">
                    Track your Imbris XP level, mode activity, and conversation totals.
                  </p>
                </header>

                {/* XP Milestone Summary */}
                <div className="p-5 rounded-2xl border border-slate-200 dark:border-[#3A3835] bg-slate-50/70 dark:bg-[#262624] space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-12 h-12 rounded-xl bg-[#C96A3D] text-white flex flex-col items-center justify-center shrink-0">
                        <span className="text-[9px] uppercase tracking-wider opacity-85">Lvl</span>
                        <span className="text-lg font-bold leading-none tabular-nums">{level}</span>
                      </div>
                      <div>
                        <div className="text-[15px] font-semibold text-slate-900 dark:text-white tabular-nums flex items-center gap-1.5">
                          <Zap className="w-4 h-4 text-amber-500 shrink-0" />
                          <span>{points} XP earned</span>
                        </div>
                        <p className="text-[12.5px] text-slate-500 dark:text-[#A8A49B] mt-0.5 tabular-nums">
                          {pointsToNext > 0
                            ? `${pointsToNext} XP needed for Level ${level + 1}`
                            : "Maximum milestone reached"}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSelectNav("profile")}
                      className="text-[12.5px] font-medium text-[#C96A3D] hover:underline cursor-pointer"
                    >
                      View {unlockedBadges.length} badges →
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-[12px] text-slate-500 dark:text-[#A8A49B] tabular-nums">
                      <span>Level {level} progress</span>
                      <span>
                        {xpInCurrentLevel} / {xpNeededForNext} XP
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-[#C96A3D] rounded-full transition-all duration-500"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Activity Stats Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div className="p-4 rounded-2xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624]">
                    <div className="text-[12px] text-slate-500 dark:text-[#A8A49B]">
                      Messages sent
                    </div>
                    <div className="text-2xl font-semibold text-slate-900 dark:text-white mt-1.5 tabular-nums">
                      {stats.chatsCompleted}
                    </div>
                  </div>
                  <div className="p-4 rounded-2xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624]">
                    <div className="text-[12px] text-slate-500 dark:text-[#A8A49B]">
                      Deep research
                    </div>
                    <div className="text-2xl font-semibold text-slate-900 dark:text-white mt-1.5 tabular-nums">
                      {stats.deepResearchCompleted}
                    </div>
                  </div>
                  <div className="p-4 rounded-2xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624]">
                    <div className="text-[12px] text-slate-500 dark:text-[#A8A49B]">
                      Study sessions
                    </div>
                    <div className="text-2xl font-semibold text-slate-900 dark:text-white mt-1.5 tabular-nums">
                      {stats.studyCompleted}
                    </div>
                  </div>
                  <div className="p-4 rounded-2xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624]">
                    <div className="text-[12px] text-slate-500 dark:text-[#A8A49B]">
                      Quizzes taken
                    </div>
                    <div className="text-2xl font-semibold text-slate-900 dark:text-white mt-1.5 tabular-nums">
                      {stats.quizzesTaken}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                      {stats.perfectQuizzes} perfect score
                    </div>
                  </div>
                  <div className="p-4 rounded-2xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624]">
                    <div className="text-[12px] text-slate-500 dark:text-[#A8A49B]">
                      Fact checks
                    </div>
                    <div className="text-2xl font-semibold text-slate-900 dark:text-white mt-1.5 tabular-nums">
                      {stats.factChecksCompleted}
                    </div>
                  </div>
                  <div className="p-4 rounded-2xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624]">
                    <div className="text-[12px] text-slate-500 dark:text-[#A8A49B] flex items-center gap-1.5">
                      <Cpu className="w-3.5 h-3.5 text-[#C96A3D]" />
                      <span>AI engines used</span>
                    </div>
                    <div className="text-2xl font-semibold text-slate-900 dark:text-white mt-1.5 tabular-nums">
                      {enginesUsed.length}{" "}
                      <span className="text-sm font-normal text-slate-400">/ 5</span>
                    </div>
                  </div>
                </div>

                {/* Workspace Inventory */}
                <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80 border-t border-slate-200/80 dark:border-[#3A3835]">
                  <div className="py-3.5 flex items-center justify-between text-[13px]">
                    <span className="text-slate-600 dark:text-slate-300">Active conversations</span>
                    <span className="font-medium text-slate-900 dark:text-white tabular-nums">
                      {activeSessionsCount}
                    </span>
                  </div>
                  <div className="py-3.5 flex items-center justify-between text-[13px]">
                    <span className="text-slate-600 dark:text-slate-300">Archived conversations</span>
                    <span className="font-medium text-slate-900 dark:text-white tabular-nums">
                      {archivedSessions.length}
                    </span>
                  </div>
                  <div className="py-3.5 flex items-center justify-between text-[13px]">
                    <span className="text-slate-600 dark:text-slate-300">Recently deleted</span>
                    <span className="font-medium text-slate-900 dark:text-white tabular-nums">
                      {deletedSessions.length}
                    </span>
                  </div>
                </div>
              </section>
            )}

            {/* ==================== GENERAL ==================== */}
            {activeSection === "general" && (
              <section className="space-y-6">
                <header className="border-b border-slate-200/80 dark:border-[#3A3835] pb-4">
                  <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
                    General
                  </h2>
                  <p className="text-[13px] text-slate-500 dark:text-[#A8A49B] mt-1">
                    Configure language, response behavior, audio effects, and device access.
                  </p>
                </header>

                <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                  {/* Language */}
                  <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                        Language
                      </div>
                      <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B]">
                        Default language for Imbris responses.
                      </div>
                    </div>
                    <select
                      value={settings.language}
                      onChange={(e) => onUpdateSettings({ language: e.target.value })}
                      className="text-[13px] py-2 px-3 rounded-xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624] text-slate-900 dark:text-white focus:outline-none focus:border-[#C96A3D] cursor-pointer"
                    >
                      {LANGUAGES_LIST.map((lang) => (
                        <option key={lang} value={lang}>
                          {lang}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Voice & Natural Speech */}
                  <div className="py-5 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                          Imbris voice
                        </div>
                        <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B]">
                          Natural voice used in Live Mode, Read Aloud, and Voice Chat.
                        </div>
                      </div>
                      <select
                        aria-label="Voice language"
                        value={resolveVoiceLanguage(settings.voiceLanguage)}
                        onChange={(e) => onUpdateSettings({ voiceLanguage: e.target.value })}
                        className="text-[13px] py-2 px-3 rounded-xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624] text-slate-900 dark:text-white focus:outline-none focus:border-[#C96A3D] cursor-pointer"
                      >
                        {VOICE_LANGUAGE_OPTIONS.map((opt) => (
                          <option key={opt.code} value={opt.code}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80 border border-slate-200/80 dark:border-[#3A3835] rounded-xl overflow-hidden bg-slate-50/50 dark:bg-[#0d1426]/60">
                      {VOICE_PRESETS.map((preset) => {
                        const activeVoiceId = resolveNeuralVoiceId(settings.voiceSetting);
                        const isSelected = activeVoiceId === preset.id;
                        const previewKey = `preview:${preset.id}`;
                        const isPreviewActive = voicePlayback.speakerId === previewKey;
                        const isPreviewLoading = isPreviewActive && voicePlayback.phase === "loading";
                        const isPreviewSpeaking = isPreviewActive && voicePlayback.phase === "speaking";
                        const activeLang = resolveVoiceLanguage(settings.voiceLanguage);

                        return (
                          <div
                            key={preset.id}
                            className={`flex items-center justify-between gap-3 px-4 py-3 transition-colors ${
                              isSelected
                                ? "bg-[#C96A3D]/[0.06] dark:bg-[#C96A3D]/[0.12]"
                                : "hover:bg-slate-100/70 dark:hover:bg-[#302F2C]/40"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setVoicePreviewError(null);
                                onUpdateSettings({ voiceSetting: preset.id });
                              }}
                              className="flex-1 min-w-0 text-left flex items-center gap-3 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] rounded-lg"
                            >
                              <span
                                className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                                  isSelected
                                    ? "border-[#C96A3D] bg-[#C96A3D]"
                                    : "border-slate-300 dark:border-slate-600"
                                }`}
                              >
                                {isSelected && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                              </span>
                              <div className="min-w-0">
                                <div className="text-[13px] font-medium text-slate-900 dark:text-white truncate">
                                  {preset.label}
                                </div>
                                <div className="text-[12px] text-slate-500 dark:text-[#A8A49B] truncate">
                                  {preset.gender === "male" ? "Male" : "Female"}
                                  <span aria-hidden="true"> · </span>
                                  {preset.description}
                                </div>
                              </div>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setVoicePreviewError(null);
                                if (isPreviewActive) {
                                  stopNeuralVoice();
                                } else {
                                  onUpdateSettings({ voiceSetting: preset.id });
                                  playNeuralVoice({
                                    speakerId: previewKey,
                                    text: preset.previewText[activeLang],
                                    voiceId: preset.id,
                                    language: activeLang,
                                    speed: settings.voiceSpeed || 1.0,
                                    onError: (msg) => setVoicePreviewError(msg),
                                  });
                                }
                              }}
                              aria-label={isPreviewActive ? `Stop ${preset.label} preview` : `Preview ${preset.label}`}
                              className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium border transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
                                isPreviewActive
                                  ? "border-[#C96A3D] bg-[#C96A3D] text-white"
                                  : "border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#262624] text-slate-700 dark:text-slate-200 hover:border-[#C96A3D]/60 hover:text-[#C96A3D]"
                              }`}
                            >
                              {isPreviewLoading ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : isPreviewSpeaking ? (
                                <Square className="w-3 h-3 fill-current" />
                              ) : (
                                <Volume2 className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {isPreviewLoading ? "Loading" : isPreviewSpeaking ? "Stop" : "Preview"}
                              </span>
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    {voicePreviewError && (
                      <p className="text-[12px] text-amber-600 dark:text-amber-400">
                        {voicePreviewError}
                      </p>
                    )}

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                      <div>
                        <div className="text-[13px] font-medium text-slate-900 dark:text-white">
                          Speaking speed
                        </div>
                        <div className="text-[12px] text-slate-500 dark:text-[#A8A49B]">
                          Adjust how fast Imbris reads aloud.
                        </div>
                      </div>
                      <div className="flex items-center gap-3 min-w-[180px]">
                        <input
                          type="range"
                          min={0.85}
                          max={1.25}
                          step={0.05}
                          value={settings.voiceSpeed || 1.0}
                          onChange={(e) => {
                            const nextSpeed = Number(e.target.value);
                            onUpdateSettings({ voiceSpeed: nextSpeed });
                            setActiveVoicePlaybackRate(nextSpeed);
                          }}
                          aria-label="Speaking speed"
                          className="flex-1 accent-[#C96A3D] cursor-pointer"
                        />
                        <span className="text-[12.5px] font-medium text-slate-700 dark:text-slate-300 tabular-nums w-10 text-right">
                          {(settings.voiceSpeed || 1.0).toFixed(2)}x
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-4 pt-1">
                      <div>
                        <div className="text-[13px] font-medium text-slate-900 dark:text-white">
                          Auto-play replies
                        </div>
                        <div className="text-[12px] text-slate-500 dark:text-[#A8A49B]">
                          Automatically speak new assistant answers using the selected voice.
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settings.voiceAutoPlay !== false}
                        onClick={() =>
                          onUpdateSettings({ voiceAutoPlay: !(settings.voiceAutoPlay !== false) })
                        }
                        className={`relative w-11 h-6 rounded-full transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
                          settings.voiceAutoPlay !== false
                            ? "bg-[#C96A3D]"
                            : "bg-slate-300 dark:bg-slate-700"
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                            settings.voiceAutoPlay !== false ? "translate-x-5" : "translate-x-0"
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Follow-up Suggestions */}
                  <div className="py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                        Follow-up suggestions
                      </div>
                      <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B]">
                        Show quick next-question chips under the latest reply.
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.showFollowUps !== false}
                      onClick={() =>
                        onUpdateSettings({ showFollowUps: !(settings.showFollowUps !== false) })
                      }
                      className={`relative w-11 h-6 rounded-full transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
                        settings.showFollowUps !== false
                          ? "bg-[#C96A3D]"
                          : "bg-slate-300 dark:bg-slate-700"
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                          settings.showFollowUps !== false ? "translate-x-5" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {/* Background Completion Alerts */}
                  <div className="py-4 flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                        Background alerts
                      </div>
                      <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B]">
                        Alert you with a chime, tab badge, or desktop notification when a task finishes in another tab or chat.
                      </div>
                      {settings.backgroundAlerts !== false &&
                        typeof window !== "undefined" &&
                        typeof Notification !== "undefined" && (
                          <div className="mt-1.5 flex items-center gap-2 text-[11.5px]">
                            {Notification.permission === "granted" ? (
                              <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                                Desktop notifications enabled
                              </span>
                            ) : Notification.permission === "denied" ? (
                              <span className="text-slate-400 dark:text-slate-500">
                                Desktop notifications blocked in browser — tab badge &amp; in-app alert remain active
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await Notification.requestPermission();
                                    onUpdateSettings({ backgroundAlerts: true });
                                  } catch {
                                    // ignore permission error
                                  }
                                }}
                                className="text-[#C96A3D] hover:underline font-medium cursor-pointer"
                              >
                                Enable desktop notifications
                              </button>
                            )}
                          </div>
                        )}
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.backgroundAlerts !== false}
                      onClick={async () => {
                        const nextVal = !(settings.backgroundAlerts !== false);
                        onUpdateSettings({ backgroundAlerts: nextVal });
                        if (
                          nextVal &&
                          typeof window !== "undefined" &&
                          typeof Notification !== "undefined" &&
                          Notification.permission === "default"
                        ) {
                          try {
                            await Notification.requestPermission();
                          } catch {
                            // ignore permission error
                          }
                        }
                      }}
                      className={`relative w-11 h-6 rounded-full transition-colors cursor-pointer shrink-0 mt-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
                        settings.backgroundAlerts !== false
                          ? "bg-[#C96A3D]"
                          : "bg-slate-300 dark:bg-slate-700"
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                          settings.backgroundAlerts !== false ? "translate-x-5" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {/* Default AI Mode */}
                  <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                        Default AI mode
                      </div>
                      <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B]">
                        Starting mode for new conversations.
                      </div>
                    </div>
                    <select
                      value={settings.defaultAiMode || "general"}
                      onChange={(e) =>
                        onUpdateSettings({
                          defaultAiMode: e.target.value as AppSettings["defaultAiMode"],
                        })
                      }
                      className="text-[13px] py-2 px-3 rounded-xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624] text-slate-900 dark:text-white focus:outline-none focus:border-[#C96A3D] cursor-pointer"
                    >
                      <option value="general">General AI Assistant</option>
                      <option value="research">Deep Research Specialist</option>
                      <option value="study">Study Guide & Tutor</option>
                      <option value="factcheck">Imbris Fact Checker</option>
                      <option value="writing">Creative Writing Expert</option>
                      <option value="quiz">Interactive MCQ Quiz</option>
                      <option value="video">3D Video Studio (8s WebGL)</option>
                      <option value="image">Code to Image Studio (SVG + Canvas)</option>
                    </select>
                  </div>

                  {/* Response Speed */}
                  <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                        Response streaming speed
                      </div>
                      <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B]">
                        Control how quickly text renders on screen.
                      </div>
                    </div>
                    <select
                      value={settings.renderingSpeed || "turbo"}
                      onChange={(e) =>
                        onUpdateSettings({
                          renderingSpeed: e.target.value as AppSettings["renderingSpeed"],
                        })
                      }
                      className="text-[13px] py-2 px-3 rounded-xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624] text-slate-900 dark:text-white focus:outline-none focus:border-[#C96A3D] cursor-pointer"
                    >
                      <option value="slow">Slow (Typewriter)</option>
                      <option value="normal">Normal</option>
                      <option value="fast">Fast</option>
                      <option value="turbo">Turbo</option>
                      <option value="instant">Instant (No delay)</option>
                    </select>
                  </div>

                  {/* Turbo Mode */}
                  <div className="py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                        Imbris Turbo Mode
                      </div>
                      <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B]">
                        Prioritize faster low-latency replies across general prompts.
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.turboMode !== false}
                      onClick={() => onUpdateSettings({ turboMode: settings.turboMode === false })}
                      className={`w-10 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
                        settings.turboMode !== false
                          ? "bg-[#C96A3D]"
                          : "bg-slate-200 dark:bg-slate-700"
                      }`}
                    >
                      <div
                        className={`w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                          settings.turboMode !== false ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {/* Sound Effects */}
                  <div className="py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                        Sound effects
                      </div>
                      <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B]">
                        Play subtle feedback tones on completions and UI actions.
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.soundEffectsActive !== false}
                      onClick={() =>
                        onUpdateSettings({
                          soundEffectsActive: settings.soundEffectsActive === false,
                        })
                      }
                      className={`w-10 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
                        settings.soundEffectsActive !== false
                          ? "bg-[#C96A3D]"
                          : "bg-slate-200 dark:bg-slate-700"
                      }`}
                    >
                      <div
                        className={`w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                          settings.soundEffectsActive !== false ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* Device Permissions */}
                <div className="pt-4 border-t border-slate-200/80 dark:border-[#3A3835] space-y-3">
                  <div>
                    <h3 className="text-[14px] font-semibold text-slate-900 dark:text-white">
                      Device permissions
                    </h3>
                    <p className="text-[12.5px] text-slate-500 dark:text-[#A8A49B]">
                      Control which attachment and capture inputs are enabled in the composer.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(
                      [
                        { key: "camera", label: "Camera", icon: Camera },
                        { key: "photos", label: "Photos", icon: ImageIcon },
                        { key: "document", label: "Documents", icon: FileText },
                        { key: "microphone", label: "Microphone", icon: Mic },
                      ] as const
                    ).map(({ key, label, icon: Icon }) => {
                      const enabled = permissions[key];
                      return (
                        <button
                          key={key}
                          type="button"
                          role="switch"
                          aria-checked={enabled}
                          onClick={() =>
                            onUpdatePermissions({ ...permissions, [key]: !enabled })
                          }
                          className={`flex items-center justify-between p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                            enabled
                              ? "border-[#C96A3D]/40 bg-[#C96A3D]/5 text-slate-900 dark:text-white"
                              : "border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624] text-slate-500 dark:text-[#A8A49B]"
                          }`}
                        >
                          <span className="flex items-center gap-2.5 text-[13px] font-medium">
                            <Icon
                              className={`w-4 h-4 ${enabled ? "text-[#C96A3D]" : "text-slate-400"}`}
                            />
                            <span>{label}</span>
                          </span>
                          <span
                            className={`text-[12px] font-medium ${
                              enabled ? "text-[#C96A3D]" : "text-slate-400"
                            }`}
                          >
                            {enabled ? "Enabled" : "Off"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* App Installation (PWA / Android) */}
                <div className="pt-4 border-t border-slate-200/80 dark:border-[#3A3835] space-y-3">
                  <div>
                    <h3 className="text-[14px] font-semibold text-slate-900 dark:text-white">
                      App installation
                    </h3>
                    <p className="text-[12.5px] text-slate-500 dark:text-[#A8A49B]">
                      Install Imbris as a standalone app on Android, iOS, or desktop.
                    </p>
                  </div>
                  <PWAInstallButton variant="settings" />
                </div>
              </section>
            )}

            {/* ==================== APPEARANCE ==================== */}
            {activeSection === "appearance" && (
              <section className="space-y-6">
                <header className="border-b border-slate-200/80 dark:border-[#3A3835] pb-4">
                  <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
                    Appearance
                  </h2>
                  <p className="text-[13px] text-slate-500 dark:text-[#A8A49B] mt-1">
                    Select the theme for your Imbris workspace.
                  </p>
                </header>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ theme: "light" })}
                    className={`p-4 rounded-2xl border text-left transition-all cursor-pointer space-y-3 ${
                      settings.theme === "light"
                        ? "border-[#C96A3D] ring-2 ring-[#C96A3D]/25 bg-slate-50/70 dark:bg-[#262624]"
                        : "border-slate-200 dark:border-[#3A3835] hover:border-slate-300 dark:hover:border-slate-700"
                    }`}
                  >
                    <div className="h-24 rounded-xl border border-slate-200 bg-white p-3 flex flex-col justify-between">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-slate-200" />
                        <span className="h-2 w-20 rounded bg-slate-200" />
                      </div>
                      <div className="space-y-1.5">
                        <span className="block h-2 w-3/4 rounded bg-slate-100" />
                        <span className="block h-2 w-1/2 rounded bg-[#C96A3D]/70" />
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-[13.5px] font-medium text-slate-900 dark:text-white">
                        <Sun className="w-4 h-4 text-amber-500" />
                        <span>Light</span>
                      </span>
                      {settings.theme === "light" && (
                        <Check className="w-4 h-4 text-[#C96A3D]" />
                      )}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ theme: "dark" })}
                    className={`p-4 rounded-2xl border text-left transition-all cursor-pointer space-y-3 ${
                      settings.theme === "dark"
                        ? "border-[#C96A3D] ring-2 ring-[#C96A3D]/25 bg-slate-50/70 dark:bg-[#262624]"
                        : "border-slate-200 dark:border-[#3A3835] hover:border-slate-300 dark:hover:border-slate-700"
                    }`}
                  >
                    <div className="h-24 rounded-xl border border-slate-800 bg-[#1E1D1B] p-3 flex flex-col justify-between">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-slate-700" />
                        <span className="h-2 w-20 rounded bg-slate-700" />
                      </div>
                      <div className="space-y-1.5">
                        <span className="block h-2 w-3/4 rounded bg-slate-800" />
                        <span className="block h-2 w-1/2 rounded bg-[#C96A3D]" />
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-[13.5px] font-medium text-slate-900 dark:text-white">
                        <Moon className="w-4 h-4 text-indigo-400" />
                        <span>Dark</span>
                      </span>
                      {settings.theme === "dark" && (
                        <Check className="w-4 h-4 text-[#C96A3D]" />
                      )}
                    </div>
                  </button>
                </div>
              </section>
            )}

            {/* ==================== PERSONALIZATION ==================== */}
            {activeSection === "personalization" && (
              <section className="space-y-6">
                <header className="border-b border-slate-200/80 dark:border-[#3A3835] pb-4">
                  <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
                    Personalization
                  </h2>
                  <p className="text-[13px] text-slate-500 dark:text-[#A8A49B] mt-1">
                    Help Imbris understand your background, goals, and preferred tone.
                  </p>
                </header>

                <div className="py-2 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                      Enable personalization memory
                    </div>
                    <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B]">
                      Apply your custom context notes automatically in new conversations.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.personalizationActive}
                    onClick={() =>
                      onUpdateSettings({
                        personalizationActive: !settings.personalizationActive,
                      })
                    }
                    className={`w-10 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
                      settings.personalizationActive
                        ? "bg-[#C96A3D]"
                        : "bg-slate-200 dark:bg-slate-700"
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                        settings.personalizationActive ? "translate-x-4" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                <div className="space-y-2">
                  <label
                    htmlFor="settings-personalization-notes"
                    className="block text-[13px] font-medium text-slate-700 dark:text-slate-300"
                  >
                    Custom instructions & memory context
                  </label>
                  <textarea
                    id="settings-personalization-notes"
                    ref={personalizationTextareaRef}
                    value={personalization}
                    onChange={(e) => setPersonalization(e.target.value)}
                    rows={5}
                    placeholder="Tell Imbris who you are (e.g., 'I am studying computer science and prefer concise examples') or specify response formatting preferences."
                    className="w-full p-3.5 rounded-2xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624] text-[13.5px] text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#C96A3D] leading-relaxed"
                  />
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleSavePersonalization}
                    className="inline-flex items-center gap-2 py-2 px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:bg-[#C96A3D] dark:hover:bg-[#C96A3D] dark:hover:text-white text-[13px] font-medium cursor-pointer transition-colors"
                  >
                    <Save className="w-4 h-4" />
                    <span>Save instructions</span>
                  </button>
                  {personalizationSaved && (
                    <span className="text-[12.5px] font-medium text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" />
                      Saved
                    </span>
                  )}
                </div>
              </section>
            )}

            {/* ==================== ARCHIVED CHATS ==================== */}
            {activeSection === "archived" && (
              <section className="space-y-6">
                <header className="border-b border-slate-200/80 dark:border-[#3A3835] pb-4 flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
                      Archived chats
                    </h2>
                    <p className="text-[13px] text-slate-500 dark:text-[#A8A49B] mt-1">
                      View, open, restore, or delete archived conversations directly.
                    </p>
                  </div>
                  <span className="text-[12.5px] text-slate-500 dark:text-[#A8A49B] tabular-nums">
                    {archivedSessions.length} archived
                  </span>
                </header>

                {archivedSessions.length > 0 && (
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={archiveSearch}
                      onChange={(e) => setArchiveSearch(e.target.value)}
                      placeholder="Search archived chats..."
                      className="w-full h-10 pl-10 pr-16 rounded-xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624] text-[13px] text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#C96A3D]"
                    />
                    {archiveSearch && (
                      <button
                        type="button"
                        onClick={() => setArchiveSearch("")}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-[12px] font-medium text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                )}

                {filteredArchived.length === 0 ? (
                  <div className="py-12 px-6 text-center rounded-2xl border border-dashed border-slate-200 dark:border-[#3A3835] space-y-2">
                    <Archive className="w-7 h-7 text-slate-400 mx-auto" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {archiveSearch ? "No matching archived chats" : "No archived conversations"}
                    </h3>
                    <p className="text-[12.5px] text-slate-500 dark:text-[#A8A49B] max-w-sm mx-auto">
                      {archiveSearch
                        ? "Try a different keyword or clear the filter."
                        : "Conversations you archive from the sidebar menu will appear here."}
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80 border border-slate-200/80 dark:border-[#3A3835] rounded-2xl overflow-hidden bg-white dark:bg-[#262624]">
                    {filteredArchived.map((session) => (
                      <div
                        key={session.id}
                        className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-[#302F2C]/30 transition-colors"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="text-[13.5px] font-medium text-slate-900 dark:text-white truncate">
                            {session.title}
                          </div>
                          <div className="text-[12px] text-slate-500 dark:text-[#A8A49B] flex items-center gap-2 tabular-nums">
                            <span className="capitalize">{session.mode}</span>
                            <span aria-hidden="true">·</span>
                            <span>{session.messages.length} messages</span>
                            <span aria-hidden="true">·</span>
                            <span>{new Date(session.updatedAt).toLocaleDateString()}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {onSelectSession && (
                            <button
                              type="button"
                              onClick={() => {
                                onSelectSession(session.id);
                                onClose();
                              }}
                              className="py-1.5 px-3 rounded-lg border border-slate-200 dark:border-[#4A4742] text-[12px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#302F2C] cursor-pointer whitespace-nowrap"
                            >
                              Open
                            </button>
                          )}
                          {onRestoreArchivedSession && (
                            <button
                              type="button"
                              onClick={() => onRestoreArchivedSession(session.id)}
                              className="inline-flex items-center gap-1 py-1.5 px-3 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20 text-[12px] font-medium cursor-pointer whitespace-nowrap"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Restore</span>
                            </button>
                          )}
                          {onDeleteArchivedSession && (
                            <button
                              type="button"
                              onClick={() => onDeleteArchivedSession(session.id)}
                              className="inline-flex items-center gap-1 py-1.5 px-3 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 text-[12px] font-medium cursor-pointer whitespace-nowrap"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* ==================== RECENTLY DELETED ==================== */}
            {activeSection === "recently-deleted" && (
              <section className="space-y-6">
                <header className="border-b border-slate-200/80 dark:border-[#3A3835] pb-4 flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
                      Recently deleted
                    </h2>
                    <p className="text-[13px] text-slate-500 dark:text-[#A8A49B] mt-1">
                      Deleted chats stay recoverable for 30 days before permanent removal.
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[12.5px] text-slate-500 dark:text-[#A8A49B] tabular-nums">
                      {deletedSessions.length} deleted
                    </span>
                    {deletedSessions.length > 0 && onEmptyRecycleBin && (
                      !confirmEmptyBin ? (
                        <button
                          type="button"
                          onClick={() => setConfirmEmptyBin(true)}
                          className="inline-flex items-center gap-1.5 py-1.5 px-3 rounded-xl border border-rose-200 dark:border-rose-900/40 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/25 text-[12px] font-medium cursor-pointer whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Empty bin</span>
                        </button>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              onEmptyRecycleBin();
                              setConfirmEmptyBin(false);
                              setStorageTick((t) => t + 1);
                            }}
                            className="py-1.5 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[12px] font-medium cursor-pointer"
                          >
                            Confirm empty
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmEmptyBin(false)}
                            className="py-1.5 px-2.5 rounded-lg border border-slate-200 dark:border-[#4A4742] text-[12px] text-slate-600 dark:text-slate-300 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      )
                    )}
                  </div>
                </header>

                {deletedSessions.length > 0 && (
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={deletedSearch}
                      onChange={(e) => setDeletedSearch(e.target.value)}
                      placeholder="Search deleted chats..."
                      className="w-full h-10 pl-10 pr-16 rounded-xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624] text-[13px] text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#C96A3D]"
                    />
                    {deletedSearch && (
                      <button
                        type="button"
                        onClick={() => setDeletedSearch("")}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-[12px] font-medium text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                )}

                {filteredDeleted.length === 0 ? (
                  <div className="py-12 px-6 text-center rounded-2xl border border-dashed border-slate-200 dark:border-[#3A3835] space-y-2">
                    <Trash2 className="w-7 h-7 text-slate-400 mx-auto" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {deletedSearch ? "No matching deleted chats" : "Recycle bin is empty"}
                    </h3>
                    <p className="text-[12.5px] text-slate-500 dark:text-[#A8A49B] max-w-sm mx-auto">
                      {deletedSearch
                        ? "Try a different keyword or clear the filter."
                        : "Conversations you delete will appear here for 30 days."}
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80 border border-slate-200/80 dark:border-[#3A3835] rounded-2xl overflow-hidden bg-white dark:bg-[#262624]">
                    {filteredDeleted.map((session) => {
                      const remainingDays = getRemainingRetentionDays(
                        session.deletedAt,
                        session.autoDeleteAt
                      );
                      const isConfirming = confirmDeleteForeverId === session.id;
                      return (
                        <div
                          key={session.id}
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-[#302F2C]/30 transition-colors"
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="text-[13.5px] font-medium text-slate-900 dark:text-white truncate">
                              {session.title}
                            </div>
                            <div className="text-[12px] text-slate-500 dark:text-[#A8A49B] flex flex-wrap items-center gap-2 tabular-nums">
                              <span>
                                {remainingDays} {remainingDays === 1 ? "day" : "days"} left
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{session.messages?.length || 0} messages</span>
                              {session.deletedAt && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>
                                    Deleted {new Date(session.deletedAt).toLocaleDateString()}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {onRestoreDeletedSession && !isConfirming && (
                              <button
                                type="button"
                                onClick={() => onRestoreDeletedSession(session.id, session)}
                                className="inline-flex items-center gap-1 py-1.5 px-3 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20 text-[12px] font-medium cursor-pointer whitespace-nowrap"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>Restore</span>
                              </button>
                            )}
                            {onDeleteDeletedSessionForever && (
                              !isConfirming ? (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteForeverId(session.id)}
                                  className="inline-flex items-center gap-1 py-1.5 px-3 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 text-[12px] font-medium cursor-pointer whitespace-nowrap"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Delete forever</span>
                                </button>
                              ) : (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onDeleteDeletedSessionForever(session.id);
                                      setConfirmDeleteForeverId(null);
                                    }}
                                    className="py-1.5 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[12px] font-medium cursor-pointer whitespace-nowrap"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteForeverId(null)}
                                    className="py-1.5 px-2.5 rounded-lg border border-slate-200 dark:border-[#4A4742] text-[12px] text-slate-600 dark:text-slate-300 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              )
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* ==================== SEARCH HISTORY ==================== */}
            {activeSection === "search-history" && (
              <section className="space-y-6">
                <header className="border-b border-slate-200/80 dark:border-[#3A3835] pb-4 flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
                      Search history
                    </h2>
                    <p className="text-[13px] text-slate-500 dark:text-[#A8A49B] mt-1">
                      Re-run past searches in chat, filter your sidebar list, or remove saved queries.
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[12.5px] text-slate-500 dark:text-[#A8A49B] tabular-nums">
                      {searchHistory.length} saved
                    </span>
                    {searchHistory.length > 0 && (
                      !confirmClearHistory ? (
                        <button
                          type="button"
                          onClick={() => setConfirmClearHistory(true)}
                          className="inline-flex items-center gap-1.5 py-1.5 px-3 rounded-xl border border-rose-200 dark:border-rose-900/40 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/25 text-[12px] font-medium cursor-pointer whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Clear all</span>
                        </button>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              handleClearSearchHistory();
                              setConfirmClearHistory(false);
                            }}
                            className="py-1.5 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[12px] font-medium cursor-pointer"
                          >
                            Confirm clear
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmClearHistory(false)}
                            className="py-1.5 px-2.5 rounded-lg border border-slate-200 dark:border-[#4A4742] text-[12px] text-slate-600 dark:text-slate-300 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      )
                    )}
                  </div>
                </header>

                {searchHistory.length > 0 && (
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={historySearch}
                      onChange={(e) => setHistorySearch(e.target.value)}
                      placeholder="Filter saved queries..."
                      className="w-full h-10 pl-10 pr-16 rounded-xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624] text-[13px] text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#C96A3D]"
                    />
                    {historySearch && (
                      <button
                        type="button"
                        onClick={() => setHistorySearch("")}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-[12px] font-medium text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                )}

                {filteredSearchHistory.length === 0 ? (
                  <div className="py-12 px-6 text-center rounded-2xl border border-dashed border-slate-200 dark:border-[#3A3835] space-y-2">
                    <History className="w-7 h-7 text-slate-400 mx-auto" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {historySearch ? "No matching search queries" : "No search history yet"}
                    </h3>
                    <p className="text-[12.5px] text-slate-500 dark:text-[#A8A49B] max-w-sm mx-auto">
                      {historySearch
                        ? "Try a different keyword or clear the filter."
                        : "Queries you enter in the sidebar chat search bar will appear here."}
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80 border border-slate-200/80 dark:border-[#3A3835] rounded-2xl overflow-hidden bg-white dark:bg-[#262624]">
                    {filteredSearchHistory.map((item) => (
                      <div
                        key={item.id}
                        className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-[#302F2C]/30 transition-colors"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="text-[13.5px] font-medium text-slate-900 dark:text-white truncate">
                            {item.query}
                          </div>
                          <div className="text-[12px] text-slate-500 dark:text-[#A8A49B] flex items-center gap-2 tabular-nums">
                            <span>{formatRelativeTime(item.timestamp)}</span>
                            {(item.count || 1) > 1 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{item.count} searches</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {onReRunSearchQuery && (
                            <button
                              type="button"
                              onClick={() => onReRunSearchQuery(item.query)}
                              className="inline-flex items-center gap-1 py-1.5 px-3 rounded-lg bg-[#C96A3D]/10 text-[#C96A3D] hover:bg-[#C96A3D]/20 text-[12px] font-medium cursor-pointer whitespace-nowrap"
                              title="Ask Imbris with this query"
                            >
                              <CornerDownLeft className="w-3.5 h-3.5" />
                              <span>Re-run</span>
                            </button>
                          )}
                          {onFilterChatsFromSearch && (
                            <button
                              type="button"
                              onClick={() => onFilterChatsFromSearch(item.query)}
                              className="inline-flex items-center gap-1 py-1.5 px-3 rounded-lg border border-slate-200 dark:border-[#4A4742] text-[12px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#302F2C] cursor-pointer whitespace-nowrap"
                              title="Filter sidebar chats with this query"
                            >
                              <Search className="w-3.5 h-3.5" />
                              <span>Filter chats</span>
                            </button>
                          )}
                          {onDeleteSearchQuery && (
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteSearchQuery(item.id);
                                setStorageTick((t) => t + 1);
                              }}
                              aria-label={`Delete query ${item.query}`}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                              title="Delete search item"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* ==================== IMBRIS STORAGE ==================== */}
            {activeSection === "storage" && (
              <section className="space-y-6">
                <header className="border-b border-slate-200/80 dark:border-[#3A3835] pb-4">
                  <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
                    Imbris storage
                  </h2>
                  <p className="text-[13px] text-slate-500 dark:text-[#A8A49B] mt-1">
                    Review local browser storage used by your chats, cache, and attachments.
                  </p>
                </header>

                {/* Storage Footprint Summary */}
                <div className="p-5 rounded-2xl border border-slate-200 dark:border-[#3A3835] bg-slate-50/70 dark:bg-[#262624] space-y-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[13.5px] font-medium text-slate-700 dark:text-slate-200">
                      Local Imbris storage used
                    </span>
                    <span className="text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
                      {formatBytes(storageBreakdown.totalBytes)}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-200/70 dark:divide-slate-800 text-[12.5px]">
                    <div className="py-2.5 flex items-center justify-between">
                      <span className="text-slate-500 dark:text-[#A8A49B]">
                        Conversations & deleted cache
                      </span>
                      <span className="font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                        {formatBytes(storageBreakdown.sessionsBytes)}
                      </span>
                    </div>
                    <div className="py-2.5 flex items-center justify-between">
                      <span className="text-slate-500 dark:text-[#A8A49B]">Search history</span>
                      <span className="font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                        {formatBytes(storageBreakdown.searchBytes)}
                      </span>
                    </div>
                    <div className="py-2.5 flex items-center justify-between">
                      <span className="text-slate-500 dark:text-[#A8A49B]">
                        Preferences & profile
                      </span>
                      <span className="font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                        {formatBytes(storageBreakdown.preferencesBytes)}
                      </span>
                    </div>
                    <div className="py-2.5 flex items-center justify-between">
                      <span className="text-slate-500 dark:text-[#A8A49B]">Other app state</span>
                      <span className="font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                        {formatBytes(storageBreakdown.otherBytes)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Cleanup Actions */}
                <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                  <div className="py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                        Clear search history
                      </div>
                      <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B]">
                        Remove saved sidebar search queries from local storage.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleClearSearchHistory}
                      className="py-2 px-3.5 rounded-xl border border-slate-200 dark:border-[#4A4742] text-[12.5px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#302F2C] cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Clear search cache
                    </button>
                  </div>

                  {onEmptyRecycleBin && (
                    <div className="py-4 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                          Recycle bin cache ({deletedSessions.length})
                        </div>
                        <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B]">
                          Permanently remove all soft-deleted conversations.
                        </div>
                      </div>
                      {!confirmEmptyBin ? (
                        <button
                          type="button"
                          disabled={deletedSessions.length === 0}
                          onClick={() => setConfirmEmptyBin(true)}
                          className="py-2 px-3.5 rounded-xl border border-rose-200 dark:border-rose-900/40 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/25 disabled:opacity-40 disabled:cursor-not-allowed text-[12.5px] font-medium cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Empty recycle bin
                        </button>
                      ) : (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              onEmptyRecycleBin();
                              setConfirmEmptyBin(false);
                              setStorageTick((t) => t + 1);
                              setStorageActionMsg("Recycle bin emptied permanently.");
                              setTimeout(() => setStorageActionMsg(null), 2600);
                            }}
                            className="py-1.5 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[12px] font-medium cursor-pointer"
                          >
                            Confirm empty
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmEmptyBin(false)}
                            className="py-1.5 px-3 rounded-lg border border-slate-200 dark:border-[#4A4742] text-[12px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {storageActionMsg && (
                  <div className="text-[12.5px] font-medium text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                    <Check className="w-4 h-4" />
                    <span>{storageActionMsg}</span>
                  </div>
                )}

                {/* Chat Attachments */}
                <div className="pt-4 border-t border-slate-200/80 dark:border-[#3A3835] space-y-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-[14px] font-semibold text-slate-900 dark:text-white">
                      Chat attachments
                    </h3>
                    <span className="text-[12px] text-slate-500 dark:text-[#A8A49B] tabular-nums">
                      {attachmentsList.length} file{attachmentsList.length === 1 ? "" : "s"}
                    </span>
                  </div>

                  {attachmentsList.length === 0 ? (
                    <p className="text-[12.5px] text-slate-500 dark:text-[#A8A49B] py-4">
                      No uploaded images or documents found in your loaded conversations.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80 border border-slate-200/80 dark:border-[#3A3835] rounded-2xl overflow-hidden bg-white dark:bg-[#262624]">
                      {attachmentsList.map((att) => (
                        <div
                          key={att.id}
                          className="p-3.5 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-medium text-slate-900 dark:text-white truncate">
                              {att.name}
                            </div>
                            <div className="text-[11.5px] text-slate-500 dark:text-[#A8A49B] truncate tabular-nums">
                              {att.type.toUpperCase()} · {att.size} · {att.sessionTitle}
                            </div>
                          </div>
                          {onSelectSession && (
                            <button
                              type="button"
                              onClick={() => {
                                onSelectSession(att.sessionId);
                                onClose();
                              }}
                              className="py-1.5 px-3 rounded-lg border border-slate-200 dark:border-[#4A4742] text-[12px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#302F2C] cursor-pointer shrink-0"
                            >
                              Open chat
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* ==================== DATA CONTROLS ==================== */}
            {activeSection === "data-controls" && (
              <section className="space-y-6">
                <header className="border-b border-slate-200/80 dark:border-[#3A3835] pb-4">
                  <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
                    Data controls
                  </h2>
                  <p className="text-[13px] text-slate-500 dark:text-[#A8A49B] mt-1">
                    Manage conversation history recording, JSON exports, and local deletion.
                  </p>
                </header>

                <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                  {/* Save History Toggle */}
                  <div className="py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                        Record thread history
                      </div>
                      <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B]">
                        Save conversations in your sidebar history so you can resume them later.
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.privacySaveHistory}
                      onClick={() =>
                        onUpdateSettings({
                          privacySaveHistory: !settings.privacySaveHistory,
                        })
                      }
                      className={`w-10 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
                        settings.privacySaveHistory
                          ? "bg-[#C96A3D]"
                          : "bg-slate-200 dark:bg-slate-700"
                      }`}
                    >
                      <div
                        className={`w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                          settings.privacySaveHistory ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {/* Training Opt-Out Toggle */}
                  <div className="py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                        Opt out of model training &amp; improvement
                      </div>
                      <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B]">
                        Keep your conversations and uploaded files excluded from model training or shared feedback datasets.
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.privacyOptOutTraining !== false}
                      onClick={() =>
                        onUpdateSettings({
                          privacyOptOutTraining: settings.privacyOptOutTraining === false,
                        })
                      }
                      className={`w-10 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
                        settings.privacyOptOutTraining !== false
                          ? "bg-[#C96A3D]"
                          : "bg-slate-200 dark:bg-slate-700"
                      }`}
                    >
                      <div
                        className={`w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                          settings.privacyOptOutTraining !== false ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {/* Pause Automatic Memory Toggle */}
                  <div className="py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                        Pause automatic memory saving
                      </div>
                      <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B]">
                        Stop Imbris from capturing new personal preferences automatically while keeping existing memories intact.
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.autoMemoryEnabled === false}
                      onClick={() =>
                        onUpdateSettings({
                          autoMemoryEnabled: settings.autoMemoryEnabled === false,
                        })
                      }
                      className={`w-10 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
                        settings.autoMemoryEnabled === false
                          ? "bg-[#C96A3D]"
                          : "bg-slate-200 dark:bg-slate-700"
                      }`}
                    >
                      <div
                        className={`w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                          settings.autoMemoryEnabled === false ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {/* Export Conversations */}
                  <div className="py-4 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                        Export data
                      </div>
                      <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B]">
                        Download all active and archived conversations as a JSON file.
                      </div>
                      {exportMsg && (
                        <p className="text-[12px] text-emerald-600 dark:text-emerald-400 mt-1">
                          {exportMsg}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={handleExportConversations}
                      className="inline-flex items-center gap-1.5 py-2 px-4 rounded-xl border border-slate-200 dark:border-[#4A4742] text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#302F2C] cursor-pointer transition-colors whitespace-nowrap shrink-0"
                    >
                      <Download className="w-4 h-4" />
                      <span>Export JSON</span>
                    </button>
                  </div>

                  {/* Purge Local History */}
                  <div className="py-4 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-[13.5px] font-medium text-rose-600 dark:text-rose-400">
                        Purge local history
                      </div>
                      <div className="text-[12.5px] text-slate-500 dark:text-[#A8A49B]">
                        Permanently clear your active conversation list in this session.
                      </div>
                    </div>
                    {!confirmPurgeAll ? (
                      <button
                        type="button"
                        onClick={() => setConfirmPurgeAll(true)}
                        className="inline-flex items-center gap-1.5 py-2 px-4 rounded-xl border border-rose-200 dark:border-rose-900/40 bg-rose-50 dark:bg-rose-950/20 text-rose-600 dark:text-rose-400 hover:bg-rose-600 hover:text-white text-[13px] font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>Delete all chats</span>
                      </button>
                    ) : (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmPurgeAll(false);
                            onClearChats();
                          }}
                          className="py-2 px-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[12.5px] font-medium cursor-pointer"
                        >
                          Confirm delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmPurgeAll(false)}
                          className="py-2 px-3.5 rounded-xl border border-slate-200 dark:border-[#4A4742] text-[12.5px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </section>
            )}
              </div>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
