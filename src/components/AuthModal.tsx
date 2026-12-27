/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from "react";
import {
  motion,
  AnimatePresence,
  useMotionValue,
  useTransform,
  useSpring,
  useReducedMotion,
} from "motion/react";
import {
  X,
  Mail,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  ArrowLeft,
  User,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Check,
} from "lucide-react";
import { Logo } from "./Logo";
import { UserProfile } from "../types";
import {
  supabase,
  syncUserProfileToSupabase,
  getOAuthRedirectUrl,
  isNativeAppShell,
  NATIVE_APP_OAUTH_REDIRECT_URL,
} from "../utils/supabaseClient";
import { safeStorage } from "../utils/storage";

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (user: UserProfile, cloudChats?: any[]) => void;
}

type AuthMode = "sign_in" | "sign_up" | "forgot_password";
type FocusedField = "name" | "email" | "password" | null;

const REMEMBER_EMAIL_KEY = "imbris_auth_remember_email";

export function AuthModal({ isOpen, onClose }: AuthModalProps) {
  const [mode, setMode] = useState<AuthMode>("sign_in");
  const [email, setEmail] = useState(() => safeStorage.getItem(REMEMBER_EMAIL_KEY) || "");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(() =>
    Boolean(safeStorage.getItem(REMEMBER_EMAIL_KEY))
  );
  const [focusedField, setFocusedField] = useState<FocusedField>(null);
  const [loading, setLoading] = useState(false);
  const [errorFlag, setErrorFlag] = useState<React.ReactNode>("");
  const [successMsg, setSuccessMsg] = useState("");
  const [isFinePointer, setIsFinePointer] = useState(false);
  const [isInIframe] = useState(() => {
    if (isNativeAppShell()) return false;
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  });

  const prefersReducedMotion = useReducedMotion();
  const enable3DTilt = isFinePointer && !prefersReducedMotion;

  // 3D pointer tilt motion values (clamped ±6° for legibility)
  const mouseX = useMotionValue(0);
  const mouseY = useMotionValue(0);
  const rawRotateX = useTransform(mouseY, [-240, 240], [6, -6]);
  const rawRotateY = useTransform(mouseX, [-240, 240], [-6, 6]);
  const rotateX = useSpring(rawRotateX, { stiffness: 220, damping: 24, mass: 0.6 });
  const rotateY = useSpring(rawRotateY, { stiffness: 220, damping: 24, mass: 0.6 });

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(pointer: fine)");
    const update = () => setIsFinePointer(mq.matches);
    update();
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);

  useEffect(() => {
    const win = window as any;
    const onCancelled = () => {
      setLoading(false);
    };
    const onAuthError = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      if (detail) {
        setErrorFlag(detail);
      }
      setLoading(false);
    };
    win.__onAndroidAuthCancelled = onCancelled;
    window.addEventListener("imbris-native-auth-cancelled", onCancelled);
    window.addEventListener("imbris-android-auth-error", onAuthError);
    return () => {
      if (win.__onAndroidAuthCancelled === onCancelled) {
        delete win.__onAndroidAuthCancelled;
      }
      window.removeEventListener("imbris-native-auth-cancelled", onCancelled);
      window.removeEventListener("imbris-android-auth-error", onAuthError);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  const handleCardMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!enable3DTilt) return;
    const rect = e.currentTarget.getBoundingClientRect();
    mouseX.set(e.clientX - rect.left - rect.width / 2);
    mouseY.set(e.clientY - rect.top - rect.height / 2);
  };

  const handleCardMouseLeave = () => {
    mouseX.set(0);
    mouseY.set(0);
  };

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setErrorFlag("");
    setSuccessMsg("");
    setFocusedField(null);
  };

  const persistRememberPreference = (emailValue: string) => {
    if (rememberMe && emailValue.trim()) {
      safeStorage.setItem(REMEMBER_EMAIL_KEY, emailValue.trim());
    } else {
      safeStorage.removeItem(REMEMBER_EMAIL_KEY);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedEmail = email.trim();

    if (!trimmedEmail) {
      setErrorFlag("Please enter a valid email address.");
      return;
    }

    if (mode === "forgot_password") {
      setLoading(true);
      setErrorFlag("");
      setSuccessMsg("");
      try {
        const { error } = await supabase.auth.resetPasswordForEmail(trimmedEmail, {
          redirectTo: getOAuthRedirectUrl(),
        });
        if (error) throw error;
        setSuccessMsg("Password reset link sent. Check your inbox and spam folder.");
      } catch (err: any) {
        console.error("Password reset error:", err);
        setErrorFlag(
          err.message || "Could not send password reset email. Please try again."
        );
      } finally {
        setLoading(false);
      }
      return;
    }

    if (mode === "sign_up" && !fullName.trim()) {
      setErrorFlag("Please enter your full name to create your Imbris account.");
      return;
    }
    if (!password) {
      setErrorFlag("Please enter your password.");
      return;
    }

    setLoading(true);
    setErrorFlag("");
    setSuccessMsg("");

    try {
      if (mode === "sign_up") {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
          options: {
            data: {
              full_name: fullName.trim(),
            },
          },
        });
        if (signUpError) throw signUpError;

        if (data.user) {
          await syncUserProfileToSupabase({
            uid: data.user.id,
            email: trimmedEmail,
            fullName: fullName.trim(),
            isGuest: false,
          });
        }
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        });
        if (signInError) throw signInError;
      }

      persistRememberPreference(trimmedEmail);
      setLoading(false);
      onClose();
    } catch (err: any) {
      console.error("Auth submit error:", err);
      setErrorFlag(
        err.message || "Authentication failed. Please verify your credentials."
      );
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setLoading(true);
    setErrorFlag("");
    setSuccessMsg("");

    try {
      if (isNativeAppShell()) {
        const { data, error } = await supabase.auth.signInWithOAuth({
          provider: "google",
          options: {
            redirectTo: NATIVE_APP_OAUTH_REDIRECT_URL,
            skipBrowserRedirect: true,
          },
        });
        if (error) throw error;
        const win = window as any;
        if (
          data?.url &&
          win.ImbrisAndroid &&
          typeof win.ImbrisAndroid.openAuthTab === "function"
        ) {
          win.ImbrisAndroid.openAuthTab(data.url);
          return;
        }
        if (
          data?.url &&
          win.ImbrisDesktop &&
          typeof win.ImbrisDesktop.openAuthUrl === "function"
        ) {
          win.ImbrisDesktop.openAuthUrl(data.url);
          return;
        }
        if (data?.url) {
          window.location.assign(data.url);
          return;
        }
        throw new Error("Could not start Google authentication URL.");
      }

      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: getOAuthRedirectUrl(),
        },
      });
      if (error) throw error;
    } catch (err: any) {
      console.error("Supabase Google Sign-In failed:", err);
      setErrorFlag(err.message || "Google authentication failed. Please try again.");
      setLoading(false);
    }
  };

  const heading =
    mode === "sign_up"
      ? "Create your account"
      : mode === "forgot_password"
      ? "Reset password"
      : "Welcome back";

  const subheading =
    mode === "sign_up"
      ? "Sync chats, spaces, and studio projects across devices."
      : mode === "forgot_password"
      ? "Enter your email and we will send you a reset link."
      : "Sign in to continue to Imbris.";

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          id="nexa-auth-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="imbris-auth-heading"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 dark:bg-[#070B14]/75 backdrop-blur-sm select-none"
        >
          {/* Ambient muted terracotta backdrop wash */}
          <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
            <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-[520px] h-[320px] rounded-full bg-[#C96A3D]/[0.08] dark:bg-[#C96A3D]/[0.12] blur-[90px]" />
          </div>

          <div
            className="relative w-full max-w-[430px] max-h-[94vh] flex items-center justify-center"
            style={enable3DTilt ? { perspective: 1200 } : undefined}
            onClick={(e) => e.stopPropagation()}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 8 }}
              transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
              onMouseMove={handleCardMouseMove}
              onMouseLeave={handleCardMouseLeave}
              style={
                enable3DTilt
                  ? { rotateX, rotateY, transformStyle: "preserve-3d" }
                  : undefined
              }
              className="relative w-full rounded-[26px] p-[1px] bg-slate-200/90 dark:bg-white/[0.1] shadow-[0_24px_60px_-20px_rgba(15,23,42,0.3)] dark:shadow-[0_28px_70px_-18px_rgba(0,0,0,0.75)] overflow-hidden"
            >
              {/* Traveling terracotta light-beam borders (respects reduced motion) */}
              {!prefersReducedMotion && (
                <div className="pointer-events-none absolute inset-0 rounded-[26px] overflow-hidden" aria-hidden="true">
                  <motion.div
                    className="absolute top-0 left-0 h-[2px] w-[45%] bg-gradient-to-r from-transparent via-[#C96A3D]/80 to-transparent"
                    animate={{ left: ["-45%", "100%"] }}
                    transition={{ duration: 3.6, ease: "easeInOut", repeat: Infinity, repeatDelay: 0.8 }}
                  />
                  <motion.div
                    className="absolute top-0 right-0 w-[2px] h-[45%] bg-gradient-to-b from-transparent via-[#DF8552]/70 to-transparent"
                    animate={{ top: ["-45%", "100%"] }}
                    transition={{ duration: 3.6, ease: "easeInOut", repeat: Infinity, repeatDelay: 0.8, delay: 0.9 }}
                  />
                  <motion.div
                    className="absolute bottom-0 right-0 h-[2px] w-[45%] bg-gradient-to-l from-transparent via-[#C96A3D]/80 to-transparent"
                    animate={{ right: ["-45%", "100%"] }}
                    transition={{ duration: 3.6, ease: "easeInOut", repeat: Infinity, repeatDelay: 0.8, delay: 1.8 }}
                  />
                  <motion.div
                    className="absolute bottom-0 left-0 w-[2px] h-[45%] bg-gradient-to-t from-transparent via-[#DF8552]/70 to-transparent"
                    animate={{ bottom: ["-45%", "100%"] }}
                    transition={{ duration: 3.6, ease: "easeInOut", repeat: Infinity, repeatDelay: 0.8, delay: 2.7 }}
                  />
                </div>
              )}

              {/* Card Body */}
              <div
                className="relative w-full max-h-[92vh] overflow-y-auto rounded-[25px] bg-white/95 dark:bg-[#11192E]/95 backdrop-blur-xl px-6 py-6 sm:px-7 sm:py-7"
                style={{ scrollbarWidth: "thin" }}
              >
                {/* Close button */}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close sign in dialog"
                  className="absolute top-4 right-4 w-9 h-9 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
                >
                  <X className="w-4.5 h-4.5" />
                </button>

                {/* Header */}
                <div className="mb-5 pr-8">
                  <div className="mb-3.5">
                    <Logo size={36} showText={true} textClass="text-xl font-bold" animate={false} />
                  </div>
                  <h2
                    id="imbris-auth-heading"
                    className="text-[22px] font-semibold tracking-tight text-slate-900 dark:text-white leading-tight"
                  >
                    {heading}
                  </h2>
                  <p className="mt-1 text-[13px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {subheading}
                  </p>
                </div>

                {/* Sign In / Sign Up segmented toggle with animated layoutId */}
                {mode !== "forgot_password" && (
                  <div className="relative grid grid-cols-2 p-1 rounded-xl bg-slate-100/90 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/[0.06] mb-5">
                    {(["sign_in", "sign_up"] as const).map((tab) => {
                      const active = mode === tab;
                      return (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => switchMode(tab)}
                          className={`relative z-10 min-h-[36px] rounded-lg text-[12.5px] font-semibold transition-colors cursor-pointer ${
                            active
                              ? "text-slate-900 dark:text-white"
                              : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                          }`}
                        >
                          {active && (
                            <motion.span
                              layoutId="imbris-auth-mode-tab"
                              transition={{ type: "spring", stiffness: 420, damping: 32 }}
                              className="absolute inset-0 -z-10 rounded-lg bg-white dark:bg-[#1a243d] border border-slate-200/80 dark:border-white/[0.08] shadow-xs"
                            />
                          )}
                          {tab === "sign_in" ? "Sign In" : "Create Account"}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Error & Success Feedback */}
                <AnimatePresence mode="wait">
                  {errorFlag && (
                    <motion.div
                      key="auth-error"
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.16 }}
                      role="alert"
                      className="mb-4 flex items-start gap-2.5 text-[12.5px] font-medium text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/35 px-3.5 py-2.5 rounded-xl border border-rose-200/80 dark:border-rose-500/25 select-text"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span className="leading-snug">{errorFlag}</span>
                    </motion.div>
                  )}
                  {successMsg && (
                    <motion.div
                      key="auth-success"
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.16 }}
                      role="status"
                      className="mb-4 flex items-start gap-2.5 text-[12.5px] font-medium text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/35 px-3.5 py-2.5 rounded-xl border border-emerald-200/80 dark:border-emerald-500/25 select-text"
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                      <span className="leading-snug">{successMsg}</span>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Form */}
                <form onSubmit={handleEmailSubmit} className="space-y-3.5">
                  <AnimatePresence initial={false}>
                    {mode === "sign_up" && (
                      <motion.div
                        key="fullname-field"
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.18 }}
                        className="overflow-hidden"
                      >
                        <label
                          htmlFor="imbris-auth-name"
                          className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5"
                        >
                          Full Name
                        </label>
                        <div className="relative rounded-xl">
                          {focusedField === "name" && (
                            <motion.div
                              layoutId="auth-input-focus"
                              transition={{ type: "spring", stiffness: 420, damping: 32 }}
                              className="pointer-events-none absolute -inset-[2px] rounded-[13px] bg-[#C96A3D]/15 dark:bg-[#C96A3D]/20"
                            />
                          )}
                          <div className="relative">
                            <User
                              className={`absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 transition-colors ${
                                focusedField === "name"
                                  ? "text-[#C96A3D]"
                                  : "text-slate-400"
                              }`}
                            />
                            <input
                              id="imbris-auth-name"
                              type="text"
                              required={mode === "sign_up"}
                              autoComplete="name"
                              placeholder="Enter your name"
                              value={fullName}
                              onChange={(e) => setFullName(e.target.value)}
                              onFocus={() => setFocusedField("name")}
                              onBlur={() => setFocusedField(null)}
                              className="relative w-full min-h-[44px] text-[14px] py-2.5 pl-10 pr-4 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50/70 dark:bg-[#0E1628]/80 focus:bg-white dark:focus:bg-[#0E1628] focus:border-[#C96A3D] dark:focus:border-[#C96A3D] outline-none text-slate-900 dark:text-white placeholder:text-slate-400 transition-colors select-text"
                            />
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Email */}
                  <div>
                    <label
                      htmlFor="imbris-auth-email"
                      className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5"
                    >
                      Email Address
                    </label>
                    <div className="relative rounded-xl">
                      {focusedField === "email" && (
                        <motion.div
                          layoutId="auth-input-focus"
                          transition={{ type: "spring", stiffness: 420, damping: 32 }}
                          className="pointer-events-none absolute -inset-[2px] rounded-[13px] bg-[#C96A3D]/15 dark:bg-[#C96A3D]/20"
                        />
                      )}
                      <div className="relative">
                        <Mail
                          className={`absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 transition-colors ${
                            focusedField === "email"
                              ? "text-[#C96A3D]"
                              : "text-slate-400"
                          }`}
                        />
                        <input
                          id="imbris-auth-email"
                          type="email"
                          required
                          autoComplete="username email"
                          placeholder="you@example.com"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          onFocus={() => setFocusedField("email")}
                          onBlur={() => setFocusedField(null)}
                          className="relative w-full min-h-[44px] text-[14px] py-2.5 pl-10 pr-4 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50/70 dark:bg-[#0E1628]/80 focus:bg-white dark:focus:bg-[#0E1628] focus:border-[#C96A3D] dark:focus:border-[#C96A3D] outline-none text-slate-900 dark:text-white placeholder:text-slate-400 transition-colors select-text"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Password */}
                  {mode !== "forgot_password" && (
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label
                          htmlFor="imbris-auth-password"
                          className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider"
                        >
                          Password
                        </label>
                        {mode === "sign_in" && (
                          <button
                            type="button"
                            onClick={() => switchMode("forgot_password")}
                            className="text-[11.5px] font-medium text-[#C96A3D] dark:text-[#DF8552] hover:underline cursor-pointer"
                          >
                            Forgot password?
                          </button>
                        )}
                      </div>
                      <div className="relative rounded-xl">
                        {focusedField === "password" && (
                          <motion.div
                            layoutId="auth-input-focus"
                            transition={{ type: "spring", stiffness: 420, damping: 32 }}
                            className="pointer-events-none absolute -inset-[2px] rounded-[13px] bg-[#C96A3D]/15 dark:bg-[#C96A3D]/20"
                          />
                        )}
                        <div className="relative">
                          <Lock
                            className={`absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 transition-colors ${
                              focusedField === "password"
                                ? "text-[#C96A3D]"
                                : "text-slate-400"
                            }`}
                          />
                          <input
                            id="imbris-auth-password"
                            type={showPassword ? "text" : "password"}
                            required
                            autoComplete={
                              mode === "sign_up" ? "new-password" : "current-password"
                            }
                            placeholder="••••••••"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            onFocus={() => setFocusedField("password")}
                            onBlur={() => setFocusedField(null)}
                            className="relative w-full min-h-[44px] text-[14px] py-2.5 pl-10 pr-11 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50/70 dark:bg-[#0E1628]/80 focus:bg-white dark:focus:bg-[#0E1628] focus:border-[#C96A3D] dark:focus:border-[#C96A3D] outline-none text-slate-900 dark:text-white placeholder:text-slate-400 transition-colors select-text"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((prev) => !prev)}
                            aria-label={showPassword ? "Hide password" : "Show password"}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
                          >
                            {showPassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Remember Me row */}
                  {mode === "sign_in" && (
                    <div className="flex items-center justify-between pt-0.5">
                      <label className="inline-flex items-center gap-2 cursor-pointer group">
                        <span className="relative flex items-center justify-center">
                          <input
                            type="checkbox"
                            checked={rememberMe}
                            onChange={(e) => setRememberMe(e.target.checked)}
                            className="sr-only"
                          />
                          <span
                            className={`w-4 h-4 rounded-[5px] border flex items-center justify-center transition-colors ${
                              rememberMe
                                ? "bg-[#C96A3D] border-[#C96A3D] text-white"
                                : "bg-white dark:bg-[#0E1628] border-slate-300 dark:border-white/[0.18] group-hover:border-[#C96A3D]/60"
                            }`}
                          >
                            {rememberMe && <Check className="w-3 h-3 stroke-[3]" />}
                          </span>
                        </span>
                        <span className="text-[12.5px] text-slate-600 dark:text-slate-400 group-hover:text-slate-800 dark:group-hover:text-slate-200 transition-colors">
                          Remember me
                        </span>
                      </label>
                    </div>
                  )}

                  {/* Submit Button */}
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full min-h-[44px] mt-2 flex items-center justify-center gap-2 rounded-xl bg-[#C96A3D] hover:bg-[#B85E33] text-white text-[13.5px] font-semibold shadow-sm transition-all active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#11192E]"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>
                          {mode === "sign_up"
                            ? "Creating account..."
                            : mode === "forgot_password"
                            ? "Sending reset link..."
                            : "Signing in..."}
                        </span>
                      </>
                    ) : (
                      <>
                        <span>
                          {mode === "sign_up"
                            ? "Create Imbris Account"
                            : mode === "forgot_password"
                            ? "Send Reset Link"
                            : "Sign In"}
                        </span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </form>

                {/* Back to Sign In link for forgot_password */}
                {mode === "forgot_password" ? (
                  <div className="mt-4 text-center">
                    <button
                      type="button"
                      onClick={() => switchMode("sign_in")}
                      className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Back to Sign In</span>
                    </button>
                  </div>
                ) : (
                  <>
                    {/* Divider */}
                    <div className="relative my-5 flex items-center justify-center select-none">
                      <div className="w-full border-t border-slate-200/80 dark:border-white/[0.08]" />
                      <span className="absolute px-3 text-[10.5px] font-semibold uppercase tracking-widest text-slate-400 bg-white dark:bg-[#11192E]">
                        or continue with
                      </span>
                    </div>

                    {/* Google OAuth Button */}
                    <button
                      type="button"
                      onClick={handleGoogleSignIn}
                      disabled={loading}
                      className="w-full min-h-[44px] flex items-center justify-center gap-2.5 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white hover:bg-slate-50 dark:bg-[#0E1628]/80 dark:hover:bg-[#17223a] text-slate-800 dark:text-slate-100 text-[13.5px] font-semibold transition-colors disabled:opacity-60 cursor-pointer active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C96A3D]"
                    >
                      <svg className="w-4.5 h-4.5 shrink-0" viewBox="0 0 24 24" fill="none">
                        <path
                          d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                          fill="#4285F4"
                        />
                        <path
                          d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                          fill="#34A853"
                        />
                        <path
                          d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22s.81-.63.81-.63z"
                          fill="#FBBC05"
                        />
                        <path
                          d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                          fill="#EA4335"
                        />
                      </svg>
                      <span>Continue with Google</span>
                    </button>

                    {/* Footer Mode Switch */}
                    <p className="mt-4 text-center text-[12.5px] text-slate-500 dark:text-slate-400">
                      {mode === "sign_up" ? (
                        <>
                          Already have an account?{" "}
                          <button
                            type="button"
                            onClick={() => switchMode("sign_in")}
                            className="font-semibold text-[#C96A3D] dark:text-[#DF8552] hover:underline cursor-pointer"
                          >
                            Sign in
                          </button>
                        </>
                      ) : (
                        <>
                          New to Imbris?{" "}
                          <button
                            type="button"
                            onClick={() => switchMode("sign_up")}
                            className="font-semibold text-[#C96A3D] dark:text-[#DF8552] hover:underline cursor-pointer"
                          >
                            Create an account
                          </button>
                        </>
                      )}
                    </p>
                  </>
                )}

                {isInIframe && (
                  <div className="mt-4 px-3.5 py-2.5 rounded-xl bg-amber-500/10 dark:bg-amber-500/[0.07] border border-amber-500/20 text-left select-text">
                    <p className="text-[11.5px] text-amber-800 dark:text-amber-300 font-semibold mb-0.5">
                      Preview Mode Notice
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                      Google Sign-In may be blocked inside an embedded preview frame. Open in a new tab or sign in with email and password above.
                    </p>
                  </div>
                )}

                <p className="mt-4 text-center text-[11px] text-slate-400 dark:text-slate-500 leading-relaxed">
                  By continuing, you agree to Imbris&apos;s privacy &amp; security policies.
                </p>
              </div>
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
