/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { FileText, Ghost, Menu, PanelRight } from "lucide-react";
import { ChatSession, UserProfile } from "../types";
import { ConversationHeaderMenu } from "./ConversationHeaderMenu";
import { isPremiumUser } from "../utils/premium";

interface NavbarProps {
  user: UserProfile;
  activeSession: ChatSession;
  currentView: "chat" | "recently_deleted" | "archive" | "library";
  isSharedSession: boolean;
  sharedRole: "owner" | "editor" | "viewer" | null;
  sharedParticipants: Array<{ email: string; name: string; role: string; isTyping?: boolean }>;
  syncStatus: "Connected" | "Reconnecting" | "Syncing...";
  isCopiedAll: boolean;
  onCopyAll: () => void;
  onOpenPremium: () => void;
  onOpenShare: (id: string) => void;
  onPinToggle: (id: string) => void;
  onArchiveToggle: (id: string) => void;
  onDeleteToggle: (id: string) => void;
  onFavoriteToggle: (id: string) => void;
  onRenameSession: (id: string, newTitle: string) => void;
  onDuplicateSession: (id: string) => void;
  onTitleDoubleClick?: () => void;
  onToggleSidebar?: () => void;
  canvasArtifactCount?: number;
  isCanvasOpen?: boolean;
  onToggleCanvas?: () => void;
  contentItemCount?: number;
  isContentDrawerOpen?: boolean;
  onToggleContentDrawer?: () => void;
  onEnterIncognito?: () => void;
}

