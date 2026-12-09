/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, Download, Share, Smartphone, X } from "lucide-react";
import { usePWAInstall } from "../hooks/usePWAInstall";

interface PWAInstallButtonProps {
  variant?: "sidebar" | "sidebar-icon" | "settings";
  onInstalled?: () => void;
  onTooltipEnter?: (e: React.MouseEvent<HTMLElement> | React.FocusEvent<HTMLElement>, label: string, sublabel?: string) => void;
  onTooltipLeave?: () => void;
}

function IOSInstallGuideModal({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  if (!isOpen || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[99999] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="imbris-ios-install-title"
        className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#11192e] border border-slate-200 dark:border-slate-800 p-6 shadow-2xl text-left space-y-4"
      >
        <div className="w-10 h-1 rounded-full bg-slate-200 dark:bg-slate-700 mx-auto sm:hidden" />
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-[#C96A3D]/10 text-[#C96A3D] flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h3
                id="imbris-ios-install-title"
                className="text-base font-semibold text-slate-900 dark:text-white"
              >
                Install Imbris App
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Add to your home screen for fullscreen access
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close install instructions"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <ol className="space-y-3 text-[13px] text-slate-600 dark:text-slate-300">
          <li className="flex items-start gap-2.5">
            <span className="w-5 h-5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
              1
            </span>
            <span>
              Tap the <strong className="text-slate-900 dark:text-white inline-flex items-center gap-1"><Share className="w-3.5 h-3.5 inline" /> Share</strong> button in Safari&apos;s toolbar.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <span className="w-5 h-5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
              2
            </span>
            <span>
              Scroll down and tap <strong className="text-slate-900 dark:text-white">Add to Home Screen</strong>, then confirm <strong className="text-slate-900 dark:text-white">Add</strong>.
            </span>
          </li>
        </ol>

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#C96A3D] hover:bg-[#b55c31] text-white text-sm font-medium transition-colors cursor-pointer"
        >
          Got it
        </button>
      </div>
    </div>,
    document.body
  );
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = "sidebar",
  onInstalled,
  onTooltipEnter,
  onTooltipLeave,
}) => {
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const handleInstallClick = async () => {
    const accepted = await install();
    if (accepted) {
      onInstalled?.();
    }
  };

  if (variant === "settings") {
    if (isInstalled) {
      return (
        <div className="flex items-center justify-between gap-4 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#11192e]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                App installed
              </div>
              <div className="text-[12.5px] text-slate-500 dark:text-slate-400">
                Imbris is running in standalone app mode on this device.
              </div>
            </div>
          </div>
        </div>
      );
    }

    if (isInstallable) {
      return (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#11192e]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#C96A3D]/10 text-[#C96A3D] flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                Install Imbris Android / Desktop App
              </div>
              <div className="text-[12.5px] text-slate-500 dark:text-slate-400">
                Add Imbris to your home screen for fullscreen speed and offline access.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleInstallClick}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 py-2 px-4 rounded-xl bg-[#C96A3D] hover:bg-[#b55c31] text-white text-[13px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>Install App</span>
          </button>
        </div>
      );
    }

    if (isIOS) {
      return (
        <>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#11192e]">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#C96A3D]/10 text-[#C96A3D] flex items-center justify-center shrink-0">
                <Smartphone className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
                  Install on iPhone or iPad
                </div>
                <div className="text-[12.5px] text-slate-500 dark:text-slate-400">
                  Add Imbris to your home screen via Safari.
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowIOSGuide(true)}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 py-2 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-[13px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Share className="w-4 h-4 shrink-0" />
              <span>How to Install</span>
            </button>
          </div>
          <IOSInstallGuideModal isOpen={showIOSGuide} onClose={() => setShowIOSGuide(false)} />
        </>
      );
    }

    return (
      <div className="flex items-start gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#11192e]">
        <div className="w-10 h-10 rounded-xl bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
          <Smartphone className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <div className="text-[13.5px] font-medium text-slate-900 dark:text-white">
            {isAndroid ? "Install on Android" : "Installable Mobile & Desktop App"}
          </div>
          <p className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
            {isAndroid
              ? "Open your browser menu (⋮) and tap Install app or Add to Home screen to launch Imbris fullscreen."
              : "Open Imbris in Chrome, Edge, or Android Chrome and click the address-bar install icon to use it as a standalone app."}
          </p>
        </div>
      </div>
    );
  }

  // Sidebar & Collapsed Rail variants automatically hide when running in standalone mode
  if (isInstalled || (!isInstallable && !isIOS)) {
    return null;
  }

  if (variant === "sidebar-icon") {
    return (
      <>
        <button
          type="button"
          onClick={() => {
            if (isInstallable) {
              handleInstallClick();
            } else if (isIOS) {
              setShowIOSGuide(true);
            }
          }}
          onMouseEnter={(e) => onTooltipEnter?.(e, "Install Imbris App", "Use as standalone app")}
          onMouseLeave={() => onTooltipLeave?.()}
          onFocus={(e) => onTooltipEnter?.(e, "Install Imbris App", "Use as standalone app")}
          onBlur={() => onTooltipLeave?.()}
          aria-label="Install Imbris App"
          className="w-10 h-10 rounded-xl flex items-center justify-center text-[#C96A3D] hover:bg-[#C96A3D]/10 transition-colors cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
        >
          <Download className="w-4 h-4 shrink-0" />
        </button>
        <IOSInstallGuideModal isOpen={showIOSGuide} onClose={() => setShowIOSGuide(false)} />
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (isInstallable) {
            handleInstallClick();
          } else if (isIOS) {
            setShowIOSGuide(true);
          }
        }}
        className="w-full min-h-[44px] flex items-center justify-center gap-2 py-2 px-3 rounded-xl border border-[#C96A3D]/30 bg-[#C96A3D]/8 hover:bg-[#C96A3D]/15 text-[#C96A3D] dark:text-[#e38659] text-[12.5px] font-medium transition-colors cursor-pointer active:scale-[0.99] whitespace-nowrap"
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>{isIOS ? "Install on iOS" : "Install App"}</span>
      </button>
      <IOSInstallGuideModal isOpen={showIOSGuide} onClose={() => setShowIOSGuide(false)} />
    </>
  );
};

