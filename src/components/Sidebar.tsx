/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  MessageSquare,
  Plus,
  Trash2,
  Edit3,
  Pin,
  Search,
  Check,
  X,
  Sparkles,
  HelpCircle,
  AlertCircle,
  GraduationCap,
  Globe,
  PenTool,
  BookmarkCheck,
  LogOut,
  Sliders,
  Settings,
  CheckCircle,
  PencilLine,
  LogIn,
  MoreVertical,
  Share2,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
  ChevronRight,
  Users,
  Link,
  Archive,
  SquarePen,
  User,
  LifeBuoy,
  Info,
  LayoutGrid,
  Gift,
  FolderKanban,
  Images,
  Image as ImageIcon,
  Code2,
} from "lucide-react";
import { motion, AnimatePresence, Reorder } from "motion/react";
import { ChatSession, ProjectSpace, UserProfile } from "../types";
import { isPremiumUser } from "../utils/premium";
import { Logo } from "./Logo";
import { copyToClipboard } from "../utils/storage";
import { SettingsSectionId } from "./SettingsModal";
import { PWAInstallButton } from "./PWAInstallButton";

interface SidebarProps {
  sessions: ChatSession[];
  activeSessionId: string;
  user: UserProfile;
  activeMode: ChatSession["mode"];
  onSelectSession: (id: string) => void;
  onNewSession: (mode?: ChatSession["mode"]) => void;
  onDeleteSession: (id: string) => void;
  onArchiveSession?: (id: string) => void;
  onRenameSession: (id: string, newTitle: string) => void;
  onPinSession: (id: string) => void;
  onReorderSessions?: (sessions: ChatSession[]) => void;
  onChangeMode: (mode: ChatSession["mode"]) => void;
  onOpenAuth: () => void;
  onOpenSettings?: (section?: SettingsSectionId) => void;
  onLogout?: () => void;
  isMobileOpen?: boolean;
  onCloseMobile?: () => void;
  onOpenPremium?: () => void;
  onOpenFeedback?: () => void;
  onOpenAbout?: () => void;
  onSelectRecentlyDeleted?: () => void;
  isRecentlyDeletedActive?: boolean;
  onSelectArchive?: () => void;
  isArchiveActive?: boolean;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
  onOpenShare?: (sessionId: string) => void;
  onReRunQuery?: (query: string) => void;
  onOpenSearchModal?: () => void;
  spaces?: ProjectSpace[];
  activeSpaceFilterId?: string | null;
  onSelectSpaceFilter?: (spaceId: string | null) => void;
  onCreateSpace?: () => void;
  onEditSpace?: (space: ProjectSpace) => void;
  onNewChatInSpace?: (spaceId: string) => void;
  onAssignSessionSpace?: (sessionId: string, spaceId: string | null) => void;
  onSelectLibrary?: () => void;
  isLibraryActive?: boolean;
  libraryCount?: number;
  onSelectDeveloperApi?: () => void;
  isDeveloperApiActive?: boolean;
}

