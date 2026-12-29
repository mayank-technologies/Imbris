/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { stripFollowUpMarker } from "./followUpParser";

export type NotificationPermissionState = "granted" | "denied" | "default" | "unsupported";

export function getNotificationPermissionState(): NotificationPermissionState {
  if (typeof window === "undefined" || typeof Notification === "undefined") {
    return "unsupported";
  }
  return Notification.permission;
}

export async function requestDesktopNotificationPermission(): Promise<NotificationPermissionState> {
  if (typeof window === "undefined" || typeof Notification === "undefined") {
    return "unsupported";
  }
  if (Notification.permission === "granted" || Notification.permission === "denied") {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function getModeAlertTitle(mode?: string): string {
  switch (mode) {
    case "agent":
      return "Agent mission complete";
    case "research":
      return "Deep Research ready";
    case "builder":
      return "App ready to preview";
    case "pdf":
      return "PDF document ready";
    case "factcheck":
      return "Fact check complete";
    case "coach":
      return "Study pack ready";
    case "reels":
      return "Reel script ready";
    case "video":
      return "Video ready";
    case "image":
      return "Image ready";
    default:
      return "Reply ready";
  }
}

export function makeAlertPreviewText(rawContent: string, maxChars: number = 110): string {
  const cleaned = stripFollowUpMarker(rawContent || "")
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, " ")
    .replace(/\[\/?TLDR\]/gi, " ")
    .replace(/```[\s\S]*?```/g, " [code/app ready] ")
    .replace(/[#*_~`>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "Your answer is ready in Imbris.";
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars).trimEnd()}…`;
}

let savedOriginalTitle: string | null = null;

export function setUnreadTabAlertTitle(count: number): void {
  if (typeof document === "undefined") return;
  if (savedOriginalTitle === null) {
    savedOriginalTitle = document.title || "Imbris";
  }
  const safeCount = Math.max(1, count);
  document.title = `(${safeCount}) Reply ready — ${savedOriginalTitle}`;
}

export function clearUnreadTabAlertTitle(): void {
  if (typeof document === "undefined") return;
  if (savedOriginalTitle !== null) {
    document.title = savedOriginalTitle;
    savedOriginalTitle = null;
  }
}

export function showDesktopCompletionNotification(params: {
  title: string;
  body: string;
  tag: string;
  onClick?: () => void;
}): boolean {
  if (
    typeof window === "undefined" ||
    typeof Notification === "undefined" ||
    Notification.permission !== "granted"
  ) {
    return false;
  }
  try {
    const notification = new Notification(params.title, {
      body: params.body,
      tag: params.tag,
      silent: true, // app handles optional chime itself via soundEffectsActive
    });
    notification.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore focus restriction
      }
      params.onClick?.();
      notification.close();
    };
    setTimeout(() => {
      try {
        notification.close();
      } catch {
        // ignore
      }
    }, 8000);
    return true;
  } catch {
    return false;
  }
}