export const MobilePWAInstallBanner: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, isBannerDismissed, dismissBanner, install } =
    usePWAInstall();
  const [dwellElapsed, setDwellElapsed] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    if (isInstalled || isBannerDismissed || (!isInstallable && !isIOS)) return;
    const timer = window.setTimeout(() => {
      setDwellElapsed(true);
    }, 10000);
    return () => window.clearTimeout(timer);
  }, [isInstalled, isBannerDismissed, isInstallable, isIOS]);

  if (!dwellElapsed || isInstalled || isBannerDismissed || (!isInstallable && !isIOS)) {
    return <IOSInstallGuideModal isOpen={showIOSGuide} onClose={() => setShowIOSGuide(false)} />;
  }

  return (
    <>
      <div className="md:hidden mb-2.5">
        <div className="flex items-center justify-between gap-2.5 px-3 py-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192e] shadow-sm">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/pwa-192x192.png"
              alt="Imbris App Icon"
              className="w-8 h-8 rounded-lg object-cover shrink-0 border border-slate-200/70 dark:border-slate-700"
            />
            <div className="min-w-0 leading-tight">
              <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                Get Imbris Android App
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Fullscreen launch · Offline access
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (isInstallable) {
                  void install();
                } else {
                  setShowIOSGuide(true);
                }
              }}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#C96A3D] hover:bg-[#b55c31] text-white text-xs font-medium whitespace-nowrap cursor-pointer transition-colors"
            >
              Install
            </button>
            <button
              type="button"
              onClick={dismissBanner}
              aria-label="Dismiss install prompt"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
      <IOSInstallGuideModal isOpen={showIOSGuide} onClose={() => setShowIOSGuide(false)} />
    </>
  );
};