export function Sidebar({
  sessions,
  activeSessionId,
  user,
  activeMode,
  onSelectSession,
  onNewSession,
  onDeleteSession,
  onArchiveSession,
  onRenameSession,
  onPinSession,
  onReorderSessions,
  onChangeMode,
  onOpenAuth,
  onOpenSettings,
  onLogout,
  isMobileOpen,
  onCloseMobile,
  onOpenPremium,
  onOpenFeedback,
  onOpenAbout,
  isCollapsed = false,
  onToggleCollapse,
  onOpenShare,
  onOpenSearchModal,
  spaces = [],
  activeSpaceFilterId = null,
  onSelectSpaceFilter,
  onCreateSpace,
  onEditSpace,
  onNewChatInSpace,
  onAssignSessionSpace,
  onSelectLibrary,
  isLibraryActive = false,
  libraryCount = 0,
  onSelectDeveloperApi,
  isDeveloperApiActive = false,
}: SidebarProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");

  const [activeMenu, setActiveMenu] = useState<{
    sessionId: string;
    session: ChatSession;
    isPinnedItem: boolean;
    top: number;
    right: number;
  } | null>(null);

  // Close 3-dot dropdown menu on outside click, scroll, resize, or Escape key
  useEffect(() => {
    if (!activeMenu) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const menuEl = document.getElementById("nexa-chat-item-menu");
      if (menuEl && menuEl.contains(e.target as Node)) {
        return;
      }
      setActiveMenu(null);
    };

    const handleScrollOrResize = () => {
      setActiveMenu(null);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setActiveMenu(null);
      }
    };

    window.addEventListener("mousedown", handlePointerDown, true);
    window.addEventListener("touchstart", handlePointerDown, true);
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("mousedown", handlePointerDown, true);
      window.removeEventListener("touchstart", handlePointerDown, true);
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeMenu]);
  const [isRecentChatsExpanded, setIsRecentChatsExpanded] = useState(true);
  const [isSpacesExpanded, setIsSpacesExpanded] = useState(true);
  const [isMoreModesExpanded, setIsMoreModesExpanded] = useState(false);
  const [showAssignSpaceMenu, setShowAssignSpaceMenu] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const spacesSectionRef = useRef<HTMLDivElement | null>(null);
  const recentChatsSectionRef = useRef<HTMLDivElement | null>(null);
  const [pendingScrollTarget, setPendingScrollTarget] = useState<"pinned" | "recent" | "spaces" | null>(null);
  const [railTooltip, setRailTooltip] = useState<{
    label: string;
    sublabel?: string;
    top: number;
    left: number;
  } | null>(null);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [isHelpSubmenuOpen, setIsHelpSubmenuOpen] = useState(false);
  const [profileMenuPos, setProfileMenuPos] = useState<{
    left: number;
    bottom: number;
    width: number;
    isCollapsedAnchor: boolean;
  } | null>(null);
  const [helpSubmenuPos, setHelpSubmenuPos] = useState<{
    left: number;
    bottom: number;
  } | null>(null);
  const profileTriggerRef = useRef<HTMLButtonElement | null>(null);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const helpSubmenuRef = useRef<HTMLDivElement | null>(null);
  const helpRowRef = useRef<HTMLButtonElement | null>(null);
  const helpCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isPremium = isPremiumUser(user);
  const planLabel = user.isGuest ? "Guest" : isPremium ? "Premium" : "Free";

  const showRailTooltip = (
    e: React.MouseEvent<HTMLElement> | React.FocusEvent<HTMLElement>,
    label: string,
    sublabel?: string
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setRailTooltip({
      label,
      sublabel,
      top: rect.top + rect.height / 2,
      left: rect.right + 10,
    });
  };

  const hideRailTooltip = () => setRailTooltip(null);

  const closeProfileMenu = () => {
    setIsProfileMenuOpen(false);
    setIsHelpSubmenuOpen(false);
    setHelpSubmenuPos(null);
  };

  const handleToggleProfileMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    setRailTooltip(null);
    if (isProfileMenuOpen) {
      closeProfileMenu();
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    if (isCollapsed) {
      const width = Math.min(256, window.innerWidth - 24);
      const left = Math.max(12, Math.min(rect.right + 10, window.innerWidth - width - 12));
      const bottom = Math.max(12, window.innerHeight - rect.bottom);
      setProfileMenuPos({ left, bottom, width, isCollapsedAnchor: true });
    } else {
      const width = Math.max(248, Math.min(288, rect.width));
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
      const bottom = Math.max(12, window.innerHeight - rect.top + 8);
      setProfileMenuPos({ left, bottom, width, isCollapsedAnchor: false });
    }
    setIsHelpSubmenuOpen(false);
    setHelpSubmenuPos(null);
    setIsProfileMenuOpen(true);
  };

  const openHelpSubmenu = (allowToggleOnMobile = false) => {
    if (helpCloseTimerRef.current) {
      clearTimeout(helpCloseTimerRef.current);
      helpCloseTimerRef.current = null;
    }
    if (window.innerWidth < 768) {
      setHelpSubmenuPos(null);
      setIsHelpSubmenuOpen((prev) => (allowToggleOnMobile ? !prev : true));
      return;
    }
    if (profileMenuRef.current && helpRowRef.current) {
      const menuRect = profileMenuRef.current.getBoundingClientRect();
      const rowRect = helpRowRef.current.getBoundingClientRect();
      const submenuWidth = 204;
      const left =
        menuRect.right + 6 + submenuWidth <= window.innerWidth - 8
          ? menuRect.right + 6
          : Math.max(8, menuRect.left - submenuWidth - 6);
      const bottom = Math.max(12, window.innerHeight - rowRect.bottom);
      setHelpSubmenuPos({ left, bottom });
      setIsHelpSubmenuOpen(true);
    }
  };

  const scheduleCloseHelpSubmenu = () => {
    if (window.innerWidth < 768) return;
    if (helpCloseTimerRef.current) clearTimeout(helpCloseTimerRef.current);
    helpCloseTimerRef.current = setTimeout(() => {
      setIsHelpSubmenuOpen(false);
    }, 150);
  };

  const getUserInitials = (name?: string) => {
    const trimmed = (name || "").trim();
    if (!trimmed) return "I";
    const parts = trimmed.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return parts[0][0].toUpperCase();
  };

  useEffect(() => {
    setRailTooltip(null);
    closeProfileMenu();
  }, [isCollapsed]);

  useEffect(() => {
    if (!isProfileMenuOpen) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        profileTriggerRef.current?.contains(target) ||
        profileMenuRef.current?.contains(target) ||
        helpSubmenuRef.current?.contains(target)
      ) {
        return;
      }
      closeProfileMenu();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (isHelpSubmenuOpen) {
          setIsHelpSubmenuOpen(false);
        } else {
          closeProfileMenu();
        }
      }
    };

    const handleResize = () => {
      closeProfileMenu();
    };

    window.addEventListener("mousedown", handlePointerDown, true);
    window.addEventListener("touchstart", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("mousedown", handlePointerDown, true);
      window.removeEventListener("touchstart", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleResize);
    };
  }, [isProfileMenuOpen, isHelpSubmenuOpen]);

  useEffect(() => {
    if (!activeMenu) {
      setShowAssignSpaceMenu(false);
    }
  }, [activeMenu]);

  useEffect(() => {
    if (!isCollapsed && pendingScrollTarget) {
      const timer = setTimeout(() => {
        if (pendingScrollTarget === "pinned") {
          scrollContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
        } else if (pendingScrollTarget === "spaces") {
          spacesSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        } else if (pendingScrollTarget === "recent") {
          recentChatsSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        }
        setPendingScrollTarget(null);
      }, 90);
      return () => clearTimeout(timer);
    }
  }, [isCollapsed, pendingScrollTarget]);

  const touchStartTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Lazy loading state for infinite scrolling
  const [visibleCount, setVisibleCount] = useState(25);

  const handleStartRename = (session: ChatSession) => {
    setEditingId(session.id);
    setEditTitle(session.title);
  };

  const handleSaveRename = (id: string) => {
    if (editTitle.trim()) {
      onRenameSession(id, editTitle);
    }
    setEditingId(null);
  };

  const handleShareSession = (session: ChatSession) => {
    try {
      if (onOpenShare) {
        onOpenShare(session.id);
      } else {
        const shareUrl = `${window.location.origin}/share/thread/${session.id}`;
        copyToClipboard(shareUrl);
        alert("Shareable chat link copied to clipboard successfully!");
      }
    } catch (e) {
      console.error(e);
    }
  };

  // Mobile Long-Press Handling
  const handleTouchStart = (e: React.TouchEvent, sessionId: string) => {
    if (touchStartTimerRef.current) clearTimeout(touchStartTimerRef.current);
    const targetEl = e.currentTarget as HTMLElement;
    touchStartTimerRef.current = setTimeout(() => {
      const session = sessions.find((s) => s.id === sessionId);
      if (session) {
        const rect = targetEl.getBoundingClientRect();
        const menuHeight = 170;
        let top = rect.bottom + 4;
        if (top + menuHeight > window.innerHeight) {
          top = Math.max(8, rect.top - menuHeight);
        }
        const right = Math.max(12, window.innerWidth - rect.right);
        setActiveMenu({
          sessionId: session.id,
          session,
          isPinnedItem: !!session.isPinned,
          top,
          right,
        });
        if (navigator.vibrate) {
          navigator.vibrate(50);
        }
      }
    }, 600);
  };

  const handleTouchEnd = () => {
    if (touchStartTimerRef.current) {
      clearTimeout(touchStartTimerRef.current);
      touchStartTimerRef.current = null;
    }
  };

  const handleTouchMove = () => {
    if (touchStartTimerRef.current) {
      clearTimeout(touchStartTimerRef.current);
      touchStartTimerRef.current = null;
    }
  };

  // Drag & drop sorting for pinned chats
  const handleReorderPinned = (newPinnedOrder: ChatSession[]) => {
    const updatedPinned = newPinnedOrder.map((chat, idx) => ({
      ...chat,
      pinOrder: idx + 1,
    }));
    const unpinnedIds = new Set(sessions.filter(s => !s.isPinned).map(s => s.id));
    const originalUnpinned = sessions.filter(s => unpinnedIds.has(s.id));
    onReorderSessions?.([...updatedPinned, ...originalUnpinned]);
  };

  // Filter & Group chats (respecting activeSpaceFilterId when selected)
  const spaceFilteredSessions = activeSpaceFilterId
    ? sessions.filter((s) => s.spaceId === activeSpaceFilterId)
    : sessions;

  const pinnedChats = spaceFilteredSessions
    .filter((s) => s.isPinned && !(s as any).isArchived)
    .sort((a, b) => (a.pinOrder ?? 0) - (b.pinOrder ?? 0));

  const unpinnedChats = spaceFilteredSessions
    .filter((s) => !s.isPinned && !(s as any).isArchived)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

  const activeFilterSpace = activeSpaceFilterId
    ? spaces.find((sp) => sp.id === activeSpaceFilterId) || null
    : null;

  // Date-based grouping helpers
  const getGroupTitle = (dateStr: string) => {
    const d = new Date(dateStr);
    const now = new Date();
    
    const dDate = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const nowDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    
    const diffTime = nowDate.getTime() - dDate.getTime();
    const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
    
    if (diffDays === 0) {
      return "Today";
    } else if (diffDays === 1) {
      return "Yesterday";
    } else if (diffDays <= 7) {
      return "Previous 7 Days";
    } else {
      return "Older Conversations";
    }
  };

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    if (target.scrollHeight - target.scrollTop - target.clientHeight < 120) {
      if (visibleCount < unpinnedChats.length) {
        setVisibleCount((prev) => Math.min(prev + 25, unpinnedChats.length));
      }
    }
  };

  const displayedUnpinnedChats = unpinnedChats.slice(0, visibleCount);

  // Group displayed chats
  const groupedUnpinned: { [key: string]: ChatSession[] } = {
    "Today": [],
    "Yesterday": [],
    "Previous 7 Days": [],
    "Older Conversations": [],
  };

  displayedUnpinnedChats.forEach((chat) => {
    const groupName = getGroupTitle(chat.updatedAt);
    if (groupedUnpinned[groupName]) {
      groupedUnpinned[groupName].push(chat);
    } else {
      groupedUnpinned["Older Conversations"].push(chat);
    }
  });

  const activeGroups = [
    { title: "Today", chats: groupedUnpinned["Today"] },
    { title: "Yesterday", chats: groupedUnpinned["Yesterday"] },
    { title: "Previous 7 Days", chats: groupedUnpinned["Previous 7 Days"] },
    { title: "Older Conversations", chats: groupedUnpinned["Older Conversations"] },
  ].filter((group) => group.chats.length > 0);

  // Render a single chat row
  const renderChatItem = (session: ChatSession, isPinnedItem: boolean) => {
    console.log("[VISIBLE CHAT DEBUG]", {
      component: "Sidebar -> renderChatItem",
      sessionId: session.id,
      title: session.title,
      isArchived: (session as any).isArchived,
      activeSessionId,
    });
    const isActive = session.id === activeSessionId;
    const isEditing = editingId === session.id;

    if (isCollapsed) {
      return (
        <div
          className={`group/session w-full flex items-center justify-center p-2.5 rounded-xl border text-xs font-semibold select-none transition-all duration-200 relative ${
            isActive
              ? "border-[#C96A3D]/25 bg-[#C96A3D]/10 text-[#C96A3D]"
              : "border-transparent text-slate-500 hover:bg-slate-50/50 dark:hover:bg-slate-900/30 hover:text-slate-700 dark:hover:text-slate-300"
          }`}
          onTouchStart={(e) => handleTouchStart(e, session.id)}
          onTouchEnd={handleTouchEnd}
          onTouchMove={handleTouchMove}
        >
          <button
            onClick={() => {
              onSelectSession(session.id);
              onCloseMobile?.();
            }}
            className="flex items-center justify-center cursor-pointer outline-none select-none"
            title={session.title}
          >
            <MessageSquare className={`w-4 h-4 shrink-0 ${isPinnedItem ? "text-[#C96A3D]" : "text-slate-400"}`} />
          </button>

          {/* Premium Tooltip */}
          <div className="absolute left-[54px] top-1/2 -translate-y-1/2 ml-1 px-3 py-2 bg-slate-900 dark:bg-slate-950 text-white text-[11px] font-medium rounded-xl shadow-2xl border border-slate-800 pointer-events-none opacity-0 scale-90 translate-x-2 origin-left group-hover/session:opacity-100 group-hover/session:scale-100 group-hover/session:translate-x-0 transition-all duration-200 z-50 whitespace-nowrap">
            <div className="flex flex-col gap-0.5 text-left">
              <span className="font-extrabold text-slate-100">{session.title}</span>
              <span className="text-[9px] text-slate-400 font-normal">
                {new Date(session.updatedAt).toLocaleDateString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
              </span>
            </div>
            {/* Tiny arrow */}
            <div className="absolute right-full top-1/2 -translate-y-1/2 border-y-4 border-y-transparent border-r-4 border-r-slate-900 dark:border-r-slate-950 mr-[-1px]" />
          </div>
        </div>
      );
    }

    return (
      <div
        className={`group/session w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-[13px] select-none transition-colors duration-150 relative ${
          isActive
            ? "bg-slate-100 dark:bg-slate-800/80 text-slate-900 dark:text-white font-medium"
            : "text-slate-700 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-white font-normal"
        }`}
        onTouchStart={(e) => handleTouchStart(e, session.id)}
        onTouchEnd={handleTouchEnd}
        onTouchMove={handleTouchMove}
      >
        {isEditing ? (
          <div className="flex items-center gap-1.5 flex-1 min-w-0 z-10" onClick={(e) => e.stopPropagation()}>
            <input
              type="text"
              value={editTitle}
              autoFocus
              onChange={(e) => setEditTitle(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSaveRename(session.id)}
              className="w-full text-xs p-1.5 rounded-lg bg-white dark:bg-slate-800 border focus:border-[#C96A3D] text-[#14213D] dark:text-white outline-none"
            />
            <button
              onClick={() => handleSaveRename(session.id)}
              className="p-1 rounded hover:bg-emerald-50 dark:hover:bg-emerald-950/30 text-emerald-500 shrink-0 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setEditingId(null)}
              className="p-1 rounded hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-500 shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <button
            onClick={() => {
              if (activeMenu?.sessionId === session.id) return;
              onSelectSession(session.id);
              onCloseMobile?.();
            }}
            className="flex-1 text-left truncate cursor-pointer outline-none select-none py-0.5 pr-2"
            title={session.title}
          >
            <span className="truncate block">{session.title}</span>
          </button>
        )}

        {!isEditing && (
          <div className={`flex items-center shrink-0 ${activeMenu?.sessionId === session.id ? "flex" : "hidden group-hover/session:flex"}`}>
            <button
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                if (activeMenu?.sessionId === session.id) {
                  setActiveMenu(null);
                } else {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const menuHeight = 170;
                  let top = rect.bottom + 4;
                  if (top + menuHeight > window.innerHeight) {
                    top = Math.max(8, rect.top - menuHeight);
                  }
                  const right = Math.max(12, window.innerWidth - rect.right);
                  setActiveMenu({
                    sessionId: session.id,
                    session,
                    isPinnedItem,
                    top,
                    right,
                  });
                }
              }}
              className={`p-1 rounded-md transition-colors cursor-pointer ${
                activeMenu?.sessionId === session.id
                  ? "text-slate-900 dark:text-white bg-slate-200/70 dark:bg-slate-700/70"
                  : "text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-700/60"
              }`}
              title="More Actions"
            >
              <MoreVertical className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      className={`flex flex-col w-full h-full ${isCollapsed ? "bg-white dark:bg-[#0e1628]" : "bg-slate-50/80 dark:bg-[#121a2d]"} select-none overflow-hidden transition-all duration-300`}
      id="nexa-control-sidebar"
    >
      {/* Sidebar Header: Brand + Search & Collapse (Fixed at top) */}
      <div
        className={`shrink-0 flex flex-col ${
          isCollapsed
            ? "px-2 pt-3 pb-2 items-center"
            : "px-3.5 pt-3.5 pb-2 gap-2.5"
        }`}
      >
        <div className={`flex w-full items-center ${isCollapsed ? "justify-center" : "justify-between"}`}>
          {!isCollapsed ? (
            <>
              {/* Logo */}
              <div className="flex items-center gap-2 pl-1">
                <Logo size={28} showText={true} textClass="text-base font-black text-[#14213D] dark:text-white" animate={false} />
              </div>
              
              {/* Clean 2-Icon Header Toolbar (Search + Collapse) */}
              <div className="flex items-center gap-1">
                {/* 1. Search Icon (opens centered search modal) */}
                <button
                  type="button"
                  onClick={() => {
                    onOpenSearchModal?.();
                    onCloseMobile?.();
                  }}
                  className="p-2 rounded-xl transition-colors cursor-pointer text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/70"
                  title="Search chats (Ctrl+K)"
                  aria-label="Search chats"
                >
                  <Search className="w-[18px] h-[18px]" />
                </button>

                {/* 2. Toggle Collapse */}
                {onToggleCollapse && (
                  <button
                    type="button"
                    onClick={onToggleCollapse}
                    className="p-2 rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                    title="Collapse Sidebar"
                    aria-label="Collapse Sidebar"
                  >
                    <PanelLeftClose className="w-[18px] h-[18px]" />
                  </button>
                )}
                
                {isMobileOpen && (
                  <button
                    type="button"
                    onClick={onCloseMobile}
                    className="p-2 rounded-xl text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                    title="Close Menu"
                    aria-label="Close Menu"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                setRailTooltip(null);
                onToggleCollapse?.();
              }}
              onMouseEnter={(e) => showRailTooltip(e, "Open sidebar")}
              onMouseLeave={hideRailTooltip}
              onFocus={(e) => showRailTooltip(e, "Open sidebar")}
              onBlur={hideRailTooltip}
              aria-label="Open sidebar"
              className="group/expand relative w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer transition-colors duration-150 hover:bg-slate-100 dark:hover:bg-slate-800/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
            >
              <span className="flex items-center justify-center transition-all duration-150 opacity-100 scale-100 group-hover/expand:opacity-0 group-hover/expand:scale-75 group-focus-visible/expand:opacity-0 group-focus-visible/expand:scale-75">
                <Logo size={26} showText={false} animate={false} />
              </span>
              <PanelLeftOpen className="w-[18px] h-[18px] absolute text-slate-700 dark:text-slate-200 transition-all duration-150 opacity-0 scale-75 group-hover/expand:opacity-100 group-hover/expand:scale-100 group-focus-visible/expand:opacity-100 group-focus-visible/expand:scale-100" />
            </button>
          )}
        </div>
      </div>

      {/* Primary Scrollable Workspace Section (One continuous scroll container) */}
      <div
        ref={scrollContainerRef}
        className={`flex-1 min-h-0 overflow-y-auto w-full ${isCollapsed ? "px-2 py-2" : "px-2.5 py-2 space-y-4"} flex flex-col`}
        onScroll={handleScroll}
        style={{ scrollBehavior: "smooth", WebkitOverflowScrolling: "touch" }}
      >
        {!isCollapsed ? (
          <>
            {/* Top Quick-Action Rows (ChatGPT minimal structure adapted to Imbris modes) */}
            <div className="space-y-0.5 w-full">
              <button
                type="button"
                onClick={() => {
                  onNewSession("general");
                  onCloseMobile?.();
                }}
                className="w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer text-left"
              >
                <SquarePen className="w-4 h-4 text-slate-500 dark:text-slate-300 shrink-0" />
                <span className="truncate">New chat</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onChangeMode("research");
                  onCloseMobile?.();
                }}
                className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-[13px] font-medium transition-colors cursor-pointer text-left ${
                  activeMode === "research"
                    ? "bg-slate-100 dark:bg-slate-800/80 text-[#C96A3D]"
                    : "text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                <Globe className={`w-4 h-4 shrink-0 ${activeMode === "research" ? "text-[#C96A3D]" : "text-slate-500 dark:text-slate-300"}`} />
                <span className="truncate">Deep Research</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onChangeMode("study");
                  onCloseMobile?.();
                }}
                className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-[13px] font-medium transition-colors cursor-pointer text-left ${
                  activeMode === "study"
                    ? "bg-slate-100 dark:bg-slate-800/80 text-[#C96A3D]"
                    : "text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                <GraduationCap className={`w-4 h-4 shrink-0 ${activeMode === "study" ? "text-[#C96A3D]" : "text-slate-500 dark:text-slate-300"}`} />
                <span className="truncate">Study Mode</span>
              </button>

              {onSelectLibrary && (
                <button
                  type="button"
                  id="imbris-sidebar-library-btn"
                  onClick={() => {
                    onSelectLibrary();
                    onCloseMobile?.();
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-[13px] font-medium transition-colors cursor-pointer text-left ${
                    isLibraryActive
                      ? "bg-[#C96A3D]/12 text-[#C96A3D]"
                      : "text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Images className={`w-4 h-4 shrink-0 ${isLibraryActive ? "text-[#C96A3D]" : "text-slate-500 dark:text-slate-300"}`} />
                    <span className="truncate">Library</span>
                  </span>
                  {libraryCount > 0 && (
                    <span className="font-mono tabular-nums text-[11px] opacity-75 shrink-0">
                      {libraryCount}
                    </span>
                  )}
                </button>
              )}

              {onSelectDeveloperApi && (
                <button
                  type="button"
                  id="imbris-sidebar-dev-api-btn"
                  onClick={() => {
                    onSelectDeveloperApi();
                    onCloseMobile?.();
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-[13px] font-medium transition-colors cursor-pointer text-left ${
                    isDeveloperApiActive
                      ? "bg-[#C96A3D]/12 text-[#C96A3D]"
                      : "text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Code2 className={`w-4 h-4 shrink-0 ${isDeveloperApiActive ? "text-[#C96A3D]" : "text-slate-500 dark:text-slate-300"}`} />
                    <span className="truncate">Developer API</span>
                  </span>
                  <span className="font-mono text-[10.5px] opacity-70 shrink-0">/v1</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsMoreModesExpanded((prev) => !prev)}
                aria-expanded={isMoreModesExpanded}
                className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer text-left"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <LayoutGrid className="w-4 h-4 text-slate-500 dark:text-slate-300 shrink-0" />
                  <span className="truncate">More</span>
                </span>
                {isMoreModesExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                )}
              </button>

              <AnimatePresence initial={false}>
                {isMoreModesExpanded && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.16, ease: "easeInOut" }}
                    className="overflow-hidden pl-4 space-y-0.5"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onChangeMode("factcheck");
                        onCloseMobile?.();
                      }}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl text-[12.5px] font-medium transition-colors cursor-pointer text-left ${
                        activeMode === "factcheck"
                          ? "bg-slate-100 dark:bg-slate-800/80 text-[#C96A3D]"
                          : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white"
                      }`}
                    >
                      <CheckCircle className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">Fact Checker</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onChangeMode("writing");
                        onCloseMobile?.();
                      }}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl text-[12.5px] font-medium transition-colors cursor-pointer text-left ${
                        activeMode === "writing"
                          ? "bg-slate-100 dark:bg-slate-800/80 text-[#C96A3D]"
                          : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white"
                      }`}
                    >
                      <PenTool className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">Writing Assistant</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onChangeMode("quiz");
                        onCloseMobile?.();
                      }}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl text-[12.5px] font-medium transition-colors cursor-pointer text-left ${
                        activeMode === "quiz"
                          ? "bg-slate-100 dark:bg-slate-800/80 text-[#C96A3D]"
                          : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white"
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">MCQ Quiz</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onChangeMode("image");
                        onCloseMobile?.();
                      }}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl text-[12.5px] font-medium transition-colors cursor-pointer text-left ${
                        activeMode === "image"
                          ? "bg-slate-100 dark:bg-slate-800/80 text-[#C96A3D]"
                          : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white"
                      }`}
                    >
                      <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">Code to Image</span>
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Project Spaces Section */}
            <div ref={spacesSectionRef} className="space-y-1 w-full pt-1" id="imbris-sidebar-spaces">
              <div className="flex items-center justify-between px-2.5 py-1">
                <button
                  type="button"
                  onClick={() => setIsSpacesExpanded((prev) => !prev)}
                  className="flex items-center gap-1.5 text-[12px] font-medium text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300 transition-colors cursor-pointer select-none outline-none"
                >
                  <span>Spaces</span>
                  {spaces.length > 0 && (
                    <span className="font-mono tabular-nums text-[10px] opacity-75">
                      {spaces.length}
                    </span>
                  )}
                  {isSpacesExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-70" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-70" />
                  )}
                </button>

                <div className="flex items-center gap-1">
                  {activeSpaceFilterId && (
                    <button
                      type="button"
                      onClick={() => onSelectSpaceFilter?.(null)}
                      className="px-1.5 py-0.5 rounded-md text-[10px] font-medium text-[#C96A3D] hover:bg-[#C96A3D]/10 transition-colors cursor-pointer whitespace-nowrap"
                      title="Show all chats"
                    >
                      All chats
                    </button>
                  )}
                  {onCreateSpace && (
                    <button
                      type="button"
                      onClick={() => {
                        onCreateSpace();
                        onCloseMobile?.();
                      }}
                      className="p-1 rounded-lg text-slate-400 hover:text-[#C96A3D] hover:bg-slate-200/60 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                      title="New Project Space"
                      aria-label="New Project Space"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <AnimatePresence initial={false}>
                {isSpacesExpanded && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.16, ease: "easeInOut" }}
                    className="overflow-hidden space-y-0.5 w-full"
                  >
                    {spaces.length === 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          onCreateSpace?.();
                          onCloseMobile?.();
                        }}
                        className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-[12px] text-slate-500 dark:text-slate-400 hover:border-[#C96A3D] hover:text-[#C96A3D] transition-colors cursor-pointer text-left"
                      >
                        <FolderKanban className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Create a Project Space</span>
                      </button>
                    ) : (
                      spaces.map((space) => {
                        const isSpaceSelected = activeSpaceFilterId === space.id;
                        const activeDocCount = (space.knowledgeDocs || []).filter((d) => d.enabled).length;
                        const spaceChatCount = sessions.filter(
                          (s) => s.spaceId === space.id && !(s as any).isArchived
                        ).length;

                        return (
                          <div
                            key={space.id}
                            className={`group/space w-full flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-xl text-[12.5px] transition-colors select-none ${
                              isSpaceSelected
                                ? "bg-[#C96A3D]/12 text-[#C96A3D] font-medium"
                                : "text-slate-700 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-white"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                onSelectSpaceFilter?.(isSpaceSelected ? null : space.id);
                              }}
                              className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer outline-none"
                              title={space.description || space.name}
                            >
                              <FolderKanban
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  isSpaceSelected ? "text-[#C96A3D]" : "text-slate-400 dark:text-slate-400"
                                }`}
                              />
                              <span className="truncate">{space.name}</span>
                              <span className="text-[10px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                                {activeDocCount}d · {spaceChatCount}c
                              </span>
                            </button>

                            <div className="flex items-center gap-0.5 opacity-0 group-hover/space:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                              {onNewChatInSpace && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onNewChatInSpace(space.id);
                                    onCloseMobile?.();
                                  }}
                                  className="p-1 rounded-md text-slate-400 hover:text-[#C96A3D] hover:bg-slate-200/70 dark:hover:bg-slate-700/60 transition-colors cursor-pointer"
                                  title={`New chat in ${space.name}`}
                                  aria-label={`New chat in ${space.name}`}
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              )}
                              {onEditSpace && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onEditSpace(space);
                                    onCloseMobile?.();
                                  }}
                                  className="p-1 rounded-md text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-700/60 transition-colors cursor-pointer"
                                  title={`Manage ${space.name}`}
                                  aria-label={`Manage ${space.name}`}
                                >
                                  <Sliders className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* 1. Pinned Chats Section */}
            {pinnedChats.length > 0 && (
              <div className="space-y-1 w-full pt-1">
                <div className="flex justify-between items-center px-2.5 py-1">
                  <h5 className="text-[12px] font-medium text-slate-400 dark:text-slate-500">
                    Pinned
                  </h5>
                </div>

                <Reorder.Group
                  axis="y"
                  values={pinnedChats}
                  onReorder={handleReorderPinned}
                  className="space-y-0.5 w-full"
                >
                  {pinnedChats.map((session) => (
                    <Reorder.Item
                      key={session.id}
                      value={session}
                      dragListener={true}
                      className="outline-none w-full"
                      style={{ position: "relative" }}
                    >
                      {renderChatItem(session, true)}
                    </Reorder.Item>
                  ))}
                </Reorder.Group>
              </div>
            )}

            {/* 2. Collapsible Recents Section */}
            <div ref={recentChatsSectionRef} className="space-y-1.5 w-full pt-1">
              <button
                type="button"
                onClick={() => setIsRecentChatsExpanded(!isRecentChatsExpanded)}
                className="w-full flex items-center justify-between px-2.5 py-1 text-[12px] font-medium text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300 transition-colors cursor-pointer select-none outline-none"
              >
                <span>Recents</span>
                {isRecentChatsExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-70" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-70" />
                )}
              </button>

              <AnimatePresence initial={false}>
                {isRecentChatsExpanded && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2, ease: "easeInOut" }}
                    className="overflow-hidden space-y-3 w-full"
                  >
                    {/* Grouped Conversations */}
                    {activeGroups.length > 0 ? (
                      activeGroups.map((group) => {
                        return (
                          <div key={group.title} className="space-y-0.5 w-full">
                            <div className="px-2.5 py-0.5">
                              <h5 className="text-[11px] font-medium text-slate-400/90 dark:text-slate-500">
                                {group.title}
                              </h5>
                            </div>

                            <div className="space-y-0.5 w-full">
                              {group.chats.map((session) => (
                                <div key={session.id} className="w-full">
                                  {renderChatItem(session, false)}
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      unpinnedChats.length === 0 && (
                        <div className="px-2.5 py-1.5 space-y-1.5 text-left">
                          <p className="text-xs text-slate-400 italic">
                            {activeFilterSpace
                              ? `No chats in "${activeFilterSpace.name}" yet.`
                              : "No conversations found."}
                          </p>
                          {activeFilterSpace && onNewChatInSpace && (
                            <button
                              type="button"
                              onClick={() => {
                                onNewChatInSpace(activeFilterSpace.id);
                                onCloseMobile?.();
                              }}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#C96A3D]/12 text-[#C96A3D] hover:bg-[#C96A3D]/20 text-[11px] font-medium transition-colors cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              <span>Start chat in Space</span>
                            </button>
                          )}
                        </div>
                      )
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </>
        ) : (
          /* Collapsed Minimal Rail: clean action icons only (no chat list, search history, deleted, or archive) */
          <div className="flex flex-col items-center gap-1.5 w-full pt-1">
            {/* 1. New Chat */}
            <button
              type="button"
              onClick={() => {
                onNewSession(activeMode);
                onCloseMobile?.();
              }}
              onMouseEnter={(e) => showRailTooltip(e, "New chat")}
              onMouseLeave={hideRailTooltip}
              onFocus={(e) => showRailTooltip(e, "New chat")}
              onBlur={hideRailTooltip}
              aria-label="New chat"
              className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-[#14213D] dark:hover:text-white transition-colors duration-150 cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
            >
              <SquarePen className="w-[18px] h-[18px] stroke-[1.9]" />
            </button>

            {/* 2. Search Chats */}
            <button
              type="button"
              onClick={() => {
                setRailTooltip(null);
                onOpenSearchModal?.();
              }}
              onMouseEnter={(e) => showRailTooltip(e, "Search chats", "Ctrl+K")}
              onMouseLeave={hideRailTooltip}
              onFocus={(e) => showRailTooltip(e, "Search chats", "Ctrl+K")}
              onBlur={hideRailTooltip}
              aria-label="Search chats"
              className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-[#14213D] dark:hover:text-white transition-colors duration-150 cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
            >
              <Search className="w-[18px] h-[18px] stroke-[1.9]" />
            </button>

            {/* 3. Pinned Chats */}
            <button
              type="button"
              onClick={() => {
                setRailTooltip(null);
                setPendingScrollTarget("pinned");
                onToggleCollapse?.();
              }}
              onMouseEnter={(e) =>
                showRailTooltip(
                  e,
                  "Pinned chats",
                  pinnedChats.length > 0 ? `${pinnedChats.length} pinned` : undefined
                )
              }
              onMouseLeave={hideRailTooltip}
              onFocus={(e) =>
                showRailTooltip(
                  e,
                  "Pinned chats",
                  pinnedChats.length > 0 ? `${pinnedChats.length} pinned` : undefined
                )
              }
              onBlur={hideRailTooltip}
              aria-label="Pinned chats"
              className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-[#14213D] dark:hover:text-white transition-colors duration-150 cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
            >
              <Pin className="w-[18px] h-[18px] stroke-[1.9]" />
            </button>

            {/* 4. Chats / Recent */}
            <button
              type="button"
              onClick={() => {
                setRailTooltip(null);
                setIsRecentChatsExpanded(true);
                setPendingScrollTarget("recent");
                onToggleCollapse?.();
              }}
              onMouseEnter={(e) =>
                showRailTooltip(
                  e,
                  "Chats",
                  unpinnedChats.length > 0 ? `${unpinnedChats.length} conversations` : undefined
                )
              }
              onMouseLeave={hideRailTooltip}
              onFocus={(e) =>
                showRailTooltip(
                  e,
                  "Chats",
                  unpinnedChats.length > 0 ? `${unpinnedChats.length} conversations` : undefined
                )
              }
              onBlur={hideRailTooltip}
              aria-label="Chats"
              className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-[#14213D] dark:hover:text-white transition-colors duration-150 cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
            >
              <MessageSquare className="w-[18px] h-[18px] stroke-[1.9]" />
            </button>

            {/* 5. Study Mode */}
            <button
              type="button"
              onClick={() => {
                setRailTooltip(null);
                onChangeMode(activeMode === "study" ? "general" : "study");
              }}
              onMouseEnter={(e) =>
                showRailTooltip(e, activeMode === "study" ? "Exit Study mode" : "Study mode")
              }
              onMouseLeave={hideRailTooltip}
              onFocus={(e) =>
                showRailTooltip(e, activeMode === "study" ? "Exit Study mode" : "Study mode")
              }
              onBlur={hideRailTooltip}
              aria-label={activeMode === "study" ? "Exit Study mode" : "Study mode"}
              className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors duration-150 cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
                activeMode === "study"
                  ? "bg-[#C96A3D]/12 text-[#C96A3D]"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-[#14213D] dark:hover:text-white"
              }`}
            >
              <GraduationCap className="w-[18px] h-[18px] stroke-[1.9]" />
            </button>

            {/* 6. Project Spaces */}
            <button
              type="button"
              onClick={() => {
                setRailTooltip(null);
                setIsSpacesExpanded(true);
                setPendingScrollTarget("spaces");
                onToggleCollapse?.();
              }}
              onMouseEnter={(e) =>
                showRailTooltip(
                  e,
                  "Project Spaces",
                  spaces.length > 0 ? `${spaces.length} workspace${spaces.length === 1 ? "" : "s"}` : "Create workspace"
                )
              }
              onMouseLeave={hideRailTooltip}
              onFocus={(e) =>
                showRailTooltip(
                  e,
                  "Project Spaces",
                  spaces.length > 0 ? `${spaces.length} workspace${spaces.length === 1 ? "" : "s"}` : "Create workspace"
                )
              }
              onBlur={hideRailTooltip}
              aria-label="Project Spaces"
              className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors duration-150 cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
                activeSpaceFilterId
                  ? "bg-[#C96A3D]/12 text-[#C96A3D]"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-[#14213D] dark:hover:text-white"
              }`}
            >
              <FolderKanban className="w-[18px] h-[18px] stroke-[1.9]" />
            </button>

            {/* 7. Media Library */}
            {onSelectLibrary && (
              <button
                type="button"
                onClick={() => {
                  setRailTooltip(null);
                  onSelectLibrary();
                }}
                onMouseEnter={(e) =>
                  showRailTooltip(
                    e,
                    "Library",
                    libraryCount > 0 ? `${libraryCount} saved` : "Images & videos"
                  )
                }
                onMouseLeave={hideRailTooltip}
                onFocus={(e) =>
                  showRailTooltip(
                    e,
                    "Library",
                    libraryCount > 0 ? `${libraryCount} saved` : "Images & videos"
                  )
                }
                onBlur={hideRailTooltip}
                aria-label="Library"
                className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors duration-150 cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
                  isLibraryActive
                    ? "bg-[#C96A3D]/12 text-[#C96A3D]"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-[#14213D] dark:hover:text-white"
                }`}
              >
                <Images className="w-[18px] h-[18px] stroke-[1.9]" />
              </button>
            )}

            {/* 8. Developer API */}
            {onSelectDeveloperApi && (
              <button
                type="button"
                onClick={() => {
                  setRailTooltip(null);
                  onSelectDeveloperApi();
                }}
                onMouseEnter={(e) =>
                  showRailTooltip(e, "Developer API", "API keys, /v1 docs & playground")
                }
                onMouseLeave={hideRailTooltip}
                onFocus={(e) =>
                  showRailTooltip(e, "Developer API", "API keys, /v1 docs & playground")
                }
                onBlur={hideRailTooltip}
                aria-label="Developer API"
                className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors duration-150 cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
                  isDeveloperApiActive
                    ? "bg-[#C96A3D]/12 text-[#C96A3D]"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-[#14213D] dark:hover:text-white"
                }`}
              >
                <Code2 className="w-[18px] h-[18px] stroke-[1.9]" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Guest Mode Sign-In / Account footer */}
      {user.isGuest ? (
        <div
          className={`shrink-0 flex text-xs ${
            isCollapsed
              ? "px-2 py-3 flex-col gap-2 items-center justify-center"
              : "p-3 bg-transparent flex-col gap-2"
          }`}
        >
          {isCollapsed ? (
            <>
              <PWAInstallButton
                variant="sidebar-icon"
                onTooltipEnter={showRailTooltip}
                onTooltipLeave={hideRailTooltip}
              />
              <button
                ref={profileTriggerRef}
                type="button"
                onClick={handleToggleProfileMenu}
                onMouseEnter={(e) => {
                  if (!isProfileMenuOpen) showRailTooltip(e, "Guest User", "Account menu");
                }}
                onMouseLeave={hideRailTooltip}
                onFocus={(e) => {
                  if (!isProfileMenuOpen) showRailTooltip(e, "Guest User", "Account menu");
                }}
                onBlur={hideRailTooltip}
                aria-label="Open profile menu"
                aria-expanded={isProfileMenuOpen}
                aria-haspopup="menu"
                className="w-9 h-9 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center font-bold text-xs shrink-0 select-none shadow-sm cursor-pointer hover:ring-2 hover:ring-[#C96A3D]/50 hover:text-[#C96A3D] transition-all active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
              >
                G
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 w-full">
                <button
                  ref={profileTriggerRef}
                  type="button"
                  onClick={handleToggleProfileMenu}
                  aria-expanded={isProfileMenuOpen}
                  aria-haspopup="menu"
                  className="flex items-center gap-2.5 min-w-0 flex-1 p-1.5 rounded-xl hover:bg-slate-100/90 dark:hover:bg-slate-800/60 transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
                >
                  <div className="w-9 h-9 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-300 flex items-center justify-center font-bold text-xs shrink-0 select-none shadow-sm">
                    G
                  </div>
                  <div className="text-left min-w-0 flex-1 leading-tight">
                    <h5 className="font-semibold text-slate-800 dark:text-slate-100 truncate text-[12.5px]">
                      Guest User
                    </h5>
                    <p className="text-[11px] text-slate-400 dark:text-slate-400 truncate mt-0.5">
                      Free
                    </p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onOpenAuth();
                    onCloseMobile?.();
                  }}
                  className="flex items-center gap-1.5 py-2 px-3 bg-[#14213D] dark:bg-white hover:bg-[#C96A3D] dark:hover:bg-[#C96A3D] text-white dark:text-[#14213D] dark:hover:text-white text-[11px] font-bold rounded-xl shadow-3xs cursor-pointer transition-all active:scale-95 shrink-0"
                >
                  <LogIn className="w-3.5 h-3.5 shrink-0" />
                  <span>Sign In</span>
                </button>
              </div>
              {!isPremium && onOpenPremium && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenPremium();
                    onCloseMobile?.();
                  }}
                  className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/50 hover:bg-slate-100 dark:hover:bg-slate-800/80 text-slate-800 dark:text-slate-100 text-[12.5px] font-medium transition-colors cursor-pointer active:scale-[0.99]"
                >
                  <Gift className="w-4 h-4 text-[#C96A3D] shrink-0" />
                  <span>Upgrade to Premium</span>
                </button>
              )}
              <PWAInstallButton variant="sidebar" onInstalled={onCloseMobile} />
            </>
          )}
        </div>
      ) : (
        /* Logged-In User Profile bottom footer */
        <div
          className={`shrink-0 flex text-xs ${
            isCollapsed
              ? "px-2 py-3 flex-col gap-2 items-center justify-center"
              : "p-3 bg-transparent flex-col gap-2"
          }`}
          id="nexa-sidebar-footer"
        >
          {isCollapsed ? (
            <>
              <PWAInstallButton
                variant="sidebar-icon"
                onTooltipEnter={showRailTooltip}
                onTooltipLeave={hideRailTooltip}
              />
              <button
                ref={profileTriggerRef}
                type="button"
                id="nexa-sidebar-footer-avatar-btn"
                onClick={handleToggleProfileMenu}
                onMouseEnter={(e) => {
                  if (!isProfileMenuOpen) {
                    showRailTooltip(e, user.fullName || "Account", planLabel);
                  }
                }}
                onMouseLeave={hideRailTooltip}
                onFocus={(e) => {
                  if (!isProfileMenuOpen) {
                    showRailTooltip(e, user.fullName || "Account", planLabel);
                  }
                }}
                onBlur={hideRailTooltip}
                aria-label="Open profile menu"
                aria-expanded={isProfileMenuOpen}
                aria-haspopup="menu"
                className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 select-none cursor-pointer transition-all hover:ring-2 hover:ring-[#C96A3D]/60 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
              >
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.fullName}
                    className="w-9 h-9 rounded-full object-cover border border-slate-200 dark:border-slate-700 shadow-sm"
                  />
                ) : (
                  <span className="w-9 h-9 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 text-white flex items-center justify-center font-bold text-xs shadow-sm">
                    {getUserInitials(user.fullName)}
                  </span>
                )}
              </button>
            </>
          ) : (
            <>
              <button
                ref={profileTriggerRef}
                type="button"
                id="nexa-sidebar-footer-avatar-btn"
                onClick={handleToggleProfileMenu}
                aria-expanded={isProfileMenuOpen}
                aria-haspopup="menu"
                className="w-full flex items-center justify-between gap-2.5 p-2 rounded-xl hover:bg-slate-100/90 dark:hover:bg-slate-800/60 transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  {user.avatarUrl ? (
                    <img
                      src={user.avatarUrl}
                      alt={user.fullName}
                      className="w-9 h-9 rounded-full object-cover shrink-0 select-none border border-slate-200 dark:border-slate-700 shadow-3xs"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 text-white flex items-center justify-center font-bold text-xs shrink-0 select-none shadow-sm">
                      {getUserInitials(user.fullName)}
                    </div>
                  )}
                  <div className="text-left min-w-0 flex-1 leading-tight">
                    <h5 className="font-semibold text-slate-800 dark:text-slate-100 truncate text-[12.5px]">
                      {user.fullName}
                    </h5>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {planLabel}
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>

              {!isPremium && onOpenPremium && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenPremium();
                    onCloseMobile?.();
                  }}
                  className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/50 hover:bg-slate-100 dark:hover:bg-slate-800/80 text-slate-800 dark:text-slate-100 text-[12.5px] font-medium transition-colors cursor-pointer active:scale-[0.99]"
                >
                  <Gift className="w-4 h-4 text-[#C96A3D] shrink-0" />
                  <span>Upgrade to Premium</span>
                </button>
              )}
              <PWAInstallButton variant="sidebar" onInstalled={onCloseMobile} />
            </>
          )}
        </div>
      )}

      {activeMenu &&
        createPortal(
          <AnimatePresence>
            <motion.div
              id="nexa-chat-item-menu"
              initial={{ opacity: 0, scale: 0.95, y: -4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: -4 }}
              transition={{ duration: 0.15, ease: "easeOut" }}
              style={{
                position: "fixed",
                top: `${activeMenu.top}px`,
                right: `${activeMenu.right}px`,
                zIndex: 99999,
              }}
              className="bg-white dark:bg-[#11192e] border border-slate-200/90 dark:border-slate-800 rounded-2xl shadow-2xl p-1.5 min-w-[160px] text-left space-y-0.5 pointer-events-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  console.log("[PIN CLICK DEBUG] Pin button clicked", {
                    sessionId: activeMenu.session.id,
                    title: activeMenu.session.title,
                    isPinned: activeMenu.session.isPinned,
                  });
                  console.log("[PIN CLICK DEBUG] Calling pin handler", activeMenu.session.id);
                  onPinSession(activeMenu.session.id);
                  setActiveMenu(null);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-[#C96A3D] dark:hover:text-[#C96A3D] transition-colors cursor-pointer"
              >
                <Pin className={`w-3.5 h-3.5 ${activeMenu.isPinnedItem ? "rotate-45 fill-[#C96A3D] text-[#C96A3D]" : ""}`} />
                <span>{activeMenu.isPinnedItem ? "Unpin Chat" : "Pin Chat"}</span>
              </button>

              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleStartRename(activeMenu.session);
                  setActiveMenu(null);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-[#C96A3D] dark:hover:text-[#C96A3D] transition-colors cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Rename Chat</span>
              </button>

              {isPremiumUser(user) && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleShareSession(activeMenu.session);
                    setActiveMenu(null);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-[#C96A3D] dark:hover:text-[#C96A3D] transition-colors cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Share Chat</span>
                </button>
              )}

              {onAssignSessionSpace && (
                <div className="space-y-0.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowAssignSpaceMenu((prev) => !prev);
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-[#C96A3D] dark:hover:text-[#C96A3D] transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <FolderKanban className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">Assign to Space</span>
                    </span>
                    <ChevronRight
                      className={`w-3 h-3 shrink-0 transition-transform ${
                        showAssignSpaceMenu ? "rotate-90" : ""
                      }`}
                    />
                  </button>

                  {showAssignSpaceMenu && (
                    <div className="pl-3 pr-1 py-1 space-y-0.5 border-t border-slate-100 dark:border-slate-800/70">
                      {activeMenu.session.spaceId && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onAssignSessionSpace(activeMenu.session.id, null);
                            setActiveMenu(null);
                          }}
                          className="w-full flex items-center justify-between px-2 py-1 rounded-lg text-[11px] font-medium text-slate-500 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/20 cursor-pointer text-left"
                        >
                          <span>Remove from Space</span>
                        </button>
                      )}
                      {spaces.map((sp) => {
                        const isAssigned = activeMenu.session.spaceId === sp.id;
                        return (
                          <button
                            key={sp.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onAssignSessionSpace(activeMenu.session.id, isAssigned ? null : sp.id);
                              setActiveMenu(null);
                            }}
                            className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer text-left ${
                              isAssigned
                                ? "text-[#C96A3D] bg-[#C96A3D]/10"
                                : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60"
                            }`}
                          >
                            <span className="truncate">{sp.name}</span>
                            {isAssigned && <Check className="w-3 h-3 shrink-0" />}
                          </button>
                        );
                      })}
                      {onCreateSpace && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveMenu(null);
                            onCreateSpace();
                          }}
                          className="w-full flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-medium text-[#C96A3D] hover:bg-[#C96A3D]/10 cursor-pointer text-left"
                        >
                          <Plus className="w-3 h-3 shrink-0" />
                          <span>New Space</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              <button
                onClick={(e) => {
                  e.stopPropagation();
                  console.log("MENU ITEM CLICKED");
                  console.log("ARCHIVE HANDLER ENTERED");
                  onArchiveSession?.(activeMenu.session.id);
                  setActiveMenu(null);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-[#C96A3D] dark:hover:text-[#C96A3D] transition-colors cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>{(activeMenu.session as any).isArchived ? "Unarchive Chat" : "Archive Chat"}</span>
              </button>

              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteSession(activeMenu.session.id);
                  setActiveMenu(null);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-semibold text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Chat</span>
              </button>
            </motion.div>
          </AnimatePresence>,
          document.body
        )}

      {isCollapsed &&
        !isProfileMenuOpen &&
        railTooltip &&
        createPortal(
          <div
            style={{
              position: "fixed",
              top: `${railTooltip.top}px`,
              left: `${railTooltip.left}px`,
              transform: "translateY(-50%)",
              zIndex: 99999,
            }}
            className="pointer-events-none px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-950 text-white text-[11px] font-semibold shadow-xl border border-slate-800 whitespace-nowrap text-left"
          >
            <div className="flex flex-col leading-tight">
              <span className="text-slate-100 font-bold">{railTooltip.label}</span>
              {railTooltip.sublabel && (
                <span className="text-[9.5px] text-slate-400 font-normal mt-0.5">
                  {railTooltip.sublabel}
                </span>
              )}
            </div>
            <div className="absolute right-full top-1/2 -translate-y-1/2 border-y-4 border-y-transparent border-r-4 border-r-slate-900 dark:border-r-slate-950 mr-[-1px]" />
          </div>,
          document.body
        )}

      {isProfileMenuOpen &&
        profileMenuPos &&
        createPortal(
          <AnimatePresence>
            <motion.div
              ref={profileMenuRef}
              role="menu"
              aria-label="Account menu"
              initial={{ opacity: 0, scale: 0.96, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 6 }}
              transition={{ duration: 0.14, ease: "easeOut" }}
              style={{
                position: "fixed",
                left: `${profileMenuPos.left}px`,
                bottom: `${profileMenuPos.bottom}px`,
                width: `${profileMenuPos.width}px`,
                zIndex: 99998,
              }}
              className="max-h-[calc(100vh-24px)] overflow-y-auto bg-white dark:bg-[#1a2234] border border-slate-200 dark:border-slate-700/80 rounded-2xl shadow-2xl p-1.5 text-slate-700 dark:text-slate-200 select-none"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Top Profile Header */}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  closeProfileMenu();
                  onOpenSettings?.("profile");
                  onCloseMobile?.();
                }}
                className="w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  {user.isGuest ? (
                    <span className="w-8 h-8 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-200 flex items-center justify-center font-bold text-xs shrink-0">
                      G
                    </span>
                  ) : user.avatarUrl ? (
                    <img
                      src={user.avatarUrl}
                      alt={user.fullName}
                      className="w-8 h-8 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                    />
                  ) : (
                    <span className="w-8 h-8 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 text-white flex items-center justify-center font-bold text-xs shrink-0">
                      {getUserInitials(user.fullName)}
                    </span>
                  )}
                  <div className="min-w-0 flex-1 leading-tight">
                    <p className="text-[13px] font-semibold text-slate-900 dark:text-white truncate">
                      {user.isGuest ? "Guest User" : user.fullName}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {planLabel}
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>

              <div className="my-1.5 border-t border-slate-100 dark:border-slate-700/60" />

              {/* Primary Account & Settings Actions */}
              <div className="space-y-0.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeProfileMenu();
                    onOpenPremium?.();
                    onCloseMobile?.();
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
                >
                  <Sparkles className="w-4 h-4 text-[#C96A3D] shrink-0" />
                  <span className="truncate">
                    {isPremium ? "Imbris Premium" : "Upgrade to Premium"}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeProfileMenu();
                    onOpenSettings?.("profile");
                    onCloseMobile?.();
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
                >
                  <User className="w-4 h-4 text-slate-500 dark:text-slate-300 shrink-0" />
                  <span className="truncate">Profile</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeProfileMenu();
                    onOpenSettings?.("general");
                    onCloseMobile?.();
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
                >
                  <Settings className="w-4 h-4 text-slate-500 dark:text-slate-300 shrink-0" />
                  <span className="truncate">Settings</span>
                </button>
              </div>

              <div className="my-1.5 border-t border-slate-100 dark:border-slate-700/60" />

              {/* Help Submenu & Auth Action */}
              <div className="space-y-0.5">
                <button
                  ref={helpRowRef}
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={isHelpSubmenuOpen}
                  onMouseEnter={() => openHelpSubmenu(false)}
                  onMouseLeave={scheduleCloseHelpSubmenu}
                  onClick={() => openHelpSubmenu(true)}
                  className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
                    isHelpSubmenuOpen
                      ? "bg-slate-100 dark:bg-slate-800/80 text-slate-900 dark:text-white"
                      : "text-slate-700 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/80"
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <LifeBuoy className="w-4 h-4 text-slate-500 dark:text-slate-300 shrink-0" />
                    <span className="truncate">Help</span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                </button>

                {/* Mobile / Narrow Inline Help Submenu */}
                {isHelpSubmenuOpen && !helpSubmenuPos && (
                  <div className="pl-7 pr-1 py-1 space-y-0.5">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        closeProfileMenu();
                        onOpenFeedback?.();
                        onCloseMobile?.();
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 cursor-pointer text-left"
                    >
                      <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                      <span>Feedback</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        closeProfileMenu();
                        onOpenAbout?.();
                        onCloseMobile?.();
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 cursor-pointer text-left"
                    >
                      <Info className="w-3.5 h-3.5 shrink-0" />
                      <span>About Imbris</span>
                    </button>
                  </div>
                )}

                {user.isGuest ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeProfileMenu();
                      onOpenAuth();
                      onCloseMobile?.();
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-[#C96A3D] hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
                  >
                    <LogIn className="w-4 h-4 shrink-0" />
                    <span className="truncate">Sign in</span>
                  </button>
                ) : (
                  onLogout && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        closeProfileMenu();
                        onLogout();
                        onCloseMobile?.();
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-100 hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
                    >
                      <LogOut className="w-4 h-4 shrink-0" />
                      <span className="truncate">Log out</span>
                    </button>
                  )
                )}
              </div>
            </motion.div>
          </AnimatePresence>,
          document.body
        )}

      {/* Desktop Help Flyout Submenu */}
      {isProfileMenuOpen &&
        isHelpSubmenuOpen &&
        helpSubmenuPos &&
        createPortal(
          <div
            ref={helpSubmenuRef}
            role="menu"
            aria-label="Help submenu"
            onMouseEnter={() => {
              if (helpCloseTimerRef.current) {
                clearTimeout(helpCloseTimerRef.current);
                helpCloseTimerRef.current = null;
              }
            }}
            onMouseLeave={scheduleCloseHelpSubmenu}
            style={{
              position: "fixed",
              left: `${helpSubmenuPos.left}px`,
              bottom: `${helpSubmenuPos.bottom}px`,
              width: "204px",
              zIndex: 99999,
            }}
            className="bg-white dark:bg-[#1a2234] border border-slate-200 dark:border-slate-700/80 rounded-2xl shadow-2xl p-1.5 text-slate-700 dark:text-slate-200 select-none space-y-0.5"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                closeProfileMenu();
                onOpenFeedback?.();
                onCloseMobile?.();
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
            >
              <MessageSquare className="w-4 h-4 text-slate-500 dark:text-slate-300 shrink-0" />
              <span>Feedback</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                closeProfileMenu();
                onOpenAbout?.();
                onCloseMobile?.();
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
            >
              <Info className="w-4 h-4 text-slate-500 dark:text-slate-300 shrink-0" />
              <span>About Imbris</span>
            </button>
          </div>,
          document.body
        )}
    </aside>
  );
}
