import React, { useEffect, useState } from "react";
import { ArrowUpRight, Smartphone, X } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { isAndroidApkEnvironment, supabase } from "../utils/supabaseClient";

const INITIAL_OAUTH_ARRIVAL =
  typeof window !== "undefined" &&
  (window.location.hash.includes("access_token=") ||
    window.location.search.includes("code="));

export function AndroidAppReturnBanner() {
  const { user } = useAuth();
  const [handoffUrl, setHandoffUrl] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);

  const isAndroidBrowser =
    typeof navigator !== "undefined" &&
    /Android/i.test(navigator.userAgent) &&
    !isAndroidApkEnvironment();

  useEffect(() => {
    if (!isAndroidBrowser || !INITIAL_OAUTH_ARRIVAL || !user || user.isGuest || dismissed) {
      return;
    }

    let cancelled = false;
    supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return;
      const accessToken = data.session?.access_token;
      const refreshToken = data.session?.refresh_token;
      if (accessToken && refreshToken) {
        const query = `access_token=${encodeURIComponent(accessToken)}&refresh_token=${encodeURIComponent(refreshToken)}`;
        setHandoffUrl(
          `intent://auth-callback?${query}#Intent;scheme=imbris;package=com.mayanktechnologies.imbris;end`
        );
      }
    });

    return () => {
      cancelled = true;
    };
  }, [isAndroidBrowser, user, dismissed]);

  if (!isAndroidBrowser || !INITIAL_OAUTH_ARRIVAL || !handoffUrl || dismissed) {
    return null;
  }

  return (
    <div className="w-full bg-[#0C1222] text-white border-b border-slate-700/60 px-3 py-2.5 flex items-center justify-between gap-2 z-40 shrink-0 shadow-sm">
      <div className="flex items-center gap-2 min-w-0">
        <Smartphone className="w-4 h-4 text-[#C96A3D] shrink-0" />
        <p className="text-xs font-medium text-slate-100 truncate">
          Signed in with Google. Continue inside Imbris App?
        </p>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <a
          href={handoffUrl}
          className="inline-flex items-center gap-1 bg-[#C96A3D] hover:bg-[#b55a30] text-white text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors"
        >
          Open in App
          <ArrowUpRight className="w-3.5 h-3.5" />
        </a>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss return to app banner"
          className="p-1 text-slate-400 hover:text-white rounded-md cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
