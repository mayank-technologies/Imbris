/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useContext, useState, useEffect } from "react";
import { UserProfile } from "../types";
import { safeStorage } from "../utils/storage";
import { trackAction } from "../utils/gamification";
import { supabase, syncUserProfileToSupabase, handleAndroidAuthCallbackUrl } from "../utils/supabaseClient";

interface AuthContextType {
  user: UserProfile | null;
  isAuthLoading: boolean;
  authError: string | null;
  logout: () => Promise<void>;
  updateUser: (newUser: Partial<UserProfile>) => void;
  triggerActionTracking: (
    actionType: "send_message" | "complete_research" | "complete_study" | "complete_quiz" | "complete_fact_check",
    payload?: { engineId?: string; correctAnswers?: number; totalQuestions?: number },
    onBadgeUnlocked?: (badge: any) => void
  ) => void;
  setAuthError: React.Dispatch<React.SetStateAction<string | null>>;
  setIsAuthLoading: React.Dispatch<React.SetStateAction<boolean>>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    console.log("[Nexa AuthProvider] [LOG] Initializing Supabase Auth observer.");
    setIsAuthLoading(true);

    const initializeAuth = async () => {
      try {
        // 1. Check current active Supabase session
        const { data: { session } } = await supabase.auth.getSession();
        
        console.log("SESSION EXISTS:", !!session);
        console.log("AUTH USER ID:", session?.user?.id);
        console.log("AUTH EMAIL:", session?.user?.email);
        
        if (session && session.user) {
          const sUser = session.user;
          console.log("[Nexa AuthProvider] [LOG] Active Supabase session detected:", sUser.email);

          const resolvedFullName = sUser.user_metadata?.full_name || sUser.email?.split("@")[0] || "User";
          const fallbackProfile: UserProfile = {
            uid: sUser.id,
            email: sUser.email || "",
            fullName: resolvedFullName,
            isGuest: false,
            avatarUrl: `https://api.dicebear.com/7.x/initials/svg?seed=${resolvedFullName}`,
            preferences: { primaryLanguage: "English", rememberPersonalization: true, personalizationContext: "" },
            gamification: { points: 0, unlockedBadges: [], stats: { chatsCompleted: 0, enginesUsed: [], deepResearchCompleted: 0, studyCompleted: 0, quizzesTaken: 0, perfectQuizzes: 0, factChecksCompleted: 0 } }
          };

          let hydratedProfile = fallbackProfile;
          try {
            const cachedRaw = safeStorage.getItem("nexa_user");
            if (cachedRaw) {
              const cached = JSON.parse(cachedRaw);
              if (cached && cached.uid === sUser.id && !cached.isGuest) {
                hydratedProfile = { ...fallbackProfile, ...cached, uid: sUser.id, isGuest: false };
              }
            }
          } catch {
            // Ignore cache parse error
          }

          setUser(hydratedProfile);
          setIsAuthLoading(false);

          // Reconcile latest profile from Supabase in the background without blocking startup
          void (async () => {
            try {
              const { data: profile, error } = await supabase
                .from("users")
                .select("*")
                .eq("id", sUser.id)
                .maybeSingle();

              if (profile && !error) {
                setUser({
                  uid: sUser.id,
                  email: profile.email || sUser.email || "",
                  fullName: profile.full_name || resolvedFullName,
                  isGuest: false,
                  avatarUrl: profile.avatar_url || `https://api.dicebear.com/7.x/initials/svg?seed=${profile.full_name || sUser.email}`,
                  preferences: profile.preferences || hydratedProfile.preferences,
                  gamification: profile.gamification || hydratedProfile.gamification
                });
              } else if (!profile && !error) {
                await syncUserProfileToSupabase(hydratedProfile);
              }
            } catch (bgErr) {
              console.warn("[Nexa AuthProvider] Background profile refresh skipped:", bgErr);
            }
          })();
        } else {
          // No active Supabase auth session! Do NOT treat nexa_user in localStorage as an authenticated cloud user.
          console.log("[Nexa AuthProvider] [LOG] No Supabase session detected. Setting Guest User.");
          safeStorage.removeItem("nexa_user");
          
          setUser({
            email: "guest@nexa.ai",
            fullName: "Guest User",
            isGuest: true,
            avatarUrl: "https://api.dicebear.com/7.x/initials/svg?seed=Guest",
            preferences: { primaryLanguage: "English", rememberPersonalization: true, personalizationContext: "" },
          });
          setIsAuthLoading(false);
        }
      } catch (err: any) {
        console.error("[Nexa AuthProvider] [ERROR] Initialization error:", err);
        setAuthError(err.message || "An error occurred during authentication.");
        setUser({
          email: "guest@nexa.ai",
          fullName: "Guest User",
          isGuest: true,
          avatarUrl: "https://api.dicebear.com/7.x/initials/svg?seed=Guest",
          preferences: { primaryLanguage: "English", rememberPersonalization: true, personalizationContext: "" },
        });
        setIsAuthLoading(false);
      }
    };

