/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "motion/react";
import {
  User,
  Cpu,
  CreditCard,
  Settings,
  LifeBuoy,
  MessageSquare,
  Info,
  FileText,
  LogOut,
  LogIn,
  ChevronRight,
  ChevronDown,
} from "lucide-react";
import { UserProfile } from "../types";
import { SettingsSectionId } from "./SettingsModal";

export interface ProfileDropdownProps {
  user: UserProfile;
  planLabel: string;
  isPremium: boolean;
  activeModelLabel?: string;
  isCollapsed?: boolean;
  onOpenSettings?: (section?: SettingsSectionId) => void;
  onOpenPremium?: () => void;
  onOpenFeedback?: () => void;
  onOpenAbout?: () => void;
  onOpenAuth: () => void;
  onLogout?: () => void;
  onCloseMobile?: () => void;
  onTooltipEnter?: (
    e: React.MouseEvent<HTMLElement> | React.FocusEvent<HTMLElement>,
    label: string,
    sublabel?: string
  ) => void;
  onTooltipLeave?: () => void;
  className?: string;
}

interface MenuPos {
  left: number;
  bottom: number;
  width: number;
}

function getUserInitials(name?: string, isGuest?: boolean): string {
  if (isGuest) return "G";
  const trimmed = (name || "").trim();
  if (!trimmed) return "I";
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return parts[0][0].toUpperCase();
}