export function Navbar({
  user,
  activeSession,
  currentView,
  isSharedSession,
  sharedRole,
  sharedParticipants,
  syncStatus,
  isCopiedAll,
  onCopyAll,
  onOpenPremium,
  onOpenShare,
  onPinToggle,
  onArchiveToggle,
  onDeleteToggle,
  onFavoriteToggle,
  onRenameSession,
  onDuplicateSession,
  onTitleDoubleClick,
  onToggleSidebar,
  canvasArtifactCount = 0,
  isCanvasOpen = false,
  onToggleCanvas,
  contentItemCount = 0,
  isContentDrawerOpen = false,
  onToggleContentDrawer,
  onEnterIncognito,
}: NavbarProps) {
  const headerTitle =
    currentView === "recently_deleted"
      ? "Recently Deleted"
      : currentView === "archive"
      ? "Archived Chats"
      : currentView === "library"
      ? "Library"
      : activeSession?.title || "New Chat";

  const showConversationControls = currentView === "chat" && Boolean(activeSession);
  const isNewEmptyChat =
    showConversationControls && (!activeSession.messages || activeSession.messages.length === 0);

  return (
    <header
      className="sticky top-0 z-30 flex items-center justify-between gap-4 h-14 px-4 sm:px-6 bg-white/90 dark:bg-[#1A1918]/90 backdrop-blur-md shrink-0"
      id="nexa-navbar"
    >
      {/* Left Zone: Mobile Drawer Toggle + Active Chat Title */}
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        {onToggleSidebar && (
          <button
            type="button"
            onClick={onToggleSidebar}
            className="md:hidden p-2 -ml-1 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#302F2C]/70 cursor-pointer active:scale-95 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
            title="Open navigation sidebar"
            aria-label="Open navigation sidebar"
          >
            <Menu className="w-4 h-4" />
          </button>
        )}

        <div
          id="nexa-navbar-logo"
          onDoubleClick={onTitleDoubleClick}
          className="flex items-center gap-2 min-w-0 select-none"
          title={headerTitle}
        >
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate max-w-[165px] sm:max-w-xs md:max-w-md lg:max-w-lg">
            {headerTitle}
          </h2>
          {showConversationControls && (isSharedSession || activeSession.isShared) && (
            <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap shrink-0">
              <span aria-hidden="true">·</span>
              <span>{syncStatus}</span>
            </span>
          )}
        </div>
      </div>

      {/* Right Zone: Ghost (new chat) OR Content Files (active chat) -> Canvas Toggle -> Upgrade -> 3-Dots */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {isNewEmptyChat && onEnterIncognito && (
          <button
            type="button"
            onClick={onEnterIncognito}
            id="navbar-incognito-btn"
            title="Start incognito chat"
            aria-label="Start incognito chat"
            className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#232326] dark:hover:bg-[#2e2e33] text-slate-800 dark:text-slate-100 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
          >
            <Ghost className="w-[18px] h-[18px]" />
          </button>
        )}

        {showConversationControls && !isNewEmptyChat && onToggleContentDrawer && (
          <button
            type="button"
            onClick={onToggleContentDrawer}
            id="navbar-content-drawer-btn"
            title="Shared files & media"
            aria-label="Open shared chat content"
            aria-pressed={isContentDrawerOpen}
            className={`relative inline-flex items-center justify-center w-8 h-8 rounded-lg border transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
              isContentDrawerOpen
                ? "border-[#C96A3D] bg-[#C96A3D]/10 text-[#C96A3D]"
                : "border-transparent hover:border-slate-200 dark:hover:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#302F2C]/70 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            <FileText className="w-4 h-4" />
            {contentItemCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#C96A3D] text-white text-[9px] font-bold flex items-center justify-center leading-none tabular-nums shadow-xs">
                {contentItemCount > 99 ? "99+" : contentItemCount}
              </span>
            )}
          </button>
        )}

        {showConversationControls && canvasArtifactCount > 0 && onToggleCanvas && (
          <button
            type="button"
            onClick={onToggleCanvas}
            className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
              isCanvasOpen
                ? "border-[#C96A3D] bg-[#C96A3D]/10 text-[#C96A3D]"
                : "border-slate-200 dark:border-[#4A4742] bg-white dark:bg-[#262624] text-slate-700 dark:text-slate-200 hover:border-[#C96A3D]/60 hover:text-[#C96A3D]"
            }`}
            title={isCanvasOpen ? "Hide Canvas Workspace" : "Open Canvas Workspace"}
            aria-label="Toggle Interactive Canvas"
            id="navbar-canvas-toggle-btn"
          >
            <PanelRight className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Canvas</span>
            <span className="font-mono text-[11px] opacity-80">{canvasArtifactCount}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenPremium}
          className="relative overflow-hidden inline-flex items-center gap-1.5 bg-gradient-to-r from-[#C96A3D] via-[#e25714] to-[#f47c36] hover:brightness-110 text-white font-semibold py-1.5 px-3 sm:px-3.5 rounded-full text-xs shadow-xs hover:shadow-md transition-all cursor-pointer active:scale-98 select-none whitespace-nowrap shrink-0 animate-premium-glow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
          title="Upgrade to Imbris Premium"
          id="navbar-premium-upgrade-btn"
        >
          <div className="animate-premium-shine" />
          <span className="relative z-10 flex items-center gap-1">
            <span className="text-amber-200" aria-hidden="true">✨</span>
            <span className="sm:hidden">Upgrade</span>
            <span className="hidden sm:inline">Upgrade to Premium</span>
          </span>
        </button>

        {showConversationControls && (
          <ConversationHeaderMenu
            activeSession={activeSession}
            isSharedSession={isSharedSession}
            sharedRole={sharedRole}
            sharedParticipants={sharedParticipants}
            isPremium={isPremiumUser(user)}
            user={user}
            onPinToggle={onPinToggle}
            onOpenShare={onOpenShare}
            onArchiveToggle={onArchiveToggle}
            onDeleteToggle={onDeleteToggle}
            onFavoriteToggle={onFavoriteToggle}
            onRenameSession={onRenameSession}
            onDuplicateSession={onDuplicateSession}
            onCopyAll={onCopyAll}
            isCopiedAll={isCopiedAll}
          />
        )}
      </div>
    </header>
  );
}