    initializeAuth();

    // Listen to Supabase auth state changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      console.log("[Nexa AuthProvider] [LOG] Supabase onAuthStateChange fired:", event, "session user:", session?.user?.email);
      if ((event === "SIGNED_IN" || event === "TOKEN_REFRESHED" || event === "USER_UPDATED") && session?.user) {
        const sUser = session.user;
        const { data: profile } = await supabase.from("users").select("*").eq("id", sUser.id).maybeSingle();
        if (profile) {
          setUser({
            uid: sUser.id,
            email: profile.email || sUser.email || "",
            fullName: profile.full_name || sUser.user_metadata?.full_name || sUser.email?.split("@")[0] || "User",
            isGuest: false,
            avatarUrl: profile.avatar_url || `https://api.dicebear.com/7.x/initials/svg?seed=${profile.full_name || sUser.email}`,
            preferences: profile.preferences || { primaryLanguage: "English", rememberPersonalization: true, personalizationContext: "" },
            gamification: profile.gamification || { points: 0, unlockedBadges: [], stats: { chatsCompleted: 0, enginesUsed: [], deepResearchCompleted: 0, studyCompleted: 0, quizzesTaken: 0, perfectQuizzes: 0, factChecksCompleted: 0 } }
          });
        } else {
          const resolvedFullName = sUser.user_metadata?.full_name || sUser.email?.split("@")[0] || "User";
          const initialProfile = {
            uid: sUser.id,
            email: sUser.email || "",
            fullName: resolvedFullName,
            isGuest: false,
            avatarUrl: `https://api.dicebear.com/7.x/initials/svg?seed=${resolvedFullName}`,
            preferences: { primaryLanguage: "English", rememberPersonalization: true, personalizationContext: "" },
            gamification: { points: 0, unlockedBadges: [], stats: { chatsCompleted: 0, enginesUsed: [], deepResearchCompleted: 0, studyCompleted: 0, quizzesTaken: 0, perfectQuizzes: 0, factChecksCompleted: 0 } }
          };
          setUser(initialProfile);
          await syncUserProfileToSupabase(initialProfile);
        }
      } else if (event === "SIGNED_OUT" || (!session && event !== "INITIAL_SESSION")) {
        setUser({
          email: "guest@nexa.ai",
          fullName: "Guest User",
          isGuest: true,
          avatarUrl: "https://api.dicebear.com/7.x/initials/svg?seed=Guest",
          preferences: { primaryLanguage: "English", rememberPersonalization: true, personalizationContext: "" },
        });
        safeStorage.removeItem("nexa_user");
      }
    });

    const win = window as any;
    const processAndroidCallback = async (callbackUrl: string) => {
      if (!callbackUrl) return;
      const result = await handleAndroidAuthCallbackUrl(callbackUrl);
      if (!result.ok && result.error) {
        setAuthError(result.error);
        window.dispatchEvent(new CustomEvent("imbris-android-auth-error", { detail: result.error }));
      }
    };
    win.__handleAndroidAuthCallback = processAndroidCallback;
    if (typeof win.__pendingAndroidAuthCallback === "string" && win.__pendingAndroidAuthCallback) {
      const pendingUrl = win.__pendingAndroidAuthCallback;
      win.__pendingAndroidAuthCallback = null;
      processAndroidCallback(pendingUrl);
    }

    const unsubscribeDesktopCallback =
      typeof win.ImbrisDesktop?.onAuthCallback === "function"
        ? win.ImbrisDesktop.onAuthCallback(processAndroidCallback)
        : undefined;
    const unsubscribeDesktopCancelled =
      typeof win.ImbrisDesktop?.onAuthCancelled === "function"
        ? win.ImbrisDesktop.onAuthCancelled(() => {
            window.dispatchEvent(new CustomEvent("imbris-native-auth-cancelled"));
          })
        : undefined;

    return () => {
      if (win.__handleAndroidAuthCallback === processAndroidCallback) {
        delete win.__handleAndroidAuthCallback;
      }
      if (typeof unsubscribeDesktopCallback === "function") {
        unsubscribeDesktopCallback();
      }
      if (typeof unsubscribeDesktopCancelled === "function") {
        unsubscribeDesktopCancelled();
      }
      subscription.unsubscribe();
    };
  }, []);

  // Synchronize App States to Cache LocalStorage & Supabase
  useEffect(() => {
    if (!user) return;
    
    console.log("[Nexa AuthProvider] [LOG] User state synchronized:", user.email, "IsGuest:", user.isGuest);
    if (!user.isGuest) {
      safeStorage.setItem("nexa_user", JSON.stringify(user));
    } else {
      safeStorage.removeItem("nexa_user");
    }
    
    if (!user.isGuest && user.uid) {
      const updateProfileInSupabase = async () => {
        try {
          const profileData = {
            ...user,
            updatedAt: new Date().toISOString()
          };
          // Simultaneously synchronize to Supabase
          await syncUserProfileToSupabase(profileData);
        } catch (err) {
          console.error("[Nexa AuthProvider] [ERROR] Failed to update user profile in Supabase:", err);
        }
      };
      updateProfileInSupabase();
    }
  }, [user]);

  const logout = async () => {
    console.log("[Nexa AuthProvider] [LOG] Logging out. Clearing user session.");
    setIsAuthLoading(true);
    setAuthError(null);
    try {
      await supabase.auth.signOut();
      console.log("[Nexa AuthProvider] [LOG] Sign-out completed.");
    } catch (err: any) {
      console.error("[Nexa AuthProvider] [ERROR] Sign-out failed:", err);
      setAuthError(err.message || "Logout failed.");
    } finally {
      setIsAuthLoading(false);
    }
  };


  const updateUser = (newUser: Partial<UserProfile>) => {
    setUser((prev) => {
      if (!prev) return null;
      return { ...prev, ...newUser };
    });
  };

  const triggerActionTracking = (
    actionType: "send_message" | "complete_research" | "complete_study" | "complete_quiz" | "complete_fact_check",
    payload?: { engineId?: string; correctAnswers?: number; totalQuestions?: number },
    onBadgeUnlocked?: (badge: any) => void
  ) => {
    setUser((prevUser) => {
      if (!prevUser) return null;
      const { newState, newlyUnlocked } = trackAction(prevUser.gamification, {
        type: actionType,
        payload,
      });

      if (newlyUnlocked.length > 0 && onBadgeUnlocked) {
        setTimeout(() => {
          onBadgeUnlocked(newlyUnlocked[0]);
        }, 0);
      }

      return {
        ...prevUser,
        gamification: newState,
      };
    });
  };

  const value: AuthContextType = {
    user,
    isAuthLoading,
    authError,
    logout,
    updateUser,
    triggerActionTracking,
    setAuthError,
    setIsAuthLoading
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