export function ProfileDropdown({
  user,
  planLabel,
  isPremium,
  activeModelLabel = "Smart Router",
  isCollapsed = false,
  onOpenSettings,
  onOpenPremium,
  onOpenFeedback,
  onOpenAbout,
  onOpenAuth,
  onLogout,
  onCloseMobile,
  onTooltipEnter,
  onTooltipLeave,
  className = "",
}: ProfileDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [menuPos, setMenuPos] = useState<MenuPos | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setAvatarFailed(false);
  }, [user.avatarUrl]);

  const closeMenu = () => {
    setIsOpen(false);
    setIsHelpOpen(false);
  };

  useEffect(() => {
    closeMenu();
  }, [isCollapsed]);

  const computeMenuPosition = (el: HTMLElement): MenuPos => {
    const rect = el.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;

    if (isCollapsed) {
      const width = Math.min(264, viewportW - 24);
      const left = Math.max(12, Math.min(rect.right + 12, viewportW - width - 12));
      const bottom = Math.max(12, viewportH - rect.bottom);
      return { left, bottom, width };
    }

    const width = Math.max(252, Math.min(292, rect.width + 8));
    const left = Math.max(12, Math.min(rect.left, viewportW - width - 12));
    const bottom = Math.max(12, viewportH - rect.top + 8);
    return { left, bottom, width };
  };

  const handleToggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    onTooltipLeave?.();
    if (isOpen) {
      closeMenu();
      return;
    }
    setMenuPos(computeMenuPosition(e.currentTarget));
    setIsHelpOpen(false);
    setIsOpen(true);
  };

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      closeMenu();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeMenu();
        triggerRef.current?.focus();
      }
    };

    const handleResize = () => closeMenu();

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
  }, [isOpen]);

  const displayName = user.isGuest ? "Guest User" : user.fullName || "Imbris User";
  const displaySubtitle = user.isGuest
    ? "Free plan"
    : user.email || planLabel;
  const initials = getUserInitials(user.fullName, user.isGuest);
  const showAvatarImg = !user.isGuest && Boolean(user.avatarUrl) && !avatarFailed;

  const renderAvatar = (sizeClass: string, textClass: string) => (
    <div
      className={`${sizeClass} rounded-full p-[1.5px] shrink-0 transition-all duration-200 ${
        user.isGuest
          ? "bg-gradient-to-br from-slate-300 via-slate-200 to-slate-400 dark:from-slate-600 dark:via-slate-700 dark:to-slate-500"
          : "bg-gradient-to-br from-[#C96A3D] via-[#DF8552] to-amber-500"
      }`}
    >
      <div className="w-full h-full rounded-full overflow-hidden bg-white dark:bg-[#262624] flex items-center justify-center">
        {showAvatarImg ? (
          <img
            src={user.avatarUrl}
            alt={displayName}
            referrerPolicy="no-referrer"
            onError={() => setAvatarFailed(true)}
            className="w-full h-full object-cover rounded-full"
          />
        ) : (
          <span
            className={`font-semibold select-none ${textClass} ${
              user.isGuest
                ? "text-slate-600 dark:text-slate-300"
                : "text-[#C96A3D] dark:text-[#DF8552]"
            }`}
          >
            {initials}
          </span>
        )}
      </div>
    </div>
  );

  const runAction = (fn?: () => void) => {
    closeMenu();
    fn?.();
    onCloseMobile?.();
  };

  return (
    <div className={`relative group ${isCollapsed ? "flex justify-center" : "w-full"} ${className}`}>
      {isCollapsed ? (
        <button
          ref={triggerRef}
          type="button"
          id="nexa-sidebar-footer-avatar-btn"
          onClick={handleToggle}
          onMouseEnter={(e) => {
            if (!isOpen) {
              onTooltipEnter?.(
                e,
                displayName,
                user.isGuest ? "Account menu" : planLabel
              );
            }
          }}
          onMouseLeave={onTooltipLeave}
          onFocus={(e) => {
            if (!isOpen) {
              onTooltipEnter?.(
                e,
                displayName,
                user.isGuest ? "Account menu" : planLabel
              );
            }
          }}
          onBlur={onTooltipLeave}
          aria-label="Open profile menu"
          aria-expanded={isOpen}
          aria-haspopup="menu"
          className="relative flex items-center justify-center w-10 h-10 rounded-full cursor-pointer transition-transform duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
        >
          {renderAvatar("w-9 h-9", "text-xs")}
        </button>
      ) : (
        <div className="relative flex items-center w-full">
          <button
            ref={triggerRef}
            type="button"
            id="nexa-sidebar-footer-avatar-btn"
            onClick={handleToggle}
            aria-expanded={isOpen}
            aria-haspopup="menu"
            className={`w-full min-h-[48px] flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-2xl border transition-all duration-200 cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
              isOpen
                ? "bg-white dark:bg-[#161f33] border-[#C96A3D]/40 dark:border-[#C96A3D]/45 shadow-sm"
                : "bg-white/80 dark:bg-[#262624]/70 border-slate-200/80 dark:border-white/[0.08] hover:bg-slate-50 dark:hover:bg-[#161f33] hover:border-slate-300 dark:hover:border-white/[0.15]"
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              {renderAvatar("w-9 h-9", "text-xs")}
              <div className="text-left min-w-0 flex-1 leading-tight">
                <div className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 tracking-tight truncate">
                  {displayName}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-[#A8A49B] tracking-tight truncate mt-0.5">
                  {displaySubtitle}
                </div>
              </div>
            </div>
            <ChevronRight
              className={`w-4 h-4 shrink-0 transition-all duration-200 ${
                isOpen
                  ? "text-[#C96A3D] -rotate-90"
                  : "text-slate-400 dark:text-slate-500 group-hover:text-slate-600 dark:group-hover:text-slate-300"
              }`}
            />
          </button>

          {/* Signature curved bending side-line indicator from Profile Dropdown */}
          <div
            className={`pointer-events-none hidden sm:flex items-center absolute -right-2.5 top-1/2 -translate-y-1/2 transition-all duration-200 ${
              isOpen ? "opacity-100" : "opacity-45 group-hover:opacity-90"
            }`}
            aria-hidden="true"
          >
            <svg
              width="10"
              height="22"
              viewBox="0 0 12 24"
              fill="none"
              className={`transition-all duration-200 ${
                isOpen
                  ? "text-[#C96A3D] scale-110"
                  : "text-slate-400 dark:text-slate-500 group-hover:text-slate-600 dark:group-hover:text-slate-300"
              }`}
            >
              <path
                d="M2 4C6 8 6 16 2 20"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                fill="none"
              />
            </svg>
          </div>
        </div>
      )}

      {createPortal(
        <AnimatePresence>
          {isOpen && menuPos && (
            <motion.div
              ref={menuRef}
              role="menu"
              aria-label="Account menu"
              initial={{ opacity: 0, scale: 0.96, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 6 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              style={{
                position: "fixed",
                left: `${menuPos.left}px`,
                bottom: `${menuPos.bottom}px`,
                width: `${menuPos.width}px`,
                zIndex: 99998,
              }}
              onClick={(e) => e.stopPropagation()}
              className="max-h-[calc(100vh-24px)] overflow-y-auto rounded-2xl bg-white/95 dark:bg-[#262624]/95 backdrop-blur-xl border border-slate-200 dark:border-white/[0.09] shadow-[0_18px_40px_-16px_rgba(15,23,42,0.28)] dark:shadow-[0_22px_50px_-16px_rgba(0,0,0,0.65)] p-1.5 text-slate-700 dark:text-slate-200 select-none"
            >
              {/* Identity Header */}
              <div className="flex items-center gap-2.5 px-2.5 py-2 mb-1">
                {renderAvatar("w-9 h-9", "text-xs")}
                <div className="min-w-0 flex-1 leading-tight">
                  <p className="text-[13px] font-semibold text-slate-900 dark:text-white truncate">
                    {displayName}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-[#A8A49B] truncate mt-0.5">
                    {user.isGuest ? "Sign in to sync chats" : user.email || planLabel}
                  </p>
                </div>
              </div>

              <div className="my-1 border-t border-slate-200/75 dark:border-white/[0.07]" />

              {/* Primary Items */}
              <div className="space-y-0.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => onOpenSettings?.("profile"))}
                  className="w-full min-h-[40px] flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100/90 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <User className="w-4 h-4 text-slate-500 dark:text-[#A8A49B] shrink-0" />
                    <span className="truncate whitespace-nowrap">Profile</span>
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => onOpenSettings?.("general"))}
                  className="w-full min-h-[40px] flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100/90 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Cpu className="w-4 h-4 text-[#C96A3D] shrink-0" />
                    <span className="truncate whitespace-nowrap">Model</span>
                  </span>
                  <span className="text-[11.5px] font-medium text-slate-500 dark:text-[#A8A49B] truncate max-w-[116px] whitespace-nowrap shrink-0">
                    {activeModelLabel}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => onOpenPremium?.())}
                  className="w-full min-h-[40px] flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100/90 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <CreditCard className="w-4 h-4 text-slate-500 dark:text-[#A8A49B] shrink-0" />
                    <span className="truncate whitespace-nowrap">Subscription</span>
                  </span>
                  <span
                    className={`text-[11.5px] font-semibold tracking-tight whitespace-nowrap shrink-0 ${
                      isPremium
                        ? "text-[#C96A3D] dark:text-[#DF8552]"
                        : "text-slate-500 dark:text-[#A8A49B]"
                    }`}
                  >
                    {isPremium ? "Premium" : "Free"}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => onOpenSettings?.("general"))}
                  className="w-full min-h-[40px] flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100/90 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Settings className="w-4 h-4 text-slate-500 dark:text-[#A8A49B] shrink-0" />
                    <span className="truncate whitespace-nowrap">Settings</span>
                  </span>
                </button>

                {/* Help expandable submenu */}
                <div>
                  <button
                    type="button"
                    role="menuitem"
                    aria-expanded={isHelpOpen}
                    onClick={() => setIsHelpOpen((prev) => !prev)}
                    className={`w-full min-h-[40px] flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] ${
                      isHelpOpen
                        ? "bg-slate-100/90 dark:bg-white/[0.06] text-slate-900 dark:text-white"
                        : "text-slate-700 dark:text-slate-200 hover:bg-slate-100/90 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <LifeBuoy className="w-4 h-4 text-slate-500 dark:text-[#A8A49B] shrink-0" />
                      <span className="truncate whitespace-nowrap">Help</span>
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
                        isHelpOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>

                  <AnimatePresence initial={false}>
                    {isHelpOpen && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.16, ease: "easeOut" }}
                        className="overflow-hidden"
                      >
                        <div className="mt-0.5 ml-3 pl-3 border-l border-slate-200 dark:border-white/[0.08] space-y-0.5 py-0.5">
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => runAction(onOpenFeedback)}
                            className="w-full min-h-[36px] flex items-center gap-2.5 px-2 py-1.5 rounded-lg text-[12.5px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100/90 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer text-left"
                          >
                            <MessageSquare className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                            <span className="whitespace-nowrap">Feedback</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => runAction(onOpenAbout)}
                            className="w-full min-h-[36px] flex items-center gap-2.5 px-2 py-1.5 rounded-lg text-[12.5px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100/90 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer text-left"
                          >
                            <Info className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                            <span className="whitespace-nowrap">About Imbris</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => runAction(onOpenAbout)}
                            className="w-full min-h-[36px] flex items-center gap-2.5 px-2 py-1.5 rounded-lg text-[12.5px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100/90 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer text-left"
                          >
                            <FileText className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                            <span className="whitespace-nowrap">Terms &amp; Policies</span>
                          </button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              <div className="my-1.5 border-t border-slate-200/75 dark:border-white/[0.07]" />

              {/* Auth Action */}
              {user.isGuest ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(onOpenAuth)}
                  className="w-full min-h-[40px] flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-semibold text-[#C96A3D] dark:text-[#DF8552] hover:bg-[#C96A3D]/10 dark:hover:bg-[#C96A3D]/15 transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
                >
                  <LogIn className="w-4 h-4 shrink-0" />
                  <span className="whitespace-nowrap">Sign In</span>
                </button>
              ) : (
                onLogout && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runAction(onLogout)}
                    className="w-full min-h-[40px] flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-rose-50 dark:hover:bg-rose-950/35 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                  >
                    <LogOut className="w-4 h-4 shrink-0" />
                    <span className="whitespace-nowrap">Sign Out</span>
                  </button>
                )
              )}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  );
}
