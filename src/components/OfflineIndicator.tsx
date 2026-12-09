/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { WifiOff } from "lucide-react";
import { useOnlineStatus } from "../hooks/useOnlineStatus";

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="mx-4 sm:mx-6 mt-2 px-3.5 py-2 rounded-xl border border-amber-500/30 bg-amber-50/90 dark:bg-amber-950/35 text-amber-900 dark:text-amber-200 flex items-center justify-center gap-2 text-xs font-medium shrink-0"
    >
      <WifiOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
      <span>
        Offline Mode — Cached chats are available. Reconnect to send new prompts.
      </span>
    </div>
  );
};
