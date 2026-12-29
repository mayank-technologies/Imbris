/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback, lazy, Suspense } from "react";
import { Analytics } from "@vercel/analytics/react";
import {
  safeFetchJson,
  safeParseJsonResponse,
  consumeChatResponse,
  formatChatErrorMarkdown,
  fetchWithTransientRetry,
  isTransientFetchNetworkError,
  getAuthHeaders,
  getSupabaseBearerToken,
  ChatResponsePayload,
} from "./utils/safeFetch";
import { dedupeById, getSortableMessageTime, mergeAndSortMessages } from "./utils/messageSync";
import {
  Sparkles,
  Search,
  BookOpen,
  CheckCircle,
  Feather,
  Brain,
  Trash2,
  Bookmark,
  FileText,
  Clock,
  Briefcase,
  HelpCircle,
  Database,
  Cpu,
  RefreshCw,
  Send,
  Plus,
  Compass,
  Image,
  Camera,
  Mic,
  MicOff,
  Lock,
  X,
  ShieldCheck,
  Trophy,
  Award,
  MoreVertical,
  ThumbsUp,
  AlertTriangle,
  Square,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FolderKanban,
  Sliders,
  Check,
  Film,
  ListCollapse,
  Table2,
  Shapes,
  PanelRightOpen,
  Maximize2,
  Minimize2,
  Loader2,
  GraduationCap,
  Clapperboard,
  Flame,
  Slash,
  GitFork,
  CornerDownRight,
  ListChecks,
  Columns2,
  AudioLines,
  Zap,
  LayoutGrid,
  Upload,
  ArrowUp,
  Code2,
} from "lucide-react";
import {
  ChatSession,
  UserProfile,
  AppSettings,
  AdminMetrics,
  Message,
  MessageVideoGeneration,
  MessageImageGeneration,
  StudyExamPreset,
  StudyGoalProfile,
  StudyCoachOptions,
  StudyPack,
  ReelPlatform,
  ReelDurationSec,
  ReelTone,
  ReelStudioOptions,
  ReelProject,
  NexaEngineId,
  SearchHistoryItem,
  CanvasArtifact,
  ProjectSpace,
  MediaLibraryState,
  LibraryImageItem,
  LibraryVideoItem,
  ImageFormatHint,
  ImageGenerationAspectRatio,
  ImageGenerationOptions,
  ImageQualityTier,
  ImageEnginePreference,
  VideoFormatHint,
  CinematicVideoAspectRatio,
  CinematicVideoDuration,
  CinematicVideoOptions,
  CinematicVideoQuality,
  MemoryCategory,
  UserMemoryItem,
  SmartToolbarPrefs,
  PastedSnippet,
  MessageBranch,
  SlashPromptItem,
  SelectionQuote,
  WritingStylePresetId,
  CustomWritingStyle,
  RoutingProfile,
  CompareOption,
  CustomPersonaItem,
  PdfDocument,
  PdfDocumentAccent,
  PdfDocumentLayout,
  SavedWorkspaceItem,
} from "./types";
import { useAuth } from "./context/AuthContext";
import { SplashScreen } from "./components/SplashScreen";
import { Logo } from "./components/Logo";
import { Navbar } from "./components/Navbar";
import { motion, AnimatePresence } from "motion/react";
import { Sidebar } from "./components/Sidebar";
import { SuggestedPrompts } from "./components/SuggestedPrompts";
import { OnboardingTutorial } from "./components/OnboardingTutorial";
import { AuthModal } from "./components/AuthModal";
import type { SettingsSectionId } from "./components/SettingsModal";
import { DocPreview, type DocumentAttachment } from "./components/DocPreview";
import { MessageList } from "./components/MessageList";
import {
  ChatContentDrawer,
  extractChatContentItems,
} from "./components/ChatContentDrawer";
import { revokeCachedVideoUrl } from "./components/VideoGenerationCard";
import { playNeuralVoice, stopNeuralVoice } from "./utils/neuralVoicePlayer";
import { DEFAULT_NEURAL_VOICE_ID, DEFAULT_VOICE_LANGUAGE } from "./utils/voiceCatalog";
import { SlashCommandPalette } from "./components/SlashCommandPalette";
import { ReasoningEffortSelector } from "./components/ReasoningEffortSelector";
import { PersonaChipSelector } from "./components/PersonaChipSelector";
import {
  SaveToSpaceModal,
  type SaveToSpaceRequest,
} from "./components/SaveToSpacePopover";
import type { SelectionQuickAction } from "./components/SelectionActionPopover";
import {
  getAllSlashPrompts,
  hydrateCustomPromptsFromAccount,
  loadCustomPromptsLocal,
  matchLeadingSlashQuery,
  syncCustomPromptsToAccount,
} from "./utils/promptLibraryStorage";
import {
  buildCompactSummaryPrompt,
  estimateContextUsage,
  formatCompactTokens,
} from "./utils/contextMetrics";
import {
  buildPastedSnippet,
  composePromptWithPastedSnippets,
  parseThinkingContent,
  resolveEnableThinking,
  shouldAutoConvertPaste,
  type ThinkingPreference,
} from "./utils/thinkingParser";

import { parseMarkdownToPdfDocument } from "./utils/pdfDocumentBuilder";

// On-demand lazy-loaded heavy views and modals for faster initial load
const SettingsModal = lazy(() => import("./components/SettingsModal").then((m) => ({ default: m.SettingsModal })));
const CanvasWorkspace = lazy(() => import("./components/CanvasWorkspace").then((m) => ({ default: m.CanvasWorkspace })));
const PdfStudioModal = lazy(() => import("./components/PdfStudioModal"));
const IncognitoWorkspace = lazy(() => import("./components/IncognitoWorkspace").then((m) => ({ default: m.IncognitoWorkspace })));
const AdminDashboard = lazy(() => import("./components/AdminDashboard").then((m) => ({ default: m.AdminDashboard })));
const StudyModeCenter = lazy(() => import("./components/StudyModeCenter").then((m) => ({ default: m.StudyModeCenter })));
const WritingAssistantCenter = lazy(() => import("./components/WritingAssistantCenter").then((m) => ({ default: m.WritingAssistantCenter })));
const CameraModal = lazy(() => import("./components/CameraModal").then((m) => ({ default: m.CameraModal })));
const PermissionsModal = lazy(() => import("./components/PermissionsModal").then((m) => ({ default: m.PermissionsModal })));
const PremiumModal = lazy(() => import("./components/PremiumModal").then((m) => ({ default: m.PremiumModal })));
const FeedbackModal = lazy(() => import("./components/FeedbackModal").then((m) => ({ default: m.FeedbackModal })));
const AboutModal = lazy(() => import("./components/AboutModal").then((m) => ({ default: m.AboutModal })));
const RecentlyDeleted = lazy(() => import("./components/RecentlyDeleted").then((m) => ({ default: m.RecentlyDeleted })));
const ShareModal = lazy(() => import("./components/ShareModal").then((m) => ({ default: m.ShareModal })));
const JoinModal = lazy(() => import("./components/JoinModal").then((m) => ({ default: m.JoinModal })));
const ArchiveView = lazy(() => import("./components/ArchiveView").then((m) => ({ default: m.ArchiveView })));
const LibraryView = lazy(() => import("./components/LibraryView").then((m) => ({ default: m.LibraryView })));
const ChatSearchModal = lazy(() => import("./components/ChatSearchModal").then((m) => ({ default: m.ChatSearchModal })));
const SpaceModal = lazy(() => import("./components/SpaceModal").then((m) => ({ default: m.SpaceModal })));
const MemoryManagerModal = lazy(() => import("./components/MemoryManagerModal").then((m) => ({ default: m.MemoryManagerModal })));
const WorkspacesHubModal = lazy(() => import("./components/WorkspacesHubModal").then((m) => ({ default: m.WorkspacesHubModal })));
const PastedSnippetModal = lazy(() => import("./components/PastedSnippetModal").then((m) => ({ default: m.PastedSnippetModal })));
const PromptLibraryModal = lazy(() => import("./components/PromptLibraryModal").then((m) => ({ default: m.PromptLibraryModal })));
const WritingStyleModal = lazy(() => import("./components/WritingStyleModal").then((m) => ({ default: m.WritingStyleModal })));
const LiveVoiceCameraModal = lazy(() => import("./components/LiveVoiceCameraModal").then((m) => ({ default: m.LiveVoiceCameraModal })));

const LazyPanelFallback = (
  <div className="flex-1 flex items-center justify-center p-8 text-slate-400">
    <Loader2 className="w-5 h-5 animate-spin text-[#C96A3D]" />
  </div>
);

import {
  WRITING_STYLE_PRESETS,
  loadCustomStyles,
  loadActiveStyleChoice,
  saveActiveStyleChoice,
  syncCustomStylesToAccount,
  hydrateCustomStylesFromAccount,
} from "./utils/writingStylesStorage";
import { parsePlanContent } from "./utils/planParser";
import { stripFollowUpMarker } from "./utils/followUpParser";
import {
  clearUnreadTabAlertTitle,
  getModeAlertTitle,
  makeAlertPreviewText,
  setUnreadTabAlertTitle,
  showDesktopCompletionNotification,
} from "./utils/backgroundAlerts";
import { OfflineIndicator } from "./components/OfflineIndicator";
import { MobilePWAInstallBanner } from "./components/PWAInstallButton";
import { AndroidAppReturnBanner } from "./components/AndroidAppReturnBanner";
import { supabase, isFetchOrNetworkError, syncChatToSupabase, syncMessageToSupabase, fetchChatsFromSupabase, fetchAllChatsWithMessagesFromSupabase, fetchDeletedChatsFromSupabase, fetchMessagesFromSupabase, deleteChatFromSupabase, deleteMessageFromSupabase, updateChatPinStatusInSupabase, softDeleteChatInSupabase, restoreChatInSupabase, getOAuthRedirectUrl, isNativeAppShell } from "./utils/supabaseClient";
import { safeStorage, copyToClipboard } from "./utils/storage";
import {
  uploadChatAttachment,
  ALLOWED_VIDEO_EXTENSIONS,
  MAX_ATTACHMENT_SIZE_BYTES,
} from "./utils/storageService";
import {
  loadSpacesForUser,
  saveSpacesForUser,
  loadChatSpaceBindings,
  saveChatSpaceBindings,
  buildSpaceContextPayload,
  createSpaceDocFromText,
  sortSpaceDocsByPriority,
} from "./utils/spaceStorage";
import {
  loadMemoriesForUser,
  saveMemoriesForUser,
  loadSmartToolbarPrefs,
  saveSmartToolbarPrefs,
  buildMemoryPayloadItems,
  inferMemoryCategory,
  extractMemoryDraftFromMessage,
} from "./utils/memoryStorage";
import {
  createEmptyLibraryState,
  loadLibraryForUser,
  saveLibraryForUser,
  hydrateLibraryFromSessions,
  addLibraryImageToState,
  addLibraryVideoToState,
  updateLibraryVideoMimeInState,
  deleteLibraryImageFromState,
  deleteLibraryVideoFromState,
  upsertLibraryStudyPack,
  deleteLibraryStudyPack,
  upsertLibraryReelProject,
  deleteLibraryReelProject,
} from "./utils/libraryStorage";
import {
  createDefaultStudyGoal,
  getDaysRemaining,
  loadStudyGoalForUser,
  recordCardReviewInGoal,
  saveStudyGoalForUser,
} from "./utils/studyCoachStorage";
import { isPremiumUser } from "./utils/premium";
import { FEATURE_FLAGS } from "./config/featureFlags";
import { soundManager, playUiSound } from "./utils/sounds";
import { diagnoseSharedSessionFetch } from "./utils/sharedDiagnostic";
import {
  buildArtifactId,
  extractArtifactsFromMessages,
  extractArtifactTitle,
  isAutoOpenableArtifact,
} from "./utils/canvasArtifacts";

function normalizeChatMode(mode?: string): ChatSession["mode"] {
  if (
    mode === "research" ||
    mode === "study" ||
    mode === "factcheck" ||
    mode === "writing" ||
    mode === "quiz" ||
    (mode === "video" && FEATURE_FLAGS.VIDEO_STUDIO_ENABLED) ||
    (mode === "image" && FEATURE_FLAGS.IMAGE_STUDIO_ENABLED) ||
    mode === "coach" ||
    mode === "reels" ||
    mode === "builder" ||
    mode === "agent" ||
    mode === "pdf"
  ) {
    return mode;
  }
  return "general";
}

function isTransientOrErrorContent(content?: string): boolean {
  const trimmed = (content || "").trim();
  if (!trimmed) return true;
  return (
    trimmed === "⏳ *Regenerating response...*" ||
    trimmed.startsWith("### 🔴 System Alert") ||
    trimmed.startsWith("### 🔴 Connection Error")
  );
}

function buildFeedMessages(msgs: Message[], maxTurns = 24): Message[] {
  const cleaned: Message[] = [];
  let prevId: string | null = null;
  for (const m of msgs) {
    if (!m) continue;
    if (m.id && m.id === prevId) continue;
    if (m.role === "assistant" && isTransientOrErrorContent(m.content)) {
      continue;
    }
    prevId = m.id || null;
    cleaned.push(m);
  }
  const sliced = cleaned.slice(-maxTurns);
  return sliced.map((msg, i) => {
    let nextMsg = msg;
    if (msg.role === "user" && msg.pastedSnippets && msg.pastedSnippets.length > 0) {
      nextMsg = {
        ...nextMsg,
        content: composePromptWithPastedSnippets(msg.content, msg.pastedSnippets),
      };
    }
    if (!nextMsg.attachment) return nextMsg;
    if (!nextMsg.attachment.unreadableReason && i >= sliced.length - 2) {
      return nextMsg;
    }
    const { dataUrl: _omitted, ...lightAttachment } = nextMsg.attachment;
    return {
      ...nextMsg,
      attachment: lightAttachment,
    };
  });
}

function buildOtherSessionsContext(
  allSessions: ChatSession[],
  activeChatId: string,
  activeUser: any
) {
  const activeEmail =
    activeUser && !activeUser.isGuest && typeof activeUser.email === "string"
      ? activeUser.email.toLowerCase()
      : null;

  return allSessions
    .filter((s) => {
      if (!s || s.id === activeChatId || s.isDeleted || s.isArchived) return false;
      if (!Array.isArray(s.messages) || s.messages.length === 0) return false;
      const sessionEmail = typeof s.userEmail === "string" ? s.userEmail.toLowerCase() : "";
      if (activeEmail) {
        return !sessionEmail || sessionEmail === activeEmail;
      }
      return !sessionEmail || sessionEmail === "guest@nexa.ai";
    })
    .slice(0, 4)
    .map((s) => ({
      id: s.id,
      title: s.title,
      mode: s.mode,
      messages: s.messages
        .filter((m) => !isTransientOrErrorContent(m.content))
        .slice(-3)
        .map((m) => ({ role: m.role, content: (m.content || "").slice(0, 600) })),
    }))
    .filter((s) => s.messages.length > 0);
}

function GoogleAuthBridgeView() {
  const [status, setStatus] = useState<"connecting" | "success" | "error">("connecting");
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    const handleAuth = async () => {
      try {
        const { error } = await supabase.auth.signInWithOAuth({
          provider: "google",
          options: {
            redirectTo: getOAuthRedirectUrl()
          }
        });
        if (error) throw error;
        console.log("[Nexa Google Bridge View] Successfully initiated Supabase Google OAuth");
        setStatus("success");
        setTimeout(() => {
          window.close();
        }, 1500);
      } catch (err: any) {
        console.error("[Nexa Google Bridge View] Auth failed:", err);
        setStatus("error");
        setErrorMessage(err.message || "Unknown authentication error.");
      }
    };
    handleAuth();
  }, []);

  return (
    <div className="min-h-screen bg-[#0a0f1d] text-white flex flex-col items-center justify-center p-6 font-sans">
      <div className="w-full max-w-md bg-[#262624] rounded-3xl p-8 border border-slate-800 shadow-2xl text-center space-y-6">
        <div className="flex justify-center">
          <Logo size={48} showText={true} textClass="text-3xl font-bold" animate={true} onDark={true} />
        </div>

        {status === "connecting" && (
          <div className="space-y-4">
            <div className="flex justify-center">
              <div className="w-12 h-12 border-4 border-[#C96A3D] border-t-transparent rounded-full animate-spin" />
            </div>
            <h2 className="text-xl font-bold text-slate-100">Connecting Google Account</h2>
            <p className="text-sm text-slate-400 leading-relaxed">
              Establishing a secure connection with Google Auth services. Please sign in using the emerging prompt.
            </p>
          </div>
        )}

        {status === "success" && (
          <div className="space-y-4">
            <div className="mx-auto flex items-center justify-center w-16 h-16 bg-emerald-500/10 rounded-full border border-emerald-500/20">
              <svg className="w-8 h-8 text-emerald-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <h2 className="text-xl font-bold text-emerald-400">Authentication Successful!</h2>
            <p className="text-sm text-slate-400 leading-relaxed">
              Your Google Account is now securely linked. This bridge window will close automatically in a moment.
            </p>
          </div>
        )}

        {status === "error" && (
          <div className="space-y-4">
            <div className="mx-auto flex items-center justify-center w-16 h-16 bg-rose-500/10 rounded-full border border-rose-500/20">
              <svg className="w-8 h-8 text-rose-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </div>
            <h2 className="text-xl font-bold text-rose-400">Authentication Failed</h2>
            <p className="text-sm text-slate-400 leading-relaxed">
              We couldn't connect your Google Account.
            </p>
            <div className="text-xs bg-rose-500/5 border border-rose-500/10 p-3 rounded-xl text-rose-300 font-mono text-left max-h-24 overflow-y-auto">
              {errorMessage}
            </div>
            <div className="pt-2 flex flex-col gap-2">
              <button
                onClick={async () => {
                  try {
                    setStatus("connecting");
                    setErrorMessage("");
                    const { error } = await supabase.auth.signInWithOAuth({
                      provider: "google",
                      options: {
                        redirectTo: getOAuthRedirectUrl()
                      }
                    });
                    if (error) throw error;
                    setStatus("success");
                    setTimeout(() => window.close(), 1500);
                  } catch (err: any) {
                    setStatus("error");
                    setErrorMessage(err.message || "Retry authentication failed.");
                  }
                }}
                className="w-full bg-[#C96A3D] hover:bg-[#b0582e] text-white font-semibold py-2.5 rounded-xl transition-colors text-sm"
              >
                Try Again
              </button>
              <button
                onClick={() => window.close()}
                className="w-full bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold py-2.5 rounded-xl transition-colors text-sm"
              >
                Close Window
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function App() {
  // Check if this is the Google Auth Bridge popup window
  const isGoogleAuthBridge = window.location.search.includes("google_auth_trigger=true");

  if (isGoogleAuthBridge) {
    return <GoogleAuthBridgeView />;
  }

  const { user, isAuthLoading, logout, updateUser, triggerActionTracking: contextTriggerActionTracking } = useAuth();
  const inNativeShell = isNativeAppShell();
  const [showSplash, setShowSplash] = useState(!inNativeShell);
  const [splashTimerDone, setSplashTimerDone] = useState(inNativeShell);
  const [showOnboarding, setShowOnboarding] = useState(false);

  useEffect(() => {
    if (splashTimerDone && !isAuthLoading) {
      console.log("[Nexa Client] [LOG] Splash timer completed and auth loading finished. Exiting splash screen...");
      setShowSplash(false);
      (async () => {
        const { data: { session } } = await supabase.auth.getSession();
        console.log("SESSION EXISTS:", !!session);
        console.log("AUTH USER ID:", session?.user?.id);
        console.log("AUTH EMAIL:", session?.user?.email);
      })();
    }
  }, [splashTimerDone, isAuthLoading]);

  useEffect(() => {
    if (!showSplash) {
      const tourCompleted = safeStorage.getItem("nexa-tour-completed");
      if (tourCompleted !== "true") {
        setShowOnboarding(true);
      }
    }
  }, [showSplash]);

  const [activeMode, setActiveMode] = useState<ChatSession["mode"]>("general");
  const [imageFormatHint, setImageFormatHint] = useState<ImageFormatHint>("auto");
  const [imageOptions, setImageOptions] = useState<ImageGenerationOptions>(() => {
    try {
      const saved = safeStorage.getItem("imbris-image-options");
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          aspectRatio:
            parsed.aspectRatio === "16:9" ||
            parsed.aspectRatio === "4:3" ||
            parsed.aspectRatio === "3:4" ||
            parsed.aspectRatio === "1:1"
              ? parsed.aspectRatio
              : "1:1",
          quality:
            parsed.quality === "standard" ||
            parsed.quality === "high" ||
            parsed.quality === "hd"
              ? parsed.quality
              : "high",
          transparent: Boolean(parsed.transparent),
          enginePreference:
            parsed.enginePreference === "neural" ||
            parsed.enginePreference === "code" ||
            parsed.enginePreference === "auto"
              ? parsed.enginePreference
              : "auto",
        };
      }
    } catch {}
    return {
      aspectRatio: "1:1",
      quality: "high",
      transparent: false,
      enginePreference: "auto",
    };
  });
  const [imageGenProgress, setImageGenProgress] = useState<{
    stage?: string;
    message?: string;
  } | null>(null);
  const [videoFormatHint, setVideoFormatHint] = useState<VideoFormatHint>("auto");
  const [videoOptions, setVideoOptions] = useState<CinematicVideoOptions>(() => {
    try {
      const saved = safeStorage.getItem("imbris-video-options");
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<CinematicVideoOptions>;
        return {
          aspectRatio:
            parsed.aspectRatio === "16:9" ||
            parsed.aspectRatio === "9:16" ||
            parsed.aspectRatio === "1:1"
              ? parsed.aspectRatio
              : "16:9",
          durationSec:
            parsed.durationSec === 6 ||
            parsed.durationSec === 10 ||
            parsed.durationSec === 15
              ? parsed.durationSec
              : 10,
          quality:
            parsed.quality === "720p24" || parsed.quality === "1080p30"
              ? parsed.quality
              : "720p24",
          audioEnabled:
            typeof parsed.audioEnabled === "boolean" ? parsed.audioEnabled : true,
        };
      }
    } catch {}
    return {
      aspectRatio: "16:9",
      durationSec: 10,
      quality: "720p24",
      audioEnabled: true,
    };
  });

  useEffect(() => {
    try {
      safeStorage.setItem("imbris-image-options", JSON.stringify(imageOptions));
    } catch {}
  }, [imageOptions]);

  useEffect(() => {
    try {
      safeStorage.setItem("imbris-video-options", JSON.stringify(videoOptions));
    } catch {}
  }, [videoOptions]);

  const [studyGoalProfile, setStudyGoalProfile] = useState<StudyGoalProfile>(() =>
    createDefaultStudyGoal()
  );

  const [studyCoachOptions, setStudyCoachOptions] = useState<StudyCoachOptions>(() => {
    try {
      const saved = safeStorage.getItem("imbris-coach-options");
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<StudyCoachOptions>;
        return {
          examPreset:
            parsed.examPreset === "Boards" ||
            parsed.examPreset === "JEE / NEET" ||
            parsed.examPreset === "UPSC" ||
            parsed.examPreset === "College" ||
            parsed.examPreset === "Interview" ||
            parsed.examPreset === "Custom"
              ? parsed.examPreset
              : "College",
          difficulty:
            parsed.difficulty === "easy" ||
            parsed.difficulty === "medium" ||
            parsed.difficulty === "hard"
              ? parsed.difficulty
              : "medium",
          language: parsed.language === "english" ? "english" : "hinglish",
          cardCount:
            typeof parsed.cardCount === "number" && parsed.cardCount >= 4 && parsed.cardCount <= 12
              ? Math.round(parsed.cardCount)
              : 6,
        };
      }
    } catch {}
    return {
      examPreset: "College",
      difficulty: "medium",
      language: "hinglish",
      cardCount: 6,
    };
  });

  useEffect(() => {
    try {
      safeStorage.setItem("imbris-coach-options", JSON.stringify(studyCoachOptions));
    } catch {}
  }, [studyCoachOptions]);

  const [pdfOptions, setPdfOptions] = useState<{
    layout: PdfDocumentLayout;
    accent: PdfDocumentAccent;
  }>({
    layout: "executive",
    accent: "terracotta",
  });
  const [activePdfStudio, setActivePdfStudio] = useState<{
    doc: PdfDocument;
    messageId?: string;
  } | null>(null);

  const [reelOptions, setReelOptions] = useState<ReelStudioOptions>(() => {
    try {
      const saved = safeStorage.getItem("imbris-reel-options");
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<ReelStudioOptions>;
        return {
          platform:
            parsed.platform === "Instagram Reel" ||
            parsed.platform === "YouTube Short" ||
            parsed.platform === "LinkedIn Clip"
              ? parsed.platform
              : "Instagram Reel",
          durationSec:
            parsed.durationSec === 15 ||
            parsed.durationSec === 30 ||
            parsed.durationSec === 60
              ? parsed.durationSec
              : 30,
          tone:
            parsed.tone === "Energetic" ||
            parsed.tone === "Storytelling" ||
            parsed.tone === "Educational" ||
            parsed.tone === "Desi Relatable"
              ? parsed.tone
              : "Desi Relatable",
          language: parsed.language === "english" ? "english" : "hinglish",
        };
      }
    } catch {}
    return {
      platform: "Instagram Reel",
      durationSec: 30,
      tone: "Desi Relatable",
      language: "hinglish",
    };
  });

  useEffect(() => {
    try {
      safeStorage.setItem("imbris-reel-options", JSON.stringify(reelOptions));
    } catch {}
  }, [reelOptions]);
  const [showAdmin, setShowAdmin] = useState(false);
  const [showAdminUnlock, setShowAdminUnlock] = useState(false);
  const [adminUnlockKey, setAdminUnlockKey] = useState("");
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminConfigured, setAdminConfigured] = useState<boolean | null>(null);
  const [adminUnlockLoading, setAdminUnlockLoading] = useState(false);
  const [adminUnlockError, setAdminUnlockError] = useState<string | null>(null);
  const [isShaking, setIsShaking] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsFocusSection, setSettingsFocusSection] = useState<SettingsSectionId | null>(null);
  const [showAboutModal, setShowAboutModal] = useState(false);
  const [showAuth, setShowAuth] = useState(false);
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false);
  const [showPremium, setShowPremium] = useState(false);
  const [premiumSource, setPremiumSource] = useState<"header" | "sidebar" | "share" | "unknown" | string>("unknown");
  const [premiumFeatureContext, setPremiumFeatureContext] = useState<"share" | "general" | string>("general");
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      return safeStorage.getItem("nexa-sidebar-collapsed") === "true";
    } catch {
      return false;
    }
  });

  const handleToggleSidebarCollapse = () => {
    setIsSidebarCollapsed((prev) => {
      const newVal = !prev;
      try {
        safeStorage.setItem("nexa-sidebar-collapsed", newVal ? "true" : "false");
      } catch (e) {
        console.error("Failed to persist sidebar collapse state", e);
      }
      return newVal;
    });
  };
  const [searchHistory, setSearchHistory] = useState<SearchHistoryItem[]>(() => {
    const saved = safeStorage.getItem("nexa_search_history");
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch (e) {
        console.warn("[Nexa App] Failed to parse search history:", e);
      }
    }
    return [];
  });
  const [isSearchModalOpen, setIsSearchModalOpen] = useState(false);
  const [searchModalSeed, setSearchModalSeed] = useState<{
    query: string;
    nonce: number;
  } | null>(null);

  const handleAddSearchQuery = (query: string) => {
    const trimmed = query.trim();
    if (!trimmed) return;
    setSearchHistory((prev) => {
      const existingIndex = prev.findIndex(
        (item) => item.query.toLowerCase() === trimmed.toLowerCase()
      );
      let updated: SearchHistoryItem[];
      if (existingIndex >= 0) {
        const existingItem = prev[existingIndex];
        const newItem: SearchHistoryItem = {
          ...existingItem,
          query: trimmed,
          timestamp: new Date().toISOString(),
          count: (existingItem.count || 1) + 1,
        };
        updated = [newItem, ...prev.filter((_, idx) => idx !== existingIndex)];
      } else {
        const newItem: SearchHistoryItem = {
          id: "sh_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
          query: trimmed,
          timestamp: new Date().toISOString(),
          count: 1,
        };
        updated = [newItem, ...prev];
      }
      if (updated.length > 50) {
        updated = updated.slice(0, 50);
      }
      safeStorage.setItem("nexa_search_history", JSON.stringify(updated));
      return updated;
    });
  };

  const handleDeleteSearchQuery = (id: string) => {
    setSearchHistory((prev) => {
      const updated = prev.filter((item) => item.id !== id);
      safeStorage.setItem("nexa_search_history", JSON.stringify(updated));
      return updated;
    });
  };

  const handleClearSearchHistory = () => {
    setSearchHistory([]);
    safeStorage.setItem("nexa_search_history", JSON.stringify([]));
  };
  const [dragActive, setDragActive] = useState(false);
  const [showUploadOptions, setShowUploadOptions] = useState(false);
  const [showInputMoreActions, setShowInputMoreActions] = useState(false);
  const [plusSubmenu, setPlusSubmenu] = useState<
    "root" | "upload" | "routing" | "modes" | "answers" | "workspace" | "space"
  >("root");
  const [showCamera, setShowCamera] = useState(false);

  useEffect(() => {
    if (!showUploadOptions) {
      setPlusSubmenu("root");
    }
  }, [showUploadOptions]);
  const [showFeedbackToast, setShowFeedbackToast] = useState(false);
  const [customToast, setCustomToast] = useState<{ message: string; title: string; type: "success" | "warning" | "info" } | null>(null);
  const [backgroundAlertToast, setBackgroundAlertToast] = useState<{
    id: string;
    sessionId: string;
    title: string;
    preview: string;
  } | null>(null);
  const unreadTabAlertsRef = useRef(0);

  useEffect(() => {
    const clearIfVisible = () => {
      if (typeof document !== "undefined" && !document.hidden) {
        unreadTabAlertsRef.current = 0;
        clearUnreadTabAlertTitle();
      }
    };
    window.addEventListener("focus", clearIfVisible);
    document.addEventListener("visibilitychange", clearIfVisible);
    return () => {
      window.removeEventListener("focus", clearIfVisible);
      document.removeEventListener("visibilitychange", clearIfVisible);
      clearUnreadTabAlertTitle();
    };
  }, []);

  useEffect(() => {
    if (!backgroundAlertToast) return;
    const timer = setTimeout(() => {
      setBackgroundAlertToast(null);
    }, 8000);
    return () => clearTimeout(timer);
  }, [backgroundAlertToast]);

  useEffect(() => {
    if (customToast) {
      const timer = setTimeout(() => {
        setCustomToast(null);
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [customToast]);

  const uploadOptionsRef = useRef<HTMLDivElement>(null);
  const [spaces, setSpaces] = useState<ProjectSpace[]>([]);
  const spacesRef = useRef<ProjectSpace[]>([]);
  const spaceBindingsRef = useRef<Record<string, string>>({});
  const [activeSpaceFilterId, setActiveSpaceFilterId] = useState<string | null>(null);
  const [isSpaceModalOpen, setIsSpaceModalOpen] = useState(false);
  const [editingSpace, setEditingSpace] = useState<ProjectSpace | null>(null);
  const [showPlusSpacePicker, setShowPlusSpacePicker] = useState(false);
  const [memories, setMemories] = useState<UserMemoryItem[]>([]);
  const memoriesRef = useRef<UserMemoryItem[]>([]);
  const [smartToolbarPrefs, setSmartToolbarPrefs] = useState<SmartToolbarPrefs>({
    autoTldr: false,
    compareTable: false,
    visualAnswer: false,
  });
  const smartToolbarPrefsRef = useRef<SmartToolbarPrefs>({
    autoTldr: false,
    compareTable: false,
    visualAnswer: false,
  });
  const [isMemoryModalOpen, setIsMemoryModalOpen] = useState(false);
  const [isWorkspacesOpen, setIsWorkspacesOpen] = useState(false);
  const [workspacesTab, setWorkspacesTab] = useState<"canvases" | "tasks" | "cowork" | "knowledge" | "personas" | "council" | "weakspots" | "voice">("canvases");
  const [personas, setPersonas] = useState<CustomPersonaItem[]>([]);
  const [activePersonaId, setActivePersonaId] = useState<string | null>(() =>
    safeStorage.getItem("imbris_active_persona_id") || null
  );
  const [unreadAutomationCount, setUnreadAutomationCount] = useState(0);
  const [isOrganizingMemory, setIsOrganizingMemory] = useState(false);
  const lastUnreadAlertCountRef = useRef(0);
  const workspaceSaveTimersRef = useRef<Record<string, number>>({});
  const [rememberedMsgIds, setRememberedMsgIds] = useState<Record<string, boolean>>({});
  const [customCanvasArtifacts, setCustomCanvasArtifacts] = useState<CanvasArtifact[]>([]);
  const [thinkingPreference, setThinkingPreference] = useState<ThinkingPreference>(() => {
    const saved = safeStorage.getItem("imbris_thinking_pref");
    return saved === "on" || saved === "off" || saved === "auto" ? saved : "auto";
  });
  const [pastedDrafts, setPastedDrafts] = useState<PastedSnippet[]>([]);
  const [editingPastedDraft, setEditingPastedDraft] = useState<PastedSnippet | null>(null);
  const [customPrompts, setCustomPrompts] = useState<SlashPromptItem[]>(() =>
    loadCustomPromptsLocal(undefined)
  );
  const [isPromptLibraryOpen, setIsPromptLibraryOpen] = useState(false);
  const [promptSyncStatus, setPromptSyncStatus] = useState<string | null>(null);
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);
  const [selectionQuote, setSelectionQuote] = useState<SelectionQuote | null>(null);
  const [saveToSpaceRequest, setSaveToSpaceRequest] = useState<SaveToSpaceRequest | null>(null);
  const [isCompacting, setIsCompacting] = useState(false);
  const [writingStylePreset, setWritingStylePreset] = useState<WritingStylePresetId>(
    () => loadActiveStyleChoice(undefined).preset
  );
  const [activeCustomStyleId, setActiveCustomStyleId] = useState<string | undefined>(
    () => loadActiveStyleChoice(undefined).customId
  );
  const [customWritingStyles, setCustomWritingStyles] = useState<CustomWritingStyle[]>(
    () => loadCustomStyles(undefined)
  );
  const [isStyleModalOpen, setIsStyleModalOpen] = useState(false);
  const [routingProfile, setRoutingProfile] = useState<RoutingProfile>(() => {
    const saved = safeStorage.getItem("imbris_routing_profile");
    return saved === "fast" || saved === "balanced" || saved === "deep" ? saved : "auto";
  });
  const handleChangeRoutingProfile = (next: RoutingProfile) => {
    setRoutingProfile(next);
    safeStorage.setItem("imbris_routing_profile", next);
  };
  const activePersona = personas.find((p) => p.id === activePersonaId) || null;
  const handleSelectPersona = (persona: CustomPersonaItem | null) => {
    const nextId = persona ? persona.id : null;
    setActivePersonaId(nextId);
    if (nextId) {
      safeStorage.setItem("imbris_active_persona_id", nextId);
      if (persona && persona.defaultReasoning && persona.defaultReasoning !== "auto") {
        handleChangeRoutingProfile(persona.defaultReasoning);
      }
    } else {
      safeStorage.removeItem("imbris_active_persona_id");
    }
  };
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await safeFetchJson<{ ok: boolean; personas?: CustomPersonaItem[] }>(
          "/api/personas"
        );
        if (!cancelled && res.ok && Array.isArray(res.data?.personas)) {
          setPersonas(res.data.personas);
        }
      } catch {
        // ignore transient startup failure
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const [planMode, setPlanMode] = useState(false);
  const [compareMode, setCompareMode] = useState(false);
  const [isLiveVoiceOpen, setIsLiveVoiceOpen] = useState(false);
  const [unlockedBadgesToast, setUnlockedBadgesToast] = useState<{ id: string; title: string; description: string; pointsAwarded: number } | null>(null);

  // Secure hardware & assets permissions state
  const [permissions, setPermissions] = useState(() => {
    try {
      const saved = safeStorage.getItem("nexa-device-permissions");
      if (saved) {
        return JSON.parse(saved);
      }
    } catch (e) {
      console.error("Failed to parse device permissions", e);
    }
    return {
      camera: false,
      photos: false,
      document: false,
      microphone: false,
    };
  });
  const [showPermissionsModal, setShowPermissionsModal] = useState(false);
  const [pendingUploadFile, setPendingUploadFile] = useState<File | null>(null);
  const [pendingCameraTrigger, setPendingCameraTrigger] = useState(false);
  const [pendingMicrophoneTrigger, setPendingMicrophoneTrigger] = useState(false);

  // Modern AI Voice Mode States & Refs
  const [isListening, setIsListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(true);
  const [voiceModeActive, setVoiceModeActive] = useState(false);
  const [voiceState, setVoiceState] = useState<"idle" | "listening" | "processing" | "speaking">("idle");
  const recognitionRef = useRef<any>(null);
  const startingPromptRef = useRef("");
  const lastWriteUidRef = useRef<string>("");
  const accumulatedTranscriptRef = useRef("");
  const voiceModeActiveRef = useRef(false);
  const voiceStateRef = useRef<"idle" | "listening" | "processing" | "speaking">("idle");

  useEffect(() => {
    voiceModeActiveRef.current = voiceModeActive;
  }, [voiceModeActive]);

  useEffect(() => {
    voiceStateRef.current = voiceState;
  }, [voiceState]);

  useEffect(() => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setSpeechSupported(false);
    }
  }, []);

  const startListeningSession = () => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) return;

    stopNeuralVoice();

    try {
      const rec = new SpeechRecognition();
      rec.continuous = false;
      rec.interimResults = true;
      rec.lang = settingsRef.current.voiceLanguage || "en-US";

      rec.onstart = () => {
        setVoiceState("listening");
        setIsListening(true);
      };

      rec.onresult = (event: any) => {
        let interimTranscript = "";
        let finalTranscript = "";

        for (let i = event.resultIndex; i < event.results.length; ++i) {
          const transcriptSegment = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            finalTranscript += transcriptSegment;
          } else {
            interimTranscript += transcriptSegment;
          }
        }

        const currentText = (finalTranscript || interimTranscript).trim();
        if (currentText) {
          accumulatedTranscriptRef.current = currentText;
          setInputPrompt(currentText);
        }
      };

      rec.onerror = (e: any) => {
        const errorType = e.rawError || e.error || e;
        if (errorType !== "no-speech") {
          console.warn("Nexa Voice Mode Speech API Error:", errorType);
        }
      };

      rec.onend = () => {
        if (voiceModeActiveRef.current) {
          const textToSubmit = accumulatedTranscriptRef.current.trim();
          if (textToSubmit) {
            if (settingsRef.current.voiceAutoSend !== false) {
              accumulatedTranscriptRef.current = "";
              setVoiceState("processing");
              setIsListening(false);
              handleChatSubmit(textToSubmit);
            } else {
              setVoiceState("idle");
              setVoiceModeActive(false);
              setIsListening(false);
            }
          } else {
            if (voiceStateRef.current === "listening" && voiceModeActiveRef.current) {
              setTimeout(() => {
                if (voiceStateRef.current === "listening" && voiceModeActiveRef.current) {
                  try {
                    rec.start();
                  } catch (e) {}
                }
              }, 200);
            }
          }
        } else {
          setVoiceState("idle");
          setIsListening(false);
        }
      };

      recognitionRef.current = rec;
      rec.start();
    } catch (err) {
      console.error("Failed to start voice session:", err);
      setVoiceState("idle");
      setVoiceModeActive(false);
      setIsListening(false);
    }
  };

  const speakUtterance = (text: string, onEndCallback?: () => void) => {
    playNeuralVoice({
      speakerId: "voice-chat",
      text,
      voiceId: settingsRef.current.voiceSetting || DEFAULT_NEURAL_VOICE_ID,
      language: settingsRef.current.voiceLanguage || DEFAULT_VOICE_LANGUAGE,
      speed: settingsRef.current.voiceSpeed || 1.0,
      onEnd: () => {
        if (onEndCallback) onEndCallback();
      },
    });
  };

  const toggleListening = () => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setIsLiveVoiceOpen(true);
      return;
    }

    if (!permissions.microphone) {
      setPendingMicrophoneTrigger(true);
      setShowPermissionsModal(true);
      return;
    }

    if (voiceModeActiveRef.current || voiceStateRef.current !== "idle") {
      setVoiceModeActive(false);
      setVoiceState("idle");
      setIsListening(false);
      accumulatedTranscriptRef.current = "";
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch (e) {}
      }
      stopNeuralVoice();
    } else {
      setVoiceModeActive(true);
      setVoiceState("listening");
      setIsListening(true);
      accumulatedTranscriptRef.current = "";
      startListeningSession();
    }
  };

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (uploadOptionsRef.current && !uploadOptionsRef.current.contains(event.target as Node)) {
        setShowUploadOptions(false);
        setShowInputMoreActions(false);
        setShowPlusSpacePicker(false);
      }
    }
    function handleEscapeMenu(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setShowUploadOptions(false);
        setShowInputMoreActions(false);
        setShowPlusSpacePicker(false);
        setIsComposerExpanded((prev) => {
          if (prev) {
            setTimeout(() => inlineTextareaRef.current?.focus(), 40);
          }
          return false;
        });
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscapeMenu);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscapeMenu);
    };
  }, []);

  const [deletedSessions, setDeletedSessions] = useState<ChatSession[]>([]);
  const [currentView, setCurrentView] = useState<"chat" | "recently_deleted" | "archive" | "library">("chat");
  const [libraryState, setLibraryState] = useState<MediaLibraryState>(() => createEmptyLibraryState());
  const libraryHydratedUidRef = useRef<string | null>(null);
  const [isDeletedLoading, setIsDeletedLoading] = useState(false);
  const [undoToast, setUndoToast] = useState<{
    message: string;
    action: () => void;
    actionLabel?: string;
  } | null>(null);

  // Auto-dismiss feedback toast after 5 seconds
  useEffect(() => {
    if (showFeedbackToast) {
      const timer = setTimeout(() => {
        setShowFeedbackToast(false);
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [showFeedbackToast]);

  // Auto-dismiss undo toast after 8 seconds
  useEffect(() => {
    if (undoToast) {
      const timer = setTimeout(() => {
        setUndoToast(null);
      }, 8000);
      return () => clearTimeout(timer);
    }
  }, [undoToast]);

  // Run Recycle Bin expired chats automatic cleanup on app load or sign-in
  useEffect(() => {
    if (user) {
      cleanupExpiredChats();
    }
  }, [user]);

  // Core App states load persistent or set default
  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const cached = safeStorage.getItem("nexa_settings");
      if (cached) {
        const parsed = JSON.parse(cached);
        return { 
          soundEffectsActive: true, 
          voiceAutoSend: true, 
          voiceAutoPlay: true, 
          voiceSpeed: 1.0, 
          voiceLanguage: DEFAULT_VOICE_LANGUAGE, 
          renderingSpeed: "turbo",
          ...parsed,
          defaultAiMode: normalizeChatMode(parsed?.defaultAiMode),
          isAdminVerified: false,
        };
      }
    } catch (e) {
      console.error("Failed to parse cached nexa_settings", e);
    }
    return {
      theme: "light",
      language: "English",
      personalizationActive: true,
      personalizationNotes: "",
      privacySaveHistory: true,
      turboMode: true,
      isAdminVerified: false,
      soundEffectsActive: true,
      defaultAiMode: "general",
      voiceSetting: DEFAULT_NEURAL_VOICE_ID,
      voiceAutoSend: true,
      voiceAutoPlay: true,
      voiceSpeed: 1.0,
      voiceLanguage: DEFAULT_VOICE_LANGUAGE,
      renderingSpeed: "turbo",
    };
  });

  const settingsRef = useRef(settings);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    // Sync settings toggle with native sound manager
    soundManager.enabled = settings.soundEffectsActive !== false;
  }, [settings.soundEffectsActive]);

  useEffect(() => {
    // Warm up the sound manager after app loads to avoid any latency or delays
    const warmUp = () => {
      soundManager.init();
      // Remove events after warming up
      window.removeEventListener("click", warmUp);
      window.removeEventListener("keydown", warmUp);
      window.removeEventListener("touchstart", warmUp);
    };
    window.addEventListener("click", warmUp);
    window.addEventListener("keydown", warmUp);
    window.addEventListener("touchstart", warmUp);
    return () => {
      window.removeEventListener("click", warmUp);
      window.removeEventListener("keydown", warmUp);
      window.removeEventListener("touchstart", warmUp);
    };
  }, []);

  useEffect(() => {
    const handleSearchShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsMobileSidebarOpen(false);
        setIsSearchModalOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleSearchShortcut);
    return () => window.removeEventListener("keydown", handleSearchShortcut);
  }, []);

  // Handle Android / Desktop PWA app shortcut deep links (?mode=research&new=1)
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search || "");
      const requestedMode = params.get("mode");
      const shouldStartNew = params.get("new") === "1";
      const validModes: Array<ChatSession["mode"]> = [
        "general",
        "research",
        "study",
        "factcheck",
        "writing",
        "quiz",
        "video",
        "image",
      ];
      if (requestedMode && validModes.includes(requestedMode as ChatSession["mode"])) {
        const mode = requestedMode as ChatSession["mode"];
        setActiveMode(mode);
        setCurrentView("chat");
        if (shouldStartNew) {
          handleNewSession(mode);
        }
        params.delete("mode");
        params.delete("new");
        const nextSearch = params.toString();
        const nextUrl =
          window.location.pathname +
          (nextSearch ? `?${nextSearch}` : "") +
          window.location.hash;
        window.history.replaceState(null, "", nextUrl);
      }
    } catch {
      // Ignore malformed shortcut query params
    }
  }, []);

  // Auto-detect share links in URL (hash, search params, path)
  useEffect(() => {
    const handleUrlShareDetection = async () => {
      const hash = window.location.hash || "";
      const search = window.location.search || "";
      const pathname = window.location.pathname || "";

      let extractedTokenOrCode = "";

      // 1. Hash formats: #share=xxx, #code=xxx, #join=xxx, #sh_xxx, #NXA-xxx
      if (hash.startsWith("#share=")) {
        extractedTokenOrCode = hash.split("#share=")[1] || "";
      } else if (hash.startsWith("#code=")) {
        extractedTokenOrCode = hash.split("#code=")[1] || "";
      } else if (hash.startsWith("#join=")) {
        extractedTokenOrCode = hash.split("#join=")[1] || "";
      } else if (hash.startsWith("#sh_") || hash.startsWith("#NXA-")) {
        extractedTokenOrCode = hash.replace("#", "");
      }

      // 2. Query search formats: ?share=xxx, ?code=xxx, ?join=xxx
      if (!extractedTokenOrCode && search) {
        const params = new URLSearchParams(search);
        extractedTokenOrCode = params.get("share") || params.get("code") || params.get("join") || "";
      }

      // 3. Path formats: /share/thread/:id, /share/:id, /code/:id
      if (!extractedTokenOrCode && pathname) {
        if (pathname.startsWith("/share/thread/")) {
          extractedTokenOrCode = pathname.replace("/share/thread/", "");
        } else if (pathname.startsWith("/share/")) {
          extractedTokenOrCode = pathname.replace("/share/", "");
        } else if (pathname.startsWith("/code/")) {
          extractedTokenOrCode = pathname.replace("/code/", "");
        }
      }

      if (extractedTokenOrCode) {
        const clean = extractedTokenOrCode.trim();
        console.log("[Nexa Share Client] Share/code detected from URL:", clean);

        // Free users cannot join shared conversations
        if (!isPremiumUser(user)) {
          console.log("[Nexa Share Client] Blocked free user URL share join. Triggering Premium Upgrade Modal.");
          setPremiumSource("share");
          setPremiumFeatureContext("share");
          setShowPremium(true);
          if (window.location.hash) {
            history.replaceState(null, "", window.location.pathname + window.location.search);
          }
          return;
        }

        setJoinTokenInput(clean);
        isJoiningSharedRef.current = true;

        // Attempt automatic join via API
        try {
          const emailToUse = user?.email || "guest@nexa.ai";
          const { data } = await safeFetchJson("/api/share/join", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              email: emailToUse,
              fullName: user?.fullName || "Guest Collaborator",
              input: clean,
              shareToken: clean,
              accessCode: clean
            })
          });
          if (data && data.success && data.chatId) {
            console.log("[Nexa Share Client] Auto-joined conversation successfully:", data.chatId);
            const joinedChatId = data.chatId;

            console.log("[Join Debug] Share Code received:", clean);
            console.log("[Join Debug] activeConversationId before join:", activeSessionIdRef.current, "state:", activeSessionId);

            // Trigger diagnostic log for verification
            diagnoseSharedSessionFetch(clean, emailToUse, sessionsRef.current, joinedChatId);

            // Fetch session details & history from both API and Supabase
            const res = await safeFetchJson(`/api/share/session/${joinedChatId}?email=${encodeURIComponent(emailToUse)}`);
            const sbMessages = await fetchMessagesFromSupabase(joinedChatId);

            let sessionTitle = "Collaborative Conversation";
            let apiMessages: Message[] = [];

            if (res.data && res.data.success && res.data.session) {
              if (res.data.session.title) sessionTitle = res.data.session.title;
              if (Array.isArray(res.data.session.messages)) apiMessages = res.data.session.messages;
            }

            const combinedMessages = mergeAndSortMessages(sbMessages, apiMessages);

            console.log("[Join Debug] Share Code validation result: SUCCESS. Shared Conversation ID found:", joinedChatId);
            console.log("[Join Debug] Messages fetched count:", combinedMessages.length);

            let updatedList: ChatSession[] = [];
            setSessions((prev) => {
              const existingIdx = prev.findIndex((s) => s.id === joinedChatId);
              if (existingIdx !== -1) {
                updatedList = [...prev];
                updatedList[existingIdx] = {
                  ...updatedList[existingIdx],
                  title: sessionTitle,
                  messages: combinedMessages.length > 0 ? combinedMessages : updatedList[existingIdx].messages,
                  isShared: true
                };
              } else {
                const newSession: ChatSession = {
                  id: joinedChatId,
                  title: sessionTitle,
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                  messages: combinedMessages,
                  isPinned: false,
                  mode: "general",
                  userEmail: emailToUse,
                  isShared: true
                };
                updatedList = [newSession, ...prev];
              }
              sessionsRef.current = updatedList;
              return updatedList;
            });

            // Synchronously persist joined session to safeStorage so Guest/loadChats background tasks do not wipe it
            const uidKey = user?.isGuest ? "guest@nexa.ai" : (user?.uid || "guest@nexa.ai");
            try {
              if (updatedList.length > 0) {
                safeStorage.setItem(`nexa_sessions_${uidKey}`, JSON.stringify(updatedList));
                safeStorage.setItem("nexa_sessions", JSON.stringify(updatedList));
                safeStorage.setItem("nexa_sessions_guest@nexa.ai", JSON.stringify(updatedList));
              }
              safeStorage.setItem(`nexa_active_session_id_${uidKey}`, joinedChatId);
              safeStorage.setItem("nexa_active_session_id", joinedChatId);
              safeStorage.setItem("nexa_active_session_id_guest@nexa.ai", joinedChatId);
            } catch (e) {
              console.warn("[Join Debug] safeStorage synchronous persist error:", e);
            }

            setIsSharedSession(true);
            setSharedRole(data.role || "editor");
            if (data.config?.participants) {
              setSharedParticipants(data.config.participants);
            }

            activeSessionIdRef.current = joinedChatId;
            setActiveSessionId(joinedChatId);
            setCurrentView("chat");

            console.log("[Join Debug] activeConversationId after join:", joinedChatId);
            console.log("[Join Debug] selectedConversationId:", joinedChatId, "Current route/view:", "chat");
            playUiSound("success");
          } else {
            setShowJoinModal(true);
          }
        } catch (e) {
          console.error("[Nexa Share Client] Auto-join exception:", e);
          setShowJoinModal(true);
        } finally {
          setTimeout(() => {
            isJoiningSharedRef.current = false;
          }, 500);
        }
      }
    };

    handleUrlShareDetection();
    window.addEventListener("hashchange", handleUrlShareDetection);
    return () => window.removeEventListener("hashchange", handleUrlShareDetection);
  }, [user?.email]);

  const [sessions, setSessions] = useState<ChatSession[]>([]);

  // --- REAL-TIME COLLABORATIVE SHARED CONVERSATIONS STATES ---
  const [showShareModal, setShowShareModal] = useState(false);
  const [shareModalSessionId, setShareModalSessionId] = useState<string | null>(null);
  const [shareConfig, setShareConfig] = useState<any>(null);
  const [isShareLoading, setIsShareLoading] = useState(false);
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [joinTokenInput, setJoinTokenInput] = useState("");
  const [isJoiningLoading, setIsJoiningLoading] = useState(false);

  // Real-time states
  const [isSharedSession, setIsSharedSession] = useState(false);

  // Failsafe enforcement: Block non-premium users from opening share modals
  useEffect(() => {
    if ((showShareModal || showJoinModal) && !isPremiumUser(user)) {
      setShowShareModal(false);
      setShowJoinModal(false);
      setPremiumSource("share");
      setPremiumFeatureContext("share");
      setShowPremium(true);
    }
  }, [showShareModal, showJoinModal, user]);
  const [syncStatus, setSyncStatus] = useState<"Connected" | "Syncing..." | "Reconnecting">("Connected");
  const [sharedRole, setSharedRole] = useState<'owner' | 'editor' | 'viewer' | null>(null);
  const [sharedParticipants, setSharedParticipants] = useState<any[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const [userIsTyping, setUserIsTyping] = useState(false);
  const typingTimeoutRef = useRef<any>(null);

  const [activeSessionId, setActiveSessionId] = useState<string>("");

  // Controls Chat thread inputs
  const [inputPrompt, setInputPrompt] = useState("");
  const [isComposerExpanded, setIsComposerExpanded] = useState(false);
  const [isComposerMultiLine, setIsComposerMultiLine] = useState(false);
  const [showComposerExpandBtn, setShowComposerExpandBtn] = useState(false);
  const inlineTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const expandedTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const wrapLockLenRef = useRef<number | null>(null);

  const syncInlineTextareaMetrics = useCallback(() => {
    const el = inlineTextareaRef.current;
    if (!el) return;

    if (!inputPrompt) {
      el.style.height = "auto";
      el.style.overflowY = "hidden";
      wrapLockLenRef.current = null;
      setIsComposerMultiLine(false);
      setShowComposerExpandBtn(false);
      return;
    }

    el.style.height = "auto";
    const sh = el.scrollHeight;
    const maxInlineHeight = 184;
    el.style.height = `${Math.min(sh, maxInlineHeight)}px`;
    el.style.overflowY = sh > maxInlineHeight ? "auto" : "hidden";

    const lineBreaks = (inputPrompt.match(/\n/g) || []).length;
    const hasNewline = lineBreaks > 0;

    setIsComposerMultiLine((prevMulti) => {
      if (hasNewline || sh > 42) {
        if (!prevMulti && !hasNewline && wrapLockLenRef.current === null) {
          wrapLockLenRef.current = inputPrompt.length;
        }
        return true;
      }
      const lockLen = wrapLockLenRef.current;
      if (prevMulti && lockLen !== null && inputPrompt.length >= lockLen - 10) {
        return true;
      }
      wrapLockLenRef.current = null;
      return false;
    });

    // Show top-right Expand toggle only when prompt reaches 3+ lines or tall
    setShowComposerExpandBtn(lineBreaks >= 2 || sh >= 68);
  }, [inputPrompt]);

  useLayoutEffect(() => {
    if (!isComposerExpanded) {
      syncInlineTextareaMetrics();
    }
  }, [inputPrompt, isComposerExpanded, syncInlineTextareaMetrics]);

  useEffect(() => {
    const handleResize = () => {
      if (!isComposerExpanded) {
        syncInlineTextareaMetrics();
      }
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [isComposerExpanded, syncInlineTextareaMetrics]);

  useEffect(() => {
    if (isComposerExpanded) {
      const timer = setTimeout(() => {
        const el = expandedTextareaRef.current;
        if (el) {
          el.focus();
          const len = el.value.length;
          el.setSelectionRange(len, len);
        }
      }, 40);
      return () => clearTimeout(timer);
    }
  }, [isComposerExpanded]);

  const [isLoading, setIsLoadingState] = useState(false);
  const [isGenerating, setIsGeneratingState] = useState(false);

  const isLoadingRef = useRef(false);
  const isGeneratingRef = useRef(false);

  const setIsLoading = (val: boolean) => {
    isLoadingRef.current = val;
    setIsLoadingState(val);
  };

  const setIsGenerating = (val: boolean) => {
    isGeneratingRef.current = val;
    setIsGeneratingState(val);
  };
  const abortControllerRef = useRef<AbortController | null>(null);
  const streamIntervalRef = useRef<any>(null);
  const [attachment, setAttachment] = useState<any>(null);
  const [explainLikeIm10, setExplainLikeIm10] = useState(false);
  const [writingStyle, setWritingStyle] = useState<"formal" | "casual" | "academic" | "professional">("casual");
  const [quizTopic, setQuizTopic] = useState("");
  const [quizDifficulty, setQuizDifficulty] = useState<"easy" | "medium" | "hard">("medium");
  const [isFocusMode, setIsFocusMode] = useState(false);
  const [isCopiedAll, setIsCopiedAll] = useState(false);

  // Admin Dashboard Monitoring States (Live Metrics)
  const [adminMetrics, setAdminMetrics] = useState<AdminMetrics>(() => {
    try {
      const cached = safeStorage.getItem("nexa_admin_metrics");
      if (cached) {
        return JSON.parse(cached);
      }
    } catch (e) {
      console.error("Failed to parse cached nexa_admin_metrics", e);
    }
    return {
      activeUsersCount: 147,
      totalChatsCount: sessions.length,
      totalQueriesToday: 4209,
      averageResponseTimeMs: 1150,
      engineRoutingStats: {
        core: 1845,
        reasoning: 932,
        vision: 410,
        language: 680,
        learning: 342,
      },
      serverLoadPct: 34,
      memoryUsageMb: 114,
      feedbackSubmissions: [
        {
          id: "feed-1",
          userEmail: "prof.chemistry@edu.in",
          rating: 5,
          comment: "The Imbris Learning Engine simplified nuclear stoichiometry perfectly using ELI10 analogies! Outstanding design.",
          timestamp: "2026-06-08T07:11:30Z",
        },
        {
          id: "feed-2",
          userEmail: "saas.founder@startup.io",
          rating: 5,
          comment: "Fact checker metrics confidence & reliability dials are incredibly professional.",
          timestamp: "2026-06-08T08:22:15Z",
        },
      ],
      recentErrors: [
        {
          id: "err-201a",
          message: "Dual-provider quota threshold limit close warning",
          engine: "Imbris Core Engine",
          timestamp: "2026-06-08T06:14:02Z",
          severity: "low" as const,
        },
      ],
    };
  });



  const handleUserTyping = () => {
    if (!isSharedSession || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;

    if (!userIsTyping) {
      setUserIsTyping(true);
      wsRef.current.send(JSON.stringify({
        type: "typing",
        chatId: activeSessionId,
        isTyping: true
      }));
    }

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }

    typingTimeoutRef.current = setTimeout(() => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({
          type: "typing",
          chatId: activeSessionId,
          isTyping: false
        }));
      }
      setUserIsTyping(false);
    }, 2000);
  };

  // References to auto-scroll messages
  const messageEndRef = useRef<HTMLDivElement | null>(null);

  // Supabase real-time listener subscription references
  const chatsUnsubscribeRef = useRef<(() => void) | null>(null);
  const messagesUnsubscribeRef = useRef<(() => void) | null>(null);

  const activeSessionIdRef = useRef(activeSessionId);
  const sessionsRef = useRef(sessions);
  const isJoiningSharedRef = useRef<boolean>(false);
  const pinMutationsRef = useRef<Map<string, { isPinned: boolean; pinOrder: number | null | undefined; updatedAt: number }>>(new Map());
  const deletedChatIdsRef = useRef<Set<string>>(new Set());
  const titleGeneratingIdsRef = useRef<Set<string>>(new Set());
  const chatSyncEpochRef = useRef<number>(0);

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  useEffect(() => {
    spacesRef.current = spaces;
  }, [spaces]);

  useEffect(() => {
    if (!user || isAuthLoading) return;
    const uidKey = user.isGuest ? "guest@nexa.ai" : (user.uid || user.email || "guest@nexa.ai");
    if (libraryHydratedUidRef.current !== uidKey) {
      const isAccountSwitch = libraryHydratedUidRef.current !== null;
      libraryHydratedUidRef.current = uidKey;
      const loaded = loadLibraryForUser(uidKey);
      setStudyGoalProfile(loadStudyGoalForUser(uidKey));
      if (isAccountSwitch) {
        setLibraryState(loaded);
        return;
      }
      const hydrated = hydrateLibraryFromSessions(loaded, sessions);
      setLibraryState(hydrated);
      saveLibraryForUser(uidKey, hydrated);
      return;
    }
    setLibraryState((prev) => {
      const next = hydrateLibraryFromSessions(prev, sessions);
      if (
        next.images.length === prev.images.length &&
        next.videos.length === prev.videos.length &&
        (next.studyPacks?.length || 0) === (prev.studyPacks?.length || 0) &&
        (next.reelProjects?.length || 0) === (prev.reelProjects?.length || 0) &&
        next.images.every((img, idx) => prev.images[idx]?.id === img.id) &&
        next.videos.every((vid, idx) => prev.videos[idx]?.id === vid.id && prev.videos[idx]?.mimeType === vid.mimeType)
      ) {
        return prev;
      }
      return saveLibraryForUser(uidKey, next);
    });
  }, [user, isAuthLoading, sessions]);

  useEffect(() => {
    console.log("[Nexa Debug] [selectedConversationId Change] activeSessionId (selectedConversationId) changed from:", activeSessionIdRef.current || "empty", "to:", activeSessionId || "empty");
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  useEffect(() => {
    (window as any).diagnoseSharedSessionFetch = (inputTokenOrId?: string) => {
      const target = inputTokenOrId || activeSessionIdRef.current || "session-default";
      return diagnoseSharedSessionFetch(target, user?.email || "guest@nexa.ai", sessionsRef.current, activeSessionIdRef.current);
    };
  }, [user?.email]);

  useEffect(() => {
    console.log("[Nexa Debug] [Navigation Event] View changed to:", currentView);
  }, [currentView]);

  useEffect(() => {
    console.log("[Nexa Debug] [Navigation Event] Active mode changed to:", activeMode);
  }, [activeMode]);

  const syncChatSummaryToSupabase = (chat: ChatSession, retries = 2) => {
    if (!chat || !chat.id || deletedChatIdsRef.current.has(chat.id)) {
      return;
    }
    (async () => {
      try {
        const email = user?.email ? user.email.toLowerCase().trim() : "guest@nexa.ai";
        const uid = user?.uid || "guest";

        let chatToSync = { ...chat };
        const localMutation = pinMutationsRef.current.get(chat.id);
        if (localMutation) {
          if (Date.now() - localMutation.updatedAt < 60000) {
            chatToSync.isPinned = localMutation.isPinned;
            chatToSync.pinOrder = localMutation.pinOrder;
          }
        } else {
          const currentInRef = sessionsRef.current.find((s) => s.id === chat.id);
          if (currentInRef && currentInRef.isPinned) {
            chatToSync.isPinned = true;
            chatToSync.pinOrder = currentInRef.pinOrder;
          }
        }

        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          return;
        }
        console.log("[Nexa Client Background Sync] 📤 Syncing chat summary:", chatToSync.id, {
          isPinned: chatToSync.isPinned,
          pinOrder: chatToSync.pinOrder
        });
        const success = await syncChatToSupabase(chatToSync, email, uid);
        if (!success && retries > 0 && (typeof navigator === "undefined" || navigator.onLine !== false)) {
          console.warn(`[Nexa Sync] Chat sync failed for ${chatToSync.id}. Retrying in 2s... (${retries} retries left)`);
          setTimeout(() => syncChatSummaryToSupabase(chatToSync, retries - 1), 2000);
        } else if (success) {
          console.log("[Nexa Client Background Sync] ✅ Synced chat summary:", chatToSync.id);
        }
      } catch (e) {
        if (isFetchOrNetworkError(e)) {
          console.warn("[Nexa Client Background Sync] Network unavailable syncing chat summary:", (e as any)?.message || e);
        } else {
          console.error("[Nexa Client Background Sync] ❌ Failed to sync chat summary:", e);
        }
        if (retries > 0 && (typeof navigator === "undefined" || navigator.onLine !== false)) {
          setTimeout(() => syncChatSummaryToSupabase(chat, retries - 1), 2000);
        }
      }
    })();
  };

  const syncMessageSummaryToSupabase = (chatId: string, message: Message, retries = 2) => {
    (async () => {
      try {
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          return;
        }
        const effectiveUserId = user?.uid || "guest";
        console.log("[Nexa Client Background Sync] 🚀 Syncing message:", message?.id);
        const result = await syncMessageToSupabase(chatId, message, effectiveUserId, user?.email);
        if (!result && retries > 0 && (typeof navigator === "undefined" || navigator.onLine !== false)) {
          console.warn(`[Nexa Sync] Message sync failed for ${message?.id}. Retrying in 2s... (${retries} retries left)`);
          setTimeout(() => syncMessageSummaryToSupabase(chatId, message, retries - 1), 2000);
        } else if (result) {
          console.log("[Nexa Client Background Sync] ✅ Synced message:", message?.id);
        }

        // Synchronize to Serverless Share DB non-blockingly
        safeFetchJson("/api/share/sync-messages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chatId,
            messages: [message],
            ownerEmail: user?.email || "guest@nexa.ai"
          })
        }).catch((e) => console.warn("[Nexa Client] API share sync-messages failed non-blockingly:", e));
      } catch (e) {
        if (isFetchOrNetworkError(e)) {
          console.warn("[Nexa Client Background Sync] Network unavailable syncing message:", (e as any)?.message || e);
        } else {
          console.error("[Nexa Client Background Sync] ❌ Exception in syncMessageSummaryToSupabase:", e);
        }
        if (retries > 0 && (typeof navigator === "undefined" || navigator.onLine !== false)) {
          setTimeout(() => syncMessageSummaryToSupabase(chatId, message, retries - 1), 2000);
        }
      }
    })();
  };

  const generateAndSetAutomatedTitle = async (
    chatId: string,
    prompt: string,
    response: string,
    expectedInitialTitle?: string
  ) => {
    if (!chatId || titleGeneratingIdsRef.current.has(chatId)) return;
    titleGeneratingIdsRef.current.add(chatId);
    try {
      console.log("[Nexa Client] Fetching automated title generation...");
      const titleHeaders = await getAuthHeaders({ "Content-Type": "application/json" });
      const res = await fetch("/api/generate-title", {
        method: "POST",
        headers: titleHeaders,
        body: JSON.stringify({
          prompt,
          response,
        }),
      });
      if (!res.ok) return;
      const data = await safeParseJsonResponse(res);
      if (data && data.title) {
        const generatedTitle = String(data.title).trim();
        if (!generatedTitle) return;
        console.log(`[Nexa Client] Setting automated title: "${generatedTitle}"`);
        setSessions((prev) =>
          prev.map((s) => {
            if (s.id === chatId) {
              const currentTitle = (s.title || "").trim();
              const isStillAutoTitle =
                !currentTitle ||
                currentTitle === "New Session" ||
                currentTitle === "New Chat" ||
                currentTitle === "New Chat Session" ||
                currentTitle === "Start an Intelligent Chat" ||
                (expectedInitialTitle && currentTitle === expectedInitialTitle);
              if (!isStillAutoTitle) {
                return s;
              }
              const updatedChat = {
                ...s,
                title: generatedTitle,
                updatedAt: new Date().toISOString(),
              };
              syncChatSummaryToSupabase(updatedChat);
              return updatedChat;
            }
            return s;
          })
        );
      }
    } catch (e) {
      console.error("[Nexa Client] Failed to generate automated title:", e);
    } finally {
      titleGeneratingIdsRef.current.delete(chatId);
    }
  };

  // Apply Theme CSS triggers on mounted or update
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
  }, [settings.theme]);

  // Helper to remove guest states on login
  const clearGuestCache = () => {
    console.log("[Nexa Client] [LOG] Removing guest local storage and session storage state keys to prevent session bleed.");
    safeStorage.removeItem("nexa_sessions");
    safeStorage.removeItem("nexa_active_session_id");
    safeStorage.removeItem("nexa_sessions_guest");
    safeStorage.removeItem("nexa_active_session_id_guest");
    safeStorage.removeItem("nexa_sessions_guest@nexa.ai");
    safeStorage.removeItem("nexa_active_session_id_guest@nexa.ai");
    try {
      localStorage.removeItem("nexa_sessions");
      localStorage.removeItem("nexa_active_session_id");
      localStorage.removeItem("nexa_sessions_guest");
      localStorage.removeItem("nexa_active_session_id_guest");
      localStorage.removeItem("nexa_sessions_guest@nexa.ai");
      localStorage.removeItem("nexa_active_session_id_guest@nexa.ai");
      sessionStorage.removeItem("nexa_sessions");
      sessionStorage.removeItem("nexa_active_session_id");
      sessionStorage.removeItem("nexa_user");
    } catch (e) {}
  };

  const fetchDeletedChatsAndMessages = async (email: string, userId?: string) => {
    try {
      const deletedChats = await fetchDeletedChatsFromSupabase(email, userId);
      const chatsWithMessages = await Promise.all(
        deletedChats.map(async (chat) => {
          try {
            const msgs = await fetchMessagesFromSupabase(chat.id);
            return { ...chat, messages: msgs };
          } catch (e) {
            console.error("Failed to fetch messages for deleted chat:", chat.id, e);
            return chat;
          }
        })
      );
      return chatsWithMessages;
    } catch (err) {
      console.error("Failed to fetch deleted chats and messages:", err);
      return [];
    }
  };

  const loadDeletedChats = async (targetUser?: UserProfile | null) => {
    const activeUser = targetUser !== undefined ? targetUser : user;
    const currentUid = activeUser?.isGuest ? "guest@nexa.ai" : activeUser?.uid || "guest@nexa.ai";
    const userEmail = activeUser?.email || (activeUser?.isGuest ? "guest@nexa.ai" : "");
    const userId = activeUser?.uid;

    try {
      setIsDeletedLoading(true);

      // 1. Fetch from Supabase
      let cloudDeleted: ChatSession[] = [];
      if (userEmail || userId) {
        cloudDeleted = await fetchDeletedChatsAndMessages(userEmail, userId);
      }

      // 2. Fetch from local storage
      let localDeleted: ChatSession[] = [];
      const cached = safeStorage.getItem(`nexa_deleted_sessions_${currentUid}`) || safeStorage.getItem("nexa_deleted_sessions_guest");
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed)) localDeleted = parsed;
        } catch (e) {}
      }

      // 3. Merge: preserve locally cached items so cloud responses never wipe out recently deleted chats
      const mergedMap = new Map<string, ChatSession>();
      localDeleted.forEach((d) => {
        if (d && d.id) mergedMap.set(d.id, d);
      });
      cloudDeleted.forEach((d) => {
        if (d && d.id) {
          const existing = mergedMap.get(d.id);
          mergedMap.set(d.id, {
            ...d,
            messages: d.messages && d.messages.length > 0 ? d.messages : (existing?.messages || []),
          });
        }
      });

      const mergedList = Array.from(mergedMap.values()).filter((s) => s.isDeleted !== false);
      mergedList.forEach((d) => deletedChatIdsRef.current.add(d.id));

      setDeletedSessions(mergedList);
      safeStorage.setItem(`nexa_deleted_sessions_${currentUid}`, JSON.stringify(mergedList));
      if (activeUser?.isGuest) {
        safeStorage.setItem("nexa_deleted_sessions_guest", JSON.stringify(mergedList));
      }
      return mergedList;
    } catch (err) {
      console.error("[Nexa Client] Failed to load deleted chats:", err);
      return [];
    } finally {
      setIsDeletedLoading(false);
    }
  };

  // Real-time Chat Subscription based on Auth User status
  useEffect(() => {
    // Clean up previous listeners if any
    if (chatsUnsubscribeRef.current) {
      chatsUnsubscribeRef.current();
      chatsUnsubscribeRef.current = null;
    }

    if (!user) return;

    if (!user.isGuest && user.uid) {
      console.log("[Nexa Client] [LOG] User is authenticated. Subscribing to Supabase chats for email:", user.email);
      
      // Close auth modal because the user is successfully authenticated!
      setShowAuth(false);
      
      // Remove Guest cached data to avoid state leakage
      clearGuestCache();

      // Hydrate from localStorage for instant display
      const currentUid = user.uid;
      const loadedSpaces = loadSpacesForUser(currentUid);
      setSpaces(loadedSpaces);
      spacesRef.current = loadedSpaces;
      const loadedBindings = loadChatSpaceBindings(currentUid);
      spaceBindingsRef.current = loadedBindings;
      const loadedMemories = loadMemoriesForUser(currentUid);
      setMemories(loadedMemories);
      memoriesRef.current = loadedMemories;
      const loadedSmartPrefs = loadSmartToolbarPrefs(currentUid);
      setSmartToolbarPrefs(loadedSmartPrefs);
      smartToolbarPrefsRef.current = loadedSmartPrefs;

      // Hydrate deleted chats from local storage so Recycle Bin is immediately populated
      const cachedDeleted = safeStorage.getItem(`nexa_deleted_sessions_${currentUid}`) || safeStorage.getItem("nexa_deleted_sessions_guest");
      if (cachedDeleted) {
        try {
          const parsedDeleted = JSON.parse(cachedDeleted) as ChatSession[];
          if (Array.isArray(parsedDeleted) && parsedDeleted.length > 0) {
            setDeletedSessions(parsedDeleted);
            parsedDeleted.forEach((d) => deletedChatIdsRef.current.add(d.id));
          }
        } catch (e) {}
      }

      const cached = safeStorage.getItem(`nexa_sessions_${currentUid}`) || safeStorage.getItem("nexa_sessions");
      if (cached) {
        try {
          const parsed = JSON.parse(cached) as ChatSession[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            const activeOnly = parsed
              .filter((s) => !deletedChatIdsRef.current.has(s.id))
              .map((s) => ({
                ...s,
                spaceId: s.spaceId || loadedBindings[s.id],
              }));
            setSessions(activeOnly);
            sessionsRef.current = activeOnly;
            const cachedActive = safeStorage.getItem(`nexa_active_session_id_${currentUid}`);
            if (!activeSessionIdRef.current) {
              if (cachedActive && activeOnly.some((s) => s.id === cachedActive)) {
                setActiveSessionId(cachedActive);
                activeSessionIdRef.current = cachedActive;
              } else if (activeOnly.length > 0) {
                setActiveSessionId(activeOnly[0].id);
                activeSessionIdRef.current = activeOnly[0].id;
              }
            }
          }
        } catch (e) {
          console.error("[Nexa Client] Local hydration error:", e);
        }
      }

      const loadChats = async () => {
        console.log("[PIN OVERWRITE DEBUG] BACKGROUND REFRESH:", new Date().toISOString());
        if (isJoiningSharedRef.current) {
          console.log("[Nexa Client] Skip loadChats because isJoiningSharedRef lock is active.");
          return;
        }
        if (isLoadingRef.current || isGeneratingRef.current) {
          console.log("[Nexa Client] Skip loadChats during active stream (start).");
          return;
        }
        const startEpoch = chatSyncEpochRef.current;
        try {
          const userEmail = user.email || "guest@nexa.ai";
          const summaries = await fetchAllChatsWithMessagesFromSupabase(userEmail, user.uid);
          
          let sharedSummaries: ChatSession[] = [];
          try {
            const sharedRes = await safeFetchJson(`/api/share/user-sessions?email=${encodeURIComponent(userEmail)}`);
            if (sharedRes.data && sharedRes.data.success && Array.isArray(sharedRes.data.sessions)) {
              sharedSummaries = sharedRes.data.sessions;
            }
          } catch (e) {
            console.warn("[Nexa Client] Could not fetch user shared sessions:", e);
          }

          if (
            isJoiningSharedRef.current ||
            isLoadingRef.current ||
            isGeneratingRef.current ||
            chatSyncEpochRef.current !== startEpoch
          ) {
            console.log("[Nexa Client] Skip loadChats during active stream or join lock (post-fetch).");
            return;
          }

          // Combine user owned summaries and joined sharedSummaries
          const allSummaries = [...summaries].filter((s) => !deletedChatIdsRef.current.has(s.id));
          sharedSummaries.forEach((ss) => {
            if (!deletedChatIdsRef.current.has(ss.id) && !allSummaries.some((s) => s.id === ss.id)) {
              allSummaries.push(ss);
            }
          });

          if (allSummaries.length === 0) {
            if (isJoiningSharedRef.current || sessionsRef.current.length > 0 || activeSessionIdRef.current) {
              console.log("[Nexa Client] summaries is empty, but joining or local sessions or active session exist. Skipping seeding default chat.");
              return;
            }
            const localCheck = safeStorage.getItem(`nexa_sessions_${currentUid}`);
            if (localCheck) {
              try {
                const parsedLocal = JSON.parse(localCheck);
                if (Array.isArray(parsedLocal) && parsedLocal.length > 0) {
                  console.log("[Nexa Client] summaries is empty, but localStorage sessions exist. Syncing local sessions to Supabase.");
                  const hydratedLocal = dedupeById(
                    parsedLocal.map((s: ChatSession) => ({
                      ...s,
                      spaceId: s.spaceId || spaceBindingsRef.current[s.id],
                    }))
                  );
                  for (const s of hydratedLocal) {
                    syncChatToSupabase(s, user.email || "", user.uid).catch((e) => console.warn(e));
                    if (s.messages && s.messages.length > 0) {
                      for (const m of s.messages) {
                        syncMessageToSupabase(s.id, m, user.uid, user.email).catch((e) => console.warn(e));
                      }
                    }
                  }
                  setSessions(hydratedLocal);
                  sessionsRef.current = hydratedLocal;
                  if (hydratedLocal.length > 0) {
                    setActiveSessionId(hydratedLocal[0].id);
                    activeSessionIdRef.current = hydratedLocal[0].id;
                  }
                  return;
                }
              } catch (e) {}
            }
            console.log("[Nexa Client] [LOG] Supabase chats is empty and no local sessions exist. Seeding default starter chat.");
            const defaultId = `session-${Date.now()}`;
            const defaultChat: ChatSession = {
              id: defaultId,
              title: "Start an Intelligent Chat",
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              isPinned: false,
              pinOrder: null,
              mode: "general",
              selectedEngineId: null,
              userEmail: user.email || "",
              messages: [],
            };
            syncChatToSupabase(defaultChat, user.email || "", user.uid).catch((e) => console.warn(e));
            setSessions([defaultChat]);
            sessionsRef.current = [defaultChat];
            setActiveSessionId(defaultId);
            activeSessionIdRef.current = defaultId;
            return;
          }

          // Sort chat summaries by pinned and updatedAt
          allSummaries.sort((a, b) => {
            if (a.isPinned && !b.isPinned) return -1;
            if (!a.isPinned && b.isPinned) return 1;
            if (a.isPinned && b.isPinned) {
              return (a.pinOrder ?? 0) - (b.pinOrder ?? 0);
            }
            return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
          });

          console.log("[PIN FETCH DEBUG] fetched chat pin state:",
            allSummaries.map(s => ({
              id: s.id,
              title: s.title,
              isPinned: s.isPinned,
              pinOrder: s.pinOrder
            }))
          );

          let mergedSessionsResult: ChatSession[] = [];
          setSessions((prevSessions) => {
            console.log("[PIN OVERWRITE DEBUG] sessions update source: loadChats");
            if (
              isJoiningSharedRef.current ||
              isLoadingRef.current ||
              isGeneratingRef.current ||
              chatSyncEpochRef.current !== startEpoch
            ) {
              return prevSessions;
            }
            const merged = allSummaries.map((summary) => {
              const existing = prevSessions.find((s) => s.id === summary.id);
              const existingMsgs = existing?.messages || [];
              const summaryMsgs = summary.messages || [];
              const combinedMsgs = mergeAndSortMessages(existingMsgs, summaryMsgs);

              const localMutation = pinMutationsRef.current.get(summary.id);

              console.log("[PIN LOAD DEBUG]", {
                chatId: summary.id,
                remoteIsPinned: summary.isPinned,
                remotePinOrder: summary.pinOrder,
                localIsPinned: existing?.isPinned,
                localPinOrder: existing?.pinOrder,
                hasLocalMutation: !!localMutation,
              });

              let finalIsPinned = summary.isPinned;
              let finalPinOrder = summary.pinOrder;

              if (localMutation) {
                const isRecent = Date.now() - localMutation.updatedAt < 30000;
                if (isRecent) {
                  finalIsPinned = localMutation.isPinned;
                  finalPinOrder = localMutation.pinOrder;
                }
                if (
                  summary.isPinned === localMutation.isPinned &&
                  (summary.pinOrder === localMutation.pinOrder || !localMutation.isPinned)
                ) {
                  pinMutationsRef.current.delete(summary.id);
                }
              }

              const mergedChat = {
                ...summary,
                isPinned: finalIsPinned,
                pinOrder: finalPinOrder,
                isArchived: existing?.isArchived !== undefined ? existing.isArchived : summary.isArchived,
                spaceId: summary.spaceId ?? existing?.spaceId ?? spaceBindingsRef.current[summary.id],
                messages: combinedMsgs,
              };

              console.log("[PIN LOAD DEBUG] FINAL MERGED:", {
                chatId: mergedChat.id,
                isPinned: mergedChat.isPinned,
                pinOrder: mergedChat.pinOrder,
              });

              return mergedChat;
            });

            const localOnly = prevSessions.filter(
              (s) => !deletedChatIdsRef.current.has(s.id) && !allSummaries.some((sum) => sum.id === s.id)
            );

            mergedSessionsResult = dedupeById([...localOnly, ...merged]);

            // Ensure all pinned chats have unique sequential orders (1..N) without duplicates
            const pinnedList = mergedSessionsResult.filter((s) => s.isPinned);
            if (pinnedList.length > 0) {
              const seenOrders = new Set<number>();
              let hasDuplicatesOrInvalid = false;
              for (const p of pinnedList) {
                if (typeof p.pinOrder !== "number" || !Number.isInteger(p.pinOrder) || p.pinOrder < 1 || seenOrders.has(p.pinOrder)) {
                  hasDuplicatesOrInvalid = true;
                  break;
                }
                seenOrders.add(p.pinOrder);
              }

              if (hasDuplicatesOrInvalid) {
                console.log("[PIN LOAD HEALING] Duplicate or invalid pin_order detected in loadChats. Normalizing to unique sequential 1..N");
                // Sort deterministically: by current valid pinOrder (ascending, invalid/nulls last), then updatedAt (newer first)
                pinnedList.sort((a, b) => {
                  const orderA = typeof a.pinOrder === "number" && a.pinOrder >= 1 ? a.pinOrder : 999;
                  const orderB = typeof b.pinOrder === "number" && b.pinOrder >= 1 ? b.pinOrder : 999;
                  if (orderA !== orderB) return orderA - orderB;
                  return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
                });

                const fixedOrderMap = new Map<string, number>();
                pinnedList.forEach((chat, index) => {
                  const normalizedOrder = index + 1;
                  fixedOrderMap.set(chat.id, normalizedOrder);
                  if (chat.pinOrder !== normalizedOrder) {
                    console.log(`[PIN LOAD HEALING] Healing chat ${chat.id} from pinOrder ${chat.pinOrder} -> ${normalizedOrder}`);
                    chat.pinOrder = normalizedOrder;
                    pinMutationsRef.current.set(chat.id, {
                      isPinned: true,
                      pinOrder: normalizedOrder,
                      updatedAt: Date.now(),
                    });
                    // Persist normalized order to Supabase
                    updateChatPinStatusInSupabase(chat.id, true, normalizedOrder, user?.uid).catch((err) =>
                      console.warn("[PIN LOAD HEALING] Failed to persist normalized pinOrder:", err)
                    );
                  }
                });

                mergedSessionsResult = mergedSessionsResult.map((s) => {
                  if (s.isPinned && fixedOrderMap.has(s.id)) {
                    return {
                      ...s,
                      pinOrder: fixedOrderMap.get(s.id)!,
                    };
                  }
                  return s;
                });
              }
            }

            mergedSessionsResult.sort((a, b) => {
              if (a.isPinned && !b.isPinned) return -1;
              if (!a.isPinned && b.isPinned) return 1;
              if (a.isPinned && b.isPinned) {
                return (a.pinOrder ?? 0) - (b.pinOrder ?? 0);
              }
              return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
            });

            mergedSessionsResult.forEach((s) => {
              console.log("[PIN OVERWRITE DEBUG] value being written:", {
                id: s.id,
                isPinned: s.isPinned,
                pinOrder: s.pinOrder
              });
            });
            sessionsRef.current = mergedSessionsResult;
            safeStorage.setItem(`nexa_sessions_${currentUid}`, JSON.stringify(mergedSessionsResult));
            return mergedSessionsResult;
          });

          // Ensure activeSessionId remains preserved on existing sessions
          setActiveSessionId((currentId) => {
            if (isJoiningSharedRef.current || isLoadingRef.current || isGeneratingRef.current) {
              return currentId;
            }
            const targetId = currentId || activeSessionIdRef.current;
            if (targetId) {
              const existsInRef = sessionsRef.current.some((s) => s.id === targetId);
              const existsInMerged = mergedSessionsResult.some((s) => s.id === targetId);
              const existsInSummaries = allSummaries.some((s) => s.id === targetId);
              if (existsInRef || existsInMerged || existsInSummaries) {
                return targetId;
              }
            }
            const cachedActiveId = safeStorage.getItem(`nexa_active_session_id_${user.uid}`);
            if (cachedActiveId && (sessionsRef.current.some((s) => s.id === cachedActiveId) || mergedSessionsResult.some((s) => s.id === cachedActiveId) || allSummaries.some((s) => s.id === cachedActiveId))) {
              return cachedActiveId;
            }
            if (mergedSessionsResult.length > 0) {
              return mergedSessionsResult[0].id;
            }
            if (sessionsRef.current.length > 0) {
              return sessionsRef.current[0].id;
            }
            return allSummaries.length > 0 ? allSummaries[0].id : "";
          });
        } catch (error) {
          console.error("[Nexa Client] [LOG] Supabase chats load error:", error);
        }
      };

      loadChats();
      loadDeletedChats(user);
      const pollInterval = setInterval(loadChats, 3500);

      // Realtime listener for cross-device updates
      const channel = supabase
        .channel(`user-sync-${user.uid}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "chats" }, (payload) => {
          console.log("[PIN REALTIME TRACE] postgres_changes chats event received", payload);
          loadChats();
          loadDeletedChats(user);
        })
        .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, (payload) => {
          console.log("[PIN REALTIME TRACE] postgres_changes messages event received", payload);
          loadChats();
        })
        .subscribe();

      chatsUnsubscribeRef.current = () => {
        clearInterval(pollInterval);
        supabase.removeChannel(channel);
      };
    } else {
      // User is Guest Mode
      console.log("[Nexa Client] [LOG] Entering Guest Mode. Subscribing to cached guest sessions.");
      const loadedGuestSpaces = loadSpacesForUser("guest@nexa.ai");
      setSpaces(loadedGuestSpaces);
      spacesRef.current = loadedGuestSpaces;
      const loadedGuestBindings = loadChatSpaceBindings("guest@nexa.ai");
      spaceBindingsRef.current = loadedGuestBindings;
      const loadedGuestMemories = loadMemoriesForUser("guest@nexa.ai");
      setMemories(loadedGuestMemories);
      memoriesRef.current = loadedGuestMemories;
      const loadedGuestSmartPrefs = loadSmartToolbarPrefs("guest@nexa.ai");
      setSmartToolbarPrefs(loadedGuestSmartPrefs);
      smartToolbarPrefsRef.current = loadedGuestSmartPrefs;
      
      // Load guest sessions
      let loadedSessions: ChatSession[] = [];
      let cached = safeStorage.getItem("nexa_sessions_guest@nexa.ai") || safeStorage.getItem("nexa_sessions");
      if (cached) {
        try {
          const parsed = JSON.parse(cached) as ChatSession[];
          if (parsed && parsed.length > 0) {
            loadedSessions = parsed;
          }
        } catch (e) {
          console.error("[Nexa Client] [LOG] Failed to parse guest sessions:", e);
        }
      }

      // Preserve any in-memory joined sessions in sessionsRef.current
      if (sessionsRef.current.length > 0) {
        sessionsRef.current.forEach((s) => {
          if (!loadedSessions.some((ls) => ls.id === s.id)) {
            loadedSessions.unshift(s);
          }
        });
      }

      // If no guest sessions, seed a default one (unless joining a shared conversation)
      if (loadedSessions.length === 0 && !activeSessionIdRef.current && !isJoiningSharedRef.current) {
        const newId = `session-${Date.now()}`;
        loadedSessions = [{
          id: newId,
          title: "Core Assistant Chat",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          messages: [],
          isPinned: false,
          mode: "general",
        }];
      }

      loadedSessions = dedupeById(loadedSessions);
      setSessions(loadedSessions);
      sessionsRef.current = loadedSessions;

      // Load guest deleted sessions from local storage
      let loadedDeleted: ChatSession[] = [];
      const cachedDeleted = safeStorage.getItem("nexa_deleted_sessions_guest") || safeStorage.getItem("nexa_deleted_sessions_guest@nexa.ai");
      if (cachedDeleted) {
        try {
          loadedDeleted = JSON.parse(cachedDeleted);
        } catch (e) {
          console.error("[Nexa Client] Failed to parse guest deleted sessions:", e);
        }
      }
      setDeletedSessions(loadedDeleted);
      loadedDeleted.forEach((d) => deletedChatIdsRef.current.add(d.id));
      loadedSessions = loadedSessions
        .filter((s) => !deletedChatIdsRef.current.has(s.id))
        .map((s) => ({
          ...s,
          spaceId: s.spaceId || loadedGuestBindings[s.id],
        }));
      setSessions(loadedSessions);
      sessionsRef.current = loadedSessions;

      // Restore activeSessionId for Guest, preferring activeSessionIdRef.current if set
      if (!isJoiningSharedRef.current) {
        const cachedActiveId = activeSessionIdRef.current || safeStorage.getItem("nexa_active_session_id_guest@nexa.ai") || safeStorage.getItem("nexa_active_session_id");
        if (cachedActiveId && loadedSessions.some((s) => s.id === cachedActiveId)) {
          setActiveSessionId(cachedActiveId);
          activeSessionIdRef.current = cachedActiveId;
        } else if (loadedSessions.length > 0 && !activeSessionIdRef.current) {
          setActiveSessionId(loadedSessions[0].id);
          activeSessionIdRef.current = loadedSessions[0].id;
        }
      }
    }

    return () => {
      if (chatsUnsubscribeRef.current) {
        chatsUnsubscribeRef.current();
        chatsUnsubscribeRef.current = null;
      }
    };
  }, [user?.uid, user?.email, user?.isGuest]);

  // Subscribe to the messages of the active session in real-time
  useEffect(() => {
    if (messagesUnsubscribeRef.current) {
      messagesUnsubscribeRef.current();
      messagesUnsubscribeRef.current = null;
    }

    if (activeSessionId) {
      console.log("[Nexa Client] Subscribing/polling messages for chat:", activeSessionId);
      
      const loadMessages = async () => {
        if (isLoadingRef.current || isGeneratingRef.current) {
          return;
        }
        const startEpoch = chatSyncEpochRef.current;
        try {
          let fetchedMessages: Message[] = [];

          // 1. Fetch directly from Supabase for all users
          try {
            fetchedMessages = await fetchMessagesFromSupabase(activeSessionId);
          } catch (sbErr) {
            console.warn("[Nexa Client] Error fetching messages from Supabase:", sbErr);
          }

          // 2. Fetch from /api/share/session and merge
          const effectiveEmail = user?.email || "guest@nexa.ai";
          const res = await safeFetchJson(`/api/share/session/${activeSessionId}?email=${encodeURIComponent(effectiveEmail)}`);
          if (res.data && res.data.success && res.data.session && Array.isArray(res.data.session.messages)) {
            const sharedMsgs = res.data.session.messages;
            if (sharedMsgs.length > 0) {
              fetchedMessages = mergeAndSortMessages(fetchedMessages, sharedMsgs);
            }
          }

          if (
            isLoadingRef.current ||
            isGeneratingRef.current ||
            chatSyncEpochRef.current !== startEpoch
          ) {
            return;
          }

          setSyncStatus("Connected");

          if (fetchedMessages.length > 0) {
            setSessions((prevSessions) => {
              if (
                isLoadingRef.current ||
                isGeneratingRef.current ||
                chatSyncEpochRef.current !== startEpoch
              ) {
                return prevSessions;
              }

              const existingIdx = prevSessions.findIndex((s) => s.id === activeSessionId);
              if (existingIdx !== -1) {
                const s = prevSessions[existingIdx];
                const combined = mergeAndSortMessages(s.messages, fetchedMessages);

                if (JSON.stringify(s.messages) !== JSON.stringify(combined)) {
                  console.log(
                    `[Nexa Client] [loadMessages] Updated messages for ${s.id}. ` +
                    `Local count: ${s.messages.length}, Combined count: ${combined.length}`
                  );
                  const updated = [...prevSessions];
                  updated[existingIdx] = {
                    ...s,
                    messages: combined,
                  };
                  return updated;
                }
                return prevSessions;
              } else {
                const sortedFetched = mergeAndSortMessages([], fetchedMessages);
                console.log(
                  `[Nexa Client] [loadMessages] Upserting missing session ${activeSessionId} into state with ${sortedFetched.length} messages.`
                );
                const newSession: ChatSession = {
                  id: activeSessionId,
                  title: "Collaborative Conversation",
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                  messages: sortedFetched,
                  isPinned: false,
                  mode: "general",
                  userEmail: user?.email || "guest@nexa.ai",
                  isShared: true,
                };
                return [newSession, ...prevSessions];
              }
            });
          }
        } catch (error) {
          console.error("Messages fetch error:", error);
          setSyncStatus("Reconnecting");
        }
      };

      loadMessages();
      const pollInterval = setInterval(loadMessages, 3000);
      messagesUnsubscribeRef.current = () => clearInterval(pollInterval);
    }

    return () => {
      if (messagesUnsubscribeRef.current) {
        messagesUnsubscribeRef.current();
        messagesUnsubscribeRef.current = null;
      }
    };
  }, [activeSessionId, user?.uid, user?.email, user?.isGuest]);

  // --- WebSocket & Real-Time Sharing Coordination Effect ---
  useEffect(() => {
    if (!activeSessionId || !user) {
      setIsSharedSession(false);
      setSharedRole(null);
      setSharedParticipants([]);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      return;
    }

    let isSubscribed = true;
    let ws: WebSocket | null = null;

    const checkSharingAndConnect = async () => {
      try {
        const hashToken = window.location.hash.includes("#share=") ? window.location.hash.split("#share=")[1] : "";
        const initialTokenParam = joinTokenInput || hashToken || "";
        const infoUrl = `/api/share/info/${activeSessionId}?email=${encodeURIComponent(user.email || "")}${
          initialTokenParam ? `&token=${encodeURIComponent(initialTokenParam)}` : ""
        }`;
        const { data } = await safeFetchJson(infoUrl);
        
        if (!isSubscribed) return;

        if (data && data.success && data.isShared && data.config?.isSharingActive) {
          setIsSharedSession(true);
          const config = data.config;
          const userEmail = (user.email || "").toLowerCase().trim();
          const targetChatId = data.actualChatId || activeSessionId;
          
          let role: 'owner' | 'editor' | 'viewer' = 'viewer';
          if (config.ownerEmail === userEmail) {
            role = 'owner';
          } else {
            const p = config.participants?.find((part: any) => part.email === userEmail);
            if (p) {
              role = p.role;
            } else if (config.defaultPermission === "chat") {
              role = 'editor';
            }
          }
          setSharedRole(role);
          setSharedParticipants(config.participants || []);

          // Fetch latest shared session messages to ensure synchronization
          const tokenParam = joinTokenInput || hashToken || config.shareToken || "";
          
          const startEpoch = chatSyncEpochRef.current;
          const { data: sessionData } = await safeFetchJson(`/api/share/session/${targetChatId}?email=${encodeURIComponent(user.email || "")}&token=${encodeURIComponent(tokenParam)}`);
          if (
            sessionData &&
            sessionData.success &&
            sessionData.session &&
            isSubscribed &&
            !isLoadingRef.current &&
            !isGeneratingRef.current &&
            chatSyncEpochRef.current === startEpoch
          ) {
            setSessions((prev) => {
              if (
                isLoadingRef.current ||
                isGeneratingRef.current ||
                chatSyncEpochRef.current !== startEpoch
              ) {
                return prev;
              }
              const exists = prev.some((s) => s.id === targetChatId);
              const remoteSharedMsgs = Array.isArray(sessionData.session.messages)
                ? sessionData.session.messages
                : [];
              const formattedSession = {
                id: sessionData.session.id,
                title: sessionData.session.title || "Collaborative Chat",
                createdAt: sessionData.session.createdAt || new Date().toISOString(),
                updatedAt: sessionData.session.updatedAt || new Date().toISOString(),
                isPinned: false,
                mode: sessionData.session.mode || "general",
                selectedEngineId: sessionData.session.selectedEngineId || null,
                userEmail: sessionData.session.userEmail || "",
                messages: mergeAndSortMessages([], remoteSharedMsgs),
                isShared: true,
              };

              if (exists) {
                return prev.map((s) => {
                  if (s.id === targetChatId) {
                    return {
                      ...s,
                      title: formattedSession.title,
                      messages: mergeAndSortMessages(s.messages, remoteSharedMsgs),
                      mode: formattedSession.mode,
                    };
                  }
                  return s;
                });
              } else {
                return [formattedSession, ...prev];
              }
            });
          } else if (sessionData && !sessionData.success) {
            console.warn("[Nexa Client] Could not fetch shared session:", sessionData.error);
          }

          // Connect to WebSocket
          const supaAuthToken = await getSupabaseBearerToken();
          if (!isSubscribed) return;

          if (wsRef.current) {
            wsRef.current.close();
          }

          const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
          const wsUrl = `${protocol}//${window.location.host}`;
          ws = new WebSocket(wsUrl);
          wsRef.current = ws;

          ws.onopen = () => {
            console.log("[Nexa WS client] Connected successfully to share room:", activeSessionId);
            setSyncStatus("Connected");
            ws?.send(
              JSON.stringify({
                type: "join-room",
                chatId: activeSessionId,
                shareToken: tokenParam || undefined,
                authToken: supaAuthToken || undefined,
                user: {
                  email: user.email,
                  fullName: user.fullName,
                },
              })
            );
          };

          ws.onmessage = (event) => {
            setSyncStatus("Connected");
            try {
              const payload = JSON.parse(event.data);
              console.log("[Nexa WS client] Message received:", payload);
              
              if (payload.type === "presence-update") {
                if (isSubscribed) {
                  setSharedParticipants(payload.participants || []);
                }
              } else if (payload.type === "message-sync") {
                if (isSubscribed) {
                  const message = payload.message;
                  setSessions((prev) =>
                    prev.map((s) => {
                      if (s.id === activeSessionId) {
                        return {
                          ...s,
                          messages: mergeAndSortMessages(s.messages, [message]),
                          updatedAt: new Date().toISOString(),
                        };
                      }
                      return s;
                    })
                  );
                }
              } else if (payload.type === "notification") {
                console.info("[Nexa Collaboration Info]", payload.message);
              } else if (payload.type === "revoked") {
                setCustomToast({
                  title: "Sharing Session Ended",
                  message: payload.message || "This sharing session was revoked by the owner.",
                  type: "warning",
                });
                setIsSharedSession(false);
                setSharedRole(null);
                ws?.close();
              }
            } catch (err) {
              console.error("[Nexa WS client] Error parsing event data:", err);
            }
          };

          ws.onclose = () => {
            console.log("[Nexa WS client] Socket closed for room:", activeSessionId);
            if (isSubscribed) {
              setSyncStatus("Reconnecting");
            }
          };

          ws.onerror = (err) => {
            console.error("[Nexa WS client] Socket error occurred:", err);
            if (isSubscribed) {
              setSyncStatus("Reconnecting");
            }
          };

        } else {
          setIsSharedSession(false);
          setSharedRole(null);
          setSharedParticipants([]);
          if (wsRef.current) {
            wsRef.current.close();
            wsRef.current = null;
          }
        }
      } catch (err) {
        console.error("Error updating sharing metadata:", err);
      }
    };

    checkSharingAndConnect();

    return () => {
      isSubscribed = false;
      if (ws) {
        ws.close();
      }
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
    };
  }, [activeSessionId, user]);

  useEffect(() => {
    console.log("[Nexa Restorations Debug] [settings update] Settings state updated:", settings);
    safeStorage.setItem("nexa_settings", JSON.stringify({ ...settings, isAdminVerified: false }));
  }, [settings]);

  useEffect(() => {
    if (isAuthLoading) return;
    if (sessions.length === 0) return; // Don't persist empty state over valid cache
    const currentUid = user?.isGuest ? "guest@nexa.ai" : (user?.uid || "guest@nexa.ai");
    
    if (currentUid) {
      lastWriteUidRef.current = currentUid;
      safeStorage.setItem(`nexa_sessions_${currentUid}`, JSON.stringify(sessions));
      if (activeSessionId) {
        safeStorage.setItem(`nexa_active_session_id_${currentUid}`, activeSessionId);
      }
    }
  }, [sessions, activeSessionId, user, isAuthLoading]);

  useEffect(() => {
    console.log("[Nexa Restorations Debug] [admin metrics update] Admin metrics updated.");
    safeStorage.setItem("nexa_admin_metrics", JSON.stringify(adminMetrics));
  }, [adminMetrics]);

  const activeSession = sessions.find((s) => s.id === activeSessionId) || sessions[0] || ({ id: "", title: "", messages: [], mode: "general", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), isPinned: false } as ChatSession);

  const activeChatSpace = useMemo(() => {
    if (!activeSession?.spaceId) return null;
    return spaces.find((sp) => sp.id === activeSession.spaceId) || null;
  }, [spaces, activeSession?.spaceId]);

  // Interactive Code & Preview Canvas workspace state
  const [isCanvasOpen, setIsCanvasOpen] = useState(false);
  const [isCanvasExpanded, setIsCanvasExpanded] = useState(false);
  const [activeCanvasArtifactId, setActiveCanvasArtifactId] = useState<string | null>(null);
  const [canvasDrafts, setCanvasDrafts] = useState<Record<string, string>>({});
  const [isContentDrawerOpen, setIsContentDrawerOpen] = useState(false);
  const [isIncognitoOpen, setIsIncognitoOpen] = useState(false);
  const prevBusyForCanvasRef = useRef(false);
  const autoOpenedMsgIdsRef = useRef<Set<string>>(new Set());

  const contentItemCount = useMemo(
    () => extractChatContentItems(activeSession).length,
    [activeSession]
  );

  const canvasArtifacts = useMemo(() => {
    const extracted = extractArtifactsFromMessages(
      activeSession.id,
      activeSession.messages || [],
      canvasDrafts
    );
    const extras = customCanvasArtifacts
      .filter((a) => a.sessionId === activeSession.id)
      .map((a) => ({
        ...a,
        code: typeof canvasDrafts[a.id] === "string" ? canvasDrafts[a.id] : a.code,
      }));
    const merged = [...extracted];
    for (const extra of extras) {
      if (!merged.some((item) => item.id === extra.id)) {
        merged.push(extra);
      }
    }
    return merged;
  }, [activeSession.id, activeSession.messages, canvasDrafts, customCanvasArtifacts]);

  const activeCanvasArtifact = useMemo(() => {
    if (canvasArtifacts.length === 0) return null;
    if (activeCanvasArtifactId) {
      const found = canvasArtifacts.find((a) => a.id === activeCanvasArtifactId);
      if (found) return found;
    }
    return canvasArtifacts[canvasArtifacts.length - 1];
  }, [canvasArtifacts, activeCanvasArtifactId]);

  useEffect(() => {
    setIsCanvasOpen(false);
    setIsCanvasExpanded(false);
    setActiveCanvasArtifactId(null);
  }, [activeSession.id]);

  useEffect(() => {
    if (currentView !== "chat" || !activeSession?.messages?.length) {
      setIsContentDrawerOpen(false);
    }
  }, [currentView, activeSession?.messages?.length]);

  // Auto-open on desktop (or advance active Canvas version) when an assistant turn completes with a runnable artifact
  useEffect(() => {
    const isBusyNow = isLoading || isGenerating;
    const wasBusy = prevBusyForCanvasRef.current;
    prevBusyForCanvasRef.current = isBusyNow;

    if (!wasBusy || isBusyNow) return;
    const msgs = activeSession.messages || [];
    const latestAssistant = [...msgs]
      .reverse()
      .find((m) => m.role === "assistant" && m.content);
    if (!latestAssistant) return;
    if (autoOpenedMsgIdsRef.current.has(latestAssistant.id)) return;
    autoOpenedMsgIdsRef.current.add(latestAssistant.id);

    const msgArtifacts = canvasArtifacts.filter(
      (a) => a.messageId === latestAssistant.id
    );
    if (msgArtifacts.length === 0) return;

    const preferredArtifact =
      msgArtifacts.find((a) => isAutoOpenableArtifact(a.language, a.code)) ||
      msgArtifacts[msgArtifacts.length - 1];

    if (isCanvasOpen) {
      setActiveCanvasArtifactId(preferredArtifact.id);
      return;
    }

    if (
      typeof window !== "undefined" &&
      window.innerWidth >= 1024 &&
      isAutoOpenableArtifact(preferredArtifact.language, preferredArtifact.code)
    ) {
      setActiveCanvasArtifactId(preferredArtifact.id);
      setIsContentDrawerOpen(false);
      setIsCanvasOpen(true);
    }
  }, [isLoading, isGenerating, activeSession.messages, canvasArtifacts, isCanvasOpen]);

  const handleOpenCanvasFromMessage = useCallback(
    ({ messageId, blockIndex }: { messageId: string; blockIndex: number }) => {
      setActiveCanvasArtifactId(buildArtifactId(messageId, blockIndex));
      setIsContentDrawerOpen(false);
      setIsCanvasOpen(true);
    },
    []
  );

  const handleUpdateCanvasCode = useCallback(
    (artifactId: string, nextCode: string) => {
      setCanvasDrafts((prev) => ({ ...prev, [artifactId]: nextCode }));
      const target = customCanvasArtifacts.find((a) => a.id === artifactId);
      if (target?.serverWorkspaceId) {
        const wsId = target.serverWorkspaceId;
        if (workspaceSaveTimersRef.current[wsId]) {
          window.clearTimeout(workspaceSaveTimersRef.current[wsId]);
        }
        workspaceSaveTimersRef.current[wsId] = window.setTimeout(() => {
          try {
            const parsedPayload = JSON.parse(nextCode);
            safeFetchJson(`/api/workspaces/artifacts/${wsId}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                title: parsedPayload?.title || parsedPayload?.deckTitle || parsedPayload?.notebookTitle || target.title,
                payload: parsedPayload,
              }),
            });
          } catch {
            // ignore mid-edit invalid JSON
          }
        }, 700);
      }
    },
    [customCanvasArtifacts]
  );

  const handleOpenWorkspaceItem = useCallback((item: SavedWorkspaceItem) => {
    const id = `ws-art-${item.id}`;
    const serialized = JSON.stringify(item.payload || {}, null, 2);
    const artifact: CanvasArtifact = {
      id,
      sessionId: activeSessionId || "global",
      messageId: `ws-msg-${item.id}`,
      blockIndex: 0,
      version: 1,
      title: item.title,
      language: item.kind,
      rawLanguage: item.kind,
      originalCode: serialized,
      code: serialized,
      createdAt: item.updatedAt || new Date().toISOString(),
      serverWorkspaceId: item.id,
    };
    setCustomCanvasArtifacts((prev) => {
      const rest = prev.filter((a) => a.id !== id);
      return [artifact, ...rest];
    });
    setCanvasDrafts((prev) => ({ ...prev, [id]: serialized }));
    setActiveCanvasArtifactId(id);
    setIsCanvasOpen(true);
    setCurrentView("chat");
  }, [activeSessionId]);

  const handleOpenCoworkDeliverable = useCallback(
    (title: string, markdown: string, target: string) => {
      const id = `cowork-${Date.now()}`;
      const lang =
        target === "doc"
          ? "doc"
          : target === "slides"
            ? "markdown"
            : "markdown";
      const code =
        lang === "doc"
          ? JSON.stringify({
              title,
              html: `<h1>${title}</h1><p>${markdown.replace(/\n\n/g, "</p><p>").replace(/\n/g, "<br/>")}</p>`,
              markdown,
            })
          : markdown;
      const artifact: CanvasArtifact = {
        id,
        sessionId: activeSessionId || "global",
        messageId: id,
        blockIndex: 0,
        version: 1,
        title,
        language: lang,
        rawLanguage: lang,
        originalCode: code,
        code,
        createdAt: new Date().toISOString(),
      };
      setCustomCanvasArtifacts((prev) => [artifact, ...prev]);
      setActiveCanvasArtifactId(id);
      setIsCanvasOpen(true);
      setCurrentView("chat");
    },
    [activeSessionId]
  );

  // Poll unread Cowork & Scheduled Task completion count gently
  useEffect(() => {
    let active = true;
    const poll = async () => {
      if (document.visibilityState === "hidden") return;
      const res = await safeFetchJson<any>("/api/cowork/jobs");
      if (!active || !res.ok || !res.data) return;
      const nextCount = Number(res.data.unreadCount || 0);
      setUnreadAutomationCount(nextCount);
      if (nextCount > lastUnreadAlertCountRef.current) {
        const newestDone = (res.data.jobs || []).find(
          (j: any) => !j.isRead && (j.status === "completed" || j.status === "failed")
        );
        if (newestDone) {
          setCustomToast({
            title: newestDone.status === "completed" ? "Background Job Ready" : "Background Job Failed",
            message: newestDone.title || "Open Workspaces to review results.",
            type: newestDone.status === "completed" ? "success" : "warning",
          });
          if (settings.backgroundAlerts !== false) {
            showDesktopCompletionNotification({
              title: newestDone.status === "completed" ? "Imbris Task Ready" : "Imbris Task Failed",
              body: newestDone.title || "Your delegated background task has finished.",
              tag: `cowork-${newestDone.id}`,
              onClick: () => {
                setWorkspacesTab("cowork");
                setIsWorkspacesOpen(true);
              },
            });
          }
        }
      }
      lastUnreadAlertCountRef.current = nextCount;
    };
    poll();
    const id = window.setInterval(poll, 20000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [settings.backgroundAlerts]);

  const handleResetCanvasCode = useCallback((artifactId: string) => {
    setCanvasDrafts((prev) => {
      const next = { ...prev };
      delete next[artifactId];
      return next;
    });
  }, []);

  const handleRestoreCanvasVersion = useCallback(
    (sourceArtifact: CanvasArtifact) => {
      const nowIso = new Date().toISOString();
      const restoredId = `restored-${sourceArtifact.sessionId}-${Date.now()}`;
      const nextVersion = canvasArtifacts.length + 1;
      const restored: CanvasArtifact = {
        ...sourceArtifact,
        id: restoredId,
        version: nextVersion,
        title: sourceArtifact.title.replace(/\s*\(restored from v\d+\)$/i, "") + ` (restored from v${sourceArtifact.version})`,
        originalCode: sourceArtifact.code,
        code: sourceArtifact.code,
        createdAt: nowIso,
      };
      setCustomCanvasArtifacts((prev) => [...prev, restored]);
      setActiveCanvasArtifactId(restoredId);
    },
    [canvasArtifacts.length]
  );

  const handleToggleNavbarCanvas = useCallback(() => {
    if (isCanvasOpen) {
      setIsCanvasOpen(false);
      setIsCanvasExpanded(false);
    } else if (canvasArtifacts.length > 0) {
      if (
        !activeCanvasArtifactId ||
        !canvasArtifacts.some((a) => a.id === activeCanvasArtifactId)
      ) {
        setActiveCanvasArtifactId(canvasArtifacts[canvasArtifacts.length - 1].id);
      }
      setIsContentDrawerOpen(false);
      setIsCanvasOpen(true);
    }
  }, [isCanvasOpen, canvasArtifacts, activeCanvasArtifactId]);

  const handleToggleContentDrawer = useCallback(() => {
    setIsContentDrawerOpen((prev) => {
      const next = !prev;
      if (next) {
        setIsCanvasOpen(false);
        setIsCanvasExpanded(false);
      }
      return next;
    });
  }, []);

  const getMemoryStorageUid = useCallback(() => {
    return user && !user.isGuest && user.uid ? user.uid : "guest@nexa.ai";
  }, [user]);

  const handleAddMemory = useCallback(
    (content: string, category: MemoryCategory, source: UserMemoryItem["source"] = "manual") => {
      const trimmed = content.trim();
      if (!trimmed) return;
      const nowIso = new Date().toISOString();
      const uid = getMemoryStorageUid();
      const newItem: UserMemoryItem = {
        id: `mem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        content: trimmed.slice(0, 320),
        category,
        enabled: true,
        createdAt: nowIso,
        updatedAt: nowIso,
        source,
        status: source === "auto" || source === "merged" ? "pending_review" : "active",
      };
      setMemories((prev) => {
        if (prev.some((m) => m.content.toLowerCase() === newItem.content.toLowerCase())) {
          return prev;
        }
        const next = [newItem, ...prev];
        memoriesRef.current = next;
        saveMemoriesForUser(uid, next);
        return next;
      });
    },
    [getMemoryStorageUid]
  );

  const handleUpdateMemory = useCallback(
    (id: string, patch: Partial<UserMemoryItem>) => {
      const uid = getMemoryStorageUid();
      setMemories((prev) => {
        const next = prev.map((m) => (m.id === id ? { ...m, ...patch } : m));
        memoriesRef.current = next;
        saveMemoriesForUser(uid, next);
        return next;
      });
    },
    [getMemoryStorageUid]
  );

  const handleOrganizeMemoriesNow = useCallback(async () => {
    const activeSess = sessionsRef.current.find((s) => s.id === activeSessionId);
    const msgs = (activeSess?.messages || []).filter((m) => Boolean(m.content && m.content.trim())).slice(-12);
    if (msgs.length === 0) {
      setCustomToast({
        title: "Nothing to organize yet",
        message: "Start a conversation first so Imbris can extract durable preferences.",
        type: "info",
      });
      return;
    }
    setIsOrganizingMemory(true);
    try {
      const res = await safeFetchJson<any>("/api/memory/organize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: msgs.map((m) => ({ role: m.role, content: m.content })),
          existingMemories: memoriesRef.current.map((m) => ({
            id: m.id,
            content: m.content,
            category: m.category,
          })),
        }),
      });
      const proposals: any[] = Array.isArray(res.data?.proposals) ? res.data.proposals : [];
      if (proposals.length === 0) {
        setCustomToast({
          title: "Memory is up to date",
          message: "No new durable facts or preferences found in this chat.",
          type: "info",
        });
        return;
      }
      const uid = getMemoryStorageUid();
      const nowIso = new Date().toISOString();
      setMemories((prev) => {
        let next = [...prev];
        for (const p of proposals) {
          if (p.action === "merge" && p.targetId) {
            next = next.map((m) =>
              m.id === p.targetId
                ? {
                    ...m,
                    previousContent: m.content,
                    content: p.content,
                    category: p.category,
                    source: "merged",
                    status: "pending_review",
                    reason: p.reason,
                    updatedAt: nowIso,
                  }
                : m
            );
          } else if (!next.some((m) => m.content.toLowerCase() === String(p.content).toLowerCase())) {
            next.unshift({
              id: `mem-auto-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              content: p.content,
              category: p.category,
              enabled: true,
              createdAt: nowIso,
              updatedAt: nowIso,
              source: "auto",
              status: "pending_review",
              confidence: p.confidence,
              reason: p.reason,
            });
          }
        }
        memoriesRef.current = next;
        saveMemoriesForUser(uid, next);
        return next;
      });
      setCustomToast({
        title: "Memories Organized",
        message: `${proposals.length} suggestion${proposals.length > 1 ? "s" : ""} added for review.`,
        type: "success",
      });
    } finally {
      setIsOrganizingMemory(false);
    }
  }, [activeSessionId, getMemoryStorageUid]);

  const handleDeleteMemory = useCallback(
    (id: string) => {
      const uid = getMemoryStorageUid();
      setMemories((prev) => {
        const next = prev.filter((m) => m.id !== id);
        memoriesRef.current = next;
        saveMemoriesForUser(uid, next);
        return next;
      });
    },
    [getMemoryStorageUid]
  );

  const handleToggleSmartPref = useCallback(
    (key: keyof SmartToolbarPrefs) => {
      const uid = getMemoryStorageUid();
      setSmartToolbarPrefs((prev) => {
        const next = { ...prev, [key]: !prev[key] };
        smartToolbarPrefsRef.current = next;
        saveSmartToolbarPrefs(uid, next);
        return next;
      });
    },
    [getMemoryStorageUid]
  );

  const handleOpenMessageInCanvas = useCallback(
    (msg: Message) => {
      const cleanBody = (msg.content || "").replace(/\[\/?TLDR\]/gi, "").trim();
      if (!cleanBody) return;
      const artifactId = `msg-canvas-${msg.id}`;
      const title = extractArtifactTitle(cleanBody, "markdown", 1);
      const artifact: CanvasArtifact = {
        id: artifactId,
        sessionId: activeSession.id,
        messageId: msg.id,
        blockIndex: 0,
        version: canvasArtifacts.length + 1,
        title: title === "Markdown Preview 1" ? "Imbris Answer Workspace" : title,
        language: "markdown",
        rawLanguage: "markdown",
        originalCode: cleanBody,
        code: cleanBody,
        createdAt: msg.timestamp || new Date().toISOString(),
      };
      setCustomCanvasArtifacts((prev) => {
        const filtered = prev.filter((item) => item.id !== artifactId);
        return [...filtered, artifact];
      });
      setActiveCanvasArtifactId(artifactId);
      setIsCanvasOpen(true);
    },
    [activeSession.id, canvasArtifacts.length]
  );

  const handleQuickToolbarCanvas = useCallback(() => {
    if (isCanvasOpen) {
      setIsCanvasOpen(false);
      setIsCanvasExpanded(false);
      return;
    }
    if (canvasArtifacts.length > 0) {
      const targetId =
        activeCanvasArtifactId && canvasArtifacts.some((a) => a.id === activeCanvasArtifactId)
          ? activeCanvasArtifactId
          : canvasArtifacts[canvasArtifacts.length - 1].id;
      setActiveCanvasArtifactId(targetId);
      setIsCanvasOpen(true);
      return;
    }
    const latestAssistant = [...(activeSession.messages || [])]
      .reverse()
      .find((m) => m.role === "assistant" && m.content?.trim());
    if (latestAssistant) {
      handleOpenMessageInCanvas(latestAssistant);
      return;
    }
    handleToggleSmartPref("visualAnswer");
    setCustomToast({
      title: "Visual & Canvas Ready",
      message: "Visual Answer mode enabled — describe any UI, chart, or diagram to open live Canvas.",
      type: "info",
    });
  }, [
    isCanvasOpen,
    canvasArtifacts,
    activeCanvasArtifactId,
    activeSession.messages,
    handleOpenMessageInCanvas,
    handleToggleSmartPref,
  ]);

  // Auto-repair activeSessionId if out of sync with sessions list
  useEffect(() => {
    if (isJoiningSharedRef.current) return;
    if (sessions.length > 0 && (!activeSessionId || !sessions.some((s) => s.id === activeSessionId))) {
      const activeToUse = activeSessionId || activeSessionIdRef.current;
      if (activeToUse) {
        const inState = sessions.some((s) => s.id === activeToUse);
        const inRef = sessionsRef.current.some((s) => s.id === activeToUse);
        if (inState || inRef) {
          if (!activeSessionId && activeToUse) {
            setActiveSessionId(activeToUse);
            activeSessionIdRef.current = activeToUse;
          }
          return;
        }
      }
      console.log(`[AutoRepair Debug] Repairing activeSessionId from "${activeSessionId}" (ref: "${activeSessionIdRef.current}") to existing session "${sessions[0].id}" (src/App.tsx, line 1687)`);
      setActiveSessionId(sessions[0].id);
      activeSessionIdRef.current = sessions[0].id;
    }
  }, [sessions, activeSessionId]);

  const lastMessage = activeSession && Array.isArray(activeSession.messages) && activeSession.messages.length > 0
    ? activeSession.messages[activeSession.messages.length - 1]
    : undefined;
  const lastMessageContent = lastMessage?.content;
  const lastMessageRole = lastMessage?.role;
  const messageCount = activeSession && Array.isArray(activeSession.messages) ? activeSession.messages.length : 0;

  // Chat container ref and scroll-to-bottom floating button state
  const chatScrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState<boolean>(false);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const isNearBottomRef = useRef<boolean>(true);
  const prevMessageCountRef = useRef<number>(messageCount);

  // Scroll event handler for detecting scroll position in chat list
  const handleChatScroll = () => {
    const container = chatScrollContainerRef.current;
    if (!container) return;

    const threshold = 120;
    const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
    const isAtBottom = distanceFromBottom <= threshold;

    isNearBottomRef.current = isAtBottom;

    if (isAtBottom) {
      setShowScrollBottom(false);
      setUnreadCount(0);
    } else {
      setShowScrollBottom(true);
    }
  };

  // Smooth scroll to bottom action handler
  const handleScrollToBottom = () => {
    if (messageEndRef.current) {
      messageEndRef.current.scrollIntoView({ behavior: "smooth" });
    } else if (chatScrollContainerRef.current) {
      chatScrollContainerRef.current.scrollTo({
        top: chatScrollContainerRef.current.scrollHeight,
        behavior: "smooth",
      });
    }
    setShowScrollBottom(false);
    setUnreadCount(0);
    isNearBottomRef.current = true;
  };

  // Set up an intersection observer on the message end tag to track user view state
  useEffect(() => {
    const el = messageEndRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        isNearBottomRef.current = entry.isIntersecting;
        if (entry.isIntersecting) {
          setShowScrollBottom(false);
          setUnreadCount(0);
        }
      },
      {
        root: chatScrollContainerRef.current, // Viewport container
        threshold: 0.1, // Trigger as soon as bottom spacer enters viewport
      }
    );

    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [activeSessionId]);

  // Track unread messages arriving while user is scrolled up
  useEffect(() => {
    if (messageCount > prevMessageCountRef.current) {
      const diff = messageCount - prevMessageCountRef.current;
      if (!isNearBottomRef.current) {
        setUnreadCount((prev) => prev + diff);
        setShowScrollBottom(true);
      }
    }
    prevMessageCountRef.current = messageCount;
  }, [messageCount]);

  // Reset scroll button state on changing session
  useEffect(() => {
    setShowScrollBottom(false);
    setUnreadCount(0);
    isNearBottomRef.current = true;
    prevMessageCountRef.current = messageCount;
  }, [activeSessionId]);

  // Scroll to bottom of message feeds on rendering new messages or loading state changes
  useEffect(() => {
    if (!messageEndRef.current) return;

    const isNewUserMessage = lastMessageRole === "user";
    
    // Always scroll on a new user query or if the user is already following the feed near the bottom
    if (isNewUserMessage || isNearBottomRef.current) {
      // Use requestAnimationFrame to ensure the layout is fully rendered before scroll calculation executes
      const rafId = requestAnimationFrame(() => {
        messageEndRef.current?.scrollIntoView({ behavior: "smooth" });
      });
      return () => cancelAnimationFrame(rafId);
    }
  }, [activeSessionId, messageCount, lastMessageContent, isLoading]);

  // Triggered when opening a session to match sidebar toggle mode
  useEffect(() => {
    if (activeSession && activeSession.mode) {
      setActiveMode(normalizeChatMode(activeSession.mode));
    }
  }, [activeSessionId, activeSession?.mode]);

  // Play Premium Modal Open sound
  useEffect(() => {
    if (showPremium) {
      playUiSound("premium_modal_open");
    }
  }, [showPremium]);

  // Setup handler functions
  const handleToggleTheme = () => {
    setSettings((prev) => ({
      ...prev,
      theme: prev.theme === "light" ? "dark" : "light",
    }));
  };

  const handleUpdateSettings = (newSettings: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...newSettings }));
  };

  const openAdminUnlockModal = async () => {
    setAdminUnlockKey("");
    setAdminUnlockError(null);
    setShowAdminUnlock(true);
    try {
      const { ok, data } = await safeFetchJson("/api/admin/status");
      if (ok && data && typeof data.configured === "boolean") {
        setAdminConfigured(data.configured);
      } else {
        setAdminConfigured(true);
      }
    } catch {
      setAdminConfigured(true);
    }
  };

  const handleVerifyUnlockAdmin = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const candidate = adminUnlockKey.trim();
    if (!candidate) {
      setAdminUnlockError("Please enter an admin passcode.");
      setIsShaking(true);
      return;
    }
    if (adminConfigured === false && candidate.length < 10) {
      setAdminUnlockError("First-time setup passcode must be at least 10 characters.");
      setIsShaking(true);
      return;
    }

    setAdminUnlockLoading(true);
    setAdminUnlockError(null);

    try {
      const endpoint = adminConfigured === false ? "/api/admin/claim" : "/api/admin/verify";
      const { ok, data, error } = await safeFetchJson(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode: candidate }),
      });

      if (ok && data?.success && data?.adminToken) {
        setAdminToken(data.adminToken);
        setAdminConfigured(true);
        setSettings((prev) => ({ ...prev, isAdminVerified: true }));
        setShowAdminUnlock(false);
        setShowAdmin(true);
        setAdminUnlockKey("");
      } else {
        setIsShaking(true);
        setAdminUnlockError(data?.error || error || "Invalid admin passcode. Please try again.");
      }
    } catch {
      setIsShaking(true);
      setAdminUnlockError("Unable to reach admin verification service.");
    } finally {
      setAdminUnlockLoading(false);
    }
  };

  const handleUpdateUser = (newUser: Partial<UserProfile>) => {
    updateUser(newUser);
  };

  const triggerActionTracking = (
    actionType: "send_message" | "complete_research" | "complete_study" | "complete_quiz" | "complete_fact_check",
    payload?: { engineId?: string; correctAnswers?: number; totalQuestions?: number }
  ) => {
    contextTriggerActionTracking(actionType, payload, (badge) => {
      setUnlockedBadgesToast({
        id: badge.id,
        title: badge.title,
        description: badge.description,
        pointsAwarded: badge.pointsAwarded,
      });
      playUiSound("notification_received");
    });
  };

  const handleCompleteQuiz = (score: number, totalQuestions: number) => {
    triggerActionTracking("complete_quiz", { correctAnswers: score, totalQuestions: totalQuestions });
  };

  const handleUpdateMessageVideo = useCallback(
    (sessionId: string, msgId: string, patch: Partial<MessageVideoGeneration>) => {
      const uidKey =
        !user || user.isGuest
          ? "guest@nexa.ai"
          : user.uid || user.email || "guest@nexa.ai";

      const targetSession = sessionsRef.current.find((s) => s.id === sessionId);
      const targetMsg = targetSession?.messages.find((m) => m.id === msgId);
      const existingVid = targetMsg?.videoGeneration;

      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== sessionId) return s;
          return {
            ...s,
            messages: s.messages.map((m) => {
              if (m.id === msgId && m.videoGeneration) {
                return { ...m, videoGeneration: { ...m.videoGeneration, ...patch } };
              }
              return m;
            }),
          };
        })
      );

      if (
        existingVid?.id &&
        (patch.mimeType ||
          patch.title ||
          patch.templateSpec ||
          patch.codeWalkthroughSpec ||
          patch.storyboardSpec)
      ) {
        const vidId = existingVid.id;
        setLibraryState((prevLib) => {
          let nextLib = prevLib;
          if (patch.mimeType) {
            nextLib = updateLibraryVideoMimeInState(nextLib, vidId, patch.mimeType);
          }
          const updatedVideos = nextLib.videos.map((v) =>
            v.id === vidId
              ? {
                  ...v,
                  title: patch.title || v.title,
                  templateSpec: patch.templateSpec ?? v.templateSpec,
                  codeWalkthroughSpec: patch.codeWalkthroughSpec ?? v.codeWalkthroughSpec,
                  storyboardSpec: patch.storyboardSpec ?? v.storyboardSpec,
                  imageMotionSpec: patch.imageMotionSpec ?? v.imageMotionSpec,
                }
              : v
          );
          const merged = { ...nextLib, videos: updatedVideos };
          return saveLibraryForUser(uidKey, merged);
        });
      }
    },
    [user]
  );

  const handleUpdateMessageImage = useCallback(
    (sessionId: string, msgId: string, patch: Partial<MessageImageGeneration>) => {
      const uidKey =
        !user || user.isGuest
          ? "guest@nexa.ai"
          : user.uid || user.email || "guest@nexa.ai";

      const targetSession = sessionsRef.current.find((s) => s.id === sessionId);
      const targetMsg = targetSession?.messages.find((m) => m.id === msgId);
      const existingGen = targetMsg?.imageGeneration;

      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== sessionId) return s;
          return {
            ...s,
            messages: s.messages.map((m) => {
              if (m.id === msgId && m.imageGeneration) {
                return { ...m, imageGeneration: { ...m.imageGeneration, ...patch } };
              }
              return m;
            }),
          };
        })
      );

      if (patch.renderedDataUrl && existingGen?.id) {
        const w = patch.spec?.width || existingGen.spec?.width || 1024;
        const h = patch.spec?.height || existingGen.spec?.height || 1024;
        const itemId = `img-${existingGen.id}`;
        const title = patch.title || existingGen.title || "Imbris Code Image";
        const createdAt = targetMsg?.timestamp || new Date().toISOString();

        setLibraryState((prevLib) => {
          if (prevLib.deletedImageIds.includes(itemId)) return prevLib;
          const already = prevLib.images.some(
            (i) => i.id === itemId && i.url === patch.renderedDataUrl && i.name === `${title}.png`
          );
          if (already) return prevLib;
          return saveLibraryForUser(
            uidKey,
            addLibraryImageToState(prevLib, {
              id: itemId,
              name: `${title}.png`,
              size: `${w}×${h}`,
              url: patch.renderedDataUrl!,
              createdAt,
              sessionId,
            })
          );
        });
      }
    },
    [user]
  );

  const handleDeleteLibraryImage = useCallback(
    (imageId: string) => {
      const uidKey =
        !user || user.isGuest ? "guest@nexa.ai" : user.uid || user.email || "guest@nexa.ai";
      setLibraryState((prev) => {
        const next = deleteLibraryImageFromState(prev, imageId);
        return saveLibraryForUser(uidKey, next);
      });
    },
    [user]
  );

  const handleDeleteLibraryVideo = useCallback(
    (videoId: string) => {
      revokeCachedVideoUrl(videoId);
      const uidKey =
        !user || user.isGuest ? "guest@nexa.ai" : user.uid || user.email || "guest@nexa.ai";
      setLibraryState((prev) => {
        const next = deleteLibraryVideoFromState(prev, videoId);
        return saveLibraryForUser(uidKey, next);
      });
    },
    [user]
  );

  const handleUpdateStudyGoal = useCallback(
    (patch: Partial<StudyGoalProfile>) => {
      const uidKey =
        !user || user.isGuest ? "guest@nexa.ai" : user.uid || user.email || "guest@nexa.ai";
      setStudyGoalProfile((prev) => {
        const next = { ...prev, ...patch };
        return saveStudyGoalForUser(uidKey, next);
      });
    },
    [user]
  );

  const handleRecordStudyReview = useCallback(
    (cardsDelta = 1) => {
      const uidKey =
        !user || user.isGuest ? "guest@nexa.ai" : user.uid || user.email || "guest@nexa.ai";
      setStudyGoalProfile((prev) => {
        const next = recordCardReviewInGoal(prev, cardsDelta);
        return saveStudyGoalForUser(uidKey, next);
      });
    },
    [user]
  );

  const handleUpdateStudyPack = useCallback(
    (nextPack: StudyPack, sessionId?: string, msgId?: string) => {
      const uidKey =
        !user || user.isGuest ? "guest@nexa.ai" : user.uid || user.email || "guest@nexa.ai";
      setSessions((prev) =>
        prev.map((s) => {
          if (sessionId && s.id !== sessionId) return s;
          let changed = false;
          const nextMsgs = s.messages.map((m) => {
            if ((msgId && m.id === msgId) || m.studyPack?.id === nextPack.id) {
              changed = true;
              return { ...m, studyPack: nextPack };
            }
            return m;
          });
          return changed ? { ...s, messages: nextMsgs } : s;
        })
      );
      setLibraryState((prev) => {
        const next = upsertLibraryStudyPack(prev, nextPack);
        return saveLibraryForUser(uidKey, next);
      });
    },
    [user]
  );

  const handleDeleteLibraryStudyPack = useCallback(
    (packId: string) => {
      const uidKey =
        !user || user.isGuest ? "guest@nexa.ai" : user.uid || user.email || "guest@nexa.ai";
      setLibraryState((prev) => {
        const next = deleteLibraryStudyPack(prev, packId);
        return saveLibraryForUser(uidKey, next);
      });
    },
    [user]
  );

  const handleUpdateReelProject = useCallback(
    (nextProject: ReelProject, sessionId?: string, msgId?: string) => {
      const uidKey =
        !user || user.isGuest ? "guest@nexa.ai" : user.uid || user.email || "guest@nexa.ai";
      setSessions((prev) =>
        prev.map((s) => {
          if (sessionId && s.id !== sessionId) return s;
          let changed = false;
          const nextMsgs = s.messages.map((m) => {
            if ((msgId && m.id === msgId) || m.reelProject?.id === nextProject.id) {
              changed = true;
              return { ...m, reelProject: nextProject };
            }
            return m;
          });
          return changed ? { ...s, messages: nextMsgs } : s;
        })
      );
      setLibraryState((prev) => {
        const next = upsertLibraryReelProject(prev, nextProject);
        return saveLibraryForUser(uidKey, next);
      });
    },
    [user]
  );

  const handleDeleteLibraryReelProject = useCallback(
    (projectId: string) => {
      const uidKey =
        !user || user.isGuest ? "guest@nexa.ai" : user.uid || user.email || "guest@nexa.ai";
      setLibraryState((prev) => {
        const next = deleteLibraryReelProject(prev, projectId);
        return saveLibraryForUser(uidKey, next);
      });
    },
    [user]
  );

  const handleOpenReelInVideoStudio = useCallback((videoPrompt: string) => {
    setActiveMode("video");
    setInputPrompt(videoPrompt);
    inlineTextareaRef.current?.focus();
  }, []);

  const handleUpdateLibraryVideoMime = useCallback(
    (videoId: string, mimeType: string) => {
      const uidKey =
        !user || user.isGuest ? "guest@nexa.ai" : user.uid || user.email || "guest@nexa.ai";
      setLibraryState((prev) => {
        const next = updateLibraryVideoMimeInState(prev, videoId, mimeType);
        return next === prev ? prev : saveLibraryForUser(uidKey, next);
      });
    },
    [user]
  );

  const handleAnimateLibraryImage = useCallback(
    async (image: LibraryImageItem, prompt: string) => {
      const headers = await getAuthHeaders({ "Content-Type": "application/json" });
      const response = await fetchWithTransientRetry("/api/video/animate-image", {
        method: "POST",
        headers,
        body: JSON.stringify({
          prompt,
          imageDataUrl: image.url,
          imageId: image.id,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.videoGeneration) {
        throw new Error(data?.error || "Failed to generate image animation.");
      }

      const vg = data.videoGeneration as MessageVideoGeneration;
      const newVideoItem: LibraryVideoItem = {
        id: vg.id,
        title: vg.title || image.name || "Animated Image Clip",
        prompt: vg.prompt || prompt,
        durationSec: vg.durationSec || 8,
        engineMode: vg.engineMode || "image_to_video",
        imageMotionSpec: vg.imageMotionSpec
          ? {
              ...vg.imageMotionSpec,
              sourceImageId: vg.imageMotionSpec.sourceImageId || image.id,
            }
          : undefined,
        storyboardSpec: vg.storyboardSpec,
        sceneSpec: vg.sceneSpec,
        blenderScript: vg.blenderScript || "",
        mimeType: vg.mimeType || "video/mp4",
        createdAt: new Date().toISOString(),
        sessionId: image.sessionId,
      };

      const uidKey =
        !user || user.isGuest ? "guest@nexa.ai" : user.uid || user.email || "guest@nexa.ai";
      setLibraryState((prev) =>
        saveLibraryForUser(uidKey, addLibraryVideoToState(prev, newVideoItem))
      );
      return newVideoItem;
    },
    [user]
  );

  const handleLogout = () => {
    console.log("[Nexa Client] [LOG] handleLogout invoked. Guest Mode trigger reason: user logged out");
    setAdminToken(null);
    setShowAdmin(false);
    setSettings((prev) => ({ ...prev, isAdminVerified: false }));
    playUiSound("logout");
    logout();
  };

  const getSpaceStorageUid = () =>
    !user || user.isGuest ? "guest@nexa.ai" : (user.uid || user.email || "guest@nexa.ai");

  const handleSaveSpace = (savedSpace: ProjectSpace) => {
    const uidKey = getSpaceStorageUid();
    const isNew = !spacesRef.current.some((sp) => sp.id === savedSpace.id);
    const nextSpaces = isNew
      ? [savedSpace, ...spacesRef.current]
      : spacesRef.current.map((sp) => (sp.id === savedSpace.id ? savedSpace : sp));

    setSpaces(nextSpaces);
    spacesRef.current = nextSpaces;
    saveSpacesForUser(uidKey, nextSpaces);

    if (isNew) {
      setActiveSpaceFilterId(savedSpace.id);
      const currentActive = sessionsRef.current.find((s) => s.id === activeSessionId);
      if (currentActive && currentActive.messages.length === 0 && !currentActive.spaceId) {
        const nextBindings = { ...spaceBindingsRef.current, [currentActive.id]: savedSpace.id };
        spaceBindingsRef.current = nextBindings;
        saveChatSpaceBindings(uidKey, nextBindings);
        const adoptedMode = savedSpace.defaultMode || currentActive.mode || "general";
        setSessions((prev) =>
          prev.map((s) =>
            s.id === currentActive.id
              ? { ...s, spaceId: savedSpace.id, mode: adoptedMode }
              : s
          )
        );
        setActiveMode(adoptedMode);
      }
    }

    setIsSpaceModalOpen(false);
    setEditingSpace(null);
  };

  // Hydrate synced custom slash prompts on user change
  useEffect(() => {
    let cancelled = false;
    const uidKey = getSpaceStorageUid();
    const isGuestUser = !user || Boolean(user.isGuest);
    setCustomPrompts(loadCustomPromptsLocal(uidKey));
    hydrateCustomPromptsFromAccount(uidKey, isGuestUser).then((merged) => {
      if (!cancelled) setCustomPrompts(merged);
    });
    const styleChoice = loadActiveStyleChoice(uidKey);
    setWritingStylePreset(styleChoice.preset);
    setActiveCustomStyleId(styleChoice.customId);
    setCustomWritingStyles(loadCustomStyles(uidKey));
    hydrateCustomStylesFromAccount(uidKey, isGuestUser).then((mergedStyles) => {
      if (!cancelled) setCustomWritingStyles(mergedStyles);
    });
    return () => {
      cancelled = true;
    };
  }, [user?.uid, user?.email, user?.isGuest]);

  const activeCustomStyle = useMemo(
    () =>
      writingStylePreset === "custom"
        ? customWritingStyles.find((s) => s.id === activeCustomStyleId)
        : undefined,
    [writingStylePreset, customWritingStyles, activeCustomStyleId]
  );

  const activeStyleLabel = useMemo(() => {
    if (writingStylePreset === "custom" && activeCustomStyle) {
      return activeCustomStyle.name;
    }
    return (
      WRITING_STYLE_PRESETS.find((p) => p.id === writingStylePreset)?.label || "Normal"
    );
  }, [writingStylePreset, activeCustomStyle]);

  const buildWritingStylePayload = useCallback(() => {
    if (writingStylePreset === "custom" && activeCustomStyle) {
      return {
        writingStylePreset: "custom" as WritingStylePresetId,
        customStyleName: activeCustomStyle.name,
        customStyleSample: activeCustomStyle.sample,
      };
    }
    return {
      writingStylePreset: writingStylePreset === "custom" ? ("normal" as WritingStylePresetId) : writingStylePreset,
    };
  }, [writingStylePreset, activeCustomStyle]);

  const handleSelectWritingStyle = useCallback(
    (preset: WritingStylePresetId, customId?: string) => {
      const uidKey = getSpaceStorageUid();
      setWritingStylePreset(preset);
      setActiveCustomStyleId(customId);
      saveActiveStyleChoice(uidKey, { preset, customId });
    },
    [user?.uid, user?.email, user?.isGuest]
  );

  const handleSaveCustomStyles = useCallback(
    (next: CustomWritingStyle[]) => {
      const uidKey = getSpaceStorageUid();
      const isGuestUser = !user || Boolean(user.isGuest);
      setCustomWritingStyles(next);
      syncCustomStylesToAccount(uidKey, next, isGuestUser).catch(() => {});
    },
    [user?.uid, user?.email, user?.isGuest]
  );

  const handleChooseCompareOption = useCallback(
    (msgId: string, optionIdx: number) => {
      const targetChatId = activeSessionId;
      if (!targetChatId) return;
      let promotedMsg: Message | null = null;
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== targetChatId) return s;
          return {
            ...s,
            messages: s.messages.map((m) => {
              if (m.id !== msgId || !m.compareOptions || !m.compareOptions[optionIdx]) {
                return m;
              }
              const chosen = m.compareOptions[optionIdx];
              const updated: Message = {
                ...m,
                content: chosen.content,
                sources: chosen.sources,
                durationMs: chosen.durationMs,
                routingTierUsed: chosen.routingTier,
                selectedCompareIndex: optionIdx,
              };
              promotedMsg = updated;
              return updated;
            }),
            updatedAt: new Date().toISOString(),
          };
        })
      );
      if (promotedMsg) {
        syncMessageSummaryToSupabase(targetChatId, promotedMsg);
      }
    },
    [activeSessionId]
  );

  const allSlashPrompts = useMemo(
    () => getAllSlashPrompts(customPrompts),
    [customPrompts]
  );

  const slashQuery = useMemo(
    () => matchLeadingSlashQuery(inputPrompt),
    [inputPrompt]
  );

  const filteredSlashPrompts = useMemo(() => {
    if (slashQuery === null) return [];
    const q = slashQuery.trim().toLowerCase();
    if (!q) return allSlashPrompts;
    return allSlashPrompts.filter(
      (item) =>
        item.command.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
    );
  }, [slashQuery, allSlashPrompts]);

  const isSlashMenuOpen = slashQuery !== null && !isPromptLibraryOpen;

  useEffect(() => {
    setSlashActiveIndex(0);
  }, [slashQuery]);

  const activeSessionForContext = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId]
  );

  const activeSpaceForContext = useMemo(
    () =>
      activeSessionForContext?.spaceId
        ? spaces.find((sp) => sp.id === activeSessionForContext.spaceId) || null
        : null,
    [spaces, activeSessionForContext?.spaceId]
  );

  const contextUsage = useMemo(
    () =>
      estimateContextUsage(
        activeSessionForContext?.messages || [],
        activeSpaceForContext,
        memories
      ),
    [activeSessionForContext?.messages, activeSpaceForContext, memories]
  );

  const showQuickToast = useCallback((message: string) => {
    setUndoToast({
      message,
      actionLabel: "",
      action: () => {},
    });
  }, []);

  const handleSaveCustomPrompts = async (next: SlashPromptItem[]) => {
    const uidKey = getSpaceStorageUid();
    const isGuestUser = !user || Boolean(user.isGuest);
    setCustomPrompts(next);
    setPromptSyncStatus(isGuestUser ? "Saved on this device" : "Syncing to account...");
    const result = await syncCustomPromptsToAccount(uidKey, next, isGuestUser);
    if (result.synced) {
      setPromptSyncStatus("Synced across your account devices");
      showQuickToast("Prompt library synced.");
    } else if (result.error) {
      setPromptSyncStatus(result.error);
      showQuickToast(result.error);
    } else {
      setPromptSyncStatus("Saved on this device · Sign in to sync");
      showQuickToast("Prompt saved locally.");
    }
  };

  const handleSelectSlashPrompt = (item: SlashPromptItem) => {
    setInputPrompt(item.template);
    setSlashActiveIndex(0);
    requestAnimationFrame(() => {
      const el = inlineTextareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(item.template.length, item.template.length);
      }
    });
  };

  const handleConfirmSaveToSpace = (
    spaceId: string,
    title: string,
    content: string,
    type: string,
    pinned: boolean
  ) => {
    const uidKey = getSpaceStorageUid();
    const newDoc = createSpaceDocFromText(title, content, type, { pinned });
    const nextSpaces = spacesRef.current.map((sp) => {
      if (sp.id !== spaceId) return sp;
      const nextDocs = sortSpaceDocsByPriority([newDoc, ...(sp.knowledgeDocs || [])]);
      return { ...sp, knowledgeDocs: nextDocs, updatedAt: new Date().toISOString() };
    });
    setSpaces(nextSpaces);
    spacesRef.current = nextSpaces;
    saveSpacesForUser(uidKey, nextSpaces);
    const targetSpace = nextSpaces.find((sp) => sp.id === spaceId);
    showQuickToast(
      `Saved "${newDoc.title}" to ${targetSpace?.name || "Space"}${pinned ? " (Pinned)" : ""}.`
    );
  };

  const handleForkFromMessage = (msgId: string) => {
    const src = sessions.find((s) => s.id === activeSessionId);
    if (!src) return;
    const cutIdx = src.messages.findIndex((m) => m.id === msgId);
    if (cutIdx === -1) return;

    const uidKey = getSpaceStorageUid();
    const nowIso = new Date().toISOString();
    const forkId = `chat-fork-${Date.now()}`;
    const clonedMessages: Message[] = src.messages.slice(0, cutIdx + 1).map((m, i) => {
      const { branches: _b, activeBranchIndex: _i, ...plain } = m;
      return { ...plain, id: `${plain.id}-f${i}-${Date.now().toString(36)}` };
    });

    const forkedSession: ChatSession = {
      id: forkId,
      title: `Fork: ${src.title.replace(/^Fork:\s*/i, "").slice(0, 42)}`,
      createdAt: nowIso,
      updatedAt: nowIso,
      messages: clonedMessages,
      isPinned: false,
      mode: src.mode || "general",
      spaceId: src.spaceId,
      forkedFromSessionId: src.id,
      forkedFromTitle: src.title,
      userId: user?.uid || user?.email || undefined,
      userEmail: user?.email || undefined,
    };

    if (src.spaceId) {
      const nextBindings = { ...spaceBindingsRef.current, [forkId]: src.spaceId };
      spaceBindingsRef.current = nextBindings;
      saveChatSpaceBindings(uidKey, nextBindings);
    }

    setSessions((prev) => [forkedSession, ...prev]);
    setActiveSessionId(forkId);
    setSelectionQuote(null);
    setPastedDrafts([]);
    syncChatToSupabase(forkedSession, user?.email, user?.uid);
    showQuickToast("Chat forked into a new conversation.");
  };

  const handleCompactAndContinue = async () => {
    const src = sessions.find((s) => s.id === activeSessionId);
    if (!src || src.messages.length < 2 || isCompacting) return;

    setIsCompacting(true);
    try {
      const summaryPrompt = buildCompactSummaryPrompt(src.messages);
      const authHeaders = await getAuthHeaders();
      const resp = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          prompt: summaryPrompt,
          messages: [{ role: "user", content: summaryPrompt }],
          mode: "general",
          enableThinking: false,
          userId: user?.uid || user?.email,
          userEmail: user?.email,
          stream: false,
        }),
      });
      const data = await safeParseJsonResponse(resp);
      const summaryText = String(data?.text || "").trim();
      if (!summaryText) {
        showQuickToast("Could not compact chat right now. Please try again.");
        return;
      }

      const nowIso = new Date().toISOString();
      const compactId = `chat-compact-${Date.now()}`;
      const briefMsgs: Message[] = [
        {
          id: `usr-compact-${Date.now()}`,
          role: "user",
          content: `Continue from compacted summary of "${src.title}".`,
          timestamp: nowIso,
        },
        {
          id: `ast-compact-${Date.now() + 1}`,
          role: "assistant",
          content: summaryText,
          timestamp: nowIso,
          engineId: "core",
        },
      ];

      const compactedSession: ChatSession = {
        id: compactId,
        title: `Continued: ${src.title.replace(/^Continued:\s*/i, "").slice(0, 38)}`,
        createdAt: nowIso,
        updatedAt: nowIso,
        messages: briefMsgs,
        isPinned: false,
        mode: src.mode || "general",
        spaceId: src.spaceId,
        compactedFromSessionId: src.id,
        compactedFromTitle: src.title,
        userId: user?.uid || user?.email || undefined,
        userEmail: user?.email || undefined,
      };

      if (src.spaceId) {
        const uidKey = getSpaceStorageUid();
        const nextBindings = { ...spaceBindingsRef.current, [compactId]: src.spaceId };
        spaceBindingsRef.current = nextBindings;
        saveChatSpaceBindings(uidKey, nextBindings);
      }

      setSessions((prev) => [compactedSession, ...prev]);
      setActiveSessionId(compactId);
      setSelectionQuote(null);
      setPastedDrafts([]);
      syncChatToSupabase(compactedSession, user?.email, user?.uid);
      showQuickToast("Compacted into a fresh fast chat.");
    } catch {
      showQuickToast("Could not compact chat right now.");
    } finally {
      setIsCompacting(false);
    }
  };

  const handleDeleteSpace = (spaceId: string) => {
    const uidKey = getSpaceStorageUid();
    const nextSpaces = spacesRef.current.filter((sp) => sp.id !== spaceId);
    setSpaces(nextSpaces);
    spacesRef.current = nextSpaces;
    saveSpacesForUser(uidKey, nextSpaces);

    const nextBindings: Record<string, string> = {};
    for (const [sid, spId] of Object.entries(spaceBindingsRef.current)) {
      if (spId !== spaceId) {
        nextBindings[sid] = spId;
      }
    }
    spaceBindingsRef.current = nextBindings;
    saveChatSpaceBindings(uidKey, nextBindings);

    setSessions((prev) =>
      prev.map((s) => (s.spaceId === spaceId ? { ...s, spaceId: undefined } : s))
    );

    if (activeSpaceFilterId === spaceId) {
      setActiveSpaceFilterId(null);
    }

    setIsSpaceModalOpen(false);
    setEditingSpace(null);
  };

  const handleAssignSessionSpace = (sessionId: string, spaceId: string | null) => {
    const uidKey = getSpaceStorageUid();
    const nextBindings = { ...spaceBindingsRef.current };
    if (spaceId) {
      nextBindings[sessionId] = spaceId;
    } else {
      delete nextBindings[sessionId];
    }
    spaceBindingsRef.current = nextBindings;
    saveChatSpaceBindings(uidKey, nextBindings);

    const targetSpace = spaceId ? spacesRef.current.find((sp) => sp.id === spaceId) : undefined;
    setSessions((prev) =>
      prev.map((s) => {
        if (s.id !== sessionId) return s;
        const adoptMode =
          spaceId && targetSpace?.defaultMode && s.messages.length === 0
            ? targetSpace.defaultMode
            : s.mode;
        return {
          ...s,
          spaceId: spaceId || undefined,
          mode: adoptMode,
        };
      })
    );
    if (sessionId === activeSessionId && spaceId && targetSpace?.defaultMode) {
      const targetSession = sessionsRef.current.find((s) => s.id === sessionId);
      if (targetSession && targetSession.messages.length === 0) {
        setActiveMode(targetSpace.defaultMode);
      }
    }
  };

  const handleToggleSpaceDocFromComposer = (spaceId: string, docId: string) => {
    const uidKey = getSpaceStorageUid();
    const nextSpaces = spacesRef.current.map((sp) => {
      if (sp.id !== spaceId) return sp;
      return {
        ...sp,
        updatedAt: new Date().toISOString(),
        knowledgeDocs: sp.knowledgeDocs.map((d) =>
          d.id === docId ? { ...d, enabled: !d.enabled } : d
        ),
      };
    });
    setSpaces(nextSpaces);
    spacesRef.current = nextSpaces;
    saveSpacesForUser(uidKey, nextSpaces);
  };

  const handleNewChatInSpace = (spaceId: string) => {
    const targetSpace = spacesRef.current.find((sp) => sp.id === spaceId);
    setActiveSpaceFilterId(spaceId);
    handleNewSession(targetSpace?.defaultMode || "general", spaceId);
  };

  // Chat Session management controls
  const handleNewSession = (
    mode: ChatSession["mode"] = "general",
    explicitSpaceId?: string | null
  ) => {
    if (isJoiningSharedRef.current) {
      console.log("[Nexa Lifecycle] handleNewSession blocked while joining shared conversation.");
      return;
    }
    console.log("[NewChat Debug] handleNewSession called with mode:", mode);

    const targetSpaceId =
      explicitSpaceId !== undefined
        ? explicitSpaceId || undefined
        : activeSpaceFilterId || undefined;
    const uidKey = getSpaceStorageUid();

    // Check if current active session is already empty
    const currentActive = sessions.find((s) => s.id === activeSessionId);
    if (currentActive && currentActive.messages.length === 0) {
      console.log("[Nexa Debug] Currently active session is already empty, reusing it:", currentActive.id);
      const nextSpaceId =
        explicitSpaceId !== undefined
          ? targetSpaceId
          : currentActive.spaceId || targetSpaceId;
      const nextBindings = { ...spaceBindingsRef.current };
      if (nextSpaceId) {
        nextBindings[currentActive.id] = nextSpaceId;
      } else {
        delete nextBindings[currentActive.id];
      }
      spaceBindingsRef.current = nextBindings;
      saveChatSpaceBindings(uidKey, nextBindings);

      setSessions((prev) =>
        prev.map((s) =>
          s.id === currentActive.id ? { ...s, mode, spaceId: nextSpaceId } : s
        )
      );
      setActiveMode(mode);
      setAttachment(null);
      setCurrentView("chat");
      return;
    }

    const newId = `session-${Date.now()}`;
    const newChat: ChatSession = {
      id: newId,
      title:
        mode === "general"
          ? "Core Assistant Chat"
          : mode === "research"
          ? "Deep Research Session"
          : mode === "study"
          ? "Study Guide Workspace"
          : mode === "factcheck"
          ? "Claim Verification"
          : mode === "writing"
          ? "Drafting Workspace"
          : mode === "video"
          ? "3D Video Studio"
          : mode === "image"
          ? "Code to Image Studio"
          : "MCQ Quiz",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: [],
      isPinned: false,
      mode: mode,
      spaceId: targetSpaceId,
      userEmail: user && !user.isGuest ? user.email || "" : undefined,
    };

    if (targetSpaceId) {
      const nextBindings = { ...spaceBindingsRef.current, [newId]: targetSpaceId };
      spaceBindingsRef.current = nextBindings;
      saveChatSpaceBindings(uidKey, nextBindings);
    }

    setSessions((prev) => [newChat, ...prev]);
    setActiveSessionId(newId);
    setActiveMode(mode);
    setAttachment(null);
    setCurrentView("chat");

    if (user && !user.isGuest && user.email) {
      syncChatToSupabase(newChat, user.email, user.uid);
    }
  };

  const handleDeleteSession = async (id: string) => {
    playUiSound("error");
    const cleanId = (id || "").trim();
    if (!cleanId) return;

    // Record in deletedChatIdsRef immediately so background polling/sync cannot resurrect this chat into active list
    deletedChatIdsRef.current.add(cleanId);

    // If chat was pinned, clean up pin mutations immediately so no orphaned pin exists
    pinMutationsRef.current.delete(cleanId);

    const sessionToDelete =
      sessionsRef.current.find((s) => s.id === cleanId) ||
      sessions.find((s) => s.id === cleanId) ||
      (activeSessionId === cleanId ? activeSession : undefined);

    const remaining = sessionsRef.current.filter((s) => s.id !== cleanId);
    sessionsRef.current = remaining;
    setSessions(remaining);

    const currentUid = user?.isGuest ? "guest@nexa.ai" : user?.uid || "guest@nexa.ai";
    safeStorage.setItem(`nexa_sessions_${currentUid}`, JSON.stringify(remaining));

    const deletedEntry: ChatSession = {
      ...(sessionToDelete || {
        id: cleanId,
        title: "Chat",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        messages: [],
        mode: "general",
      }),
      isDeleted: true,
      deletedAt: new Date().toISOString(),
      autoDeleteAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      isPinned: false,
      pinOrder: null,
    };

    setDeletedSessions((prev) => {
      const updated = [deletedEntry, ...prev.filter((s) => s.id !== cleanId)];
      safeStorage.setItem(`nexa_deleted_sessions_${currentUid}`, JSON.stringify(updated));
      safeStorage.setItem("nexa_deleted_sessions_guest", JSON.stringify(updated));
      return updated;
    });

    if (activeSessionId === cleanId || activeSessionIdRef.current === cleanId) {
      if (remaining.length > 0) {
        const nextSession = remaining[0];
        setActiveSessionId(nextSession.id);
        activeSessionIdRef.current = nextSession.id;
        setActiveMode(normalizeChatMode(nextSession.mode));
      } else {
        const freshId = `session-${Date.now()}`;
        const freshSession: ChatSession = {
          id: freshId,
          title: "Start an Intelligent Chat",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          messages: [],
          isPinned: false,
          pinOrder: null,
          mode: "general",
          userEmail: user?.email || "guest@nexa.ai",
        };
        sessionsRef.current = [freshSession];
        setSessions([freshSession]);
        setActiveSessionId(freshId);
        activeSessionIdRef.current = freshId;
        setActiveMode("general");
        syncChatSummaryToSupabase(freshSession);
      }
    }

    // Soft-delete in Supabase: move to Recycle Bin without destroying data/messages
    console.log("[Nexa Delete] Soft-deleting chat in Supabase for Recycle Bin:", cleanId);
    const softDeleteResult = await softDeleteChatInSupabase(
      cleanId,
      deletedEntry,
      user?.uid,
      user?.email || "guest@nexa.ai"
    );

    if (!softDeleteResult.success) {
      console.warn("[Nexa Delete] Soft delete Supabase warning:", softDeleteResult.error);
    } else {
      console.log("[Nexa Delete] ✅ Chat successfully moved to Recycle Bin in Supabase:", cleanId);
      if (softDeleteResult.data) {
        const fullDeleted = softDeleteResult.data as ChatSession;
        setDeletedSessions((prev) => {
          const updated = prev.map((s) => (s.id === cleanId ? { ...s, ...fullDeleted } : s));
          safeStorage.setItem(`nexa_deleted_sessions_${currentUid}`, JSON.stringify(updated));
          if (user?.isGuest) {
            safeStorage.setItem("nexa_deleted_sessions_guest", JSON.stringify(updated));
          }
          return updated;
        });
      }
    }

    setUndoToast({
      message: `Chat "${sessionToDelete?.title || "Chat"}" moved to Recycle Bin.`,
      action: () => {
        handleRestoreSession(cleanId, deletedEntry);
      },
      actionLabel: "Undo",
    });
  };

  const handleRestoreSession = async (id: string, fallbackSession?: ChatSession) => {
    playUiSound("success");
    const cleanId = (id || "").trim();
    if (!cleanId) return;

    deletedChatIdsRef.current.delete(cleanId);

    let chatToRestore: ChatSession | undefined =
      fallbackSession ||
      deletedSessions.find((s) => s.id === cleanId) ||
      (() => {
        const currentUid = user?.isGuest ? "guest@nexa.ai" : user?.uid || "guest@nexa.ai";
        const cached = safeStorage.getItem(`nexa_deleted_sessions_${currentUid}`) || safeStorage.getItem("nexa_deleted_sessions_guest");
        if (cached) {
          try {
            const list: ChatSession[] = JSON.parse(cached);
            return list.find((s) => s.id === cleanId);
          } catch (e) {}
        }
        return undefined;
      })();

    // If not found in local memory or storage, fetch from Supabase
    if (!chatToRestore) {
      console.log("[Nexa Restore] Chat not in local state, querying Supabase for restore:", cleanId);
      try {
        const { data: dbRow } = await supabase.from("chats").select("*").eq("id", cleanId).maybeSingle();
        if (dbRow) {
          const msgs = await fetchMessagesFromSupabase(cleanId);
          chatToRestore = {
            id: dbRow.id,
            title: dbRow.title || "Restored Session",
            createdAt: dbRow.created_at,
            updatedAt: new Date().toISOString(),
            messages: msgs || [],
            mode: dbRow.mode || "general",
            userEmail: dbRow.user_email || user?.email || "guest@nexa.ai",
            isPinned: dbRow.is_pinned || false,
            pinOrder: dbRow.pin_order,
            isDeleted: false,
          };
        }
      } catch (e) {
        console.warn("[Nexa Restore] DB query fallback failed:", e);
      }
    }

    if (!chatToRestore) {
      console.warn("[Nexa Restore] Could not find deleted chat to restore:", cleanId);
      chatToRestore = {
        id: cleanId,
        title: "Restored Chat",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        messages: [],
        isPinned: false,
        pinOrder: null,
        mode: "general",
        isDeleted: false,
        userEmail: user?.email || "guest@nexa.ai"
      };
    }

    const effectiveUserId = user?.uid || (chatToRestore as any)?.userId || (chatToRestore as any)?.user_id;
    const effectiveEmail = user?.email || chatToRestore?.userEmail || "guest@nexa.ai";

    const restoredSession: ChatSession = {
      ...chatToRestore,
      userId: effectiveUserId,
      userEmail: effectiveEmail,
      isDeleted: false,
      deletedAt: undefined,
      autoDeleteAt: undefined,
      updatedAt: new Date().toISOString(),
    };

    const currentUid = user?.isGuest ? "guest@nexa.ai" : user?.uid || "guest@nexa.ai";
    const remainingDeleted = deletedSessions.filter((s) => s.id !== cleanId);
    setDeletedSessions(remainingDeleted);
    safeStorage.setItem(`nexa_deleted_sessions_${currentUid}`, JSON.stringify(remainingDeleted));
    safeStorage.setItem("nexa_deleted_sessions_guest", JSON.stringify(remainingDeleted));

    const updatedActive = [restoredSession, ...sessionsRef.current.filter((s) => s.id !== cleanId)];
    sessionsRef.current = updatedActive;
    setSessions(updatedActive);
    safeStorage.setItem(`nexa_sessions_${currentUid}`, JSON.stringify(updatedActive));

    setActiveSessionId(cleanId);
    activeSessionIdRef.current = cleanId;
    setCurrentView("chat");
    setActiveMode(normalizeChatMode(restoredSession.mode));

    // Restore in Supabase: reset is_deleted, clean up recycle bin mirror tables
    console.log("[Nexa Restore] Restoring chat in Supabase:", cleanId, "effectiveUserId:", effectiveUserId);
    const restoreResult = await restoreChatInSupabase(cleanId, restoredSession, effectiveUserId, effectiveEmail);
    if (!restoreResult.success) {
      if (isFetchOrNetworkError(restoreResult.error)) {
        console.warn("[Nexa Restore] Network unavailable restoring chat in Supabase:", restoreResult.error);
      } else {
        console.error("[Nexa Restore] Supabase restore failed:", restoreResult.error);
      }
    } else {
      console.log("[Nexa Restore] ✅ Supabase restore verified successfully:", restoreResult.data);
    }
    await syncChatToSupabase(restoredSession, effectiveEmail, effectiveUserId);

    setUndoToast({
      message: `Chat "${restoredSession.title || "Chat"}" restored to Chat Log.`,
      action: () => {},
      actionLabel: "",
    });
  };

  const handleDeleteSessionForever = async (id: string) => {
    playUiSound("success");
    const cleanId = (id || "").trim();
    if (!cleanId) return;

    deletedChatIdsRef.current.add(cleanId);

    const chatToDelete = deletedSessions.find((s) => s.id === cleanId);
    const title = chatToDelete ? chatToDelete.title : "Chat";

    const currentUid = user?.isGuest ? "guest@nexa.ai" : user?.uid || "guest@nexa.ai";
    const remainingDeleted = deletedSessions.filter((s) => s.id !== cleanId);
    setDeletedSessions(remainingDeleted);
    safeStorage.setItem(`nexa_deleted_sessions_${currentUid}`, JSON.stringify(remainingDeleted));
    safeStorage.setItem("nexa_deleted_sessions_guest", JSON.stringify(remainingDeleted));

    // Permanently delete across all tables in Supabase
    console.log("[Nexa Delete Forever] Permanently deleting chat from Supabase:", cleanId);
    await deleteChatFromSupabase(cleanId, user?.uid);

    setUndoToast({
      message: `Chat "${title}" deleted permanently.`,
      action: () => {},
      actionLabel: "",
    });
  };

  const handleEmptyAllRecentlyDeleted = async () => {
    playUiSound("success");
    const count = deletedSessions.length;
    const idsToDelete = deletedSessions.map((c) => c.id);
    idsToDelete.forEach((id) => deletedChatIdsRef.current.add(id));
    setDeletedSessions([]);

    const currentUid = user?.isGuest ? "guest@nexa.ai" : user?.uid || "guest@nexa.ai";
    safeStorage.setItem(`nexa_deleted_sessions_${currentUid}`, JSON.stringify([]));
    safeStorage.setItem("nexa_deleted_sessions_guest", JSON.stringify([]));

    // Permanently delete all chats across all tables in Supabase
    console.log("[Nexa Empty Bin] Permanently deleting all recycle bin chats from Supabase:", idsToDelete);
    await Promise.all(idsToDelete.map((id) => deleteChatFromSupabase(id, user?.uid)));

    setUndoToast({
      message: `Recycle Bin emptied. ${count} chats deleted permanently.`,
      action: () => {},
      actionLabel: "",
    });
  };

  const cleanupExpiredChats = async () => {
    const now = Date.now();
    console.log("[Nexa Client] Running auto-cleanup scan for expired deleted chats...");

    if (user && !user.isGuest && user.uid) {
      try {
        const deleted = await fetchDeletedChatsFromSupabase(user.email || "", user.uid);
        const expired = deleted.filter((chat) => {
          if (!chat.autoDeleteAt) return false;
          return new Date(chat.autoDeleteAt).getTime() <= now;
        });

        if (expired.length > 0) {
          console.log(`[Nexa Client] Found ${expired.length} expired chats to auto-purge:`, expired.map(e => e.id));
          await Promise.all(expired.map((chat) => deleteChatFromSupabase(chat.id)));
          
          const refreshedDeleted = await fetchDeletedChatsAndMessages(user.email || "", user.uid);
          setDeletedSessions(refreshedDeleted);
        }
      } catch (e) {
        console.error("[Nexa Client] Failed to auto-cleanup expired chats from Supabase:", e);
      }
    } else {
      let cachedDeleted: ChatSession[] = [];
      const cached = safeStorage.getItem("nexa_deleted_sessions_guest");
      if (cached) {
        try {
          cachedDeleted = JSON.parse(cached);
        } catch (e) {
          console.error("Failed to parse cached deleted sessions for guest auto-cleanup", e);
        }
      }

      const activeDeleted = cachedDeleted.filter((chat) => {
        const baseDate = chat.deletedAt ? new Date(chat.deletedAt) : new Date();
        const autoDeleteAt = chat.autoDeleteAt 
          ? new Date(chat.autoDeleteAt).getTime() 
          : baseDate.getTime() + 30 * 24 * 60 * 60 * 1000;
        return autoDeleteAt > now;
      });

      const purgedCount = cachedDeleted.length - activeDeleted.length;
      if (purgedCount > 0) {
        console.log(`[Nexa Client] Auto-purged ${purgedCount} expired guest chats.`);
        setDeletedSessions(activeDeleted);
        safeStorage.setItem("nexa_deleted_sessions_guest", JSON.stringify(activeDeleted));
      }
    }
  };

  const handleRenameSession = (id: string, newTitle: string) => {
    setSessions((prev) =>
      prev.map((s) => {
        if (s.id === id) {
          const updated = { ...s, title: newTitle, updatedAt: new Date().toISOString() };
          syncChatSummaryToSupabase(updated);
          return updated;
        }
        return s;
      })
    );
  };

  const archiveChat = async (chatId: string) => {
    console.log("ARCHIVE CLICKED");
    console.log("archiveChat START");
    console.log("chat.id", chatId);

    const {
      data: { user: authUser },
      error: authError,
    } = await supabase.auth.getUser();

    if (authUser) {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      console.log("[JWT DEBUG] session exists:", !!session);
      console.log("[JWT DEBUG] session user id:", session?.user?.id);
      console.log(
        "[JWT DEBUG] access token exists:",
        !!session?.access_token
      );

      const archivePayload = {
        id: chatId,
        user_id: authUser?.id,
        chat_id: chatId,
        archived_at: new Date().toISOString(),
      };

      console.log("[RLS DEBUG] authError:", authError);
      console.log("[RLS DEBUG] authUser.id:", authUser?.id);
      console.log("[RLS DEBUG] payload.user_id:", archivePayload.user_id);
      console.log(
        "[RLS DEBUG] IDs MATCH:",
        authUser?.id === archivePayload.user_id
      );
      console.log("[RLS DEBUG] payload:", archivePayload);

      const { data: rpcData, error: rpcError } = await supabase.rpc("check_my_auth_uid");

      console.log("[RLS CONTEXT DEBUG] auth.uid from Postgres:", rpcData);
      console.log("[RLS CONTEXT DEBUG] RPC error:", rpcError);

      try {
        const result = await supabase
          .from("archived_conversations")
          .insert(archivePayload)
          .select();

        console.log("[RLS DEBUG] insert data:", result.data);
        console.log("[RLS DEBUG] insert error:", result.error);

        if (result.error && (result.error.code === "23505" || result.error.message?.includes("duplicate"))) {
          const upsertResult = await supabase
            .from("archived_conversations")
            .upsert(archivePayload, { onConflict: "id" })
            .select();
          console.log("[RLS DEBUG] upsert fallback data:", upsertResult.data);
          console.log("[RLS DEBUG] upsert fallback error:", upsertResult.error);
        }
      } catch (err) {
        console.error("[Archive] Exception during archive insert:", err);
      }
    } else {
      console.log("[Archive] No authenticated Supabase user found; archiving locally in state.");
    }

    console.log("[ARCHIVE STATE DEBUG] chatId:", chatId);

    const targetSession = sessions.find((s) => s.id === chatId);

    const updatedSessions = sessions.map((s) =>
      s.id === chatId
        ? {
            ...s,
            isArchived: true,
            updatedAt: new Date().toISOString(),
          }
        : s
    );

    const updatedTarget = updatedSessions.find((s) => s.id === chatId);

    console.log("[ARCHIVE STATE DEBUG] target BEFORE:", targetSession);
    console.log(
      "[ARCHIVE STATE DEBUG] target BEFORE isArchived:",
      targetSession?.isArchived
    );
    console.log("[ARCHIVE STATE DEBUG] target AFTER:", updatedTarget);
    console.log(
      "[ARCHIVE STATE DEBUG] target AFTER isArchived:",
      updatedTarget?.isArchived
    );

    const remainingActive = updatedSessions.filter(
      (s) => !s.isArchived && !s.isDeleted
    );

    console.log(
      "[ARCHIVE STATE DEBUG] Recent Chats AFTER:",
      remainingActive
    );
    console.log(
      "[ARCHIVE STATE DEBUG] Archive AFTER:",
      updatedSessions.filter((s) => s.isArchived)
    );

    if (updatedTarget) {
      syncChatSummaryToSupabase(updatedTarget);
    }

    setSessions(updatedSessions);

    console.log("[ACTIVE ARCHIVE DEBUG] archived chat:", chatId);
    console.log("[ACTIVE ARCHIVE DEBUG] current active:", activeSessionId);
    console.log("[ACTIVE ARCHIVE DEBUG] remaining active:", remainingActive);

    if (activeSessionId === chatId) {
      if (remainingActive.length > 0) {
        const next = remainingActive[0];
        console.log("[ACTIVE ARCHIVE DEBUG] switching to:", next?.id);
        setActiveSessionId(next.id);
        setActiveMode(normalizeChatMode(next.mode));
      } else {
        console.log("[ACTIVE ARCHIVE DEBUG] no remaining active chats; handleNewSession invoked");
        handleNewSession("general");
      }
    }

    setCustomToast({
      title: "Chat Archived",
      message: `"${targetSession?.title || "Chat"}" has been moved to your archive.`,
      type: "success",
    });

    console.log("archiveChat END");
  };

  const handleToggleArchive = (id: string) => {
    console.log("[handleToggleArchive] TRIGGERED for session ID:", id);
    console.log("ARCHIVE FUNCTION ENTERED");
    const targetSession = sessions.find((s) => s.id === id);
    const isCurrentlyArchived = (targetSession as any)?.isArchived || false;

    if (!isCurrentlyArchived) {
      archiveChat(id);
    } else {
      console.log("[Archive] Restoring session:", id);
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id === id) {
            const updated = { ...s, isArchived: false, updatedAt: new Date().toISOString() };
            syncChatSummaryToSupabase(updated);
            return updated;
          }
          return s;
        })
      );
      (async () => {
        try {
          await supabase.from("archived_conversations").delete().eq("id", id);
          console.log("[Archive] Removed from archived_conversations table");
        } catch (err) {
          console.warn("[Archive] Delete error:", err);
        }
      })();
      setCustomToast({
        title: "Chat Restored",
        message: targetSession ? `"${targetSession.title}" has been restored to your recent chats.` : "Chat restored.",
        type: "success",
      });
    }
  };

  const handleToggleFavorite = (id: string) => {
    setSessions((prev) =>
      prev.map((s) => {
        if (s.id === id) {
          const isFavorite = !(s as any).isFavorite;
          const updatedChat = {
            ...s,
            isFavorite,
            updatedAt: new Date().toISOString(),
          };
          syncChatSummaryToSupabase(updatedChat);
          
          setCustomToast({
            title: isFavorite ? "Added to Favorites" : "Removed from Favorites",
            message: isFavorite 
              ? `"${s.title}" is now starred.` 
              : `"${s.title}" has been removed from favorites.`,
            type: "success",
          });
          
          return updatedChat;
        }
        return s;
      })
    );
  };

  const handleDuplicateSession = (id: string) => {
    const original = sessions.find((s) => s.id === id);
    if (!original) return;
    
    const duplicateId = `session-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const duplicate: ChatSession = {
      ...original,
      id: duplicateId,
      title: `${original.title} (Copy)`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      isPinned: false,
      isDeleted: false,
    };
    (duplicate as any).isArchived = false;
    (duplicate as any).isFavorite = false;
    
    setSessions((prev) => dedupeById([duplicate, ...prev]));
    setActiveSessionId(duplicateId);
    setActiveMode(normalizeChatMode(duplicate.mode));
    setCurrentView("chat");
    
    syncChatSummaryToSupabase(duplicate);
    
    // Duplicate messages in db too
    original.messages.forEach((msg) => {
      if (user && !user.isGuest && user.uid) {
        syncMessageToSupabase(duplicateId, msg, user.uid, user.email);
      }
    });

    setCustomToast({
      title: "Conversation Duplicated",
      message: `"${original.title}" duplicated successfully.`,
      type: "success",
    });
    playUiSound("success");
  };

  /**
   * Deterministically calculate the next unique pin_order (1..10) from all currently pinned chats.
   * - If no pinned chats exist, returns 1.
   * - If existing pinned orders are [1], returns 2.
   * - If [1, 2], returns 3.
   * - If there are gaps or duplicates, safely and deterministically finds the lowest available integer in 1..10.
   * - Never returns a pin_order already assigned to any currently pinned chat.
   * - Preserves maximum of 10 pinned chats.
   */
  const calculateNextPinOrder = (otherPinnedChats: Array<{ id: string; pinOrder?: number | null }>): number => {
    const usedOrders = new Set<number>();
    let maxOrder = 0;

    for (const chat of otherPinnedChats) {
      if (typeof chat.pinOrder === "number" && Number.isInteger(chat.pinOrder) && chat.pinOrder >= 1) {
        usedOrders.add(chat.pinOrder);
        if (chat.pinOrder > maxOrder) {
          maxOrder = chat.pinOrder;
        }
      }
    }

    // If no other pinned chats exist, start at 1
    if (usedOrders.size === 0) {
      return 1;
    }

    // If existing pinned orders are sequential without gaps and maxOrder < 10:
    // e.g. [1] -> 2; [1, 2] -> 3; [1, 2, 3] -> 4
    if (maxOrder === usedOrders.size && maxOrder < 10) {
      return maxOrder + 1;
    }

    // If there are gaps, duplicates, or maxOrder >= 10:
    // Safe deterministic strategy: find the first positive integer in 1..10 not yet used
    for (let candidate = 1; candidate <= 10; candidate++) {
      if (!usedOrders.has(candidate)) {
        return candidate;
      }
    }

    return 10;
  };

  const handlePinSession = async (id: string) => {
    const cleanId = (id || "").trim();
    if (!cleanId) return;

    const mutationId = `pin-${Date.now()}`;
    console.log("[PIN TRACE START]", {
      mutationId,
      chatId: cleanId,
      time: Date.now(),
    });

    const pendingMutation = pinMutationsRef.current.get(cleanId);
    const sessionToPin =
      sessionsRef.current.find((s) => s.id === cleanId) ||
      sessions.find((s) => s.id === cleanId) ||
      (activeSessionId === cleanId ? activeSession : undefined);

    const isCurrentlyPinned = pendingMutation
      ? pendingMutation.isPinned
      : (sessionToPin ? !!sessionToPin.isPinned : false);

    const nextPinned = !isCurrentlyPinned;

    // Build consolidated map of ALL chats across sessionsRef, sessions state, and active mutations
    const sessionMap = new Map<string, ChatSession>();
    sessionsRef.current.forEach((s) => sessionMap.set(s.id, { ...s }));
    sessions.forEach((s) => {
      if (!sessionMap.has(s.id)) sessionMap.set(s.id, { ...s });
    });
    pinMutationsRef.current.forEach((mut, mutId) => {
      const s = sessionMap.get(mutId);
      if (s) {
        s.isPinned = mut.isPinned;
        s.pinOrder = mut.pinOrder;
      }
    });

    const otherPinned = Array.from(sessionMap.values()).filter(
      (s) => s.id !== cleanId && s.isPinned
    );

    if (nextPinned) {
      if (otherPinned.length >= 10) {
        setCustomToast({
          title: "Pin Limit Reached",
          message: "You can pin up to 10 chats. Unpin an existing chat to pin another.",
          type: "warning",
        });
        return;
      }
    }

    // Calculate numeric pin_order (1 to 10 safe PostgreSQL 32-bit signed integer)
    const nextPinOrder: number | null = nextPinned ? calculateNextPinOrder(otherPinned) : null;

    console.log("[PIN HANDLER] Executing pin transition:", {
      id: cleanId,
      title: sessionToPin?.title,
      isPinned: nextPinned,
      pinOrder: nextPinOrder,
      otherPinnedOrders: otherPinned.map((p) => ({ id: p.id, pinOrder: p.pinOrder })),
    });

    // Record in pinMutationsRef immediately
    pinMutationsRef.current.set(cleanId, {
      isPinned: nextPinned,
      pinOrder: nextPinOrder,
      updatedAt: Date.now(),
    });

    // Compute updated sessions list
    let updatedSessions = sessionsRef.current.map((s) => {
      if (s.id === cleanId) {
        return {
          ...s,
          isPinned: nextPinned,
          pinOrder: nextPinOrder,
          updatedAt: new Date().toISOString(),
        };
      }
      return s;
    });

    if (!updatedSessions.some((s) => s.id === cleanId) && sessionToPin) {
      updatedSessions.push({
        ...sessionToPin,
        isPinned: nextPinned,
        pinOrder: nextPinOrder,
        updatedAt: new Date().toISOString(),
      });
    }

    updatedSessions.sort((a, b) => {
      if (a.isPinned && !b.isPinned) return -1;
      if (!a.isPinned && b.isPinned) return 1;
      if (a.isPinned && b.isPinned) {
        return (a.pinOrder ?? 0) - (b.pinOrder ?? 0);
      }
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });

    // SYNCHRONOUSLY update sessionsRef.current so any subsequent pin call sees this update immediately
    sessionsRef.current = updatedSessions;
    setSessions(updatedSessions);

    const currentUid = user?.isGuest ? "guest@nexa.ai" : user?.uid || "guest@nexa.ai";
    if (currentUid) {
      safeStorage.setItem(`nexa_sessions_${currentUid}`, JSON.stringify(updatedSessions));
    }

    // Await explicit database UPDATE in Supabase public.chats
    const effectiveUserId = user?.isGuest ? "guest" : user?.uid || "guest";
    const updateResult = await updateChatPinStatusInSupabase(cleanId, nextPinned, nextPinOrder, effectiveUserId, sessionToPin);

    if (!updateResult.success) {
      console.error("[Nexa Pin] Database update failed. Reverting local state:", updateResult.error);
      pinMutationsRef.current.delete(cleanId);

      // Revert local state to previous
      if (sessionToPin) {
        const reverted = sessionsRef.current.map((s) => {
          if (s.id === cleanId) {
            return {
              ...s,
              isPinned: sessionToPin.isPinned,
              pinOrder: sessionToPin.pinOrder,
            };
          }
          return s;
        });

        reverted.sort((a, b) => {
          if (a.isPinned && !b.isPinned) return -1;
          if (!a.isPinned && b.isPinned) return 1;
          if (a.isPinned && b.isPinned) {
            return (a.pinOrder ?? 0) - (b.pinOrder ?? 0);
          }
          return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
        });

        sessionsRef.current = reverted;
        setSessions(reverted);

        if (currentUid) {
          safeStorage.setItem(`nexa_sessions_${currentUid}`, JSON.stringify(reverted));
        }
      }

      setCustomToast({
        title: "Sync Error",
        message: "Failed to persist pin status to database.",
        type: "warning",
      });
    } else {
      console.log("[Nexa Pin] ✅ Database UPDATE verified successfully:", {
        id: cleanId,
        is_pinned: nextPinned,
        pin_order: nextPinOrder,
      });
      setCustomToast({
        title: nextPinned ? "Chat Pinned" : "Chat Unpinned",
        message: nextPinned ? `"${sessionToPin?.title || "Chat"}" pinned to top.` : `"${sessionToPin?.title || "Chat"}" unpinned.`,
        type: "success",
      });
    }
  };

  const handleReorderSessions = (updatedSessions: ChatSession[]) => {
    const oldSessionsMap = new Map(sessions.map((s) => [s.id, s.pinOrder]));

    let pinnedIndex = 1;
    const reorderedSessions = updatedSessions.map((s) => {
      if (s.isPinned) {
        const newOrder = pinnedIndex++;
        pinMutationsRef.current.set(s.id, {
          isPinned: true,
          pinOrder: newOrder,
          updatedAt: Date.now(),
        });
        return {
          ...s,
          pinOrder: newOrder,
        };
      }
      return s;
    });

    const reorderedPinnedChats = reorderedSessions.filter((s) => s.isPinned);

    console.log(
      "[PIN SYNC DEBUG] reordered pinned chats:",
      reorderedPinnedChats.map((chat) => ({
        id: chat.id,
        title: chat.title,
        isPinned: chat.isPinned,
        pinOrder: chat.pinOrder,
      }))
    );

    sessionsRef.current = reorderedSessions;
    setSessions(reorderedSessions);

    const currentUid = user?.isGuest ? "guest@nexa.ai" : user?.uid || "guest@nexa.ai";
    if (currentUid) {
      safeStorage.setItem(`nexa_sessions_${currentUid}`, JSON.stringify(reorderedSessions));
    }

    reorderedPinnedChats.forEach((chat) => {
      const oldPinOrder = oldSessionsMap.get(chat.id);
      if (oldPinOrder !== chat.pinOrder) {
        console.log("[PIN SYNC DEBUG] syncing changed pin order:", {
          id: chat.id,
          oldPinOrder,
          newPinOrder: chat.pinOrder,
        });
        updateChatPinStatusInSupabase(chat.id, true, chat.pinOrder ?? 1, user?.uid).catch((err) =>
          console.error("[PIN REORDER ERROR]", err)
        );
      }
    });
  };

  const handleClearChats = () => {
    const uidKey = getSpaceStorageUid();
    spaceBindingsRef.current = {};
    saveChatSpaceBindings(uidKey, {});
    const rootId = `session-${Date.now()}`;
    const rootSession: ChatSession = {
      id: rootId,
      title: "New Chat Session",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: [],
      isPinned: false,
      mode: "general",
    };
    setSessions([rootSession]);
    setActiveSessionId(rootId);
    setActiveMode("general");
    setShowSettings(false);
  };

  // Auth merge transition successes
  const handleAuthSuccess = (authenticatedUser: UserProfile, cloudChats?: ChatSession[]) => {
    console.log("[Nexa Client] [LOG] handleAuthSuccess triggered for user:", authenticatedUser.email);
    playUiSound("login_success");
    clearGuestCache();
    setShowAuth(false);
  };

  // Diagnostic panel actions
  const handleRefreshMetrics = () => {
    setAdminMetrics((prev) => ({
      ...prev,
      totalChatsCount: sessions.length,
      averageResponseTimeMs: Math.max(1050, Math.floor(prev.averageResponseTimeMs + (Math.random() * 80 - 40))),
      serverLoadPct: Math.min(95, Math.max(10, Math.floor(Math.random() * 20 + 25))),
      memoryUsageMb: Math.min(256, Math.max(80, Math.floor(Math.random() * 30 + 105))),
      totalQueriesToday: prev.totalQueriesToday + 1,
    }));
  };

  const handleSimulateError = () => {
    const list = [
      { id: `err-${Math.floor(Math.random()*1000)}`, msg: "OpenAI rate check threshold warning", eng: "Imbris Core Engine" },
      { id: `err-${Math.floor(Math.random()*1000)}`, msg: "Citation Grounding metadata mismatch", eng: "Deep Research Engine" },
      { id: `err-${Math.floor(Math.random()*1000)}`, msg: "Failed OCR screenshot canvas load", eng: "Vision Engine" },
    ];
    const picked = list[Math.floor(Math.random()*list.length)];
    setAdminMetrics((prev) => ({
      ...prev,
      recentErrors: [
        {
          id: picked.id,
          message: picked.msg,
          engine: picked.eng,
          timestamp: new Date().toISOString(),
          severity: "medium" as const,
        },
        ...prev.recentErrors,
      ],
    }));
  };

  const handleSimulateFeedback = (rating: number, comment: string) => {
    setAdminMetrics((prev) => ({
      ...prev,
      feedbackSubmissions: [
        {
          id: `feed-${Date.now()}`,
          userEmail: user.email,
          rating,
          comment,
          timestamp: new Date().toISOString(),
        },
        ...prev.feedbackSubmissions,
      ],
    }));
  };

  const handleRegenerateMessage = async (msgId: string) => {
    if (isLoadingRef.current || isGeneratingRef.current) return;
    const idx = activeSession.messages.findIndex((m) => m.id === msgId);
    if (idx === -1) return;

    // Get preceding messages up to index idx
    const feedMessages = buildFeedMessages(activeSession.messages.slice(0, idx));
    if (feedMessages.length === 0) return;

    chatSyncEpochRef.current += 1;
    setIsLoading(true);

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const prevMsgTime = idx > 0 ? getSortableMessageTime(activeSession.messages[idx - 1]) : 0;
    const nextMsgTime =
      idx < activeSession.messages.length - 1
        ? getSortableMessageTime(activeSession.messages[idx + 1])
        : 0;
    const resolvedRegenMs =
      nextMsgTime > prevMsgTime + 1
        ? Math.min(
            nextMsgTime - 1,
            Math.max(prevMsgTime + 1, getSortableMessageTime(activeSession.messages[idx]) || prevMsgTime + 1)
          )
        : Math.max(Date.now(), prevMsgTime + 1);
    const regenTimestamp = new Date(resolvedRegenMs).toISOString();
    const isLastMessage = idx === activeSession.messages.length - 1;

    // Set the specific message to a regenerating/loading state locally
    setSessions((prev) =>
      prev.map((s) => {
        if (s.id === activeSessionId) {
          const updatedMsgs = [...s.messages];
          updatedMsgs[idx] = {
            ...updatedMsgs[idx],
            content: isLastMessage ? "" : "⏳ *Regenerating response...*",
            timestamp: regenTimestamp,
            sources: undefined,
            followUpQuestions: undefined,
            factCheck: undefined,
            researchReport: undefined,
            quiz: undefined,
            videoGeneration: undefined,
            imageGeneration: undefined,
          };
          return {
            ...s,
            messages: updatedMsgs,
            updatedAt: new Date().toISOString(),
          };
        }
        return s;
      })
    );

    try {
      const otherSessionsPayload = buildOtherSessionsContext(sessions, activeSessionId, user);

      const wantsStream =
        activeMode !== "research" &&
        activeMode !== "quiz" &&
        activeMode !== "factcheck" &&
        activeMode !== "video" &&
        activeMode !== "image" &&
        activeMode !== "pdf";

      const regenSpace = activeSession.spaceId
        ? spacesRef.current.find((sp) => sp.id === activeSession.spaceId)
        : undefined;
      const spaceContextPayload = buildSpaceContextPayload(regenSpace);

      const payload = {
        messages: feedMessages,
        mode: normalizeChatMode(activeMode),
        selectedEngineId: activeSession.selectedEngineId || undefined,
        requestedProvider: "auto",
        stream: wantsStream,
        explainLikeIm10: explainLikeIm10,
        writingStyle: writingStyle,
        quizTopic: activeMode === "quiz" ? quizTopic : "",
        quizDifficulty: quizDifficulty,
        personalizationContext: settings.personalizationNotes,
        turboMode: settings.turboMode !== false,
        otherSessions: otherSessionsPayload,
        spaceContext: spaceContextPayload,
        imageFormatHint: activeMode === "image" ? imageFormatHint : undefined,
        imageOptions: imageOptions,
        videoFormatHint: activeMode === "video" ? videoFormatHint : undefined,
        videoOptions: activeMode === "video" ? videoOptions : undefined,
        studyCoachOptions: activeMode === "coach" ? studyCoachOptions : undefined,
        reelOptions: activeMode === "reels" ? reelOptions : undefined,
        pdfOptions: activeMode === "pdf" ? pdfOptions : undefined,
        memoryItems: buildMemoryPayloadItems(memoriesRef.current),
        smartModes: smartToolbarPrefsRef.current,
      };

      const chatHeaders1 = await getAuthHeaders({ "Content-Type": "application/json" });
      const response = await fetchWithTransientRetry("/api/chat", {
        method: "POST",
        headers: chatHeaders1,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      let streamStarted = false;
      let latestStreamMeta: Partial<ChatResponsePayload> = {};
      const { streamed, data } = await consumeChatResponse(response, {
        onMeta: (meta) => {
          latestStreamMeta = meta;
        },
        onDelta: (_delta, accumulated) => {
          if (!accumulated || accumulated.length === 0) return;
          if (!streamStarted) {
            streamStarted = true;
            setIsLoading(false);
            setIsGenerating(true);
            setSessions((prev) =>
              prev.map((s) => {
                if (s.id === activeSessionId) {
                  const updatedMsgs = [...s.messages];
                  const mIdx = updatedMsgs.findIndex((m) => m.id === msgId);
                  if (mIdx !== -1) {
                    updatedMsgs[mIdx] = {
                      ...updatedMsgs[mIdx],
                      content: accumulated,
                      timestamp: regenTimestamp,
                      engineId:
                        (latestStreamMeta.engineId as NexaEngineId) ||
                        updatedMsgs[mIdx].engineId ||
                        "core",
                      providerUsed: latestStreamMeta.providerUsed,
                      modelUsed: latestStreamMeta.modelUsed,
                      fallbackUsed: latestStreamMeta.fallbackUsed,
                    };
                  }
                  return { ...s, messages: updatedMsgs };
                }
                return s;
              })
            );
          } else {
            updateMessageContent(activeSessionId, msgId, accumulated);
          }
        },
      });

      chatSyncEpochRef.current += 1;

      const resolvedRegenContent = (data?.content || "").trim();
      if (!resolvedRegenContent && !data?.quiz && !data?.factCheck && !data?.researchReport && !data?.videoGeneration && !data?.imageGeneration && !data?.studyPack && !data?.reelProject && !data?.pdfDocument) {
        throw new Error(data?.error || "Empty response received from Imbris core.");
      }

      const fullContent = data.content || "";
      const speedSetting = settingsRef.current.renderingSpeed || "turbo";
      const tokens = !streamed && fullContent ? fullContent.split(/(\s+)/) : [];
      let initialRegenContent = fullContent;
      let currentTokenIdx = 0;

      let intervalMs = 20;
      let divisor = 80;
      let minTokens = 1;

      if (speedSetting === "slow") {
        intervalMs = 30;
        divisor = 100;
        minTokens = 1;
      } else if (speedSetting === "normal") {
        intervalMs = 20;
        divisor = 60;
        minTokens = 1;
      } else if (speedSetting === "fast") {
        intervalMs = 12;
        divisor = 30;
        minTokens = 2;
      } else if (speedSetting === "turbo") {
        intervalMs = 8;
        divisor = 12;
        minTokens = 4;
      }

      const useTokenizedAnimation = !streamed && speedSetting !== "instant" && tokens.length > 0;
      if (useTokenizedAnimation) {
        let seedText = "";
        const initialCount = Math.max(minTokens, Math.ceil(tokens.length / divisor));
        while (currentTokenIdx < tokens.length && currentTokenIdx < initialCount) {
          seedText += tokens[currentTokenIdx];
          currentTokenIdx++;
        }
        initialRegenContent = seedText;
      }

      const updatedMsg: Message = {
        ...activeSession.messages[idx],
        content: initialRegenContent,
        timestamp: regenTimestamp,
        engineId: (data.engineId as NexaEngineId) || "core",
        providerUsed: data.providerUsed,
        modelUsed: data.modelUsed,
        fallbackUsed: data.fallbackUsed,
        fallbackFrom: data.fallbackFrom,
        durationMs: data.durationMs,
        grounded: data.grounded,
        groundingUnavailableReason: data.groundingUnavailableReason,
        usage: data.usage,
        sources: data.sources || undefined,
        followUpQuestions:
          Array.isArray(data.followUpQuestions) && data.followUpQuestions.length > 0
            ? data.followUpQuestions
            : undefined,
        factCheck: data.factCheck || undefined,
        researchReport: data.researchReport || undefined,
        quiz: data.quiz || undefined,
        videoGeneration: data.videoGeneration || undefined,
        imageGeneration: data.imageGeneration || undefined,
        studyPack: data.studyPack || undefined,
        reelProject: data.reelProject || undefined,
        agentRun: data.agentRun || undefined,
        pdfDocument: data.pdfDocument || undefined,
      };

      setIsLoading(false);
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id === activeSessionId) {
            const updatedMsgs = [...s.messages];
            const mIdx = updatedMsgs.findIndex((m) => m.id === msgId);
            if (mIdx !== -1) {
              updatedMsgs[mIdx] = updatedMsg;
            }
            return {
              ...s,
              messages: updatedMsgs,
              updatedAt: new Date().toISOString(),
            };
          }
          return s;
        })
      );

      if (data.videoGeneration) {
        const vg = data.videoGeneration;
        const uidKey = getSpaceStorageUid();
        setLibraryState((prev) =>
          saveLibraryForUser(
            uidKey,
            addLibraryVideoToState(prev, {
              id: vg.id,
              title: vg.title || "AI Animated Video",
              prompt: vg.prompt || "",
              durationSec: vg.durationSec || 8,
              engineMode: vg.engineMode,
              storyboardSpec: vg.storyboardSpec,
              imageMotionSpec: vg.imageMotionSpec,
              sceneSpec: vg.sceneSpec,
              blenderScript: vg.blenderScript || "",
              mimeType: vg.mimeType || "video/mp4",
              createdAt: regenTimestamp,
              sessionId: activeSessionId,
            })
          )
        );
      }

      if (streamed || !useTokenizedAnimation) {
        setIsGenerating(false);
        const finalMsg = { ...updatedMsg, content: fullContent };
        triggerVoiceIfNeeded(finalMsg);
        syncMessageSummaryToSupabase(activeSessionId, finalMsg);
        syncChatSummaryToSupabase({
          ...activeSession,
          updatedAt: new Date().toISOString(),
        });
      } else {
        setIsGenerating(true);

        if (streamIntervalRef.current) {
          clearInterval(streamIntervalRef.current);
        }

        let currentText = initialRegenContent;
        streamIntervalRef.current = setInterval(() => {
          if (currentTokenIdx >= tokens.length) {
            clearInterval(streamIntervalRef.current);
            streamIntervalRef.current = null;
            setIsGenerating(false);

            const finalMsg = { ...updatedMsg, content: fullContent };
            triggerVoiceIfNeeded(finalMsg);

            // Sync complete message to Supabase
            syncMessageSummaryToSupabase(activeSessionId, finalMsg);
            syncChatSummaryToSupabase({
              ...activeSession,
              updatedAt: new Date().toISOString(),
            });
          } else {
            const tokensToAppend = Math.max(
              minTokens,
              Math.ceil((tokens.length - currentTokenIdx) / divisor)
            );
            for (let i = 0; i < tokensToAppend && currentTokenIdx < tokens.length; i++) {
              currentText += tokens[currentTokenIdx];
              currentTokenIdx++;
            }
            updateMessageContent(activeSessionId, msgId, currentText);
          }
        }, intervalMs);
      }

      // Track routing updates inside Admin Metric streams
      const routeId = data.engineId || "core";
      setAdminMetrics((prev) => ({
        ...prev,
        totalQueriesToday: prev.totalQueriesToday + 1,
        engineRoutingStats: {
          ...prev.engineRoutingStats,
          [routeId]: (prev.engineRoutingStats[routeId as NexaEngineId] || 0) + 1,
        },
      }));

    } catch (err: any) {
      if (err.name === "AbortError" || err.message?.includes("aborted")) {
        setIsGenerating(false);
        console.log("Regeneration aborted cleanly");
        return;
      }
      setIsGenerating(false);
      if (isTransientFetchNetworkError(err)) {
        console.warn("[Imbris Chat] Transient network error during regeneration:", err);
      } else {
        console.error(err);
      }
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id === activeSessionId) {
            const updatedMsgs = [...s.messages];
            updatedMsgs[idx] = {
              ...updatedMsgs[idx],
              content: formatChatErrorMarkdown(err),
              timestamp: regenTimestamp,
              engineId: "core",
            };
            // Sync error message and chat summary to Supabase
            syncMessageSummaryToSupabase(activeSessionId, updatedMsgs[idx]);
            syncChatSummaryToSupabase({
              ...s,
              updatedAt: new Date().toISOString()
            });
            return {
              ...s,
              messages: updatedMsgs,
              updatedAt: new Date().toISOString(),
            };
          }
          return s;
        })
      );
    } finally {
      setIsLoading(false);
    }
  };

  // Copy full conversation thread to clipboard
  const handleCopyAll = () => {
    if (!activeSession || !activeSession.messages || activeSession.messages.length === 0) return;

    const formattedThread = activeSession.messages
      .map((msg) => {
        const sender = msg.role === "user" ? (user?.fullName || "User Account") : "Imbris";
        const cleanBody = msg.role !== "user" ? stripFollowUpMarker(msg.content) : msg.content;
        return `[${sender}] (${msg.timestamp}):\n${cleanBody}`;
      })
      .join("\n\n----------------------------------------\n\n");

    const fullContent = `Conversation Title: ${activeSession.title}\nMode: ${activeSession.mode}\n========================================\n\n${formattedThread}\n\n========================================\nGenerated via Imbris`;

    try {
      copyToClipboard(fullContent);
      setIsCopiedAll(true);
      playUiSound("success");
      setTimeout(() => setIsCopiedAll(false), 2000);
    } catch (e) {
      console.error("Failed to copy conversation thread:", e);
    }
  };

  // Message Quick Actions (Bookmark, share, translate, export)
  const handleMessageAction = (action: string, msgId: string) => {
    if (action === "share") {
      if (!isPremiumUser(user)) {
        setPremiumSource("share");
        setPremiumFeatureContext("share");
        setShowPremium(true);
        return;
      }
      copyToClipboard(`${window.location.origin}/share/thread/${activeSessionId}#${msgId}`);
      setCustomToast({
        title: "Link Copied",
        message: "Shareable thread link copied to clipboard.",
        type: "success",
      });
    } else if (action === "bookmark") {
      setCustomToast({
        title: "Bookmarked",
        message: "Message bookmarked in your preferences.",
        type: "success",
      });
    } else if (action === "export") {
      // PDF Export system trigger client-side formatted doc downloader
      const msg = activeSession.messages.find((m) => m.id === msgId);
      if (!msg) return;

      const title = `Imbris_Report_${msgId.substring(0, 5)}`;
      const engineHostLabel = "Imbris Core";
      const fileContent = `====================================================\nIMBRIS PROPRIETARY RESEARCH REPORT\n====================================================\nTimestamp: ${msg.timestamp}\nOrigin Thread ID: ${activeSessionId}\nEngine Host: ${engineHostLabel}\n\n${msg.content}\n\n====================================================\nEnd of Imbris Report Document\nGenerated in Secure Sandboxes\n====================================================`;
      
      const blob = new Blob([fileContent], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${title}.txt`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      playUiSound("download_completed");
    } else if (action.startsWith("translate")) {
      // Split parameters: messageId::Language
      const [id, lang] = action.split("::");
      const targetMsg = activeSession.messages.find((m) => m.id === id);
      if (!targetMsg) return;

      setInputPrompt(`Translate the above Imbris output into fluent ${lang}. Keep markdown styling and structural boldings intact.`);
      // Form submit will take this content
    } else if (action === "regenerate") {
      handleRegenerateMessage(msgId);
    } else if (action === "delete") {
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id === activeSessionId) {
            return {
              ...s,
              messages: s.messages.filter((m) => m.id !== msgId),
              updatedAt: new Date().toISOString(),
            };
          }
          return s;
        })
      );
      if (user && !user.isGuest && user.uid) {
        deleteMessageFromSupabase(msgId);
        syncChatSummaryToSupabase({
          ...activeSession,
          updatedAt: new Date().toISOString()
        });
      }
    } else if (action === "remember") {
      const targetMsg = activeSession.messages.find((m) => m.id === msgId);
      if (!targetMsg || !targetMsg.content) return;
      const draft = extractMemoryDraftFromMessage(targetMsg.content);
      if (!draft) return;
      handleAddMemory(draft, inferMemoryCategory(draft), "chat");
      setRememberedMsgIds((prev) => ({ ...prev, [msgId]: true }));
      setUndoToast({
        message: "Saved takeaway to Cross-Chat Memory.",
        actionLabel: "Manage",
        action: () => setIsMemoryModalOpen(true),
      });
    } else if (action === "canvas_msg") {
      const targetMsg = activeSession.messages.find((m) => m.id === msgId);
      if (!targetMsg) return;
      handleOpenMessageInCanvas(targetMsg);
    } else if (action === "visualize") {
      const targetMsg = activeSession.messages.find((m) => m.id === msgId);
      if (!targetMsg || !targetMsg.content) return;
      const cleanBody = targetMsg.content.replace(/\[\/?TLDR\]/gi, "").trim().slice(0, 1800);
      const visualPrompt = `Convert this answer into a clean visual diagram, flowchart, or chart:\n\n${cleanBody}`;
      handleChatSubmit(visualPrompt, undefined, "image", "diagram_chart");
    } else if (action === "tldr") {
      const targetMsg = activeSession.messages.find((m) => m.id === msgId);
      if (!targetMsg || !targetMsg.content) return;
      const snippet = targetMsg.content.replace(/\[\/?TLDR\]/gi, "").trim().slice(0, 2400);
      handleChatSubmit(
        `Give me a crisp [TLDR] 3-bullet summary (wrapped in [TLDR]...[/TLDR] tags) followed by the next practical action step for this response:\n\n${snippet}`
      );
    } else if (action === "simplify") {
      const targetMsg = activeSession.messages.find((m) => m.id === msgId);
      if (!targetMsg || !targetMsg.content) return;
      const snippet = targetMsg.content.replace(/\[\/?TLDR\]/gi, "").trim().slice(0, 2400);
      handleChatSubmit(
        `Simplify this response into plain, beginner-friendly language with one concrete everyday example:\n\n${snippet}`
      );
    } else if (action === "deepdive") {
      const targetMsg = activeSession.messages.find((m) => m.id === msgId);
      if (!targetMsg || !targetMsg.content) return;
      const snippet = targetMsg.content.replace(/\[\/?TLDR\]/gi, "").trim().slice(0, 2400);
      handleChatSubmit(
        `Provide a deeper technical and practical breakdown of this response, covering edge cases, trade-offs, and implementation details:\n\n${snippet}`
      );
    }
  };

  const handleEditPromptMessage = async (msgId: string, newContent: string) => {
    if (isLoadingRef.current || isGeneratingRef.current) return;
    if (!newContent.trim()) return;

    const idx = activeSession.messages.findIndex((m) => m.id === msgId);
    if (idx === -1) return;

    chatSyncEpochRef.current += 1;
    setIsLoading(true);

    let updatedMsgs = [...activeSession.messages];
    const targetOriginalMsg = updatedMsgs[idx];
    const existingUserMs = getSortableMessageTime(targetOriginalMsg);
    const userMs = existingUserMs > 0 ? existingUserMs : Date.now();
    const userIsoTimestamp = new Date(userMs).toISOString();

    // Preserve previous suffix as a saved branch so users can flip with < 1 / 2 >
    const obsoleteMsgs = updatedMsgs.slice(idx + 1);
    const { branches: prevBranchesRaw, activeBranchIndex: prevActiveRaw, ...plainOriginalUser } =
      targetOriginalMsg;
    const prevBranches: MessageBranch[] =
      Array.isArray(prevBranchesRaw) && prevBranchesRaw.length > 0
        ? prevBranchesRaw.map((b, bIdx) =>
            bIdx === (prevActiveRaw ?? prevBranchesRaw.length - 1)
              ? { userMessage: plainOriginalUser, suffix: obsoleteMsgs }
              : b
          )
        : [{ userMessage: plainOriginalUser, suffix: obsoleteMsgs }];

    const assistantMs = Math.max(Date.now(), userMs + 1);
    const assistantTimestamp = new Date(assistantMs).toISOString();
    const assistantId = `ast-${assistantMs}`;

    const placeholderAssistantMsg: Message = {
      id: assistantId,
      role: "assistant",
      content: "",
      timestamp: assistantTimestamp,
      engineId: activeSession.selectedEngineId || "core",
    };

    const editedPlainUser: Message = {
      ...plainOriginalUser,
      content: newContent,
      timestamp: userIsoTimestamp,
    };

    const nextBranches: MessageBranch[] = [
      ...prevBranches,
      { userMessage: editedPlainUser, suffix: [placeholderAssistantMsg] },
    ];
    const nextActiveBranchIndex = nextBranches.length - 1;

    // Update edited message with persisted branches attached
    updatedMsgs[idx] = {
      ...editedPlainUser,
      branches: nextBranches,
      activeBranchIndex: nextActiveBranchIndex,
    };

    updatedMsgs = [...updatedMsgs.slice(0, idx + 1), placeholderAssistantMsg];

    // Sync edited user message (with branches JSON) to Supabase
    syncMessageSummaryToSupabase(activeSessionId, updatedMsgs[idx]);

    setSessions((prev) =>
      prev.map((s) => {
        if (s.id === activeSessionId) {
          return {
            ...s,
            messages: updatedMsgs,
            updatedAt: new Date().toISOString(),
          };
        }
        return s;
      })
    );

    const feedMessages = buildFeedMessages(updatedMsgs.slice(0, idx + 1));

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const otherSessionsPayload = buildOtherSessionsContext(sessions, activeSessionId, user);

      const wantsStream =
        activeMode !== "research" &&
        activeMode !== "quiz" &&
        activeMode !== "factcheck" &&
        activeMode !== "video" &&
        activeMode !== "image" &&
        activeMode !== "pdf";

      const editSpace = activeSession.spaceId
        ? spacesRef.current.find((sp) => sp.id === activeSession.spaceId)
        : undefined;
      const spaceContextPayload = buildSpaceContextPayload(editSpace);

      const payload = {
        messages: feedMessages,
        mode: normalizeChatMode(activeMode),
        selectedEngineId: activeSession.selectedEngineId || undefined,
        requestedProvider: "auto",
        stream: wantsStream,
        explainLikeIm10: explainLikeIm10,
        writingStyle: writingStyle,
        quizTopic: activeMode === "quiz" ? quizTopic : "",
        quizDifficulty: quizDifficulty,
        personalizationContext: settings.personalizationNotes,
        turboMode: settings.turboMode !== false,
        otherSessions: otherSessionsPayload,
        spaceContext: spaceContextPayload,
        imageFormatHint: activeMode === "image" ? imageFormatHint : undefined,
        imageOptions: imageOptions,
        videoFormatHint: activeMode === "video" ? videoFormatHint : undefined,
        videoOptions: activeMode === "video" ? videoOptions : undefined,
        studyCoachOptions: activeMode === "coach" ? studyCoachOptions : undefined,
        reelOptions: activeMode === "reels" ? reelOptions : undefined,
        pdfOptions: activeMode === "pdf" ? pdfOptions : undefined,
        memoryItems: buildMemoryPayloadItems(memoriesRef.current),
        smartModes: smartToolbarPrefsRef.current,
        enableThinking:
          routingProfile === "fast"
            ? false
            : routingProfile === "deep"
            ? true
            : resolveEnableThinking(thinkingPreference, newContent, activeMode),
        routingProfile,
        personaId: activePersonaId || undefined,
        ...buildWritingStylePayload(),
        planMode,
      };
      const editThinkStartMs = Date.now();

      const chatHeaders2 = await getAuthHeaders({ "Content-Type": "application/json" });
      const response = await fetchWithTransientRetry("/api/chat", {
        method: "POST",
        headers: chatHeaders2,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      let streamStarted = false;
      let latestStreamMeta: Partial<ChatResponsePayload> = {};
      const { streamed, data } = await consumeChatResponse(response, {
        onMeta: (meta) => {
          latestStreamMeta = meta;
        },
        onDelta: (_delta, accumulated) => {
          if (!accumulated || accumulated.length === 0) return;
          if (!streamStarted) {
            streamStarted = true;
            setIsLoading(false);
            setIsGenerating(true);
            setSessions((prev) =>
              prev.map((s) => {
                if (s.id === activeSessionId) {
                  const currentMsgs = [...s.messages];
                  const aIdx = currentMsgs.findIndex((m) => m.id === assistantId);
                  if (aIdx !== -1) {
                    currentMsgs[aIdx] = {
                      ...currentMsgs[aIdx],
                      content: accumulated,
                      timestamp: assistantTimestamp,
                      engineId:
                        (latestStreamMeta.engineId as NexaEngineId) ||
                        currentMsgs[aIdx].engineId ||
                        "core",
                      providerUsed: latestStreamMeta.providerUsed,
                      modelUsed: latestStreamMeta.modelUsed,
                      fallbackUsed: latestStreamMeta.fallbackUsed,
                    };
                  }
                  return { ...s, messages: currentMsgs };
                }
                return s;
              })
            );
          } else {
            updateMessageContent(activeSessionId, assistantId, accumulated);
          }
        },
      });

      chatSyncEpochRef.current += 1;

      const resolvedEditContent = (data?.content || "").trim();
      if (!resolvedEditContent && !data?.quiz && !data?.factCheck && !data?.researchReport && !data?.videoGeneration && !data?.imageGeneration && !data?.studyPack && !data?.reelProject && !data?.pdfDocument) {
        throw new Error(data?.error || "Empty response received from Imbris core.");
      }

      const fullContent = data.content || "";
      const speedSetting = settingsRef.current.renderingSpeed || "turbo";
      const tokens = !streamed && fullContent ? fullContent.split(/(\s+)/) : [];
      let initialEditContent = fullContent;
      let currentTokenIdx = 0;

      let intervalMs = 20;
      let divisor = 80;
      let minTokens = 1;

      if (speedSetting === "slow") {
        intervalMs = 30;
        divisor = 100;
        minTokens = 1;
      } else if (speedSetting === "normal") {
        intervalMs = 20;
        divisor = 60;
        minTokens = 1;
      } else if (speedSetting === "fast") {
        intervalMs = 12;
        divisor = 30;
        minTokens = 2;
      } else if (speedSetting === "turbo") {
        intervalMs = 8;
        divisor = 12;
        minTokens = 4;
      }

      const useTokenizedAnimation = !streamed && speedSetting !== "instant" && tokens.length > 0;
      if (useTokenizedAnimation) {
        let seedText = "";
        const initialCount = Math.max(minTokens, Math.ceil(tokens.length / divisor));
        while (currentTokenIdx < tokens.length && currentTokenIdx < initialCount) {
          seedText += tokens[currentTokenIdx];
          currentTokenIdx++;
        }
        initialEditContent = seedText;
      }

      const parsedEditThink = parseThinkingContent(fullContent);
      const parsedEditPlan = parsePlanContent(parsedEditThink.body);
      const editThinkingDurationMs = parsedEditThink.thinking
        ? Math.max(1000, Date.now() - editThinkStartMs)
        : undefined;

      const updatedMsg: Message = {
        id: assistantId,
        role: "assistant",
        content: parsedEditPlan.steps.length > 0 || parsedEditThink.thinking ? parsedEditPlan.body : initialEditContent,
        thinking: parsedEditThink.thinking || undefined,
        thinkingDurationMs: editThinkingDurationMs,
        planSteps: parsedEditPlan.steps.length > 0 ? parsedEditPlan.steps : undefined,
        routingTierUsed: data.routingTierUsed || latestStreamMeta.routingTierUsed,
        writingStyleUsed: activeStyleLabel !== "Normal" ? activeStyleLabel : undefined,
        timestamp: assistantTimestamp,
        engineId: (data.engineId as NexaEngineId) || "core",
        providerUsed: data.providerUsed,
        modelUsed: data.modelUsed,
        fallbackUsed: data.fallbackUsed,
        fallbackFrom: data.fallbackFrom,
        durationMs: data.durationMs,
        grounded: data.grounded,
        groundingUnavailableReason: data.groundingUnavailableReason,
        usage: data.usage,
        sources: data.sources || undefined,
        followUpQuestions:
          Array.isArray(data.followUpQuestions) && data.followUpQuestions.length > 0
            ? data.followUpQuestions
            : undefined,
        factCheck: data.factCheck || undefined,
        researchReport: data.researchReport || undefined,
        quiz: data.quiz || undefined,
        videoGeneration: data.videoGeneration || undefined,
        imageGeneration: data.imageGeneration || undefined,
        studyPack: data.studyPack || undefined,
        reelProject: data.reelProject || undefined,
        agentRun: data.agentRun || undefined,
        pdfDocument: data.pdfDocument || undefined,
      };

      setIsLoading(false);
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id === activeSessionId) {
            const currentMsgs = [...s.messages];
            const aIdx = currentMsgs.findIndex((m) => m.id === assistantId);
            if (aIdx !== -1) {
              currentMsgs[aIdx] = updatedMsg;
            }
            return {
              ...s,
              messages: currentMsgs,
              updatedAt: new Date().toISOString(),
            };
          }
          return s;
        })
      );

      if (data.videoGeneration) {
        const vg = data.videoGeneration;
        const uidKey = getSpaceStorageUid();
        setLibraryState((prev) =>
          saveLibraryForUser(
            uidKey,
            addLibraryVideoToState(prev, {
              id: vg.id,
              title: vg.title || "AI Animated Video",
              prompt: vg.prompt || newContent,
              durationSec: vg.durationSec || 8,
              engineMode: vg.engineMode,
              storyboardSpec: vg.storyboardSpec,
              imageMotionSpec: vg.imageMotionSpec,
              sceneSpec: vg.sceneSpec,
              blenderScript: vg.blenderScript || "",
              mimeType: vg.mimeType || "video/mp4",
              createdAt: assistantTimestamp,
              sessionId: activeSessionId,
            })
          )
        );
      }

      if (streamed || !useTokenizedAnimation) {
        setIsGenerating(false);
        const finalMsg = {
          ...updatedMsg,
          content: parsedEditThink.thinking ? parsedEditThink.body : fullContent,
        };
        // Persist finalized assistant reply inside active branch snapshot too
        setSessions((prev) =>
          prev.map((s) => {
            if (s.id !== activeSessionId) return s;
            const nextMsgs = s.messages.map((m, mIdx) => {
              if (mIdx === idx && m.branches && m.branches.length > 0) {
                const aB = m.activeBranchIndex ?? m.branches.length - 1;
                const copy = m.branches.map((br, bI) =>
                  bI === aB ? { ...br, suffix: [finalMsg] } : br
                );
                return { ...m, branches: copy };
              }
              return m.id === assistantId ? finalMsg : m;
            });
            return { ...s, messages: nextMsgs, updatedAt: new Date().toISOString() };
          })
        );
        triggerVoiceIfNeeded(finalMsg);
        syncMessageSummaryToSupabase(activeSessionId, finalMsg);
        syncChatSummaryToSupabase({
          ...activeSession,
          messages: [...updatedMsgs.slice(0, idx + 1), finalMsg],
          updatedAt: new Date().toISOString(),
        });
      } else {
        setIsGenerating(true);

        if (streamIntervalRef.current) {
          clearInterval(streamIntervalRef.current);
        }

        let currentText = initialEditContent;
        streamIntervalRef.current = setInterval(() => {
          if (currentTokenIdx >= tokens.length) {
            clearInterval(streamIntervalRef.current);
            streamIntervalRef.current = null;
            setIsGenerating(false);

            const finalEditContent = parsedEditThink.thinking ? parsedEditThink.body : fullContent;
            const finalMsg = { ...updatedMsg, content: finalEditContent };
            setSessions((prev) =>
              prev.map((s) => {
                if (s.id !== activeSessionId) return s;
                const nextMsgs = s.messages.map((m, mIdx) => {
                  if (mIdx === idx && m.branches && m.branches.length > 0) {
                    const aB = m.activeBranchIndex ?? m.branches.length - 1;
                    const copy = m.branches.map((br, bI) =>
                      bI === aB ? { ...br, suffix: [finalMsg] } : br
                    );
                    return { ...m, branches: copy };
                  }
                  return m.id === assistantId ? finalMsg : m;
                });
                return { ...s, messages: nextMsgs, updatedAt: new Date().toISOString() };
              })
            );
            triggerVoiceIfNeeded(finalMsg);

            // Sync the completed assistant message to Supabase
            syncMessageSummaryToSupabase(activeSessionId, finalMsg);
            syncChatSummaryToSupabase({
              ...activeSession,
              messages: [...updatedMsgs.slice(0, idx + 1), finalMsg],
              updatedAt: new Date().toISOString(),
            });
          } else {
            const tokensToAppend = Math.max(
              minTokens,
              Math.ceil((tokens.length - currentTokenIdx) / divisor)
            );
            for (let i = 0; i < tokensToAppend && currentTokenIdx < tokens.length; i++) {
              currentText += tokens[currentTokenIdx];
              currentTokenIdx++;
            }
            updateMessageContent(activeSessionId, assistantId, currentText);
          }
        }, intervalMs);
      }

      const routeId = data.engineId || "core";
      setAdminMetrics((prev) => ({
        ...prev,
        totalQueriesToday: prev.totalQueriesToday + 1,
        engineRoutingStats: {
          ...prev.engineRoutingStats,
          [routeId]: (prev.engineRoutingStats[routeId as NexaEngineId] || 0) + 1,
        },
      }));

    } catch (err: any) {
      if (err.name === "AbortError" || err.message?.includes("aborted")) {
        setIsGenerating(false);
        console.log("Edit prompt fetch aborted cleanly");
        return;
      }
      setIsGenerating(false);
      if (isTransientFetchNetworkError(err)) {
        console.warn("[Imbris Chat] Transient network error during prompt edit:", err);
      } else {
        console.error(err);
      }
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id === activeSessionId) {
            const currentMsgs = [...s.messages];
            const aIdx = currentMsgs.findIndex((m) => m.id === assistantId);
            if (aIdx !== -1) {
              currentMsgs[aIdx] = {
                ...currentMsgs[aIdx],
                content: formatChatErrorMarkdown(err),
                timestamp: assistantTimestamp,
                engineId: "core",
              };
              // Sync error message to Supabase
              syncMessageSummaryToSupabase(activeSessionId, currentMsgs[aIdx]);
              syncChatSummaryToSupabase({
                ...s,
                messages: currentMsgs,
                updatedAt: new Date().toISOString()
              });
            }
            return {
              ...s,
              messages: currentMsgs,
              updatedAt: new Date().toISOString(),
            };
          }
          return s;
        })
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleMessageReaction = (msgId: string, reaction: string | null) => {
    if (reaction === "👍") {
      setShowFeedbackToast(true);
    } else {
      setShowFeedbackToast(false);
    }
    setSessions((prev) =>
      prev.map((s) => {
        if (s.id === activeSessionId) {
          const updatedMsgs = s.messages.map((m) => {
            if (m.id === msgId) {
              const updated = { ...m, reaction: reaction || undefined };
              syncMessageSummaryToSupabase(activeSessionId, updated);
              return updated;
            }
            return m;
          });
          return { ...s, messages: updatedMsgs };
        }
        return s;
      })
    );
  };

  const uploadFileToSupabaseInBackground = async (
    file: File,
    baseAttachment: DocumentAttachment
  ) => {
    const uid = user?.uid || user?.id;
    const chatId = activeSessionIdRef.current || activeSessionId || "general";
    if (!user || user.isGuest || !uid || uid === "guest") {
      return;
    }

    setAttachment((prev) =>
      prev && prev.name === baseAttachment.name ? { ...prev, isUploading: true } : prev
    );

    const result = await uploadChatAttachment(file, uid, chatId);
    if (result.success && result.attachment) {
      setAttachment((prev) =>
        prev && prev.name === baseAttachment.name
          ? {
              ...prev,
              storagePath: result.attachment?.storagePath,
              signedUrl: result.attachment?.signedUrl,
              mimeType: result.attachment?.mimeType || prev.mimeType,
              isUploading: false,
              uploadNotice: undefined,
            }
          : prev
      );
      return;
    }

    setAttachment((prev) =>
      prev && prev.name === baseAttachment.name
        ? {
            ...prev,
            isUploading: false,
            uploadNotice: result.bucketMissing
              ? "Local preview only — run supabase_storage_policies.sql in Supabase SQL Editor to enable cloud saving."
              : result.error || "Cloud upload unavailable; using local preview.",
          }
        : prev
    );
  };

  const processUploadedFile = (file: File) => {
    const fileType = file.name.split(".").pop()?.toLowerCase() || "";
    const textExtensions = new Set([
      "txt", "md", "markdown", "csv", "json", "xml", "html", "htm", "css",
      "js", "jsx", "ts", "tsx", "py", "java", "c", "cpp", "h", "go", "rs",
      "sql", "yaml", "yml", "toml", "ini", "env", "log", "sh"
    ]);
    const isImage = ["jpg", "jpeg", "png", "webp", "gif"].includes(fileType);
    const isVideo = ALLOWED_VIDEO_EXTENSIONS.includes(fileType) || (file.type || "").startsWith("video/");

    if ((isImage || isVideo) && !permissions.photos) {
      setPendingUploadFile(file);
      setShowPermissionsModal(true);
      return;
    }
    if (!isImage && !isVideo && !permissions.document) {
      setPendingUploadFile(file);
      setShowPermissionsModal(true);
      return;
    }

    let systemType = "txt";

    if (isImage) {
      systemType = "image";
    } else if (isVideo) {
      systemType = "video";
    } else if (fileType === "pdf") {
      systemType = "pdf";
    } else if (["docx", "doc"].includes(fileType)) {
      systemType = "docx";
    } else if (["ppt", "pptx"].includes(fileType)) {
      systemType = "ppt";
    } else if (!textExtensions.has(fileType) && file.type && !file.type.startsWith("text/")) {
      systemType = fileType || "file";
    }

    const formatBytes = (bytes: number): string => {
      if (bytes === 0) return "0 Bytes";
      const k = 1024;
      const sizes = ["Bytes", "KB", "MB"];
      const i = Math.floor(Math.log(bytes) / Math.log(k));
      return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
    };

    if (systemType === "video") {
      if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
        setAttachment({
          name: file.name,
          type: "video",
          size: formatBytes(file.size),
          mimeType: file.type || "video/mp4",
          unreadableReason: `${file.name} (${formatBytes(file.size)}) exceeds the 50 MB video upload limit.`,
        });
        playUiSound("file_uploaded");
        return;
      }

      const previewUrl = URL.createObjectURL(file);
      const nextAttachment: DocumentAttachment = {
        name: file.name,
        type: "video",
        size: formatBytes(file.size),
        mimeType: file.type || `video/${fileType === "mov" ? "quicktime" : fileType || "mp4"}`,
        previewUrl,
      };
      setAttachment(nextAttachment);
      playUiSound("file_uploaded");
      void uploadFileToSupabaseInBackground(file, nextAttachment);
      return;
    }

    const maxInlineBytes = 10 * 1024 * 1024;
    if ((systemType === "image" || systemType === "pdf") && file.size > maxInlineBytes) {
      setAttachment({
        name: file.name,
        type: systemType,
        size: formatBytes(file.size),
        unreadableReason: `${file.name} (${formatBytes(file.size)}) exceeds the 10 MB inline processing limit.`,
      });
      playUiSound("file_uploaded");
      return;
    }

    const reader = new FileReader();

    if (systemType === "image" || systemType === "pdf") {
      reader.onload = (re) => {
        const nextAttachment: DocumentAttachment = {
          name: file.name,
          type: systemType,
          size: formatBytes(file.size),
          dataUrl: re.target?.result as string,
          mimeType: file.type || undefined,
        };
        setAttachment(nextAttachment);
        playUiSound(systemType === "image" ? "image_uploaded" : "file_uploaded");
        void uploadFileToSupabaseInBackground(file, nextAttachment);
      };
      reader.onerror = () => {
        setAttachment({
          name: file.name,
          type: systemType,
          size: formatBytes(file.size),
          unreadableReason: `Failed to read ${file.name} in browser.`,
        });
      };
      reader.readAsDataURL(file);
    } else if (textExtensions.has(fileType) || !fileType || file.type?.startsWith("text/")) {
      reader.onload = (re) => {
        const textStr = (re.target?.result as string) || "";
        const nextAttachment: DocumentAttachment = {
          name: file.name,
          type: systemType,
          size: formatBytes(file.size),
          textPreview: textStr.substring(0, 15000),
          mimeType: file.type || "text/plain",
        };
        setAttachment(nextAttachment);
        playUiSound("file_uploaded");
        void uploadFileToSupabaseInBackground(file, nextAttachment);
      };
      reader.onerror = () => {
        setAttachment({
          name: file.name,
          type: systemType,
          size: formatBytes(file.size),
          unreadableReason: `Failed to read ${file.name} as text.`,
        });
      };
      reader.readAsText(file);
    } else {
      setAttachment({
        name: file.name,
        type: systemType,
        size: formatBytes(file.size),
        unreadableReason: `Binary document format (.${fileType}) cannot be parsed directly in the browser without text extraction. Export to PDF or TXT, or paste the relevant text.`,
      });
      playUiSound("file_uploaded");
    }
  };

  const handleGrantComplete = (grantedStates: typeof permissions) => {
    setPermissions(grantedStates);
    safeStorage.setItem("nexa-device-permissions", JSON.stringify(grantedStates));
    setShowPermissionsModal(false);

    // Dynamic resolution metrics
    if (pendingUploadFile) {
      const fileType = pendingUploadFile.name.split(".").pop()?.toLowerCase() || "";
      const isMedia =
        ["jpg", "jpeg", "png", "webp", "gif"].includes(fileType) ||
        ALLOWED_VIDEO_EXTENSIONS.includes(fileType);

      const allowed = isMedia ? grantedStates.photos : grantedStates.document;
      if (allowed) {
        const fileToUpload = pendingUploadFile;
        setPendingUploadFile(null);
        setTimeout(() => {
          processUploadedFile(fileToUpload);
        }, 100);
      } else {
        setPendingUploadFile(null);
      }
    }

    if (pendingCameraTrigger) {
      setPendingCameraTrigger(false);
      if (grantedStates.camera) {
        setTimeout(() => {
          setShowCamera(true);
        }, 100);
      }
    }

    if (pendingMicrophoneTrigger) {
      setPendingMicrophoneTrigger(false);
      if (grantedStates.microphone) {
        setTimeout(() => {
          // Re-trigger toggle listening now that permissions are enabled
          toggleListening();
        }, 100);
      }
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    e.preventDefault();
    if (e.target.files && e.target.files[0]) {
      processUploadedFile(e.target.files[0]);
    }
  };

  const updateMessageContent = (targetChatIdOrMsgId: string, msgIdOrContent: string, contentOptional?: string) => {
    const targetChatId = contentOptional !== undefined ? targetChatIdOrMsgId : (activeSessionIdRef.current || activeSessionId);
    const msgId = contentOptional !== undefined ? msgIdOrContent : targetChatIdOrMsgId;
    const content = contentOptional !== undefined ? contentOptional : msgIdOrContent;

    setSessions((prev) =>
      prev.map((s) => {
        if (s.id === targetChatId) {
          return {
            ...s,
            messages: s.messages.map((m) => (m.id === msgId ? { ...m, content } : m)),
          };
        }
        return s;
      })
    );
  };

  const triggerVoiceIfNeeded = (msg: Message) => {
    if (voiceModeActiveRef.current) {
      setVoiceState("speaking");
      speakUtterance(msg.content, () => {
        if (voiceModeActiveRef.current) {
          setVoiceState("listening");
          startListeningSession();
        } else {
          setVoiceState("idle");
        }
      });
    } else if (settingsRef.current.voiceAutoPlay !== false) {
      speakUtterance(msg.content);
    }
  };

  const triggerBackgroundCompletionAlert = (
    targetChatId: string,
    mode: string,
    msg: Message
  ) => {
    if (settingsRef.current.backgroundAlerts === false) return;
    if (msg.agentRun?.status === "stopped") return;

    const isTabHidden = typeof document !== "undefined" && document.hidden;
    const isDifferentChat = activeSessionIdRef.current !== targetChatId;
    if (!isTabHidden && !isDifferentChat) return;

    const alertTitle = getModeAlertTitle(mode);
    const sessionTitle =
      sessionsRef.current.find((s) => s.id === targetChatId)?.title || "Conversation";
    const preview = makeAlertPreviewText(msg.content || "");

    try {
      playUiSound("success");
    } catch {
      // ignore audio error
    }

    const openTargetChat = () => {
      activeSessionIdRef.current = targetChatId;
      setActiveSessionId(targetChatId);
      setCurrentView("chat");
      setBackgroundAlertToast(null);
      unreadTabAlertsRef.current = 0;
      clearUnreadTabAlertTitle();
    };

    if (isTabHidden) {
      unreadTabAlertsRef.current += 1;
      setUnreadTabAlertTitle(unreadTabAlertsRef.current);
      showDesktopCompletionNotification({
        title: `Imbris · ${alertTitle}`,
        body: `${sessionTitle}: ${preview}`,
        tag: `imbris-done-${targetChatId}`,
        onClick: openTargetChat,
      });
    }

    if (isDifferentChat) {
      setBackgroundAlertToast({
        id: msg.id,
        sessionId: targetChatId,
        title: `${alertTitle} · ${sessionTitle}`,
        preview,
      });
    }
  };

  const handleStopGenerating = () => {
    chatSyncEpochRef.current += 1;

    // 1. Abort fetch request
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    // 2. Clear streaming interval
    if (streamIntervalRef.current) {
      clearInterval(streamIntervalRef.current);
      streamIntervalRef.current = null;
    }

    // 3. Stop speech/voice playback if active
    if (voiceModeActiveRef.current || voiceStateRef.current !== "idle") {
      setVoiceModeActive(false);
      setVoiceState("idle");
      setIsListening(false);
      accumulatedTranscriptRef.current = "";
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch (e) {}
      }
      stopNeuralVoice();
    }

    // 4. Set states to idle
    setIsLoading(false);
    setIsGenerating(false);

    // 5. Clean up blinking cursor and save partial state to Supabase
    setSessions((prev) => {
      const currentSess = prev.find((s) => s.id === activeSessionId);
      if (currentSess && currentSess.messages && currentSess.messages.length > 0) {
        const lastMsg = currentSess.messages[currentSess.messages.length - 1];
        if (lastMsg && lastMsg.role === "assistant") {
          syncMessageSummaryToSupabase(activeSessionId, lastMsg);
          syncChatSummaryToSupabase({
            ...currentSess,
            updatedAt: new Date().toISOString()
          });
        }
      }
      return prev;
    });
  };

  // Submit Main Chat Trigger
  const handleChatSubmit = async (
    customPrompt?: string,
    customAttachment?: any,
    modeOverride?: ChatSession["mode"],
    imageHintOverride?: ImageFormatHint
  ) => {
    if (isLoadingRef.current || isGeneratingRef.current) return;
    const tClick = performance.now(); // 1. CLICK

    const effectiveMode = normalizeChatMode(modeOverride || activeMode);
    const effectiveImageHint = imageHintOverride || imageFormatHint;
    const rawPromptInput = customPrompt ?? inputPrompt;
    const activeQuote = customPrompt === undefined ? selectionQuote : null;
    const promptToSend = activeQuote
      ? `Regarding this excerpt:\n> ${activeQuote.text.replace(/\n/g, "\n> ")}\n\n${rawPromptInput.trim() || "Please explain this in more detail."}`
      : rawPromptInput;
    const currentPastedSnippets =
      customPrompt === undefined && pastedDrafts.length > 0
        ? [...pastedDrafts]
        : undefined;
    if (!promptToSend.trim() && !customAttachment && !currentPastedSnippets) return;
    if (activeQuote) {
      setSelectionQuote(null);
    }

    chatSyncEpochRef.current += 1;

    // Determine target session ID safely
    let targetChatId = activeSessionId;
    let currentSession = sessions.find((s) => s.id === targetChatId);

    if (!currentSession && sessions.length > 0) {
      currentSession = sessions[0];
      targetChatId = currentSession.id;
    }

    const currentAttachment = customAttachment || attachment;
    const userNowMs = Date.now();
    const timestamp = new Date(userNowMs).toISOString();

    // Build the user message
    const newUserMsg: Message = {
      id: `usr-${userNowMs}`,
      role: "user",
      content:
        promptToSend.trim() ||
        (currentPastedSnippets ? "Please review the pasted content." : ""),
      timestamp,
      attachment: currentAttachment ? { ...currentAttachment } : undefined,
      pastedSnippets: currentPastedSnippets,
    };

    if (currentPastedSnippets) {
      setPastedDrafts([]);
    }

    let updatedParentChat: ChatSession;

    // 1 & 2. Create message & IMMEDIATELY update active conversation in React state
    if (!currentSession) {
      const newId = `session-${userNowMs}`;
      const fallbackSpaceId = activeSpaceFilterId || undefined;
      currentSession = {
        id: newId,
        title: "New Chat",
        createdAt: timestamp,
        updatedAt: timestamp,
        messages: [newUserMsg],
        isPinned: false,
        mode: effectiveMode || "general",
        spaceId: fallbackSpaceId,
        userEmail: user && !user.isGuest ? user.email || "" : undefined,
      };
      if (fallbackSpaceId) {
        const nextBindings = { ...spaceBindingsRef.current, [newId]: fallbackSpaceId };
        spaceBindingsRef.current = nextBindings;
        saveChatSpaceBindings(getSpaceStorageUid(), nextBindings);
      }
      targetChatId = newId;
      updatedParentChat = currentSession;
      setSessions([currentSession]);
      setActiveSessionId(newId);
    } else {
      const isFirstAssistantResponse = currentSession.messages.length === 0;
      const titleRename = isFirstAssistantResponse ? "New Chat" : currentSession.title;
      
      updatedParentChat = {
        ...currentSession,
        title: titleRename,
        updatedAt: timestamp,
        messages: [...currentSession.messages, newUserMsg]
      };

      setSessions((prev) =>
        prev.map((s) => {
          if (s.id === targetChatId) {
            return {
              ...updatedParentChat,
              messages: dedupeById([...s.messages, newUserMsg]),
            };
          }
          return s;
        })
      );
      if (activeSessionId !== targetChatId) {
        setActiveSessionId(targetChatId);
      }
    }

    // Save uploaded/captured image attachment to user's Library
    if (newUserMsg.attachment?.type === "image") {
      const imgUrl = newUserMsg.attachment.dataUrl || newUserMsg.attachment.signedUrl;
      if (imgUrl) {
        const uidKey = getSpaceStorageUid();
        setLibraryState((prev) =>
          saveLibraryForUser(
            uidKey,
            addLibraryImageToState(prev, {
              id: `img-${newUserMsg.id}`,
              name: newUserMsg.attachment?.name || "Uploaded image",
              size: newUserMsg.attachment?.size || "",
              url: imgUrl,
              createdAt: timestamp,
              sessionId: targetChatId,
            })
          )
        );
      }
    }

    // Immediately update UI inputs and loading indicator
    setInputPrompt("");
    setIsComposerExpanded(false);
    setIsComposerMultiLine(false);
    setShowComposerExpandBtn(false);
    wrapLockLenRef.current = null;
    setAttachment(null);
    setIsLoading(true);

    const tUserMsgRendered = performance.now(); // 2. USER MESSAGE RENDERED

    // 5. Fire-and-forget Supabase synchronization in background (without awaiting)
    const tBackgroundCloudSyncStarted = performance.now(); // 5. BACKGROUND CLOUD SYNC STARTED
    setTimeout(() => {
      syncChatSummaryToSupabase(updatedParentChat);
      syncMessageSummaryToSupabase(targetChatId, newUserMsg);

      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({
          type: "message-sync",
          chatId: targetChatId,
          message: newUserMsg
        }));
      }
    }, 0);

    // Audio & voice status non-blocking
    try { playUiSound("message_sent"); } catch (_) {}
    if (voiceModeActiveRef.current) {
      setVoiceState("processing");
    }

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const assistantStartMs = Math.max(Date.now(), userNowMs + 1);
    const assistantMsgId = `ast-${assistantStartMs}`;
    const assistantTimestamp = new Date(assistantStartMs).toISOString();
    let assistantPlaceholderAdded = false;

    try {
      // Build stream payload context
      const feedMessages = buildFeedMessages(updatedParentChat.messages);

      const otherSessionsPayload = buildOtherSessionsContext(sessions, targetChatId, user);

      const wantsStream =
        effectiveMode !== "research" &&
        effectiveMode !== "quiz" &&
        effectiveMode !== "factcheck" &&
        effectiveMode !== "video" &&
        effectiveMode !== "image" &&
        effectiveMode !== "pdf";

      const chatSpaceObj = updatedParentChat.spaceId
        ? spacesRef.current.find((sp) => sp.id === updatedParentChat.spaceId)
        : undefined;
      const spaceContextPayload = buildSpaceContextPayload(chatSpaceObj);

      // Side-by-Side Compare Mode: fire Fast & Concise + Deep Reasoning in parallel
      if (compareMode && !customAttachment && effectiveMode === "general") {
        const stylePayload = buildWritingStylePayload();
        const baseComparePayload = {
          messages: feedMessages,
          mode: effectiveMode,
          selectedEngineId: currentSession?.selectedEngineId || undefined,
          requestedProvider: "auto",
          stream: false,
          explainLikeIm10,
          writingStyle,
          personalizationContext: settings.personalizationNotes,
          turboMode: settings.turboMode !== false,
          otherSessions: otherSessionsPayload,
          spaceContext: spaceContextPayload,
          memoryItems: buildMemoryPayloadItems(memoriesRef.current),
          smartModes: smartToolbarPrefsRef.current,
          ...stylePayload,
        };

        const initialOptions: CompareOption[] = [
          {
            id: `${assistantMsgId}-fast`,
            label: "Fast & Concise",
            routingTier: "fast",
            content: "",
            isLoading: true,
          },
          {
            id: `${assistantMsgId}-deep`,
            label: "Deep Reasoning",
            routingTier: "deep",
            content: "",
            isLoading: true,
          },
        ];

        const comparePlaceholder: Message = {
          id: assistantMsgId,
          role: "assistant",
          content: "",
          timestamp: assistantTimestamp,
          engineId: currentSession?.selectedEngineId || "core",
          compareOptions: initialOptions,
          writingStyleUsed: activeStyleLabel !== "Normal" ? activeStyleLabel : undefined,
        };

        assistantPlaceholderAdded = true;
        setIsLoading(false);
        setIsGenerating(true);
        setSessions((prev) =>
          prev.map((s) =>
            s.id === targetChatId
              ? {
                  ...s,
                  messages: s.messages.some((m) => m.id === assistantMsgId)
                    ? s.messages.map((m) => (m.id === assistantMsgId ? comparePlaceholder : m))
                    : [...s.messages, comparePlaceholder],
                  updatedAt: new Date().toISOString(),
                }
              : s
          )
        );

        const chatHeadersCmp = await getAuthHeaders({ "Content-Type": "application/json" });
        const runCompareSlot = async (
          slotIndex: number,
          tier: "fast" | "deep",
          enableThink: boolean
        ) => {
          const startedAt = Date.now();
          try {
            const resp = await fetchWithTransientRetry("/api/chat", {
              method: "POST",
              headers: chatHeadersCmp,
              body: JSON.stringify({
                ...baseComparePayload,
                routingProfile: tier,
                enableThinking: enableThink,
              }),
              signal: controller.signal,
            });
            const parsed = await safeParseJsonResponse(resp);
            const rawText = String(parsed?.content || "").trim();
            const cleanedText = parseThinkingContent(rawText).body || rawText;
            const slotPatch: Partial<CompareOption> = {
              content: cleanedText || "No response received.",
              durationMs: typeof parsed?.durationMs === "number" ? parsed.durationMs : Date.now() - startedAt,
              sources: Array.isArray(parsed?.sources) && parsed.sources.length > 0 ? parsed.sources : undefined,
              isLoading: false,
            };
            setSessions((prev) =>
              prev.map((s) => {
                if (s.id !== targetChatId) return s;
                return {
                  ...s,
                  messages: s.messages.map((m) => {
                    if (m.id !== assistantMsgId || !m.compareOptions) return m;
                    const nextOpts = m.compareOptions.map((opt, idx) =>
                      idx === slotIndex ? { ...opt, ...slotPatch } : opt
                    );
                    return { ...m, compareOptions: nextOpts };
                  }),
                };
              })
            );
          } catch (slotErr: any) {
            setSessions((prev) =>
              prev.map((s) => {
                if (s.id !== targetChatId) return s;
                return {
                  ...s,
                  messages: s.messages.map((m) => {
                    if (m.id !== assistantMsgId || !m.compareOptions) return m;
                    const nextOpts = m.compareOptions.map((opt, idx) =>
                      idx === slotIndex
                        ? {
                            ...opt,
                            content: slotErr?.message || "Failed to generate this option.",
                            durationMs: Date.now() - startedAt,
                            isLoading: false,
                            isError: true,
                          }
                        : opt
                    );
                    return { ...m, compareOptions: nextOpts };
                  }),
                };
              })
            );
          }
        };

        await Promise.allSettled([
          runCompareSlot(0, "fast", false),
          runCompareSlot(1, "deep", true),
        ]);

        setIsGenerating(false);
        setIsLoading(false);
        return;
      }

      const payload = {
        messages: feedMessages,
        mode: effectiveMode,
        selectedEngineId: currentSession?.selectedEngineId || undefined,
        requestedProvider: "auto",
        stream: wantsStream,
        explainLikeIm10: explainLikeIm10,
        writingStyle: writingStyle,
        quizTopic: effectiveMode === "quiz" ? quizTopic : "",
        quizDifficulty: quizDifficulty,
        personalizationContext: settings.personalizationNotes,
        turboMode: settings.turboMode !== false,
        otherSessions: otherSessionsPayload,
        spaceContext: spaceContextPayload,
        imageFormatHint: effectiveMode === "image" ? effectiveImageHint : undefined,
        imageOptions: imageOptions,
        videoFormatHint: effectiveMode === "video" ? videoFormatHint : undefined,
        videoOptions: effectiveMode === "video" ? videoOptions : undefined,
        studyCoachOptions: effectiveMode === "coach" ? studyCoachOptions : undefined,
        reelOptions: effectiveMode === "reels" ? reelOptions : undefined,
        pdfOptions: effectiveMode === "pdf" ? pdfOptions : undefined,
        memoryItems: buildMemoryPayloadItems(memoriesRef.current),
        smartModes: smartToolbarPrefsRef.current,
        enableThinking:
          routingProfile === "fast"
            ? false
            : routingProfile === "deep"
            ? true
            : resolveEnableThinking(
                thinkingPreference,
                newUserMsg.content,
                effectiveMode
              ),
        routingProfile,
        personaId: activePersonaId || undefined,
        ...buildWritingStylePayload(),
        planMode,
      };
      const chatThinkStartMs = Date.now();

      // 3. IMMEDIATELY start AI API request without waiting for database operations
      const tGeminiRequestStarted = performance.now(); // 3. AI REQUEST STARTED
      const chatHeaders3 = await getAuthHeaders({ "Content-Type": "application/json" });
      const response = await fetchWithTransientRetry("/api/chat", {
        method: "POST",
        headers: chatHeaders3,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      let firstTokenRecorded = false;
      let tFirstTokenReceived = 0;
      let latestStreamMeta: Partial<ChatResponsePayload> = {};

      const ensureAssistantMessagePlaceholder = (
        meta: Partial<ChatResponsePayload>,
        initialContent: string
      ) => {
        if (assistantPlaceholderAdded) return;
        assistantPlaceholderAdded = true;
        setIsLoading(false);
        setIsGenerating(true);

        const placeholder: Message = {
          id: assistantMsgId,
          role: "assistant",
          content: initialContent,
          timestamp: assistantTimestamp,
          engineId: (meta.engineId as NexaEngineId) || currentSession?.selectedEngineId || "core",
          providerUsed: meta.providerUsed,
          modelUsed: meta.modelUsed,
          fallbackUsed: meta.fallbackUsed,
          routingTierUsed: meta.routingTierUsed,
        };

        setSessions((prev) =>
          prev.map((s) =>
            s.id === targetChatId
              ? {
                  ...s,
                  messages: s.messages.some((m) => m.id === assistantMsgId)
                    ? s.messages.map((m) => (m.id === assistantMsgId ? placeholder : m))
                    : [...s.messages, placeholder],
                  updatedAt: new Date().toISOString(),
                }
              : s
          )
        );
      };

      const { streamed, data } = await consumeChatResponse(response, {
        onMeta: (meta) => {
          latestStreamMeta = meta;
        },
        onProgress: (prog) => {
          if (prog?.agentRun) {
            const liveRun = prog.agentRun;
            if (!assistantPlaceholderAdded) {
              ensureAssistantMessagePlaceholder(latestStreamMeta, "");
            }
            setSessions((prev) =>
              prev.map((s) =>
                s.id === targetChatId
                  ? {
                      ...s,
                      messages: s.messages.map((m) =>
                        m.id === assistantMsgId ? { ...m, agentRun: liveRun } : m
                      ),
                    }
                  : s
              )
            );
            return;
          }
          if (prog?.message) {
            setImageGenProgress({ stage: prog.stage, message: prog.message });
          }
        },
        onDelta: (_delta, accumulated) => {
          if (!accumulated || accumulated.length === 0) return;
          if (!firstTokenRecorded) {
            firstTokenRecorded = true;
            tFirstTokenReceived = performance.now();
            try {
              playUiSound("ai_response_start");
            } catch (_) {}
          }
          if (!assistantPlaceholderAdded) {
            ensureAssistantMessagePlaceholder(latestStreamMeta, accumulated);
          } else {
            updateMessageContent(targetChatId, assistantMsgId, accumulated);
          }
        },
      });
      setImageGenProgress(null);

      chatSyncEpochRef.current += 1;

      if (!tFirstTokenReceived) {
        tFirstTokenReceived = performance.now(); // 4. FIRST TOKEN / RESPONSE RECEIVED
      }

      // Print comprehensive pipeline timing report
      console.log(
        `%c📊 [Nexa Message Pipeline Timing Report]\n` +
        `CLICK: 0.00 ms\n` +
        `↓\n` +
        `USER MESSAGE RENDERED: +${(tUserMsgRendered - tClick).toFixed(2)} ms\n` +
        `↓\n` +
        `AI REQUEST STARTED: +${(tGeminiRequestStarted - tClick).toFixed(2)} ms (Delta from render: ${(tGeminiRequestStarted - tUserMsgRendered).toFixed(2)} ms)\n` +
        `↓\n` +
        `FIRST TOKEN RECEIVED: +${(tFirstTokenReceived - tClick).toFixed(2)} ms (API latency: ${(tFirstTokenReceived - tGeminiRequestStarted).toFixed(2)} ms)\n` +
        `↓\n` +
        `BACKGROUND CLOUD SYNC STARTED: +${(tBackgroundCloudSyncStarted - tClick).toFixed(2)} ms`,
        "color: #06b6d4; font-weight: bold; font-size: 13px;"
      );

      if (!firstTokenRecorded) {
        if (data.content?.includes("![") || data.engineId === "vision" || data.imageGeneration) {
          try { playUiSound("image_generated"); } catch (_) {}
        } else {
          try { playUiSound("ai_response_start"); } catch (_) {}
        }
      }

      const resolvedSubmitContent = (data?.content || "").trim();
      if (
        !resolvedSubmitContent &&
        !data?.quiz &&
        !data?.factCheck &&
        !data?.researchReport &&
        !data?.videoGeneration &&
        !data?.imageGeneration &&
        !data?.studyPack &&
        !data?.reelProject &&
        !data?.agentRun &&
        !data?.pdfDocument
      ) {
        throw new Error(data?.error || "Empty response received from Imbris core.");
      }

      const fullContent = data.content || "";
      const speedSetting = settingsRef.current.renderingSpeed || "turbo";
      const tokens = !streamed && fullContent ? fullContent.split(/(\s+)/) : [];
      let initialSubmitContent = fullContent;
      let currentTokenIdx = 0;

      let intervalMs = 20;
      let divisor = 80;
      let minTokens = 1;

      if (speedSetting === "slow") {
        intervalMs = 30;
        divisor = 100;
        minTokens = 1;
      } else if (speedSetting === "normal") {
        intervalMs = 20;
        divisor = 60;
        minTokens = 1;
      } else if (speedSetting === "fast") {
        intervalMs = 12;
        divisor = 30;
        minTokens = 2;
      } else if (speedSetting === "turbo") {
        intervalMs = 8;
        divisor = 12;
        minTokens = 4;
      }

      const useTokenizedAnimation = !streamed && speedSetting !== "instant" && tokens.length > 0;
      if (useTokenizedAnimation) {
        let seedText = "";
        const initialCount = Math.max(minTokens, Math.ceil(tokens.length / divisor));
        while (currentTokenIdx < tokens.length && currentTokenIdx < initialCount) {
          seedText += tokens[currentTokenIdx];
          currentTokenIdx++;
        }
        initialSubmitContent = seedText;
      }

      const parsedSubmitThink = parseThinkingContent(fullContent);
      const parsedSubmitPlan = parsePlanContent(parsedSubmitThink.body);
      const submitThinkingDurationMs = parsedSubmitThink.thinking
        ? Math.max(1000, Date.now() - chatThinkStartMs)
        : undefined;

      const newAssistantMsg: Message = {
        id: assistantMsgId,
        role: "assistant",
        content:
          parsedSubmitPlan.steps.length > 0 || parsedSubmitThink.thinking
            ? parsedSubmitPlan.body
            : initialSubmitContent,
        thinking: parsedSubmitThink.thinking || undefined,
        thinkingDurationMs: submitThinkingDurationMs,
        planSteps: parsedSubmitPlan.steps.length > 0 ? parsedSubmitPlan.steps : undefined,
        routingTierUsed: data.routingTierUsed || latestStreamMeta.routingTierUsed,
        writingStyleUsed: activeStyleLabel !== "Normal" ? activeStyleLabel : undefined,
        timestamp: assistantTimestamp,
        engineId: (data.engineId as NexaEngineId) || "core",
        providerUsed: data.providerUsed,
        modelUsed: data.modelUsed,
        fallbackUsed: data.fallbackUsed,
        fallbackFrom: data.fallbackFrom,
        durationMs: data.durationMs,
        grounded: data.grounded,
        groundingUnavailableReason: data.groundingUnavailableReason,
        usage: data.usage,
        sources: data.sources || undefined,
        followUpQuestions:
          Array.isArray(data.followUpQuestions) && data.followUpQuestions.length > 0
            ? data.followUpQuestions
            : undefined,
        factCheck: data.factCheck || undefined,
        researchReport: data.researchReport || undefined,
        quiz: data.quiz || undefined,
        videoGeneration: data.videoGeneration || undefined,
        imageGeneration: data.imageGeneration || undefined,
        studyPack: data.studyPack || undefined,
        reelProject: data.reelProject || undefined,
        agentRun: data.agentRun || undefined,
        pdfDocument: data.pdfDocument || undefined,
      };

      setIsLoading(false);
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id === targetChatId) {
            const exists = s.messages.some((m) => m.id === assistantMsgId);
            const nextMsgs = exists
              ? s.messages.map((m) => (m.id === assistantMsgId ? newAssistantMsg : m))
              : [...s.messages, newAssistantMsg];
            return {
              ...s,
              messages: nextMsgs,
              updatedAt: new Date().toISOString(),
            };
          }
          return s;
        })
      );

      if (data.videoGeneration) {
        const vg = data.videoGeneration;
        const fallbackImgId =
          newUserMsg.attachment?.type === "image" ? `img-${newUserMsg.id}` : undefined;
        const normalizedMotionSpec = vg.imageMotionSpec
          ? {
              ...vg.imageMotionSpec,
              sourceImageId: vg.imageMotionSpec.sourceImageId || fallbackImgId,
            }
          : undefined;
        const uidKey = getSpaceStorageUid();
        setLibraryState((prev) =>
          saveLibraryForUser(
            uidKey,
            addLibraryVideoToState(prev, {
              id: vg.id,
              title: vg.title || "AI Animated Video",
              prompt: vg.prompt || promptToSend,
              durationSec: vg.durationSec || 8,
              engineMode: vg.engineMode,
              storyboardSpec: vg.storyboardSpec,
              imageMotionSpec: normalizedMotionSpec,
              sceneSpec: vg.sceneSpec,
              blenderScript: vg.blenderScript || "",
              mimeType: vg.mimeType || "video/mp4",
              createdAt: assistantTimestamp,
              sessionId: targetChatId,
            })
          )
        );
      }

      const isFirstAssistantResponse = currentSession ? currentSession.messages.length === 0 : true;
      const expectedInitialTitle = "New Chat";

      if (streamed || !useTokenizedAnimation) {
        setIsGenerating(false);
        const finalSubmitContent =
          parsedSubmitPlan.steps.length > 0 || parsedSubmitThink.thinking
            ? parsedSubmitPlan.body
            : fullContent;
        const finalMsg = { ...newAssistantMsg, content: finalSubmitContent };
        triggerVoiceIfNeeded(finalMsg);
        triggerBackgroundCompletionAlert(targetChatId, effectiveMode, finalMsg);

        syncMessageSummaryToSupabase(targetChatId, finalMsg);
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: "message-sync",
              chatId: targetChatId,
              message: finalMsg,
            })
          );
        }
        const finalParentChat: ChatSession = {
          ...updatedParentChat,
          messages: [...updatedParentChat.messages, finalMsg],
          updatedAt: new Date().toISOString(),
        };
        syncChatSummaryToSupabase(finalParentChat);

        if (isFirstAssistantResponse && !data.isError && !finalSubmitContent.startsWith("### 🔴 System Alert")) {
          generateAndSetAutomatedTitle(targetChatId, promptToSend, finalSubmitContent, expectedInitialTitle);
        }
      } else {
        setIsGenerating(true);

        if (streamIntervalRef.current) {
          clearInterval(streamIntervalRef.current);
        }

        let currentText = initialSubmitContent;
        streamIntervalRef.current = setInterval(() => {
          if (currentTokenIdx >= tokens.length) {
            clearInterval(streamIntervalRef.current);
            streamIntervalRef.current = null;
            setIsGenerating(false);

            const finalSubmitContent = parsedSubmitThink.thinking ? parsedSubmitThink.body : fullContent;
            const finalMsg = { ...newAssistantMsg, content: finalSubmitContent };
            setSessions((prev) =>
              prev.map((s) =>
                s.id === targetChatId
                  ? {
                      ...s,
                      messages: s.messages.map((m) => (m.id === assistantMsgId ? finalMsg : m)),
                      updatedAt: new Date().toISOString(),
                    }
                  : s
              )
            );
            triggerVoiceIfNeeded(finalMsg);
            triggerBackgroundCompletionAlert(targetChatId, effectiveMode, finalMsg);

            // Sync complete message to Supabase in background (fire-and-forget)
            syncMessageSummaryToSupabase(targetChatId, finalMsg);
            if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
              wsRef.current.send(JSON.stringify({
                type: "message-sync",
                chatId: targetChatId,
                message: finalMsg
              }));
            }
            const finalParentChat: ChatSession = {
              ...updatedParentChat,
              messages: [...updatedParentChat.messages, finalMsg],
              updatedAt: new Date().toISOString()
            };
            syncChatSummaryToSupabase(finalParentChat);

            if (isFirstAssistantResponse && !data.isError && !finalSubmitContent.startsWith("### 🔴 System Alert")) {
              generateAndSetAutomatedTitle(targetChatId, promptToSend, finalSubmitContent, expectedInitialTitle);
            }
          } else {
            const tokensToAppend = Math.max(
              minTokens,
              Math.ceil((tokens.length - currentTokenIdx) / divisor)
            );
            for (let i = 0; i < tokensToAppend && currentTokenIdx < tokens.length; i++) {
              currentText += tokens[currentTokenIdx];
              currentTokenIdx++;
            }
            updateMessageContent(targetChatId, assistantMsgId, currentText);
          }
        }, intervalMs);
      }

      // Track routing updates asynchronously
      setTimeout(() => {
        const routeId = data.engineId || "core";
        setAdminMetrics((prev) => ({
          ...prev,
          totalQueriesToday: prev.totalQueriesToday + 1,
          engineRoutingStats: {
            ...prev.engineRoutingStats,
            [routeId]: (prev.engineRoutingStats[routeId as NexaEngineId] || 0) + 1,
          },
        }));
        triggerActionTracking("send_message", { engineId: routeId });

        if (activeMode === "research" || data.researchReport) {
          triggerActionTracking("complete_research");
        } else if (activeMode === "study" || routeId === "learning") {
          triggerActionTracking("complete_study");
        } else if (activeMode === "factcheck" || data.factCheck) {
          triggerActionTracking("complete_fact_check");
        }
      }, 0);

    } catch (err: any) {
      if (err.name === "AbortError" || err.message?.includes("aborted")) {
        setIsGenerating(false);
        setIsLoading(false);
        setSessions((prev) =>
          prev.map((s) =>
            s.id === targetChatId
              ? {
                  ...s,
                  messages: s.messages.map((m) => {
                    if (m.id !== assistantMsgId || !m.agentRun) return m;
                    const stoppedSteps = m.agentRun.steps.map((st) =>
                      st.status === "running" || st.status === "pending"
                        ? { ...st, status: "skipped" as const }
                        : st
                    );
                    return {
                      ...m,
                      content:
                        m.content ||
                        "Agent run stopped before completion. You can send a follow-up or re-run the mission anytime.",
                      agentRun: {
                        ...m.agentRun,
                        status: "stopped" as const,
                        steps: stoppedSteps,
                      },
                    };
                  }),
                }
              : s
          )
        );
        console.log("Fetch aborted cleanly");
        return;
      }
      setIsGenerating(false);
      if (isTransientFetchNetworkError(err)) {
        console.warn("[Imbris Chat] Transient network error during chat submit:", err);
      } else {
        console.error(err);
      }
      playUiSound("error");
      const errorMsg: Message = {
        id: assistantPlaceholderAdded ? assistantMsgId : `ast-${Math.max(Date.now(), userNowMs + 1)}`,
        role: "assistant",
        content: formatChatErrorMarkdown(err),
        timestamp: assistantTimestamp,
        engineId: "core",
      };

      // Sync error response to Supabase & update parent
      syncMessageSummaryToSupabase(targetChatId, errorMsg);
      const finalParentChatError: ChatSession = {
        ...updatedParentChat,
        messages: [...updatedParentChat.messages, errorMsg],
        updatedAt: new Date().toISOString()
      };
      syncChatSummaryToSupabase(finalParentChatError);

      setSessions((prev) =>
        prev.map((s) => {
          if (s.id === targetChatId) {
            const exists = assistantPlaceholderAdded && s.messages.some((m) => m.id === assistantMsgId);
            return {
              ...s,
              messages: exists
                ? s.messages.map((m) => (m.id === assistantMsgId ? errorMsg : m))
                : [...s.messages, errorMsg],
              updatedAt: new Date().toISOString(),
            };
          }
          return s;
        })
      );

      if (voiceModeActiveRef.current) {
        setVoiceState("speaking");
        speakUtterance("Sorry, I encountered a connection error. Please try speaking again.", () => {
          if (voiceModeActiveRef.current) {
            setVoiceState("listening");
            startListeningSession();
          } else {
            setVoiceState("idle");
          }
        });
      }
    } finally {
      setIsLoading(false);
      setImageGenProgress(null);
    }
  };

  const handleRequestCanvasAiEdit = (artifact: CanvasArtifact, instruction: string) => {
    const langTag = artifact.rawLanguage || artifact.language;
    const contextualPrompt = `Update the "${artifact.title}" (${langTag}) Canvas code below according to this request:\n${instruction}\n\nReturn the complete updated runnable code in a single \`\`\`${langTag} fenced code block.\n\n\`\`\`${langTag}\n${artifact.code}\n\`\`\``;
    handleChatSubmit(contextualPrompt);
  };

  const handleRequestCanvasAiFix = (artifact: CanvasArtifact, errorMessage: string) => {
    const langTag = artifact.rawLanguage || artifact.language;
    const fixPrompt = `Fix the runtime error in "${artifact.title}" (${langTag}):\nError: ${errorMessage}\n\nReturn the complete fixed runnable code in a single \`\`\`${langTag} fenced code block.\n\n\`\`\`${langTag}\n${artifact.code}\n\`\`\``;
    handleChatSubmit(fixPrompt);
  };

  // Render Splash Screen on Arrival
  if (showSplash) {
    return <SplashScreen onComplete={() => setSplashTimerDone(true)} />;
  }

  // Wait for initial session hydration before rendering workspace children (prevents null user dereference in native shells)
  if (!user) {
    return <div className="min-h-screen w-full bg-white dark:bg-[#1E1D1B]" />;
  }

  return (
    <div className="flex h-screen h-[100dvh] bg-[#FAF9F5] dark:bg-[#1A1918] transition-colors duration-300 overflow-hidden text-stone-800 dark:text-[#ECEAE4] relative">
      {/* 1. Side Panel Desktop (Full height, houses Imbris logo) */}
      <motion.div
        initial={false}
        animate={{ width: isSidebarCollapsed ? 64 : 320 }}
        transition={{ type: "spring", stiffness: 360, damping: 34, mass: 0.85 }}
        className={`hidden md:flex ${isSidebarCollapsed ? "bg-[#FAF9F5] dark:bg-[#1A1918]" : "border-r border-stone-200/80 dark:border-[#3A3835] bg-[#F2F0EA] dark:bg-[#21201E]"} h-full flex-col shrink-0 select-none overflow-hidden transition-colors duration-200 ${isFocusMode ? "md:!hidden" : ""}`}
      >
          <Sidebar
            sessions={sessions}
            activeSessionId={activeSessionId}
            activeMode={activeMode}
            user={user}
            isCollapsed={isSidebarCollapsed}
            onToggleCollapse={handleToggleSidebarCollapse}
            onSelectSession={(id) => {
              setActiveSessionId(id);
              setCurrentView("chat");
            }}
            onNewSession={handleNewSession}
            onDeleteSession={handleDeleteSession}
            onArchiveSession={handleToggleArchive}
            onRenameSession={handleRenameSession}
            onPinSession={handlePinSession}
            onReorderSessions={handleReorderSessions}
            onChangeMode={(mode) => {
              setActiveMode(mode);
              handleNewSession(mode);
            }}
            onOpenAuth={() => setShowAuth(true)}
            onOpenSettings={(section) => {
              setSettingsFocusSection(section || null);
              setShowSettings(true);
            }}
            onLogout={handleLogout}
            isMobileOpen={false}
            onOpenPremium={() => {
              setShowPremium(true);
              setPremiumSource("sidebar");
            }}
            onOpenFeedback={() => setIsFeedbackOpen(true)}
            onOpenAbout={() => setShowAboutModal(true)}
            onSelectRecentlyDeleted={() => {
              setCurrentView("recently_deleted");
              loadDeletedChats();
            }}
            isRecentlyDeletedActive={currentView === "recently_deleted"}
            onSelectArchive={() => setCurrentView("archive")}
            isArchiveActive={currentView === "archive"}
            onOpenShare={(id) => {
              if (!isPremiumUser(user)) {
                setPremiumSource("share");
                setPremiumFeatureContext("share");
                setShowPremium(true);
                return;
              }
              setActiveSessionId(id);
              setShowShareModal(true);
            }}
            onReRunQuery={(query) => {
              setCurrentView("chat");
              handleChatSubmit(query);
            }}
            onOpenSearchModal={() => setIsSearchModalOpen(true)}
            spaces={spaces}
            activeSpaceFilterId={activeSpaceFilterId}
            onSelectSpaceFilter={(spaceId) => setActiveSpaceFilterId(spaceId)}
            onCreateSpace={() => {
              setEditingSpace(null);
              setIsSpaceModalOpen(true);
            }}
            onEditSpace={(space) => {
              setEditingSpace(space);
              setIsSpaceModalOpen(true);
            }}
            onNewChatInSpace={(spaceId) => handleNewChatInSpace(spaceId)}
            onAssignSessionSpace={handleAssignSessionSpace}
            onSelectLibrary={() => setCurrentView("library")}
            isLibraryActive={currentView === "library"}
            libraryCount={libraryState.images.length + libraryState.videos.length}
            onOpenWorkspaces={(tab) => {
              setWorkspacesTab(tab || "canvases");
              setIsWorkspacesOpen(true);
            }}
            unreadAutomationCount={unreadAutomationCount}
          />
        </motion.div>

        {/* 2. Side Panel Mobile (Slide-in drawer with AnimatePresence support) */}
        <AnimatePresence>
          {isMobileSidebarOpen && (
            <>
              {/* Overlay background panel with backdrop opacity fades */}
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className="fixed inset-0 bg-slate-900/60 dark:bg-black/80 backdrop-blur-[3px] z-40 md:hidden"
                onClick={() => setIsMobileSidebarOpen(false)}
              />

              {/* Physical drawer sliding on X axis with crisp spring physics */}
              <motion.div
                initial={{ x: "-100%", opacity: 0.92 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: "-100%", opacity: 0.9 }}
                transition={{
                  x: { type: "spring", stiffness: 340, damping: 32, mass: 0.85 },
                  opacity: { duration: 0.18, ease: "easeOut" },
                }}
                className="fixed inset-y-0 left-0 z-50 w-72 h-full flex flex-col bg-slate-50 dark:bg-[#21201E] border-r border-slate-200/80 dark:border-[#3A3835]/90 shadow-2xl md:hidden will-change-transform"
              >
                <Sidebar
                  sessions={sessions}
                  activeSessionId={activeSessionId}
                  activeMode={activeMode}
                  user={user}
                  onSelectSession={(id) => {
                    setActiveSessionId(id);
                    setCurrentView("chat");
                    setIsMobileSidebarOpen(false);
                  }}
                  onNewSession={handleNewSession}
                  onDeleteSession={handleDeleteSession}
                  onArchiveSession={handleToggleArchive}
                  onRenameSession={handleRenameSession}
                  onPinSession={handlePinSession}
                  onReorderSessions={handleReorderSessions}
                  onChangeMode={(mode) => {
                    setActiveMode(mode);
                    handleNewSession(mode);
                  }}
                  onOpenAuth={() => setShowAuth(true)}
                  onOpenSettings={(section) => {
                    setSettingsFocusSection(section || null);
                    setShowSettings(true);
                  }}
                  onLogout={handleLogout}
                  isMobileOpen={true}
                  onCloseMobile={() => setIsMobileSidebarOpen(false)}
                  onOpenPremium={() => {
                    setShowPremium(true);
                    setPremiumSource("sidebar");
                  }}
                  onOpenFeedback={() => setIsFeedbackOpen(true)}
                  onOpenAbout={() => setShowAboutModal(true)}
                  onSelectRecentlyDeleted={() => {
                    setCurrentView("recently_deleted");
                    setIsMobileSidebarOpen(false);
                    loadDeletedChats();
                  }}
                  isRecentlyDeletedActive={currentView === "recently_deleted"}
                  onSelectArchive={() => {
                    setCurrentView("archive");
                    setIsMobileSidebarOpen(false);
                  }}
                  isArchiveActive={currentView === "archive"}
                  onOpenShare={(id) => {
                    if (!isPremiumUser(user)) {
                      setPremiumSource("share");
                      setPremiumFeatureContext("share");
                      setShowPremium(true);
                      setIsMobileSidebarOpen(false);
                      return;
                    }
                    setActiveSessionId(id);
                    setShowShareModal(true);
                  }}
                  onReRunQuery={(query) => {
                    setCurrentView("chat");
                    setIsMobileSidebarOpen(false);
                    handleChatSubmit(query);
                  }}
                  onOpenSearchModal={() => {
                    setIsMobileSidebarOpen(false);
                    setIsSearchModalOpen(true);
                  }}
                  spaces={spaces}
                  activeSpaceFilterId={activeSpaceFilterId}
                  onSelectSpaceFilter={(spaceId) => setActiveSpaceFilterId(spaceId)}
                  onCreateSpace={() => {
                    setIsMobileSidebarOpen(false);
                    setEditingSpace(null);
                    setIsSpaceModalOpen(true);
                  }}
                  onEditSpace={(space) => {
                    setIsMobileSidebarOpen(false);
                    setEditingSpace(space);
                    setIsSpaceModalOpen(true);
                  }}
                  onNewChatInSpace={(spaceId) => {
                    setIsMobileSidebarOpen(false);
                    handleNewChatInSpace(spaceId);
                  }}
                  onAssignSessionSpace={handleAssignSessionSpace}
                  onSelectLibrary={() => {
                    setCurrentView("library");
                    setIsMobileSidebarOpen(false);
                  }}
                  isLibraryActive={currentView === "library"}
                  libraryCount={libraryState.images.length + libraryState.videos.length}
                  onOpenWorkspaces={(tab) => {
                    setIsMobileSidebarOpen(false);
                    setWorkspacesTab(tab || "canvases");
                    setIsWorkspacesOpen(true);
                  }}
                  unreadAutomationCount={unreadAutomationCount}
                />
              </motion.div>
            </>
          )}
        </AnimatePresence>

        {/* 2. Right Workspace Column: Unified Top Bar + Stage Content */}
        <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden relative">
          <Navbar
            user={user}
            activeSession={activeSession}
            currentView={currentView}
            isSharedSession={isSharedSession}
            sharedRole={sharedRole}
            sharedParticipants={sharedParticipants}
            syncStatus={syncStatus}
            isCopiedAll={isCopiedAll}
            onCopyAll={handleCopyAll}
            onOpenPremium={() => {
              setShowPremium(true);
              setPremiumSource("header");
            }}
            onOpenShare={(id) => {
              if (!isPremiumUser(user)) {
                setPremiumSource("share");
                setPremiumFeatureContext("share");
                setShowPremium(true);
                return;
              }
              setActiveSessionId(id);
              setShowShareModal(true);
            }}
            onPinToggle={handlePinSession}
            onArchiveToggle={handleToggleArchive}
            onDeleteToggle={handleDeleteSession}
            onFavoriteToggle={handleToggleFavorite}
            onRenameSession={handleRenameSession}
            onDuplicateSession={handleDuplicateSession}
            onTitleDoubleClick={() => {
              if (settings.isAdminVerified && adminToken) {
                setShowAdmin(!showAdmin);
              } else {
                openAdminUnlockModal();
              }
            }}
            onToggleSidebar={() => setIsMobileSidebarOpen(!isMobileSidebarOpen)}
            canvasArtifactCount={canvasArtifacts.length}
            isCanvasOpen={isCanvasOpen}
            onToggleCanvas={handleToggleNavbarCanvas}
            contentItemCount={contentItemCount}
            isContentDrawerOpen={isContentDrawerOpen && currentView === "chat"}
            onToggleContentDrawer={handleToggleContentDrawer}
            onEnterIncognito={() => {
              setIsContentDrawerOpen(false);
              setIsCanvasOpen(false);
              setIsCanvasExpanded(false);
              setIsIncognitoOpen(true);
            }}
          />

          {/* 3. Main Stage Content */}
          <main className="flex-1 min-h-0 flex flex-col bg-[#FAF9F5] dark:bg-[#1A1918] overflow-hidden relative">
          <AndroidAppReturnBanner />
          <OfflineIndicator />
          
          {/* Diagnostic Monitor Panel (Sliding overlay or toggle inline grid) */}
          {showAdmin && settings.isAdminVerified && adminToken ? (
            <div className="w-full max-w-4xl mx-auto px-3 sm:px-6 pt-3 sm:pt-6 mb-4 shrink-0">
              <Suspense fallback={LazyPanelFallback}>
                <AdminDashboard
                  metrics={adminMetrics}
                  adminToken={adminToken}
                  onRefresh={handleRefreshMetrics}
                  onSimulateError={handleSimulateError}
                  onSimulateFeedback={handleSimulateFeedback}
                  onSignOutAdmin={() => {
                    setAdminToken(null);
                    setSettings((prev) => ({ ...prev, isAdminVerified: false }));
                    setShowAdmin(false);
                  }}
                />
              </Suspense>
            </div>
          ) : null}

          {currentView === "recently_deleted" ? (
            <div className="flex-1 min-h-0 p-3 sm:p-6 overflow-hidden">
              <Suspense fallback={LazyPanelFallback}>
                <RecentlyDeleted
                  user={user || { fullName: "Guest User", email: "guest@nexa.ai" } as UserProfile}
                  deletedSessions={deletedSessions}
                  isLoading={isDeletedLoading}
                  onRestore={handleRestoreSession}
                  onDeleteForever={handleDeleteSessionForever}
                  onEmptyAll={handleEmptyAllRecentlyDeleted}
                  onClose={() => setCurrentView("chat")}
                  onRefresh={() => loadDeletedChats()}
                />
              </Suspense>
            </div>
          ) : currentView === "archive" ? (
            <Suspense fallback={LazyPanelFallback}>
              <ArchiveView
                user={user || { fullName: "Guest User", email: "guest@nexa.ai" } as UserProfile}
                archivedSessions={sessions.filter((s) => (s as any).isArchived)}
                onRestore={(id) => handleToggleArchive(id)}
                onDelete={(id) => handleDeleteSession(id)}
                onClose={() => setCurrentView("chat")}
                onSelectSession={(id) => {
                  setActiveSessionId(id);
                  setCurrentView("chat");
                }}
              />
            </Suspense>
          ) : currentView === "library" ? (
            <Suspense fallback={LazyPanelFallback}>
              <LibraryView
                images={libraryState.images}
                videos={libraryState.videos}
                studyPacks={libraryState.studyPacks || []}
                reelProjects={libraryState.reelProjects || []}
                studyGoalProfile={studyGoalProfile}
                onDeleteImage={handleDeleteLibraryImage}
                onDeleteVideo={handleDeleteLibraryVideo}
                onDeleteStudyPack={handleDeleteLibraryStudyPack}
                onUpdateStudyPack={(next) => handleUpdateStudyPack(next)}
                onRecordStudyReview={handleRecordStudyReview}
                onAskStudyCoach={(prompt) => handleChatSubmit(prompt, undefined, "study")}
              onDeleteReelProject={handleDeleteLibraryReelProject}
              onUpdateReelProject={(next) => handleUpdateReelProject(next)}
              onOpenReelInVideoStudio={handleOpenReelInVideoStudio}
              onUpdateVideoMime={handleUpdateLibraryVideoMime}
              onAnimateImage={handleAnimateLibraryImage}
              onClose={() => setCurrentView("chat")}
            />
            </Suspense>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden relative">
              <div
                className={`min-w-0 min-h-0 flex-1 flex flex-col overflow-hidden relative ${
                  isCanvasOpen && activeCanvasArtifact
                    ? isCanvasExpanded
                      ? "lg:hidden"
                      : "lg:flex-none lg:w-[46%] xl:w-[45%] lg:border-r lg:border-slate-200 dark:lg:border-slate-800"
                    : ""
                }`}
              >
              {/* Active Project Space Header Bar */}
              {activeChatSpace && (
                <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-2 border-b border-slate-200/80 dark:border-[#3A3835]/80 bg-slate-50/75 dark:bg-[#262624]/75 shrink-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FolderKanban className="w-4 h-4 text-[#C96A3D] shrink-0" />
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                      {activeChatSpace.name}
                    </span>
                    <span className="hidden sm:inline text-[11px] font-medium text-slate-500 dark:text-[#A8A49B] tabular-nums whitespace-nowrap">
                      · {activeChatSpace.knowledgeDocs.filter((d) => d.enabled).length}/{activeChatSpace.knowledgeDocs.length} docs
                      {activeChatSpace.instructions.trim() ? " · instructions active" : ""}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingSpace(activeChatSpace);
                        setIsSpaceModalOpen(true);
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] dark:hover:text-[#C96A3D] hover:bg-slate-200/60 dark:hover:bg-[#302F2C]/70 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      title="Manage Space instructions and docs"
                    >
                      <Sliders className="w-3.5 h-3.5 shrink-0" />
                      <span>Manage</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAssignSessionSpace(activeSession.id, null)}
                      className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-[#302F2C]/70 transition-colors cursor-pointer shrink-0"
                      title="Detach this chat from Space"
                      aria-label="Detach chat from Space"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {/* Chat thread feed section */}
              <div className="flex-1 min-h-0 flex flex-col w-full overflow-hidden">
            {activeSession.messages.length === 0 ? (
              // Empty Thread Page — Calm Claude-style Reading & Thinking Desk
              <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-10 pb-28 md:pb-10 text-center animate-fadeIn scrollbar-thin flex flex-col" id="nexa-hero-landing-page">
                <div className="w-full max-w-3xl mx-auto my-auto space-y-8">
                  {/* Serene time-aware greeting */}
                  <div className="space-y-3 flex flex-col items-center justify-center">
                    <Logo size={46} showText={false} animate={false} />
                    <h1
                      className="text-stone-900 dark:text-[#ECEAE4] tracking-[-0.02em] leading-tight font-medium"
                      style={{
                        fontFamily: '"Source Serif 4", Georgia, serif',
                        fontSize: "clamp(2rem, 4.2vw, 3rem)",
                        textWrap: "balance",
                      }}
                    >
                      {(() => {
                        const hr = new Date().getHours();
                        const greet =
                          hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
                        const firstName = (user?.fullName || "").trim().split(/\s+/)[0];
                        return firstName && !user?.isGuest ? `${greet}, ${firstName}` : `${greet}`;
                      })()}
                    </h1>
                    <p className="text-[13.5px] text-stone-500 dark:text-[#A8A49B] font-normal max-w-md">
                      What are we thinking through, writing, or building today?
                    </p>
                  </div>

                  {/* Quiet single-row starter strip */}
                  <SuggestedPrompts
                    onSelectPrompt={(prompt, mode) => {
                      setActiveMode(mode);
                      handleChatSubmit(prompt);
                    }}
                  />

                  {/* Specific Mode settings center displays */}
                  {activeMode === "study" && (
                    <Suspense fallback={LazyPanelFallback}>
                      <StudyModeCenter
                        explainLikeIm10={explainLikeIm10}
                        onToggleELI10={setExplainLikeIm10}
                        onQuickAction={(txt) => handleChatSubmit(txt)}
                      />
                    </Suspense>
                  )}

                  {activeMode === "writing" && (
                    <Suspense fallback={LazyPanelFallback}>
                      <WritingAssistantCenter
                        onDraft={(prompt, style) => {
                          setWritingStyle(style);
                          handleChatSubmit(prompt);
                        }}
                        loading={isLoading}
                      />
                    </Suspense>
                  )}
                </div>

              </div>
            ) : (
              // Message Logs list feeds
              <div className="flex-1 flex flex-col min-h-0 w-full overflow-hidden relative">
                <div 
                  ref={chatScrollContainerRef}
                  onScroll={handleChatScroll}
                  className="flex-1 overflow-y-auto px-4 sm:px-6 pt-3 sm:pt-6 pb-28 md:pb-4 scrollbar-thin relative"
                >
                  <MessageList
                    messages={activeSession.messages}
                    activeEngine={
                      activeSession.selectedEngineId ||
                      [...activeSession.messages]
                        .reverse()
                        .find((m) => m.role === "assistant" && m.engineId)?.engineId ||
                      "core"
                    }
                    onAction={handleMessageAction}
                    onEditPrompt={handleEditPromptMessage}
                    onReact={handleMessageReaction}
                    isLoading={isLoading}
                    isGenerating={isGenerating}
                    onCompleteQuiz={handleCompleteQuiz}
                    userName={user.fullName}
                    voiceSetting={settings.voiceSetting}
                    voiceLanguage={settings.voiceLanguage}
                    voiceSpeed={settings.voiceSpeed}
                    isFocusMode={isFocusMode}
                    onToggleFocusMode={() => setIsFocusMode(!isFocusMode)}
                    activeCanvasArtifactId={activeCanvasArtifact?.id || null}
                    isCanvasOpen={isCanvasOpen}
                    onOpenCanvas={handleOpenCanvasFromMessage}
                    onFollowUpClick={(question) => handleChatSubmit(question)}
                    showFollowUps={settings.showFollowUps !== false}
                    onOpenPdfStudio={(doc, msgId) =>
                      setActivePdfStudio({ doc, messageId: msgId })
                    }
                    onExportReplyToPdf={(msg) =>
                      setActivePdfStudio({
                        doc: parseMarkdownToPdfDocument(msg.content, {
                          layout: pdfOptions.layout,
                          accent: pdfOptions.accent,
                          sources: msg.sources,
                        }),
                        messageId: msg.id,
                      })
                    }
                    onUpdateVideoState={(msgId, patch) =>
                      handleUpdateMessageVideo(activeSession.id, msgId, patch)
                    }
                    onUpdateImageState={(msgId, patch) =>
                      handleUpdateMessageImage(activeSession.id, msgId, patch)
                    }
                    studyGoalProfile={studyGoalProfile}
                    onUpdateStudyPack={(msgId, next) =>
                      handleUpdateStudyPack(next, activeSession.id, msgId)
                    }
                    onRecordStudyReview={handleRecordStudyReview}
                    onAskStudyCoach={(prompt) =>
                      handleChatSubmit(prompt, undefined, "study")
                    }
                    onUpdateReelProject={(msgId, next) =>
                      handleUpdateReelProject(next, activeSession.id, msgId)
                    }
                    onOpenReelInVideoStudio={handleOpenReelInVideoStudio}
                    libraryImages={libraryState.images}
                    rememberedMsgIds={rememberedMsgIds}
                    onSwitchBranch={(msgId, branchIndex) => {
                      setSessions((prev) =>
                        prev.map((s) => {
                          if (s.id !== activeSession.id) return s;
                          const idx = s.messages.findIndex((m) => m.id === msgId);
                          if (idx === -1) return s;
                          const targetMsg = s.messages[idx];
                          if (!targetMsg.branches || !targetMsg.branches[branchIndex]) {
                            return s;
                          }
                          const currIdx = Math.min(
                            targetMsg.branches.length - 1,
                            Math.max(0, targetMsg.activeBranchIndex ?? targetMsg.branches.length - 1)
                          );
                          if (currIdx === branchIndex) return s;
                          const { branches: _b, activeBranchIndex: _i, ...plainCurrUser } = targetMsg;
                          const currSuffix = s.messages.slice(idx + 1);
                          const updatedBranches = targetMsg.branches.map((br, bI) =>
                            bI === currIdx ? { userMessage: plainCurrUser, suffix: currSuffix } : br
                          );
                          const targetBranch = updatedBranches[branchIndex];
                          const nextUserMsg: Message = {
                            ...targetBranch.userMessage,
                            branches: updatedBranches,
                            activeBranchIndex: branchIndex,
                          };
                          return {
                            ...s,
                            messages: [
                              ...s.messages.slice(0, idx),
                              nextUserMsg,
                              ...targetBranch.suffix,
                            ],
                            updatedAt: new Date().toISOString(),
                          };
                        })
                      );
                    }}
                    onSelectionAction={(action: SelectionQuickAction, text: string, messageId: string) => {
                      if (action === "followup") {
                        setSelectionQuote({ text, messageId });
                        requestAnimationFrame(() => inlineTextareaRef.current?.focus());
                        return;
                      }
                      const quoted = text.replace(/\n/g, "\n> ");
                      const promptMap: Record<"explain" | "shorten" | "rewrite", string> = {
                        explain: `Explain this part clearly and simply with an example:\n\n> ${quoted}`,
                        shorten: `Shorten this part while keeping all key meaning:\n\n> ${quoted}`,
                        rewrite: `Rewrite this part so it sounds sharper, clearer, and more natural:\n\n> ${quoted}`,
                      };
                      handleChatSubmit(promptMap[action]);
                    }}
                    onForkFromMessage={handleForkFromMessage}
                    onChooseCompareOption={handleChooseCompareOption}
                    onSaveMessageToSpace={(msg) => {
                      const cleanTitle =
                        (msg.content || "")
                          .replace(/^#+\s*/gm, "")
                          .trim()
                          .split("\n")[0]
                          .slice(0, 64) || "Saved Imbris Note";
                      setSaveToSpaceRequest({
                        title: cleanTitle,
                        content: msg.content || "",
                        type: "note",
                      });
                    }}
                  />
                  {/* Scroll bottom node spacer */}
                  <div ref={messageEndRef} />
                </div>
              </div>
            )}
          </div>

          {/* Dynamic Active input Dock Control Bars anchored */}
          <div className={`fixed bottom-0 left-0 right-0 md:relative md:bottom-auto md:left-auto md:right-auto z-40 w-full px-4 sm:px-6 bg-[#FAF9F5]/95 dark:bg-[#1A1918]/95 backdrop-blur-md shrink-0 ${isFocusMode ? "hidden" : ""}`}>
            <div 
              className="relative pt-3 max-w-4xl w-full mx-auto select-none" 
              id="nexa-dock"
              style={{ paddingBottom: "calc(1.5rem + env(safe-area-inset-bottom))" }}
            >
            
            {/* Floating Scroll to Bottom Button */}
            <AnimatePresence>
              {showScrollBottom && (
                <div className="absolute bottom-full right-4 sm:right-6 mb-3 z-50 pointer-events-auto">
                  <motion.button
                    type="button"
                    initial={{ opacity: 0, y: 14, scale: 0.85 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 14, scale: 0.85 }}
                    transition={{ type: "spring", stiffness: 380, damping: 24 }}
                    onClick={handleScrollToBottom}
                    className={`flex items-center gap-2 rounded-full shadow-xl backdrop-blur-md border transition-all cursor-pointer active:scale-95 group ${
                      unreadCount > 0
                        ? "px-3.5 py-2 bg-white/95 dark:bg-[#262624]/95 text-slate-800 dark:text-white border-[#C96A3D]/50 dark:border-[#C96A3D]/50 hover:bg-[#C96A3D] hover:text-white dark:hover:bg-[#C96A3D] dark:hover:text-white"
                        : "w-10 h-10 justify-center bg-white/90 dark:bg-[#262624]/90 text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-[#3A3835]/80 hover:border-[#C96A3D] dark:hover:border-[#C96A3D] hover:bg-[#C96A3D] hover:text-white dark:hover:bg-[#C96A3D] dark:hover:text-white"
                    }`}
                    title={unreadCount > 0 ? `${unreadCount} new message${unreadCount > 1 ? "s" : ""} - Click to scroll down` : "Scroll to bottom"}
                    aria-label="Scroll to latest message"
                  >
                    {unreadCount > 0 ? (
                      <>
                        <span className="flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-[#C96A3D] text-white text-[10px] font-black group-hover:bg-white group-hover:text-[#C96A3D] transition-colors">
                          {unreadCount}
                        </span>
                        <span className="text-[11.5px] font-bold">New</span>
                        <ChevronDown className="w-4 h-4 text-[#C96A3D] group-hover:text-white transition-colors animate-bounce" />
                      </>
                    ) : (
                      <ChevronDown className="w-5 h-5 text-slate-600 dark:text-slate-300 group-hover:text-white transition-colors" />
                    )}
                  </motion.button>
                </div>
              )}
            </AnimatePresence>
            
            {/* Thumbs Up Feedback Toast Slide-in from Right */}
            <AnimatePresence>
              {showFeedbackToast && (
                <div className="absolute bottom-full right-4 sm:right-0 mb-3 z-50 flex justify-end pointer-events-auto">
                  <motion.div
                    initial={{ opacity: 0, x: 120, scale: 0.9 }}
                    animate={{ opacity: 1, x: 0, scale: 1 }}
                    exit={{ opacity: 0, x: 120, scale: 0.9 }}
                    transition={{ type: "spring", stiffness: 280, damping: 22 }}
                    className="flex items-center gap-3 p-3.5 rounded-2xl bg-white dark:bg-[#262624] text-slate-800 dark:text-white border border-[#C96A3D]/45 dark:border-[#C96A3D]/45 shadow-xl backdrop-blur-md max-w-[340px] w-full"
                    id="feedback-toast-popup"
                  >
                    <div className="flex items-center justify-center w-8 h-8 rounded-full bg-emerald-500/10 text-emerald-500 shrink-0">
                      <ThumbsUp className="w-4 h-4" />
                    </div>
                    <div className="flex-1 text-left min-w-0">
                      <div className="text-[9px] font-black uppercase tracking-widest text-[#C96A3D] leading-none mb-1">Feedback Logged</div>
                      <p className="text-[11.5px] font-bold text-slate-700 dark:text-slate-300 leading-snug">
                        Thank you! Your feedback helps Imbris learn & provide better answers.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowFeedbackToast(false)}
                      className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-[#302F2C] cursor-pointer transition-colors shrink-0"
                      title="Dismiss"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </motion.div>
                </div>
              )}
            </AnimatePresence>

            {/* Long-Paste Auto Cards (PASTED) & Thinking Toggle */}
            {pastedDrafts.length > 0 && (
              <div className="mb-2.5 flex flex-wrap gap-2">
                {pastedDrafts.map((snippet) => (
                  <div
                    key={snippet.id}
                    className="group relative flex flex-col justify-between gap-1 w-[170px] min-h-[70px] p-2.5 rounded-xl border border-slate-200 dark:border-white/[0.12] bg-white dark:bg-[#262624] hover:border-[#C96A3D]/60 transition-colors shadow-2xs"
                  >
                    <button
                      type="button"
                      onClick={() => setEditingPastedDraft(snippet)}
                      className="text-left flex-1 min-w-0 cursor-pointer pr-5"
                      title="Click to inspect or edit pasted text"
                    >
                      <p className="text-[11px] font-medium text-slate-800 dark:text-slate-100 line-clamp-2 leading-snug break-words">
                        {snippet.title}
                      </p>
                    </button>
                    <div className="flex items-center justify-between text-[9.5px] font-mono text-slate-400 tabular-nums">
                      <span className="font-semibold text-slate-600 dark:text-slate-300">PASTED</span>
                      <span>{snippet.lines} lines</span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setPastedDrafts((prev) => prev.filter((item) => item.id !== snippet.id))
                      }
                      aria-label="Remove pasted card"
                      className="absolute top-1.5 right-1.5 p-0.5 rounded-md text-slate-400 hover:text-rose-500 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Provenance Banner for Forked / Compacted Chats */}
            {(activeSession?.forkedFromTitle || activeSession?.compactedFromTitle) && (
              <div className="mb-2 flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-[#262624] border border-slate-200/80 dark:border-white/[0.08] text-[11px] text-slate-600 dark:text-slate-300">
                <div className="flex items-center gap-1.5 min-w-0">
                  <GitFork className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />
                  <span className="truncate">
                    {activeSession.compactedFromTitle
                      ? `Compacted from "${activeSession.compactedFromTitle}"`
                      : `Forked from "${activeSession.forkedFromTitle}"`}
                  </span>
                </div>
                {(activeSession.compactedFromSessionId || activeSession.forkedFromSessionId) && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetId =
                        activeSession.compactedFromSessionId ||
                        activeSession.forkedFromSessionId;
                      if (targetId && sessions.some((s) => s.id === targetId)) {
                        setActiveSessionId(targetId);
                      }
                    }}
                    className="text-[11px] font-semibold text-[#C96A3D] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Open original
                  </button>
                )}
              </div>
            )}

            {/* Inline Selection Quote Chip ("Ask follow-up") */}
            {selectionQuote && (
              <div className="mb-2 flex items-start justify-between gap-2 px-3 py-2 rounded-xl bg-[#C96A3D]/8 dark:bg-[#C96A3D]/14 border border-[#C96A3D]/25 text-xs">
                <div className="flex items-start gap-2 min-w-0">
                  <CornerDownRight className="w-3.5 h-3.5 text-[#C96A3D] shrink-0 mt-0.5" />
                  <p className="text-slate-700 dark:text-slate-200 line-clamp-2 text-[11.5px] leading-snug">
                    {selectionQuote.text}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectionQuote(null)}
                  aria-label="Remove quoted excerpt"
                  className="p-0.5 rounded text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Quiet high-context alert shown only when chat is >= 75% full */}
            {activeSession && contextUsage.pct >= 75 && (
              <div className="mb-1.5 flex items-center justify-between gap-2 px-2">
                <div className="inline-flex items-center gap-2 text-[11px] text-slate-500 dark:text-[#A8A49B]">
                  <span
                    className="font-mono tabular-nums text-[10.5px] text-amber-600 dark:text-amber-400"
                    title={`Estimated context: ${contextUsage.estimatedTokens.toLocaleString()} / ${contextUsage.budgetTokens.toLocaleString()} tokens`}
                  >
                    {contextUsage.pct}% full
                  </span>
                  <button
                    type="button"
                    disabled={isCompacting || isLoading || isGenerating}
                    onClick={handleCompactAndContinue}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-amber-400/50 text-[10.5px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    title="Summarize this conversation into a fresh fast chat"
                  >
                    {isCompacting ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Minimize2 className="w-3 h-3" />
                    )}
                    <span>{isCompacting ? "Compacting..." : "Compact"}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Slide up uploaded file pairing triggers */}
            {attachment && (
              <div className="mb-3">
                <DocPreview
                  attachment={attachment}
                  onUpload={(file) => setAttachment(file)}
                  onClear={() => {
                    if (attachment?.previewUrl?.startsWith("blob:")) {
                      URL.revokeObjectURL(attachment.previewUrl);
                    }
                    setAttachment(null);
                  }}
                  dragActive={dragActive}
                  setDragActive={setDragActive}
                />
              </div>
            )}

            {/* Typing indicators */}
            {isSharedSession && sharedParticipants.filter(p => p.email !== user.email && p.isTyping).length > 0 && (
              <div className="text-[10px] font-bold text-[#C96A3D] dark:text-[#C96A3D]/95 px-2 pb-1.5 flex items-center gap-1.5 animate-pulse">
                <span className="flex gap-1 items-center">
                  <span className="w-1 h-1 rounded-full bg-[#C96A3D] animate-bounce" style={{ animationDelay: "0ms" }} />
                  <span className="w-1 h-1 rounded-full bg-[#C96A3D] animate-bounce" style={{ animationDelay: "150ms" }} />
                  <span className="w-1 h-1 rounded-full bg-[#C96A3D] animate-bounce" style={{ animationDelay: "300ms" }} />
                </span>
                <span>
                  {sharedParticipants
                    .filter(p => p.email !== user.email && p.isTyping)
                    .map(p => p.name || p.email.split("@")[0])
                    .join(", ")}{" "}
                  {sharedParticipants.filter(p => p.email !== user.email && p.isTyping).length === 1 ? "is typing..." : "are typing..."}
                </span>
              </div>
            )}

            {/* Mobile Android/iOS PWA Install Banner (shows after dwell when installable) */}
            <MobilePWAInstallBanner />

            {activeMode === "coach" && (() => {
              const daysLeft = getDaysRemaining(studyGoalProfile.targetDate);
              return (
                <div className="mb-2 px-3 py-2.5 rounded-xl border border-[#C96A3D]/35 bg-white dark:bg-[#262624] space-y-2 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <GraduationCap className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />
                      <span className="font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                        Study Coach
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums text-amber-600 dark:text-amber-400 whitespace-nowrap">
                        <Flame className="w-3 h-3" />
                        {studyGoalProfile.currentStreak}d
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {studyGoalProfile.cardsReviewedToday}/{studyGoalProfile.dailyCardGoal} today
                      </span>
                      {daysLeft !== null && (
                        <>
                          <span className="hidden sm:inline text-slate-400">·</span>
                          <span className="hidden sm:inline font-mono tabular-nums text-slate-500 dark:text-[#A8A49B] whitespace-nowrap">
                            {daysLeft}d left
                          </span>
                        </>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveMode("general")}
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-white px-1.5 py-0.5 rounded-md cursor-pointer"
                      aria-label="Exit Study Coach mode"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={studyGoalProfile.examName}
                      onChange={(e) => handleUpdateStudyGoal({ examName: e.target.value })}
                      placeholder="Exam goal name"
                      aria-label="Exam goal name"
                      className="px-2 py-1 rounded-md border border-slate-200 dark:border-[#3A3835] bg-slate-50 dark:bg-[#0b1220] text-slate-800 dark:text-slate-100 text-[11px] w-36 focus:outline-none focus:border-[#C96A3D]"
                    />
                    <input
                      type="date"
                      value={studyGoalProfile.targetDate}
                      onChange={(e) => handleUpdateStudyGoal({ targetDate: e.target.value })}
                      aria-label="Exam target date"
                      className="px-2 py-1 rounded-md border border-slate-200 dark:border-[#3A3835] bg-slate-50 dark:bg-[#0b1220] text-slate-700 dark:text-slate-200 text-[11px] font-mono focus:outline-none focus:border-[#C96A3D]"
                    />
                    <select
                      value={studyCoachOptions.examPreset}
                      onChange={(e) => {
                        const preset = e.target.value as StudyExamPreset;
                        setStudyCoachOptions((prev) => ({ ...prev, examPreset: preset }));
                        handleUpdateStudyGoal({ examPreset: preset });
                      }}
                      aria-label="Exam preset"
                      className="px-2 py-1 rounded-md border border-slate-200 dark:border-[#3A3835] bg-slate-50 dark:bg-[#0b1220] text-slate-700 dark:text-slate-200 text-[11px] focus:outline-none focus:border-[#C96A3D]"
                    >
                      {(["Boards", "JEE / NEET", "UPSC", "College", "Interview", "Custom"] as StudyExamPreset[]).map((p) => (
                        <option key={p} value={p}>{p}</option>
                      ))}
                    </select>

                    <div className="flex items-center gap-0.5 rounded-lg bg-slate-100 dark:bg-[#0b1220] p-0.5 border border-slate-200 dark:border-[#3A3835]">
                      {(["hinglish", "english"] as const).map((lang) => (
                        <button
                          key={lang}
                          type="button"
                          onClick={() => setStudyCoachOptions((prev) => ({ ...prev, language: lang }))}
                          className={`px-2 py-0.5 rounded-md font-medium capitalize transition-colors cursor-pointer ${
                            studyCoachOptions.language === lang
                              ? "bg-white dark:bg-[#1a243d] text-[#C96A3D] shadow-xs"
                              : "text-slate-500 dark:text-[#A8A49B]"
                          }`}
                        >
                          {lang}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-0.5 rounded-lg bg-slate-100 dark:bg-[#0b1220] p-0.5 border border-slate-200 dark:border-[#3A3835]">
                      {(["easy", "medium", "hard"] as const).map((diff) => (
                        <button
                          key={diff}
                          type="button"
                          onClick={() => setStudyCoachOptions((prev) => ({ ...prev, difficulty: diff }))}
                          className={`px-2 py-0.5 rounded-md font-medium capitalize transition-colors cursor-pointer ${
                            studyCoachOptions.difficulty === diff
                              ? "bg-white dark:bg-[#1a243d] text-slate-900 dark:text-white shadow-xs"
                              : "text-slate-500 dark:text-[#A8A49B]"
                          }`}
                        >
                          {diff}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {[
                      {
                        label: "Newton's Laws",
                        prompt: "Newton's 3 laws of motion with exam numericals, flashcards, and quick tricks",
                      },
                      {
                        label: "DBMS Normalization",
                        prompt: "DBMS Normalization 1NF, 2NF, 3NF, BCNF complete revision pack with viva traps",
                      },
                      {
                        label: "Indian Polity Articles",
                        prompt: "Fundamental Rights Articles 12-35 high-yield revision flashcards and MCQs",
                      },
                      {
                        label: "React Hooks Interview",
                        prompt: "React useEffect, useMemo, and useCallback interview prep study pack",
                      },
                    ].map((starter) => (
                      <button
                        key={starter.label}
                        type="button"
                        onClick={() => {
                          setInputPrompt(starter.prompt);
                          inlineTextareaRef.current?.focus();
                        }}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#3A3835] hover:border-[#C96A3D]/60 bg-slate-50 dark:bg-[#262624]/50 text-slate-700 dark:text-slate-300 hover:text-[#C96A3D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {starter.label}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })()}

            {activeMode === "reels" && (
              <div className="mb-2 px-3 py-2.5 rounded-xl border border-[#C96A3D]/35 bg-white dark:bg-[#262624] space-y-2 text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Clapperboard className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />
                    <span className="font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                      Reel Studio
                    </span>
                    <span className="hidden sm:inline text-slate-400">·</span>
                    <span className="hidden sm:inline text-slate-500 dark:text-[#A8A49B] truncate">
                      A/B/C hooks, scene timeline, 9:16 teleprompter &amp; .srt export
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveMode("general")}
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-white px-1.5 py-0.5 rounded-md cursor-pointer"
                    aria-label="Exit Reel Studio mode"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={reelOptions.platform}
                    onChange={(e) =>
                      setReelOptions((prev) => ({
                        ...prev,
                        platform: e.target.value as ReelPlatform,
                      }))
                    }
                    aria-label="Reel platform"
                    className="px-2 py-1 rounded-md border border-slate-200 dark:border-[#3A3835] bg-slate-50 dark:bg-[#0b1220] text-slate-700 dark:text-slate-200 text-[11px] focus:outline-none focus:border-[#C96A3D]"
                  >
                    {(["Instagram Reel", "YouTube Short", "LinkedIn Clip"] as ReelPlatform[]).map((p) => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>

                  <div className="flex items-center gap-0.5 rounded-lg bg-slate-100 dark:bg-[#0b1220] p-0.5 border border-slate-200 dark:border-[#3A3835] font-mono">
                    {([15, 30, 60] as ReelDurationSec[]).map((dur) => (
                      <button
                        key={dur}
                        type="button"
                        onClick={() => setReelOptions((prev) => ({ ...prev, durationSec: dur }))}
                        className={`px-2 py-0.5 rounded-md font-medium transition-colors cursor-pointer ${
                          reelOptions.durationSec === dur
                            ? "bg-white dark:bg-[#1a243d] text-[#C96A3D] shadow-xs"
                            : "text-slate-500 dark:text-[#A8A49B]"
                        }`}
                      >
                        {dur}s
                      </button>
                    ))}
                  </div>

                  <select
                    value={reelOptions.tone}
                    onChange={(e) =>
                      setReelOptions((prev) => ({
                        ...prev,
                        tone: e.target.value as ReelTone,
                      }))
                    }
                    aria-label="Reel tone"
                    className="px-2 py-1 rounded-md border border-slate-200 dark:border-[#3A3835] bg-slate-50 dark:bg-[#0b1220] text-slate-700 dark:text-slate-200 text-[11px] focus:outline-none focus:border-[#C96A3D]"
                  >
                    {(["Desi Relatable", "Energetic", "Storytelling", "Educational"] as ReelTone[]).map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>

                  <div className="flex items-center gap-0.5 rounded-lg bg-slate-100 dark:bg-[#0b1220] p-0.5 border border-slate-200 dark:border-[#3A3835]">
                    {(["hinglish", "english"] as const).map((lang) => (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => setReelOptions((prev) => ({ ...prev, language: lang }))}
                        className={`px-2 py-0.5 rounded-md font-medium capitalize transition-colors cursor-pointer ${
                          reelOptions.language === lang
                            ? "bg-white dark:bg-[#1a243d] text-slate-900 dark:text-white shadow-xs"
                            : "text-slate-500 dark:text-[#A8A49B]"
                        }`}
                      >
                        {lang}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {[
                    {
                      label: "Study Mistakes",
                      prompt: "3 hostel study mistakes that kill exam scores (relatable Indian student reel)",
                    },
                    {
                      label: "Phone Tips",
                      prompt: "3 hidden Android settings every student should turn on today",
                    },
                    {
                      label: "Morning Routine",
                      prompt: "Realistic 6 AM productive morning routine for college students in India",
                    },
                    {
                      label: "AI Side Hustle",
                      prompt: "How students can build a freelance editing portfolio using free AI tools",
                    },
                  ].map((starter) => (
                    <button
                      key={starter.label}
                      type="button"
                      onClick={() => {
                        setInputPrompt(starter.prompt);
                        inlineTextareaRef.current?.focus();
                      }}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#3A3835] hover:border-[#C96A3D]/60 bg-slate-50 dark:bg-[#262624]/50 text-slate-700 dark:text-slate-300 hover:text-[#C96A3D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {starter.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeMode === "builder" && (
              <div className="mb-2 px-3 py-2.5 rounded-xl border border-[#C96A3D]/35 bg-white dark:bg-[#262624] space-y-2 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Code2 className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />
                    <span className="font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                      App Builder
                    </span>
                    <span className="hidden sm:inline text-slate-400">·</span>
                    <span className="hidden sm:inline text-slate-500 dark:text-[#A8A49B] truncate">
                      Build live interactive websites &amp; apps, download .html, or share link
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveMode("general")}
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-white px-1.5 py-0.5 rounded-md cursor-pointer shrink-0"
                    aria-label="Exit App Builder mode"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    {
                      label: "Portfolio",
                      prompt: "Build a modern personal developer portfolio website with hero section, filterable project cards, skills grid, dark/light theme toggle, and working contact form.",
                    },
                    {
                      label: "SaaS Landing",
                      prompt: "Build a clean SaaS product landing page with sticky navbar, hero CTA, interactive pricing toggle (Monthly/Yearly), feature showcase, FAQ accordion, and waitlist form.",
                    },
                    {
                      label: "Expense Tracker",
                      prompt: "Build an interactive personal expense tracker web app in INR with add/delete entries, category filter, monthly budget progress bar, summary totals, and clean inline SVG spending chart.",
                    },
                    {
                      label: "Dashboard",
                      prompt: "Build a sleek analytics dashboard web app with sidebar navigation, KPI cards, interactive date range filter, SVG bar and line charts with hover tooltips, and searchable activity table.",
                    },
                    {
                      label: "Quiz App",
                      prompt: "Build a polished interactive quiz web app with topic selector, countdown timer, progress bar, instant answer explanations, streak counter, and final scorecard with replay button.",
                    },
                    {
                      label: "Calculator",
                      prompt: "Build a sleek modern scientific & EMI calculator web app with tab switching, keyboard support, calculation history drawer, copy result button, and dark/light mode toggle.",
                    },
                  ].map((starter) => (
                    <button
                      key={starter.label}
                      type="button"
                      onClick={() => {
                        setInputPrompt(starter.prompt);
                        inlineTextareaRef.current?.focus();
                      }}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#3A3835] hover:border-[#C96A3D]/60 bg-slate-50 dark:bg-[#262624]/50 text-slate-700 dark:text-slate-300 hover:text-[#C96A3D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {starter.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeMode === "agent" && (
              <div className="mb-2 px-3 py-2.5 rounded-xl border border-[#C96A3D]/35 bg-white dark:bg-[#262624] space-y-2 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Cpu className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />
                    <span className="font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                      Autonomous Agent
                    </span>
                    <span className="hidden sm:inline text-slate-400">·</span>
                    <span className="hidden sm:inline text-slate-500 dark:text-[#A8A49B] truncate">
                      Plans steps, researches live facts, builds, and self-verifies automatically
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveMode("general")}
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-white px-1.5 py-0.5 rounded-md cursor-pointer shrink-0"
                    aria-label="Exit Autonomous Agent mode"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    {
                      label: "Market Brief",
                      prompt: "Research the Indian EV two-wheeler market in 2026: top 5 brands, pricing, range, market share trends, key risks, and give a crisp comparison table with recommendation.",
                    },
                    {
                      label: "Build & Audit App",
                      prompt: "Plan, build, and verify a complete single-file interactive GST & profit margin calculator web app in INR with breakdown charts, preset rates, copy result, and dark/light toggle.",
                    },
                    {
                      label: "Study Roadmap",
                      prompt: "Create a complete 4-week daily study roadmap to master SQL & system design fundamentals from scratch, with milestones, practice problems, common pitfalls, and mini projects.",
                    },
                    {
                      label: "Tech Comparison",
                      prompt: "Compare Next.js vs Vite + React vs Astro for building a fast SaaS product and marketing site: performance, SEO, hosting costs, DX, trade-offs, and best-fit recommendation table.",
                    },
                  ].map((starter) => (
                    <button
                      key={starter.label}
                      type="button"
                      onClick={() => {
                        setInputPrompt(starter.prompt);
                        inlineTextareaRef.current?.focus();
                      }}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#3A3835] hover:border-[#C96A3D]/60 bg-slate-50 dark:bg-[#262624]/50 text-slate-700 dark:text-slate-300 hover:text-[#C96A3D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {starter.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeMode === "pdf" && (
              <div className="mb-2 px-3 py-2.5 rounded-xl border border-[#C96A3D]/35 bg-white dark:bg-[#262624] space-y-2 text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileText className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />
                    <span className="font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                      PDF Maker Studio
                    </span>
                    <span className="hidden sm:inline text-slate-400">·</span>
                    <span className="hidden sm:inline text-slate-500 dark:text-[#A8A49B] truncate">
                      Generates real downloadable .pdf &amp; shareable online links
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="inline-flex rounded-lg border border-slate-200 dark:border-[#3A3835] p-0.5 bg-slate-50 dark:bg-[#262624]/60">
                      {(
                        [
                          { id: "executive", label: "Executive Report" },
                          { id: "study", label: "Study Notes" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            setPdfOptions((prev) => ({ ...prev, layout: opt.id }))
                          }
                          className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            pdfOptions.layout === opt.id
                              ? "bg-[#C96A3D] text-white"
                              : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveMode("general")}
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-white px-1.5 py-0.5 rounded-md cursor-pointer shrink-0"
                      aria-label="Exit PDF Maker mode"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      {
                        label: "Q4 Strategy Brief",
                        layout: "executive" as PdfDocumentLayout,
                        prompt:
                          "Create an executive Q4 SaaS growth strategy brief covering revenue KPIs, channel mix, key risks, 90-day execution roadmap table, and leadership recommendations.",
                      },
                      {
                        label: "Market Research",
                        layout: "executive" as PdfDocumentLayout,
                        prompt:
                          "Create a polished executive market research report on India's EV two-wheeler market with market size metrics, top brand comparison table, buyer insights, and outlook.",
                      },
                      {
                        label: "Exam Cheat Sheet",
                        layout: "study" as PdfDocumentLayout,
                        prompt:
                          "Create a crisp 1-stop exam cheat sheet PDF for Operating Systems (processes, threads, deadlocks, scheduling algorithms table, memory paging, and quick revision checklist).",
                      },
                      {
                        label: "System Design Notes",
                        layout: "study" as PdfDocumentLayout,
                        prompt:
                          "Create clean structured study notes PDF on System Design fundamentals covering load balancing, caching, sharding, CAP theorem, comparison table, and interview checklist.",
                      },
                    ].map((starter) => (
                      <button
                        key={starter.label}
                        type="button"
                        onClick={() => {
                          setPdfOptions((prev) => ({
                            ...prev,
                            layout: starter.layout,
                          }));
                          setInputPrompt(starter.prompt);
                          inlineTextareaRef.current?.focus();
                        }}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#3A3835] hover:border-[#C96A3D]/60 bg-slate-50 dark:bg-[#262624]/50 text-slate-700 dark:text-slate-300 hover:text-[#C96A3D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {starter.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0" aria-label="PDF accent color">
                    {(
                      [
                        { id: "terracotta", color: "#C96A3D", label: "Terracotta" },
                        { id: "navy", color: "#14213D", label: "Navy" },
                        { id: "forest", color: "#1B5E4A", label: "Forest" },
                        { id: "mono", color: "#1F2937", label: "Mono" },
                      ] as const
                    ).map((sw) => (
                      <button
                        key={sw.id}
                        type="button"
                        title={`Accent: ${sw.label}`}
                        aria-label={`PDF accent ${sw.label}`}
                        onClick={() =>
                          setPdfOptions((prev) => ({ ...prev, accent: sw.id }))
                        }
                        className={`w-4 h-4 rounded-full cursor-pointer transition-transform ${
                          pdfOptions.accent === sw.id
                            ? "ring-2 ring-offset-1 ring-[#C96A3D] dark:ring-offset-[#262624] scale-110"
                            : "opacity-75 hover:opacity-100"
                        }`}
                        style={{ backgroundColor: sw.color }}
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}

            {FEATURE_FLAGS.VIDEO_STUDIO_ENABLED && activeMode === "video" && (
              <div className="mb-2 px-3 py-2 rounded-xl border border-[#C96A3D]/30 bg-white dark:bg-[#262624] space-y-2 text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Film className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />
                    <span className="font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                      Imbris Video Studio
                    </span>
                    <span className="hidden sm:inline text-slate-400">·</span>
                    <span className="hidden sm:inline text-slate-500 dark:text-[#A8A49B] truncate">
                      Free multi-scene AI video, synced audio &amp; code reels
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveMode("general")}
                    className="text-[11px] font-semibold text-[#C96A3D] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Turn off
                  </button>
                </div>

                {/* Clean core toolbar: Aspect Ratio, Duration, FPS/Quality, Audio */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-[#262624] border border-slate-200 dark:border-[#3A3835]">
                    {(["16:9", "9:16", "1:1"] as CinematicVideoAspectRatio[]).map((ratio) => (
                      <button
                        key={ratio}
                        type="button"
                        onClick={() =>
                          setVideoOptions((prev) => ({ ...prev, aspectRatio: ratio }))
                        }
                        className={`px-2 py-1 rounded-md text-[10.5px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          videoOptions.aspectRatio === ratio
                            ? "bg-white dark:bg-[#1a243d] text-[#C96A3D] shadow-sm font-semibold"
                            : "text-slate-600 dark:text-[#A8A49B] hover:text-slate-900 dark:hover:text-white"
                        }`}
                      >
                        {ratio}
                      </button>
                    ))}
                  </div>

                  <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-[#262624] border border-slate-200 dark:border-[#3A3835]">
                    {([6, 10, 15] as CinematicVideoDuration[]).map((dur) => (
                      <button
                        key={dur}
                        type="button"
                        onClick={() =>
                          setVideoOptions((prev) => ({ ...prev, durationSec: dur }))
                        }
                        className={`px-2 py-1 rounded-md text-[10.5px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          videoOptions.durationSec === dur
                            ? "bg-white dark:bg-[#1a243d] text-[#C96A3D] shadow-sm font-semibold"
                            : "text-slate-600 dark:text-[#A8A49B] hover:text-slate-900 dark:hover:text-white"
                        }`}
                      >
                        {dur}s
                      </button>
                    ))}
                  </div>

                  <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-[#262624] border border-slate-200 dark:border-[#3A3835]">
                    {(
                      [
                        { id: "720p24", label: "720p · 24fps" },
                        { id: "1080p30", label: "1080p · 30fps" },
                      ] as Array<{ id: CinematicVideoQuality; label: string }>
                    ).map((q) => (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() =>
                          setVideoOptions((prev) => ({ ...prev, quality: q.id }))
                        }
                        className={`px-2 py-1 rounded-md text-[10.5px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          videoOptions.quality === q.id
                            ? "bg-white dark:bg-[#1a243d] text-[#C96A3D] shadow-sm font-semibold"
                            : "text-slate-600 dark:text-[#A8A49B] hover:text-slate-900 dark:hover:text-white"
                        }`}
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setVideoOptions((prev) => ({
                        ...prev,
                        audioEnabled: !prev.audioEnabled,
                      }))
                    }
                    className={`px-2.5 py-1 rounded-lg border text-[10.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      videoOptions.audioEnabled
                        ? "border-[#C96A3D]/50 bg-[#C96A3D]/10 text-[#C96A3D]"
                        : "border-slate-200 dark:border-[#4A4742] bg-slate-50 dark:bg-[#262624] text-slate-500 dark:text-[#A8A49B] hover:text-slate-800 dark:hover:text-slate-200"
                    }`}
                  >
                    {videoOptions.audioEnabled ? "Audio On" : "Audio Off"}
                  </button>
                </div>

                {/* Hybrid mode selector + quick prompts */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-[#3A3835]/70">
                  <div className="inline-flex flex-wrap items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-[#262624] border border-slate-200 dark:border-[#3A3835]">
                    {(
                      [
                        { id: "auto", label: "Auto" },
                        { id: "cinematic_ai", label: "AI Video" },
                        { id: "storyboard", label: "Storyboard" },
                        { id: "code_walkthrough", label: "Code Reel" },
                        { id: "template_motion", label: "Template" },
                      ] as Array<{ id: VideoFormatHint; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setVideoFormatHint(opt.id)}
                        className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          videoFormatHint === opt.id
                            ? "bg-white dark:bg-[#1a243d] text-[#C96A3D] shadow-sm font-semibold"
                            : "text-slate-600 dark:text-[#A8A49B] hover:text-slate-900 dark:hover:text-white"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      {
                        label: "Himalayan Sunrise",
                        text: "Ek pahad ke upar ugate hue suraj ki cinematic video banao, halki kohra aur sunehri roshni, slow camera push-in",
                      },
                      {
                        label: "Rainy Tokyo Night",
                        text: "Cinematic video of a neon-lit Tokyo alley at night in soft rain, slow dolly forward, reflections on wet pavement",
                      },
                      {
                        label: "Python Code Reel",
                        text: "Convert this topic into Python code and animate a walkthrough video: Fibonacci sequence",
                      },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setInputPrompt(preset.text)}
                        className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-[#4A4742]/80 hover:border-[#C96A3D]/60 text-[10.5px] text-slate-600 dark:text-slate-300 hover:text-[#C96A3D] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {imageGenProgress?.message && (
              <div
                role="status"
                aria-live="polite"
                className="mb-2 px-3 py-2 rounded-xl border border-[#C96A3D]/25 bg-white dark:bg-[#262624] flex items-center gap-2.5 text-[12px] text-slate-700 dark:text-slate-200"
              >
                <Loader2 className="w-3.5 h-3.5 text-[#C96A3D] animate-spin shrink-0" />
                <span className="truncate">{imageGenProgress.message}</span>
              </div>
            )}

            {FEATURE_FLAGS.IMAGE_STUDIO_ENABLED && activeMode === "image" && (
              <div
                id="imbris-image-studio-toolbar"
                className="mb-2 px-3 py-2.5 rounded-xl border border-[#C96A3D]/30 bg-white dark:bg-[#262624] space-y-2 text-[11px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Image className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />
                    <span className="font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                      Imbris Image Studio
                    </span>
                    <span className="hidden sm:inline text-slate-400">·</span>
                    <span className="hidden sm:inline text-slate-500 dark:text-[#A8A49B] truncate">
                      Free AI Photos &amp; Code Diagrams
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveMode("general")}
                    className="text-[11px] font-semibold text-[#C96A3D] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Turn off
                  </button>
                </div>

                {/* Primary clean controls: Aspect Ratio · Quality · Transparent · Engine */}
                <div className="flex flex-wrap items-center gap-2">
                  {/* Aspect Ratio */}
                  <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-[#262624] border border-slate-200 dark:border-[#3A3835]">
                    {(["1:1", "16:9", "4:3", "3:4"] as ImageGenerationAspectRatio[]).map((ratio) => (
                      <button
                        key={ratio}
                        type="button"
                        onClick={() =>
                          setImageOptions((prev) => ({ ...prev, aspectRatio: ratio }))
                        }
                        className={`px-2 py-1 rounded-md text-[10.5px] font-mono tabular-nums transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          imageOptions.aspectRatio === ratio
                            ? "bg-white dark:bg-[#1a243d] text-[#C96A3D] shadow-sm font-semibold"
                            : "text-slate-600 dark:text-[#A8A49B] hover:text-slate-900 dark:hover:text-white"
                        }`}
                      >
                        {ratio}
                      </button>
                    ))}
                  </div>

                  {/* Quality Tier */}
                  <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-[#262624] border border-slate-200 dark:border-[#3A3835]">
                    {(
                      [
                        { id: "standard", label: "Standard" },
                        { id: "high", label: "High" },
                        { id: "hd", label: "HD" },
                      ] as Array<{ id: ImageQualityTier; label: string }>
                    ).map((q) => (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() =>
                          setImageOptions((prev) => ({ ...prev, quality: q.id }))
                        }
                        className={`px-2.5 py-1 rounded-md text-[10.5px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          imageOptions.quality === q.id
                            ? "bg-white dark:bg-[#1a243d] text-[#C96A3D] shadow-sm font-semibold"
                            : "text-slate-600 dark:text-[#A8A49B] hover:text-slate-900 dark:hover:text-white"
                        }`}
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>

                  {/* Transparent Toggle */}
                  <button
                    type="button"
                    id="imbris-image-transparent-toggle"
                    onClick={() =>
                      setImageOptions((prev) => ({ ...prev, transparent: !prev.transparent }))
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[10.5px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      imageOptions.transparent
                        ? "border-[#C96A3D] bg-[#C96A3D]/10 text-[#C96A3D] font-semibold"
                        : "border-slate-200 dark:border-[#4A4742] bg-slate-50 dark:bg-[#262624] text-slate-600 dark:text-slate-300 hover:border-[#C96A3D]/50"
                    }`}
                  >
                    <span>Transparent</span>
                    <span className="text-[10px] opacity-80">
                      {imageOptions.transparent ? "On" : "Off"}
                    </span>
                  </button>

                  {/* Engine Selector: Auto / AI Photo / Code Card */}
                  <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-[#262624] border border-slate-200 dark:border-[#3A3835] ml-auto">
                    {(
                      [
                        { id: "auto", label: "Auto" },
                        { id: "neural", label: "AI Photo" },
                        { id: "code", label: "Code Card" },
                      ] as Array<{ id: ImageEnginePreference; label: string }>
                    ).map((eng) => (
                      <button
                        key={eng.id}
                        type="button"
                        onClick={() =>
                          setImageOptions((prev) => ({ ...prev, enginePreference: eng.id }))
                        }
                        className={`px-2.5 py-1 rounded-md text-[10.5px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          imageOptions.enginePreference === eng.id
                            ? "bg-white dark:bg-[#1a243d] text-[#C96A3D] shadow-sm font-semibold"
                            : "text-slate-600 dark:text-[#A8A49B] hover:text-slate-900 dark:hover:text-white"
                        }`}
                      >
                        {eng.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Code-to-Image sub-format selector shown cleanly only when Code Card mode is picked */}
                {imageOptions.enginePreference === "code" && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-100 dark:border-[#3A3835]/80">
                    <div className="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-[#262624] border border-slate-200 dark:border-[#3A3835]">
                      {(
                        [
                          { id: "auto", label: "Auto" },
                          { id: "code_card", label: "Code Snippet" },
                          { id: "diagram_chart", label: "Diagram / Chart" },
                          { id: "html_card", label: "HTML / UI Card" },
                          { id: "svg_art", label: "SVG Vector" },
                        ] as Array<{ id: ImageFormatHint; label: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setImageFormatHint(opt.id)}
                          className={`px-2.5 py-1 rounded-md text-[10.5px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                            imageFormatHint === opt.id
                              ? "bg-white dark:bg-[#1a243d] text-[#C96A3D] shadow-sm font-semibold"
                              : "text-slate-600 dark:text-[#A8A49B] hover:text-slate-900 dark:hover:text-white"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Text input controller box */}
            {activePersona && (
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#22211F] text-xs">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 min-w-0">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#1A1918] dark:text-[#F4F1EA] whitespace-nowrap">
                    <Sparkles className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />
                    <span>{activePersona.name}</span>
                  </span>
                  {activePersona.attachedDocIds.length > 0 && (
                    <span className="text-[11px] text-slate-500 dark:text-[#A8A49B] tabular-nums whitespace-nowrap">
                      · {activePersona.attachedDocIds.length} RAG file
                      {activePersona.attachedDocIds.length > 1 ? "s" : ""}
                    </span>
                  )}
                  {!inputPrompt.trim() &&
                    activePersona.starterPrompts.slice(0, 2).map((sp, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => {
                          setInputPrompt(sp);
                          inlineTextareaRef.current?.focus();
                        }}
                        className="text-[11px] text-slate-600 dark:text-[#C5C0B6] hover:text-[#C96A3D] border border-[#E2DFD7] dark:border-[#3A3835] hover:border-[#C96A3D]/60 bg-white dark:bg-[#262624] rounded-lg px-2 py-0.5 truncate max-w-[210px] cursor-pointer transition-colors"
                        title={sp}
                      >
                        {sp}
                      </button>
                    ))}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setWorkspacesTab("personas");
                      setIsWorkspacesOpen(true);
                    }}
                    className="text-[11px] text-slate-500 hover:text-[#C96A3D] cursor-pointer whitespace-nowrap"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectPersona(null)}
                    className="p-0.5 text-slate-400 hover:text-[#1A1918] dark:hover:text-white cursor-pointer"
                    aria-label="Exit active persona"
                    title="Switch back to Default Imbris"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleChatSubmit();
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => {
                setDragActive(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                  processUploadedFile(e.dataTransfer.files[0]);
                }
              }}
              className={`bg-white dark:bg-[#262624] border shadow-sm transition-all ${
                isComposerMultiLine
                  ? "flex flex-wrap items-center gap-x-1.5 gap-y-1.5 px-2.5 pt-2.5 pb-2 rounded-3xl"
                  : "flex items-center gap-1.5 sm:gap-2 px-2 py-1.5 rounded-full"
              } ${
                dragActive 
                  ? "border-2 border-dashed border-[#C96A3D] bg-[#C96A3D]/5" 
                  : "border-slate-200 dark:border-[#3A3835] focus-within:border-[#C96A3D]/80 dark:focus-within:border-[#C96A3D]/70"
              }`}
            >
              <div
                className={`relative shrink-0 ${
                  isComposerMultiLine ? "order-2 mr-auto" : "order-1"
                }`}
                ref={uploadOptionsRef}
              >
                {(() => {
                  const activeSmartLabels = [
                    writingStylePreset !== "normal" ? activeStyleLabel : null,
                    routingProfile !== "auto" ? `Route: ${routingProfile}` : null,
                    planMode ? "Plan" : null,
                    compareMode ? "Compare" : null,
                    smartToolbarPrefs.autoTldr ? "Auto TL;DR" : null,
                    smartToolbarPrefs.compareTable ? "Comparison table" : null,
                    smartToolbarPrefs.visualAnswer ? "Visual" : null,
                  ].filter(Boolean);
                  const plusTooltip =
                    activeSmartLabels.length > 0
                      ? `Tools & attachments (${activeSmartLabels.join(", ")})`
                      : "Add files, modes, and tools (+)";
                  return (
                    <button
                      id="nexa-plus-button"
                      type="button"
                      aria-expanded={showUploadOptions}
                      aria-haspopup="menu"
                      disabled={isSharedSession && sharedRole === "viewer"}
                      onClick={() => {
                        setShowUploadOptions((prev) => {
                          if (prev) {
                            setShowInputMoreActions(false);
                            setShowPlusSpacePicker(false);
                          }
                          return !prev;
                        });
                      }}
                      className={`p-2 w-9 h-9 hover:text-[#C96A3D] dark:hover:text-[#C96A3D] hover:bg-slate-100 dark:hover:bg-[#302F2C]/60 rounded-full transition-colors cursor-pointer flex items-center justify-center disabled:opacity-30 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-[#C96A3D] ${
                        activeSmartLabels.length > 0 ? "text-[#C96A3D]" : "text-slate-500 dark:text-slate-300"
                      }`}
                      title={plusTooltip}
                      aria-label={plusTooltip}
                    >
                      <Plus className={`w-5 h-5 transition-transform duration-200 ${showUploadOptions ? "rotate-45 text-[#C96A3D]" : ""}`} />
                    </button>
                  );
                })()}

                {showUploadOptions && (() => {
                  const enabledMemoriesCount = memories.filter((m) => m.enabled).length;
                  const routingLabel =
                    routingProfile === "auto"
                      ? "Auto"
                      : routingProfile === "fast"
                      ? "Instant"
                      : routingProfile === "balanced"
                      ? "Balanced"
                      : "Deep";
                  const modeRows: Array<{ id: string; name: string; icon: React.ReactNode }> = [
                    { id: "general", name: "General Chat", icon: <HelpCircle className="w-4 h-4 text-slate-500 dark:text-[#A8A49B]" /> },
                    { id: "research", name: "Deep Research", icon: <Search className="w-4 h-4 text-sky-500" /> },
                    { id: "study", name: "Study Mode", icon: <BookOpen className="w-4 h-4 text-amber-500" /> },
                    { id: "coach", name: "Study Coach", icon: <GraduationCap className="w-4 h-4 text-[#C96A3D]" /> },
                    { id: "factcheck", name: "Fact Checker", icon: <CheckCircle className="w-4 h-4 text-emerald-500" /> },
                    { id: "writing", name: "Writer Desk", icon: <Feather className="w-4 h-4 text-indigo-500" /> },
                    { id: "quiz", name: "Quiz Engine", icon: <Brain className="w-4 h-4 text-pink-500" /> },
                    ...(FEATURE_FLAGS.VIDEO_STUDIO_ENABLED
                      ? [{ id: "video", name: "Video Studio", icon: <Film className="w-4 h-4 text-[#C96A3D]" /> }]
                      : []),
                    ...(FEATURE_FLAGS.IMAGE_STUDIO_ENABLED
                      ? [{ id: "image", name: "Image Studio", icon: <Image className="w-4 h-4 text-[#C96A3D]" /> }]
                      : []),
                    { id: "reels", name: "Reel Studio", icon: <Clapperboard className="w-4 h-4 text-[#C96A3D]" /> },
                    { id: "builder", name: "App Builder", icon: <Code2 className="w-4 h-4 text-[#C96A3D]" /> },
                    { id: "pdf", name: "PDF Maker", icon: <FileText className="w-4 h-4 text-[#C96A3D]" /> },
                    { id: "agent", name: "Agent Mode", icon: <Cpu className="w-4 h-4 text-[#C96A3D]" /> },
                  ];
                  const activeModeLabel =
                    modeRows.find((m) => m.id === activeMode)?.name || "General Chat";

                  const renderSubmenuHeader = (title: string, backTo: typeof plusSubmenu = "root") => (
                    <div className="flex items-center gap-1.5 px-2 pb-1.5 mb-1 border-b border-slate-200/70 dark:border-white/[0.08]">
                      <button
                        type="button"
                        onClick={() => setPlusSubmenu(backTo)}
                        aria-label="Back"
                        className="p-1 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-[#A8A49B] dark:hover:text-white dark:hover:bg-white/[0.08] cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="text-[12.5px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {title}
                      </span>
                    </div>
                  );

                  const rowClass =
                    "w-full flex items-center justify-between gap-2.5 min-h-[38px] px-3 py-2 rounded-lg text-[13px] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.07] transition-colors cursor-pointer text-left";

                  return (
                    <div
                      role="menu"
                      aria-label="Composer tools and attachments"
                      className="absolute bottom-full left-0 mb-2.5 w-[272px] max-w-[calc(100vw-2rem)] max-h-[70vh] overflow-y-auto scrollbar-thin bg-white dark:bg-[#1b1b1d] border border-slate-200/90 dark:border-white/[0.1] rounded-2xl shadow-[0_16px_48px_rgba(0,0,0,0.18)] dark:shadow-[0_20px_60px_rgba(0,0,0,0.5)] p-1.5 z-50 animate-in fade-in slide-in-from-bottom-2 duration-150"
                    >
                      {plusSubmenu === "root" && (
                        <div className="space-y-0.5">
                          <div id="nexa-tour-files">
                            <button
                              type="button"
                              onClick={() => setPlusSubmenu("upload")}
                              className={rowClass}
                            >
                              <span className="flex items-center gap-2.5 min-w-0">
                                <Upload className="w-4 h-4 text-slate-500 dark:text-[#A8A49B] shrink-0" />
                                <span className="truncate font-medium">Upload &amp; capture</span>
                              </span>
                              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            </button>
                          </div>

                          <div className="my-1 border-t border-slate-200/70 dark:border-white/[0.08]" />

                          <button
                            type="button"
                            id="composer-style-toggle"
                            onClick={() => {
                              setShowUploadOptions(false);
                              setIsStyleModalOpen(true);
                            }}
                            className={rowClass}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <Feather className={`w-4 h-4 shrink-0 ${writingStylePreset !== "normal" ? "text-[#C96A3D]" : "text-slate-500 dark:text-[#A8A49B]"}`} />
                              <span className="truncate">Writing style</span>
                            </span>
                            <span className="flex items-center gap-1 text-[11.5px] text-slate-400 shrink-0 max-w-[96px]">
                              <span className={`truncate ${writingStylePreset !== "normal" ? "text-[#C96A3D] font-medium" : ""}`}>
                                {activeStyleLabel}
                              </span>
                              <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                            </span>
                          </button>

                          <button
                            type="button"
                            id="composer-routing-toggle"
                            onClick={() => setPlusSubmenu("routing")}
                            className={rowClass}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <Zap className={`w-4 h-4 shrink-0 ${routingProfile !== "auto" ? "text-[#C96A3D]" : "text-slate-500 dark:text-[#A8A49B]"}`} />
                              <span className="truncate">Routing</span>
                            </span>
                            <span className="flex items-center gap-1 text-[11.5px] text-slate-400 shrink-0">
                              <span className={routingProfile !== "auto" ? "text-[#C96A3D] font-medium" : ""}>
                                {routingLabel}
                              </span>
                              <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                            </span>
                          </button>

                          <button
                            type="button"
                            id="composer-plan-toggle"
                            role="menuitemcheckbox"
                            aria-checked={planMode}
                            onClick={() => setPlanMode((v) => !v)}
                            className={rowClass}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <ListChecks className={`w-4 h-4 shrink-0 ${planMode ? "text-[#C96A3D]" : "text-slate-500 dark:text-[#A8A49B]"}`} />
                              <span className="truncate">Plan &amp; execute</span>
                            </span>
                            <span
                              className={`w-8 h-[18px] rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                                planMode ? "bg-[#C96A3D] justify-end" : "bg-slate-200 dark:bg-white/[0.15] justify-start"
                              }`}
                            >
                              <span className="w-3.5 h-3.5 rounded-full bg-white shadow-xs" />
                            </span>
                          </button>

                          <button
                            type="button"
                            id="composer-compare-toggle"
                            role="menuitemcheckbox"
                            aria-checked={compareMode}
                            onClick={() => setCompareMode((v) => !v)}
                            className={rowClass}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <Columns2 className={`w-4 h-4 shrink-0 ${compareMode ? "text-[#C96A3D]" : "text-slate-500 dark:text-[#A8A49B]"}`} />
                              <span className="truncate">Side-by-side compare</span>
                            </span>
                            <span
                              className={`w-8 h-[18px] rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                                compareMode ? "bg-[#C96A3D] justify-end" : "bg-slate-200 dark:bg-white/[0.15] justify-start"
                              }`}
                            >
                              <span className="w-3.5 h-3.5 rounded-full bg-white shadow-xs" />
                            </span>
                          </button>

                          <div className="my-1 border-t border-slate-200/70 dark:border-white/[0.08]" />

                          <div id="nexa-tour-modes">
                            <button
                              type="button"
                              onClick={() => setPlusSubmenu("modes")}
                              className={rowClass}
                            >
                              <span className="flex items-center gap-2.5 min-w-0">
                                <LayoutGrid className={`w-4 h-4 shrink-0 ${activeMode !== "general" ? "text-[#C96A3D]" : "text-slate-500 dark:text-[#A8A49B]"}`} />
                                <span className="truncate">Modes &amp; studios</span>
                              </span>
                              <span className="flex items-center gap-1 text-[11.5px] text-slate-400 shrink-0 max-w-[92px]">
                                {activeMode !== "general" && (
                                  <span className="truncate text-[#C96A3D] font-medium">
                                    {activeModeLabel}
                                  </span>
                                )}
                                <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                              </span>
                            </button>
                          </div>

                          <div id="imbris-plus-smart-section">
                            <button
                              type="button"
                              onClick={() => setPlusSubmenu("answers")}
                              className={rowClass}
                            >
                              <span className="flex items-center gap-2.5 min-w-0">
                                <Sliders className="w-4 h-4 text-slate-500 dark:text-[#A8A49B] shrink-0" />
                                <span className="truncate">Answer options</span>
                              </span>
                              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            </button>
                          </div>

                          <div id="imbris-plus-space-section">
                            <button
                              type="button"
                              onClick={() => setPlusSubmenu("workspace")}
                              className={rowClass}
                            >
                              <span className="flex items-center gap-2.5 min-w-0">
                                <FolderKanban className={`w-4 h-4 shrink-0 ${activeChatSpace ? "text-[#C96A3D]" : "text-slate-500 dark:text-[#A8A49B]"}`} />
                                <span className="truncate">Workspace</span>
                              </span>
                              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            </button>
                          </div>
                        </div>
                      )}

                      {plusSubmenu === "upload" && (
                        <div className="space-y-0.5">
                          {renderSubmenuHeader("Upload & capture")}
                          <label className={rowClass}>
                            <span className="flex items-center gap-2.5">
                              <FileText className="w-4 h-4 text-sky-500 shrink-0" />
                              <span>Document</span>
                            </span>
                            <span className="text-[11px] text-slate-400">PDF, DOC, TXT</span>
                            <input
                              type="file"
                              className="hidden"
                              accept=".pdf,.docx,.doc,.ppt,.pptx,.txt"
                              onChange={(e) => {
                                handleFileInputChange(e);
                                setShowUploadOptions(false);
                              }}
                            />
                          </label>
                          <label className={rowClass}>
                            <span className="flex items-center gap-2.5">
                              <Image className="w-4 h-4 text-[#C96A3D] shrink-0" />
                              <span>Image</span>
                            </span>
                            <span className="text-[11px] text-slate-400">PNG, JPG</span>
                            <input
                              type="file"
                              className="hidden"
                              accept=".png,.jpg,.jpeg,.webp,.gif"
                              onChange={(e) => {
                                handleFileInputChange(e);
                                setShowUploadOptions(false);
                              }}
                            />
                          </label>
                          <label className={rowClass}>
                            <span className="flex items-center gap-2.5">
                              <Film className="w-4 h-4 text-[#C96A3D] shrink-0" />
                              <span>Video</span>
                            </span>
                            <span className="text-[11px] text-slate-400">MP4, MOV</span>
                            <input
                              type="file"
                              className="hidden"
                              accept=".mp4,.webm,.mov,video/mp4,video/webm,video/quicktime"
                              onChange={(e) => {
                                handleFileInputChange(e);
                                setShowUploadOptions(false);
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setShowUploadOptions(false);
                              if (!permissions.camera) {
                                setPendingCameraTrigger(true);
                                setShowPermissionsModal(true);
                              } else {
                                setShowCamera(true);
                              }
                            }}
                            className={rowClass}
                          >
                            <span className="flex items-center gap-2.5">
                              <Camera className="w-4 h-4 text-emerald-500 shrink-0" />
                              <span>Take photo</span>
                            </span>
                          </button>
                        </div>
                      )}

                      {plusSubmenu === "routing" && (
                        <div className="space-y-0.5" id="nexa-tour-engines">
                          {renderSubmenuHeader("Routing & engine")}
                          {(
                            [
                              { id: "auto", label: "Auto", desc: "Smart routing" },
                              { id: "fast", label: "Instant", desc: "Minimal thinking" },
                              { id: "balanced", label: "Balanced", desc: "Quality & speed" },
                              { id: "deep", label: "Deep", desc: "Extended reasoning" },
                            ] as Array<{ id: RoutingProfile; label: string; desc: string }>
                          ).map((opt) => {
                            const selected = routingProfile === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => {
                                  handleChangeRoutingProfile(opt.id);
                                }}
                                className={rowClass}
                              >
                                <span className="min-w-0">
                                  <span className={`font-medium ${selected ? "text-[#C96A3D]" : ""}`}>
                                    {opt.label}
                                  </span>
                                  <span className="text-[11px] text-slate-400 ml-1.5">
                                    · {opt.desc}
                                  </span>
                                </span>
                                {selected && <Check className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />}
                              </button>
                            );
                          })}

                          <div className="my-1 border-t border-slate-200/70 dark:border-white/[0.08]" />
                          <div className="px-3 py-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                            Engine override
                          </div>
                          {[
                            { id: undefined, name: "Default (Auto)" },
                            { id: "core", name: "Core Engine" },
                            { id: "reasoning", name: "Reasoning Engine" },
                            { id: "vision", name: "Vision Engine" },
                            { id: "language", name: "Language Tech" },
                          ].map((eng) => {
                            const isActive = activeSession?.selectedEngineId === eng.id;
                            return (
                              <button
                                key={eng.id || "auto"}
                                type="button"
                                onClick={() => {
                                  setSessions((prev) =>
                                    prev.map((s) =>
                                      s.id === activeSessionId
                                        ? { ...s, selectedEngineId: eng.id as any }
                                        : s
                                    )
                                  );
                                  setShowUploadOptions(false);
                                }}
                                className={rowClass}
                              >
                                <span className={isActive ? "text-[#C96A3D] font-medium" : ""}>
                                  {eng.name}
                                </span>
                                {isActive && <Check className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {plusSubmenu === "modes" && (
                        <div className="space-y-0.5">
                          {renderSubmenuHeader("Modes & studios")}
                          {modeRows.map((m) => {
                            const isActive = activeMode === m.id;
                            return (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => {
                                  setActiveMode(m.id as any);
                                  setShowUploadOptions(false);
                                }}
                                className={rowClass}
                              >
                                <span className="flex items-center gap-2.5 min-w-0">
                                  <span className="shrink-0">{m.icon}</span>
                                  <span className={`truncate ${isActive ? "text-[#C96A3D] font-medium" : ""}`}>
                                    {m.name}
                                  </span>
                                </span>
                                {isActive && <Check className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {plusSubmenu === "answers" && (
                        <div className="space-y-0.5">
                          {renderSubmenuHeader("Answer options")}
                          <button
                            type="button"
                            id="plus-menu-tldr-btn"
                            role="menuitemcheckbox"
                            aria-checked={smartToolbarPrefs.autoTldr}
                            onClick={() => handleToggleSmartPref("autoTldr")}
                            className={rowClass}
                          >
                            <span className="flex items-center gap-2.5">
                              <ListCollapse className={`w-4 h-4 shrink-0 ${smartToolbarPrefs.autoTldr ? "text-[#C96A3D]" : "text-slate-500 dark:text-[#A8A49B]"}`} />
                              <span>Auto TL;DR</span>
                            </span>
                            {smartToolbarPrefs.autoTldr && <Check className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />}
                          </button>

                          <button
                            type="button"
                            id="plus-menu-compare-btn"
                            role="menuitemcheckbox"
                            aria-checked={smartToolbarPrefs.compareTable}
                            onClick={() => handleToggleSmartPref("compareTable")}
                            className={rowClass}
                          >
                            <span className="flex items-center gap-2.5">
                              <Table2 className={`w-4 h-4 shrink-0 ${smartToolbarPrefs.compareTable ? "text-[#C96A3D]" : "text-slate-500 dark:text-[#A8A49B]"}`} />
                              <span>Comparison table</span>
                            </span>
                            {smartToolbarPrefs.compareTable && <Check className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />}
                          </button>

                          <button
                            type="button"
                            id="plus-menu-visual-btn"
                            role="menuitemcheckbox"
                            aria-checked={smartToolbarPrefs.visualAnswer}
                            onClick={() => handleToggleSmartPref("visualAnswer")}
                            className={rowClass}
                          >
                            <span className="flex items-center gap-2.5">
                              <Shapes className={`w-4 h-4 shrink-0 ${smartToolbarPrefs.visualAnswer ? "text-[#C96A3D]" : "text-slate-500 dark:text-[#A8A49B]"}`} />
                              <span>Visual diagrams</span>
                            </span>
                            {smartToolbarPrefs.visualAnswer && <Check className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />}
                          </button>

                          <div className="my-1 border-t border-slate-200/70 dark:border-white/[0.08]" />

                          <button
                            type="button"
                            onClick={() => {
                              setShowUploadOptions(false);
                              setIsPromptLibraryOpen(true);
                            }}
                            className={rowClass}
                          >
                            <span className="flex items-center gap-2.5">
                              <Slash className="w-4 h-4 text-slate-500 dark:text-[#A8A49B] shrink-0" />
                              <span>Prompt library</span>
                            </span>
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          </button>
                        </div>
                      )}

                      {plusSubmenu === "workspace" && (
                        <div className="space-y-0.5">
                          {renderSubmenuHeader("Workspace")}
                          <button
                            type="button"
                            onClick={() => setPlusSubmenu("space")}
                            className={rowClass}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <FolderKanban className={`w-4 h-4 shrink-0 ${activeChatSpace ? "text-[#C96A3D]" : "text-slate-500 dark:text-[#A8A49B]"}`} />
                              <span className="truncate">Project Space</span>
                            </span>
                            <span className="flex items-center gap-1 text-[11.5px] text-slate-400 shrink-0 max-w-[96px]">
                              <span className="truncate">
                                {activeChatSpace ? activeChatSpace.name : "None"}
                              </span>
                              <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                            </span>
                          </button>

                          <button
                            type="button"
                            id="plus-menu-memory-btn"
                            onClick={() => {
                              setShowUploadOptions(false);
                              setIsMemoryModalOpen(true);
                            }}
                            className={rowClass}
                          >
                            <span className="flex items-center gap-2.5">
                              <Brain className="w-4 h-4 text-[#C96A3D] shrink-0" />
                              <span>Memory</span>
                            </span>
                            <span className="text-[11.5px] text-slate-400 tabular-nums shrink-0">
                              {enabledMemoriesCount}
                            </span>
                          </button>

                          <button
                            type="button"
                            id="plus-menu-personas-btn"
                            onClick={() => {
                              setShowUploadOptions(false);
                              setWorkspacesTab("personas");
                              setIsWorkspacesOpen(true);
                            }}
                            className={rowClass}
                          >
                            <span className="flex items-center gap-2.5">
                              <Sparkles className="w-4 h-4 text-[#C96A3D] shrink-0" />
                              <span>Personas</span>
                            </span>
                            <span className="text-[11.5px] text-slate-400 tabular-nums shrink-0 max-w-[96px] truncate">
                              {activePersona ? activePersona.name : personas.length}
                            </span>
                          </button>

                          <button
                            type="button"
                            id="plus-menu-canvas-btn"
                            onClick={() => {
                              setShowUploadOptions(false);
                              handleQuickToolbarCanvas();
                            }}
                            className={rowClass}
                          >
                            <span className="flex items-center gap-2.5">
                              <PanelRightOpen className={`w-4 h-4 shrink-0 ${isCanvasOpen ? "text-[#C96A3D]" : "text-slate-500 dark:text-[#A8A49B]"}`} />
                              <span>Canvas</span>
                            </span>
                            <span className="text-[11.5px] text-slate-400 tabular-nums shrink-0">
                              {isCanvasOpen
                                ? "Open"
                                : canvasArtifacts.length > 0
                                ? canvasArtifacts.length
                                : "View"}
                            </span>
                          </button>

                          {activeSession && activeSession.messages.length > 0 && (
                            <>
                              <div className="my-1 border-t border-slate-200/70 dark:border-white/[0.08]" />
                              <div className="px-3 py-2 space-y-2">
                                <div className="flex items-center justify-between text-[11.5px] text-slate-500 dark:text-[#A8A49B]">
                                  <span>Chat context</span>
                                  <span className="font-mono tabular-nums">
                                    {formatCompactTokens(contextUsage.estimatedTokens)} · {contextUsage.pct}%
                                  </span>
                                </div>
                                <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-white/[0.1] overflow-hidden">
                                  <div
                                    className={`h-full transition-all duration-300 ${
                                      contextUsage.level === "high"
                                        ? "bg-rose-500"
                                        : contextUsage.level === "warm"
                                        ? "bg-amber-500"
                                        : "bg-[#C96A3D]"
                                    }`}
                                    style={{ width: `${Math.max(4, contextUsage.pct)}%` }}
                                  />
                                </div>
                                {activeSession.messages.length >= 4 && (
                                  <button
                                    type="button"
                                    disabled={isCompacting || isLoading || isGenerating}
                                    onClick={() => {
                                      setShowUploadOptions(false);
                                      handleCompactAndContinue();
                                    }}
                                    className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/[0.12] hover:border-[#C96A3D]/60 text-[12px] font-medium text-slate-700 dark:text-slate-200 hover:text-[#C96A3D] transition-colors cursor-pointer disabled:opacity-50"
                                  >
                                    {isCompacting ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <Minimize2 className="w-3.5 h-3.5" />
                                    )}
                                    <span>{isCompacting ? "Compacting..." : "Compact chat"}</span>
                                  </button>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      )}

                      {plusSubmenu === "space" && (
                        <div className="space-y-0.5">
                          <div className="flex items-center justify-between gap-1 px-2 pb-1.5 mb-1 border-b border-slate-200/70 dark:border-white/[0.08]">
                            <button
                              type="button"
                              onClick={() => setPlusSubmenu("workspace")}
                              className="inline-flex items-center gap-1 p-1 rounded-md text-slate-500 hover:text-slate-900 dark:text-[#A8A49B] dark:hover:text-white cursor-pointer"
                            >
                              <ChevronLeft className="w-4 h-4" />
                              <span className="text-[12.5px] font-semibold text-slate-800 dark:text-slate-100">
                                Project Space
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setShowUploadOptions(false);
                                setEditingSpace(null);
                                setIsSpaceModalOpen(true);
                              }}
                              className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#C96A3D] hover:underline px-1.5 py-1 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              New
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              handleAssignSessionSpace(activeSession.id, null);
                              setShowUploadOptions(false);
                            }}
                            className={rowClass}
                          >
                            <span className={!activeChatSpace ? "font-medium" : ""}>No Space</span>
                            {!activeChatSpace && <Check className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />}
                          </button>

                          {spaces.map((sp) => {
                            const isSelected = activeChatSpace?.id === sp.id;
                            return (
                              <div key={sp.id} className="flex items-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    handleAssignSessionSpace(activeSession.id, sp.id);
                                    setShowUploadOptions(false);
                                  }}
                                  className={`${rowClass} flex-1 min-w-0`}
                                >
                                  <span className={`truncate ${isSelected ? "text-[#C96A3D] font-medium" : ""}`}>
                                    {sp.name}
                                  </span>
                                  {isSelected && <Check className="w-3.5 h-3.5 text-[#C96A3D] shrink-0" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setShowUploadOptions(false);
                                    setEditingSpace(sp);
                                    setIsSpaceModalOpen(true);
                                  }}
                                  className="p-2 rounded-lg text-slate-400 hover:text-[#C96A3D] hover:bg-slate-100 dark:hover:bg-white/[0.07] cursor-pointer shrink-0"
                                  title={`Edit ${sp.name}`}
                                >
                                  <Sliders className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          })}

                          {activeChatSpace && activeChatSpace.knowledgeDocs.length > 0 && (
                            <div className="mt-1 pt-1.5 border-t border-slate-200/70 dark:border-white/[0.08] px-2 space-y-1">
                              <div className="px-1 text-[11px] font-medium text-slate-400">
                                Active docs
                              </div>
                              {activeChatSpace.knowledgeDocs.map((doc) => (
                                <label
                                  key={doc.id}
                                  className="flex items-center gap-2 px-1.5 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-white/[0.07] cursor-pointer text-[12px]"
                                >
                                  <input
                                    type="checkbox"
                                    checked={doc.enabled}
                                    onChange={() =>
                                      handleToggleSpaceDocFromComposer(activeChatSpace.id, doc.id)
                                    }
                                    className="rounded border-slate-300 dark:border-[#4A4742] accent-[#C96A3D] cursor-pointer shrink-0"
                                  />
                                  <span
                                    className={`truncate ${
                                      doc.enabled
                                        ? "text-slate-700 dark:text-slate-200"
                                        : "text-slate-400 line-through"
                                    }`}
                                  >
                                    {doc.title}
                                  </span>
                                </label>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              <div
                className={`relative flex items-start ${
                  isComposerMultiLine
                    ? "order-1 basis-full w-full"
                    : "order-2 flex-1 min-w-0 items-center"
                }`}
              >
                <SlashCommandPalette
                  isOpen={isSlashMenuOpen}
                  query={slashQuery || ""}
                  items={filteredSlashPrompts}
                  activeIndex={slashActiveIndex}
                  onHoverIndex={setSlashActiveIndex}
                  onSelect={handleSelectSlashPrompt}
                  onOpenLibrary={() => setIsPromptLibraryOpen(true)}
                />
                <textarea
                  ref={inlineTextareaRef}
                  id="nexa-chat-input"
                  value={inputPrompt}
                  onChange={(e) => {
                    setInputPrompt(e.target.value);
                    handleUserTyping();
                  }}
                  onPaste={(e) => {
                    const text = e.clipboardData?.getData("text/plain") || "";
                    if (shouldAutoConvertPaste(text)) {
                      e.preventDefault();
                      const snippet = buildPastedSnippet(text);
                      setPastedDrafts((prev) => [...prev, snippet]);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (isSlashMenuOpen && filteredSlashPrompts.length > 0) {
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        setSlashActiveIndex((idx) => (idx + 1) % filteredSlashPrompts.length);
                        return;
                      }
                      if (e.key === "ArrowUp") {
                        e.preventDefault();
                        setSlashActiveIndex(
                          (idx) => (idx - 1 + filteredSlashPrompts.length) % filteredSlashPrompts.length
                        );
                        return;
                      }
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        const chosen =
                          filteredSlashPrompts[slashActiveIndex] || filteredSlashPrompts[0];
                        if (chosen) handleSelectSlashPrompt(chosen);
                        return;
                      }
                      if (e.key === "Escape") {
                        e.preventDefault();
                        setInputPrompt("");
                        return;
                      }
                    }
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleChatSubmit();
                    }
                  }}
                  disabled={isSharedSession && sharedRole === "viewer"}
                  placeholder={
                    isSharedSession && sharedRole === "viewer"
                      ? "You have View Only access to this shared conversation."
                      : activeMode === "general"
                      ? "Ask Imbris anything..."
                      : activeMode === "research"
                      ? "Specify search topic for Deep Research reports..."
                      : activeMode === "factcheck"
                      ? "Verify claims with Confidence Indexes..."
                      : activeMode === "video"
                      ? "Describe a video scene (English/Hinglish), attach a start frame, or paste code for a reel..."
                      : activeMode === "coach"
                      ? "Enter any chapter or topic for flashcards, exam drill & weak-spot plan..."
                      : activeMode === "reels"
                      ? "Describe your Reel, Short, or clip idea for hooks & a shoot-ready script..."
                      : activeMode === "builder"
                      ? "Describe the website or interactive app you want to build & preview..."
                      : activeMode === "pdf"
                      ? "Describe the report, brief, or study cheat sheet PDF you want to create..."
                      : activeMode === "agent"
                      ? "Give Imbris a multi-step goal to plan, research, build & verify..."
                      : activeMode === "image"
                      ? imageOptions.enginePreference === "code"
                        ? "Paste code for a card, Mermaid/data for a diagram, or HTML/SVG..."
                        : "Describe a photo, scene, logo, or art (English or Hinglish)..."
                      : "Enter writing details..."
                  }
                  rows={1}
                  className={`w-full text-[13px] leading-[1.45] py-2 bg-transparent outline-none max-h-[184px] resize-none text-[#14213D] dark:text-white placeholder:text-slate-400 font-normal m-0 scrollbar-thin disabled:opacity-60 disabled:cursor-not-allowed ${
                    isComposerMultiLine ? "px-1.5" : "px-2 sm:px-3"
                  } ${showComposerExpandBtn ? "pr-10" : ""}`}
                />

                {showComposerExpandBtn && !isComposerExpanded && (
                  <button
                    id="imbris-composer-expand-btn"
                    type="button"
                    onClick={() => {
                      setShowUploadOptions(false);
                      setShowInputMoreActions(false);
                      setShowPlusSpacePicker(false);
                      setIsComposerExpanded(true);
                    }}
                    className="absolute top-0 right-0 p-1.5 min-w-[36px] min-h-[36px] rounded-xl text-slate-400 hover:text-[#C96A3D] hover:bg-slate-100 dark:hover:bg-[#302F2C]/70 transition-all flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C96A3D]"
                    title="Expand composer"
                    aria-label="Expand composer"
                  >
                    <Maximize2 className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Right Control Cluster: Persona + Reasoning Effort selector + always-visible Mic + circular Live/Send/Stop */}
              <div className="order-3 shrink-0 flex items-center gap-1 sm:gap-1.5">
                <PersonaChipSelector
                  personas={personas}
                  activePersona={activePersona}
                  onSelect={(p) => handleSelectPersona(p)}
                  onManage={() => {
                    setWorkspacesTab("personas");
                    setIsWorkspacesOpen(true);
                  }}
                  disabled={isSharedSession && sharedRole === "viewer"}
                />
                <ReasoningEffortSelector
                  value={routingProfile}
                  onChange={handleChangeRoutingProfile}
                  disabled={isSharedSession && sharedRole === "viewer"}
                  compact
                />

                <button
                  id="nexa-voice-button"
                  type="button"
                  disabled={isSharedSession && sharedRole === "viewer"}
                  onClick={toggleListening}
                  className={`relative rounded-full transition-all flex items-center justify-center shrink-0 w-9 h-9 outline-none cursor-pointer group active:scale-95 disabled:opacity-30 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-[#C96A3D] ${
                    voiceState === "listening"
                      ? "bg-rose-500/15 border border-rose-500/30 shadow-[0_0_12px_rgba(239,68,68,0.2)]"
                      : voiceState === "processing"
                      ? "bg-[#C96A3D]/15 border border-[#C96A3D]/30"
                      : voiceState === "speaking"
                      ? "bg-emerald-500/15 border border-emerald-500/30 shadow-[0_0_12px_rgba(16,185,129,0.2)]"
                      : "text-slate-500 dark:text-slate-300 hover:text-[#C96A3D] dark:hover:text-[#C96A3D] hover:bg-slate-100 dark:hover:bg-[#302F2C]/60"
                  }`}
                  title={
                    !speechSupported
                      ? "Voice input (opens Live Voice)"
                      : voiceState === "idle"
                      ? "Voice dictation"
                      : voiceState === "listening"
                      ? "Stop listening"
                      : voiceState === "processing"
                      ? "Imbris is thinking..."
                      : "Stop AI voice playback"
                  }
                  aria-label={!speechSupported ? "Open Live Voice input" : "Voice dictation"}
                >
                  {voiceState === "listening" && (
                    <>
                      <motion.div
                        className="absolute inset-0 rounded-full bg-rose-500/20 border border-rose-500/40"
                        animate={{ scale: [1, 1.22, 1], opacity: [0.6, 0.2, 0.6] }}
                        transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
                      />
                      <div className="absolute -bottom-1 flex items-end gap-0.5 justify-center h-2.5">
                        <motion.span
                          className="w-0.5 bg-rose-500 rounded-full"
                          animate={{ height: [3, 10, 3] }}
                          transition={{ duration: 0.55, repeat: Infinity, ease: "easeInOut", repeatType: "reverse" }}
                        />
                        <motion.span
                          className="w-0.5 bg-rose-500 rounded-full"
                          animate={{ height: [2, 12, 2] }}
                          transition={{ duration: 0.45, repeat: Infinity, ease: "easeInOut", repeatType: "reverse", delay: 0.15 }}
                        />
                        <motion.span
                          className="w-0.5 bg-rose-500 rounded-full"
                          animate={{ height: [4, 9, 4] }}
                          transition={{ duration: 0.65, repeat: Infinity, ease: "easeInOut", repeatType: "reverse", delay: 0.3 }}
                        />
                      </div>
                    </>
                  )}

                  {voiceState === "processing" && (
                    <div className="absolute inset-1 rounded-full border-2 border-dashed border-[#C96A3D]/30 border-t-[#C96A3D] animate-spin" />
                  )}

                  {voiceState === "speaking" && (
                    <motion.div
                      className="absolute inset-0 rounded-full bg-emerald-500/20 border border-emerald-500/40"
                      animate={{ scale: [1, 1.16, 1], opacity: [0.5, 0.2, 0.5] }}
                      transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
                    />
                  )}

                  <Mic
                    className={`w-[18px] h-[18px] transition-all z-10 ${
                      voiceState === "listening"
                        ? "text-rose-600 scale-105"
                        : voiceState === "processing"
                        ? "text-[#C96A3D]"
                        : voiceState === "speaking"
                        ? "text-emerald-500"
                        : ""
                    }`}
                  />
                </button>

                <AnimatePresence mode="wait">
                  {isLoading || isGenerating ? (
                    <motion.button
                      key="stop-btn"
                      initial={{ opacity: 0, scale: 0.85 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.85 }}
                      transition={{ duration: 0.14 }}
                      type="button"
                      onClick={handleStopGenerating}
                      className="w-9 h-9 bg-red-600 hover:bg-red-700 text-white rounded-full transition-colors shadow-sm flex items-center justify-center shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-red-500"
                      title="Stop generating"
                      aria-label="Stop generating"
                    >
                      <Square className="w-3.5 h-3.5 shrink-0 fill-current text-white" />
                    </motion.button>
                  ) : inputPrompt.trim() || attachment ? (
                    <motion.button
                      key="send-btn"
                      initial={{ opacity: 0, scale: 0.85 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.85 }}
                      transition={{ duration: 0.14 }}
                      type="submit"
                      disabled={isSharedSession && sharedRole === "viewer"}
                      className="w-9 h-9 bg-[#C96A3D] hover:bg-[#b55c32] text-white rounded-full transition-all hover:scale-105 active:scale-95 shrink-0 disabled:opacity-40 disabled:hover:scale-100 cursor-pointer flex items-center justify-center shadow-sm focus-visible:outline-2 focus-visible:outline-[#C96A3D]"
                      title="Send message"
                      aria-label="Send message"
                    >
                      <ArrowUp className="w-[18px] h-[18px] shrink-0 stroke-[2.25]" />
                    </motion.button>
                  ) : (
                    <motion.button
                      key="live-btn"
                      id="composer-live-voice-btn"
                      initial={{ opacity: 0, scale: 0.85 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.85 }}
                      transition={{ duration: 0.14 }}
                      type="button"
                      disabled={isSharedSession && sharedRole === "viewer"}
                      onClick={() => setIsLiveVoiceOpen(true)}
                      className="w-9 h-9 bg-[#C96A3D] hover:bg-[#b55c32] text-white rounded-full transition-all hover:scale-105 active:scale-95 shrink-0 disabled:opacity-40 disabled:hover:scale-100 cursor-pointer flex items-center justify-center shadow-sm focus-visible:outline-2 focus-visible:outline-[#C96A3D]"
                      title="Live Voice & Camera"
                      aria-label="Start Live Voice and Camera mode"
                    >
                      <AudioLines className="w-[18px] h-[18px] shrink-0" />
                    </motion.button>
                  )}
                </AnimatePresence>
              </div>
            </form>

            {/* Expanded Composer Overlay (~60% viewport height) */}
            <AnimatePresence>
              {isComposerExpanded && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.15 }}
                  onClick={() => {
                    setIsComposerExpanded(false);
                    setTimeout(() => inlineTextareaRef.current?.focus(), 40);
                  }}
                  className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-950/50 backdrop-blur-[2px]"
                  role="dialog"
                  aria-modal="true"
                  aria-label="Expanded chat composer"
                >
                  <motion.form
                    initial={{ opacity: 0, scale: 0.98, y: 10 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.98, y: 10 }}
                    transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                    onClick={(e) => e.stopPropagation()}
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleChatSubmit();
                    }}
                    className="w-full max-w-3xl h-[60vh] min-h-[340px] max-h-[680px] flex flex-col bg-white dark:bg-[#262624] border border-slate-200 dark:border-[#3A3835] rounded-2xl shadow-2xl p-3 sm:p-4"
                  >
                    <div className="flex-1 min-h-0 relative flex flex-col">
                      <button
                        id="imbris-composer-collapse-btn"
                        type="button"
                        onClick={() => {
                          setIsComposerExpanded(false);
                          setTimeout(() => inlineTextareaRef.current?.focus(), 40);
                        }}
                        className="absolute top-0 right-0 z-10 p-2 min-w-[40px] min-h-[40px] rounded-xl text-slate-400 hover:text-[#C96A3D] hover:bg-slate-100 dark:hover:bg-[#302F2C]/70 transition-colors flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C96A3D]"
                        title="Collapse composer (Esc)"
                        aria-label="Collapse composer"
                      >
                        <Minimize2 className="w-4 h-4" />
                      </button>

                      <textarea
                        ref={expandedTextareaRef}
                        id="imbris-expanded-chat-input"
                        value={inputPrompt}
                        onChange={(e) => {
                          setInputPrompt(e.target.value);
                          handleUserTyping();
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            handleChatSubmit();
                          }
                        }}
                        disabled={isSharedSession && sharedRole === "viewer"}
                        placeholder="Write or paste your detailed prompt..."
                        className="flex-1 w-full h-full bg-transparent outline-none resize-none pr-12 pt-1 text-[14px] leading-relaxed text-[#14213D] dark:text-white placeholder:text-slate-400 scrollbar-thin disabled:opacity-60 disabled:cursor-not-allowed"
                      />
                    </div>

                    <div className="pt-3 mt-2 border-t border-slate-100 dark:border-[#3A3835]/70 flex items-center justify-between gap-3 shrink-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <button
                          type="button"
                          onClick={() => {
                            setIsComposerExpanded(false);
                            setTimeout(() => setShowUploadOptions(true), 50);
                          }}
                          className="p-2 min-w-[40px] min-h-[40px] rounded-xl text-slate-400 hover:text-[#C96A3D] hover:bg-slate-100 dark:hover:bg-[#302F2C]/60 transition-colors flex items-center justify-center cursor-pointer"
                          title="Open tools & attachments"
                          aria-label="Open tools and attachments"
                        >
                          <Plus className="w-5 h-5" />
                        </button>
                        <div className="text-[11.5px] text-slate-500 dark:text-[#A8A49B] truncate tabular-nums">
                          <span>{inputPrompt.length} chars</span>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span className="hidden sm:inline">Shift+Enter for new line · Esc to collapse</span>
                          <span className="sm:hidden">Esc to collapse</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <PersonaChipSelector
                          personas={personas}
                          activePersona={activePersona}
                          onSelect={(p) => handleSelectPersona(p)}
                          onManage={() => {
                            setIsComposerExpanded(false);
                            setWorkspacesTab("personas");
                            setIsWorkspacesOpen(true);
                          }}
                          disabled={isSharedSession && sharedRole === "viewer"}
                        />
                        <ReasoningEffortSelector
                          value={routingProfile}
                          onChange={handleChangeRoutingProfile}
                          disabled={isSharedSession && sharedRole === "viewer"}
                        />

                        <button
                          type="button"
                          onClick={toggleListening}
                          className={`w-9 h-9 rounded-full transition-colors flex items-center justify-center cursor-pointer ${
                            voiceState === "listening"
                              ? "bg-rose-500/15 text-rose-500"
                              : "text-slate-500 dark:text-slate-300 hover:text-[#C96A3D] hover:bg-slate-100 dark:hover:bg-[#302F2C]/60"
                          }`}
                          title={!speechSupported ? "Voice input (opens Live Voice)" : "Voice input"}
                          aria-label={!speechSupported ? "Open Live Voice input" : "Voice input"}
                        >
                          <Mic className="w-[18px] h-[18px]" />
                        </button>

                        {isLoading || isGenerating ? (
                          <button
                            type="button"
                            onClick={handleStopGenerating}
                            className="w-9 h-9 bg-red-600 hover:bg-red-700 text-white rounded-full transition-colors flex items-center justify-center cursor-pointer shrink-0"
                            title="Stop generating"
                            aria-label="Stop generating"
                          >
                            <Square className="w-3.5 h-3.5 fill-current text-white" />
                          </button>
                        ) : inputPrompt.trim() || attachment ? (
                          <button
                            type="submit"
                            disabled={isSharedSession && sharedRole === "viewer"}
                            className="w-9 h-9 bg-[#C96A3D] hover:bg-[#b55c32] text-white rounded-full transition-all disabled:opacity-40 cursor-pointer flex items-center justify-center shrink-0"
                            title="Send message"
                            aria-label="Send message"
                          >
                            <ArrowUp className="w-[18px] h-[18px] stroke-[2.25]" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isSharedSession && sharedRole === "viewer"}
                            onClick={() => {
                              setIsComposerExpanded(false);
                              setIsLiveVoiceOpen(true);
                            }}
                            className="w-9 h-9 bg-[#C96A3D] hover:bg-[#b55c32] text-white rounded-full transition-all disabled:opacity-40 cursor-pointer flex items-center justify-center shrink-0"
                            title="Live Voice & Camera"
                            aria-label="Start Live Voice and Camera mode"
                          >
                            <AudioLines className="w-[18px] h-[18px]" />
                          </button>
                        )}
                      </div>
                    </div>
                  </motion.form>
                </motion.div>
              )}
            </AnimatePresence>

            </div>
          </div>
              </div>

              {/* Desktop Split-Pane Canvas Workspace */}
              {isCanvasOpen && activeCanvasArtifact && (
                <aside className="hidden lg:flex lg:flex-col flex-1 min-w-0 min-h-0 h-full overflow-hidden">
                  <Suspense fallback={LazyPanelFallback}>
                    <CanvasWorkspace
                      artifact={activeCanvasArtifact}
                      artifacts={canvasArtifacts}
                      theme={settings.theme}
                      isExpanded={isCanvasExpanded}
                      isBusy={isLoading || isGenerating}
                      onSelectArtifact={setActiveCanvasArtifactId}
                      onUpdateCode={handleUpdateCanvasCode}
                      onResetCode={handleResetCanvasCode}
                      onToggleExpand={() => setIsCanvasExpanded((prev) => !prev)}
                      onClose={() => {
                        setIsCanvasOpen(false);
                        setIsCanvasExpanded(false);
                      }}
                      onRequestAiEdit={handleRequestCanvasAiEdit}
                      onRequestAiFix={handleRequestCanvasAiFix}
                      onRestoreVersion={handleRestoreCanvasVersion}
                      onExportToPdf={(art) =>
                        setActivePdfStudio({
                          doc: parseMarkdownToPdfDocument(art.code, {
                            layout: pdfOptions.layout,
                            accent: pdfOptions.accent,
                          }),
                        })
                      }
                    />
                  </Suspense>
                </aside>
              )}

              {/* Mobile & Tablet (< lg) Full-Height Canvas Sheet */}
              {isCanvasOpen && activeCanvasArtifact && (
                <div
                  className="fixed inset-0 z-50 lg:hidden flex flex-col bg-white dark:bg-[#1A1918]"
                  style={{ paddingTop: "env(safe-area-inset-top)" }}
                >
                  <Suspense fallback={LazyPanelFallback}>
                    <CanvasWorkspace
                      artifact={activeCanvasArtifact}
                      artifacts={canvasArtifacts}
                      theme={settings.theme}
                      isExpanded={false}
                      isBusy={isLoading || isGenerating}
                      onSelectArtifact={setActiveCanvasArtifactId}
                      onUpdateCode={handleUpdateCanvasCode}
                      onResetCode={handleResetCanvasCode}
                      onToggleExpand={() => {}}
                      onClose={() => {
                        setIsCanvasOpen(false);
                        setIsCanvasExpanded(false);
                      }}
                      onRequestAiEdit={handleRequestCanvasAiEdit}
                      onRequestAiFix={handleRequestCanvasAiFix}
                      onRestoreVersion={handleRestoreCanvasVersion}
                      onExportToPdf={(art) =>
                        setActivePdfStudio({
                          doc: parseMarkdownToPdfDocument(art.code, {
                            layout: pdfOptions.layout,
                            accent: pdfOptions.accent,
                          }),
                        })
                      }
                    />
                  </Suspense>
                </div>
              )}

              {/* Shared Chat Files & Media Drawer */}
              <ChatContentDrawer
                isOpen={isContentDrawerOpen && currentView === "chat"}
                onClose={() => setIsContentDrawerOpen(false)}
                session={activeSession}
                onSaveToSpace={(item) =>
                  setSaveToSpaceRequest({
                    title: item.title,
                    content: item.content,
                    type: item.type,
                  })
                }
              />
            </div>
          )}

          {/* Isolated Ephemeral Incognito Workspace */}
          <AnimatePresence>
            {isIncognitoOpen && (
              <Suspense fallback={LazyPanelFallback}>
                <IncognitoWorkspace
                  user={user}
                  onExit={() => setIsIncognitoOpen(false)}
                />
              </Suspense>
            )}
          </AnimatePresence>

          {/* View / Edit Pasted Draft Card Modal */}
          {editingPastedDraft && (
            <Suspense fallback={null}>
              <PastedSnippetModal
                snippet={editingPastedDraft}
                editable
                onSave={(id, nextContent) => {
                  setPastedDrafts((prev) =>
                    prev.map((item) =>
                      item.id === id ? buildPastedSnippet(nextContent, id) : item
                    )
                  );
                }}
                onClose={() => setEditingPastedDraft(null)}
              />
            </Suspense>
          )}

          {/* Slash Command Prompt Library Modal (Synced) */}
          {isPromptLibraryOpen && (
            <Suspense fallback={null}>
              <PromptLibraryModal
                isOpen={isPromptLibraryOpen}
                onClose={() => setIsPromptLibraryOpen(false)}
                customPrompts={customPrompts}
                isGuest={!user || Boolean(user.isGuest)}
                syncStatusText={promptSyncStatus}
                onSavePrompts={handleSaveCustomPrompts}
                onInsertPrompt={handleSelectSlashPrompt}
              />
            </Suspense>
          )}

          {/* Writing Styles & Custom Tone Cloning Modal */}
          {isStyleModalOpen && (
            <Suspense fallback={null}>
              <WritingStyleModal
                isOpen={isStyleModalOpen}
                onClose={() => setIsStyleModalOpen(false)}
                activePreset={writingStylePreset}
                activeCustomStyleId={activeCustomStyleId}
                customStyles={customWritingStyles}
                onSelectPreset={handleSelectWritingStyle}
                onSaveCustomStyles={handleSaveCustomStyles}
              />
            </Suspense>
          )}

          {/* Hands-Free Live Voice & Camera Conversation Mode */}
          {isLiveVoiceOpen && (
            <Suspense fallback={null}>
              <LiveVoiceCameraModal
                isOpen={isLiveVoiceOpen}
                onClose={() => setIsLiveVoiceOpen(false)}
                userId={user?.uid}
                userEmail={user?.email}
                voiceId={settings.voiceSetting}
                voiceLanguage={settings.voiceLanguage}
                voiceSpeed={settings.voiceSpeed}
                onChangeVoice={(nextVoiceId) => handleUpdateSettings({ voiceSetting: nextVoiceId })}
                onChangeLanguage={(nextLanguage) => handleUpdateSettings({ voiceLanguage: nextLanguage })}
                onLogTurn={(userText, aiText, imageDataUrl) => {
                  const targetChatId = activeSessionId;
                  if (!targetChatId) return;
                  const nowMs = Date.now();
                  const liveUserMsg: Message = {
                    id: `live-u-${nowMs}`,
                    role: "user",
                    content: userText,
                    timestamp: new Date(nowMs).toISOString(),
                    attachment: imageDataUrl
                      ? {
                          name: "live-camera.jpg",
                          type: "image",
                          size: `${Math.max(1, Math.round((imageDataUrl.length * 0.75) / 1024))} KB`,
                          dataUrl: imageDataUrl,
                        }
                      : undefined,
                  };
                  const liveAiMsg: Message = {
                    id: `live-a-${nowMs + 1}`,
                    role: "assistant",
                    content: aiText,
                    timestamp: new Date(nowMs + 1).toISOString(),
                    engineId: "core",
                    routingTierUsed: "fast",
                  };
                  setSessions((prev) =>
                    prev.map((s) =>
                      s.id === targetChatId
                        ? {
                            ...s,
                            messages: [...s.messages, liveUserMsg, liveAiMsg],
                            updatedAt: new Date(nowMs + 1).toISOString(),
                          }
                        : s
                    )
                  );
                  syncMessageSummaryToSupabase(targetChatId, liveUserMsg);
                  syncMessageSummaryToSupabase(targetChatId, liveAiMsg);
                }}
              />
            </Suspense>
          )}

          {/* Save Message or Drawer Document to Project Space Modal */}
          <SaveToSpaceModal
            request={saveToSpaceRequest}
            spaces={spaces}
            activeSpaceId={activeSession?.spaceId}
            onClose={() => setSaveToSpaceRequest(null)}
            onConfirm={handleConfirmSaveToSpace}
            onCreateNewSpace={() => {
              setEditingSpace(null);
              setIsSpaceModalOpen(true);
            }}
          />

          {/* Premium Undo Toast Notification */}
          <AnimatePresence>
            {undoToast && (
              <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[100] w-full max-w-sm px-4">
                <motion.div
                  initial={{ opacity: 0, y: 50, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 20, scale: 0.95 }}
                  className="flex items-center justify-between gap-3 p-4 bg-slate-900/95 dark:bg-[#1A1918]/95 text-white rounded-2xl shadow-2xl border border-slate-800 backdrop-blur-md"
                >
                  <span className="text-xs font-medium text-slate-200">{undoToast.message}</span>
                  {undoToast.actionLabel && (
                    <button
                      onClick={() => {
                        undoToast.action();
                        setUndoToast(null);
                      }}
                      className="px-3 py-1.5 bg-[#C96A3D] hover:bg-[#b05d33] text-white text-[11px] font-black uppercase tracking-wider rounded-xl transition-colors cursor-pointer shrink-0"
                    >
                      {undoToast.actionLabel}
                    </button>
                  )}
                </motion.div>
              </div>
            )}
          </AnimatePresence>

        </main>
      </div>

      {/* Auth Modal Modal */}
      <AuthModal
        isOpen={showAuth}
        onClose={() => setShowAuth(false)}
        onSuccess={handleAuthSuccess}
      />

      {/* Settings Modal */}
      {showSettings && (
        <Suspense fallback={null}>
          <SettingsModal
            isOpen={showSettings}
        onClose={() => {
          setShowSettings(false);
          setSettingsFocusSection(null);
        }}
        settings={settings}
        user={user}
        onUpdateSettings={handleUpdateSettings}
        onUpdateUser={handleUpdateUser}
        onClearChats={handleClearChats}
        permissions={permissions}
        onUpdatePermissions={(newPerms) => {
          setPermissions(newPerms);
          safeStorage.setItem("nexa-device-permissions", JSON.stringify(newPerms));
        }}
        onLogout={handleLogout}
        onOpenFeedback={() => {
          setShowSettings(false);
          setSettingsFocusSection(null);
          setIsFeedbackOpen(true);
        }}
        onOpenAuth={() => setShowAuth(true)}
        focusSection={settingsFocusSection}
        sessions={sessions}
        deletedSessions={deletedSessions}
        searchHistory={searchHistory}
        onSelectSession={(id) => {
          setActiveSessionId(id);
          setCurrentView("chat");
        }}
        onRestoreArchivedSession={(id) => handleToggleArchive(id)}
        onDeleteArchivedSession={(id) => handleDeleteSession(id)}
        onRestoreDeletedSession={handleRestoreSession}
        onDeleteDeletedSessionForever={handleDeleteSessionForever}
        onEmptyRecycleBin={handleEmptyAllRecentlyDeleted}
        onRefreshDeletedChats={() => loadDeletedChats()}
        onDeleteSearchQuery={handleDeleteSearchQuery}
        onClearSearchHistory={handleClearSearchHistory}
        onFilterChatsFromSearch={(query) => {
          handleAddSearchQuery(query);
          setShowSettings(false);
          setSettingsFocusSection(null);
          setSearchModalSeed({ query, nonce: Date.now() });
          setIsSearchModalOpen(true);
        }}
        onReRunSearchQuery={(query) => {
          handleAddSearchQuery(query);
          setShowSettings(false);
          setSettingsFocusSection(null);
          setCurrentView("chat");
          handleChatSubmit(query);
        }}
        onOpenPremium={() => {
          setShowSettings(false);
          setSettingsFocusSection(null);
          setPremiumSource("settings");
          setShowPremium(true);
        }}
      />
        </Suspense>
      )}

      {showAboutModal && (
        <Suspense fallback={null}>
          <AboutModal
            isOpen={showAboutModal}
            onClose={() => setShowAboutModal(false)}
            onOpenFeedback={() => setIsFeedbackOpen(true)}
          />
        </Suspense>
      )}

      {isSearchModalOpen && (
        <Suspense fallback={null}>
          <ChatSearchModal
            isOpen={isSearchModalOpen}
            sessions={sessions}
            activeSessionId={activeSessionId}
            seedQuery={searchModalSeed}
            onClose={() => setIsSearchModalOpen(false)}
            onSelectSession={(id) => {
              setActiveSessionId(id);
              setCurrentView("chat");
              setIsMobileSidebarOpen(false);
            }}
            onRecordSearchQuery={handleAddSearchQuery}
          />
        </Suspense>
      )}

      {isSpaceModalOpen && (
        <Suspense fallback={null}>
          <SpaceModal
            isOpen={isSpaceModalOpen}
            editingSpace={editingSpace}
            onClose={() => {
              setIsSpaceModalOpen(false);
              setEditingSpace(null);
            }}
            onSave={handleSaveSpace}
            onDelete={handleDeleteSpace}
          />
        </Suspense>
      )}

      {isMemoryModalOpen && (
        <Suspense fallback={null}>
          <MemoryManagerModal
            isOpen={isMemoryModalOpen}
            onClose={() => setIsMemoryModalOpen(false)}
            memories={memories}
            onAddMemory={handleAddMemory}
            onUpdateMemory={handleUpdateMemory}
            onDeleteMemory={handleDeleteMemory}
            legacyPersonalizationNotes={settings.personalizationNotes}
            onImportLegacyNotes={() => {
              if (settings.personalizationNotes?.trim()) {
                handleAddMemory(
                  settings.personalizationNotes.trim(),
                  inferMemoryCategory(settings.personalizationNotes),
                  "manual"
                );
                setCustomToast({
                  title: "Notes Imported",
                  message: "Your settings notes are now saved in Cross-Chat Memory.",
                  type: "success",
                });
              }
            }}
            autoMemoryEnabled={settings.autoMemoryEnabled !== false}
            onToggleAutoMemory={(enabled) =>
              setSettings((prev) => ({ ...prev, autoMemoryEnabled: enabled }))
            }
            onOrganizeNow={handleOrganizeMemoriesNow}
            isOrganizing={isOrganizingMemory}
          />
        </Suspense>
      )}

      {isWorkspacesOpen && (
        <Suspense fallback={null}>
          <WorkspacesHubModal
            isOpen={isWorkspacesOpen}
            initialTab={workspacesTab}
            onClose={() => setIsWorkspacesOpen(false)}
            spaces={spaces}
            activeSpaceId={activeSpaceFilterId}
            onOpenWorkspace={handleOpenWorkspaceItem}
            onOpenMarkdownDeliverable={handleOpenCoworkDeliverable}
            onUnreadCountChange={(count) => {
              setUnreadAutomationCount(count);
              lastUnreadAlertCountRef.current = count;
            }}
            onNotice={(msg) =>
              setCustomToast({
                title: "Workspace",
                message: msg,
                type: "success",
              })
            }
            personas={personas}
            activePersonaId={activePersonaId}
            onPersonasChange={setPersonas}
            onSelectPersona={(persona) => {
              handleSelectPersona(persona);
              if (persona) {
                setCustomToast({
                  title: "Persona Active",
                  message: `Now chatting with ${persona.name}.`,
                  type: "success",
                });
              }
            }}
            onAskCoach={(prompt) => {
              setInputPrompt(prompt);
              inlineTextareaRef.current?.focus();
            }}
          />
        </Suspense>
      )}

      {/* Premium Waitlist Modal */}
      {showPremium && (
        <Suspense fallback={null}>
          <PremiumModal
            isOpen={showPremium}
            onClose={() => {
              setShowPremium(false);
              setPremiumFeatureContext("general");
            }}
            user={user}
            source={premiumSource}
            featureContext={premiumFeatureContext}
            onOpenAuth={() => setShowAuth(true)}
          />
        </Suspense>
      )}

      {/* Camera Capture Modal */}
      {showCamera && (
        <Suspense fallback={null}>
          <CameraModal
            isOpen={showCamera}
            onClose={() => setShowCamera(false)}
            onCapture={(file) => setAttachment(file)}
          />
        </Suspense>
      )}

      {/* Permissions Popout Modal */}
      {showPermissionsModal && (
        <Suspense fallback={null}>
          <PermissionsModal
            isOpen={showPermissionsModal}
            onClose={() => {
              setShowPermissionsModal(false);
              setPendingUploadFile(null);
              setPendingCameraTrigger(false);
              setPendingMicrophoneTrigger(false);
            }}
            onGrantComplete={handleGrantComplete}
            initialStates={permissions}
          />
        </Suspense>
      )}

      {/* Admin Unlock Key Modal */}
      {showAdminUnlock && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-slate-900/60 dark:bg-black/80 backdrop-blur-md">
          <motion.div
            animate={isShaking ? { x: [-10, 10, -8, 8, -5, 5, -2, 2, 0] } : { x: 0 }}
            transition={{ duration: 0.4, ease: "easeInOut" }}
            onAnimationComplete={() => setIsShaking(false)}
            className="relative w-full max-w-sm p-6 bg-white dark:bg-[#262624] border border-slate-200 dark:border-[#3A3835] rounded-2xl shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-200"
          >
            <button
               onClick={() => setShowAdminUnlock(false)}
               aria-label="Close admin authentication dialog"
               className="absolute top-4 right-4 p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 bg-slate-50 dark:bg-slate-850 hover:bg-slate-100 dark:hover:bg-[#302F2C] rounded-full transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex flex-col items-center text-center space-y-2 mt-2">
              <div className="w-12 h-12 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 rounded-full flex items-center justify-center border border-indigo-100 dark:border-indigo-900/30">
                <Lock className="w-5 h-5 animate-pulse" />
              </div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {adminConfigured === false ? "Initialize Admin Console" : "Admin Console Authentication"}
              </h3>
              <p className="text-xs text-slate-400 max-w-xs leading-relaxed">
                {adminConfigured === false
                  ? "First-time setup: create a secure admin passcode (minimum 10 characters) to claim ownership of the Operations Monitor."
                  : "Unlock the Imbris Operations Monitor. Please input your secure admin passcode below."}
              </p>
            </div>

            {adminUnlockError && (
              <div className="p-2.5 rounded-xl bg-rose-500/10 text-rose-500 border border-rose-500/20 text-[11px] font-semibold">
                {adminUnlockError}
              </div>
            )}

            <form onSubmit={handleVerifyUnlockAdmin} className="space-y-4 pt-1">
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest block">
                  {adminConfigured === false ? "New Admin Passcode (Min 10 Chars)" : "Secure Admin Passkey"}
                </label>
                <input
                  type="password"
                  placeholder={adminConfigured === false ? "Create strong passcode" : "Enter Passkey"}
                  value={adminUnlockKey}
                  onChange={(e) => setAdminUnlockKey(e.target.value)}
                  disabled={adminUnlockLoading}
                  className="w-full text-xs py-3 px-4 rounded-xl border border-slate-200 dark:border-[#3A3835] bg-white dark:bg-[#262624] focus:border-indigo-500 outline-none text-[#14213D] dark:text-white font-mono placeholder:text-slate-350 dark:placeholder:text-slate-600 transition-all focus:ring-2 focus:ring-indigo-500/10"
                  autoFocus
                />
              </div>

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAdminUnlock(false)}
                  disabled={adminUnlockLoading}
                  className="flex-1 py-2.5 text-xs font-bold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 bg-slate-50 dark:bg-slate-850 border border-slate-100 dark:border-[#3A3835] hover:bg-slate-100 dark:hover:bg-[#302F2C] rounded-xl transition-all active:scale-98 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={adminUnlockLoading}
                  className="flex-1 py-2.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 rounded-xl transition-all shadow-md active:scale-98 cursor-pointer"
                >
                  {adminUnlockLoading ? "Verifying..." : adminConfigured === false ? "Save & Unlock" : "Verify Key"}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

      {showOnboarding && (
        <OnboardingTutorial
          activeMode={activeMode}
          showUploadOptions={showUploadOptions}
          setShowUploadOptions={setShowUploadOptions}
          onSelectMode={(mode) => setActiveMode(mode)}
          onSetEngineOverride={(engine) => {
            setSessions((prev) =>
              prev.map((s) => (s.id === activeSessionId ? { ...s, selectedEngineId: engine as any } : s))
            );
          }}
          onStartNewChat={() => {
            const emptySession = sessions.find(
              (s) => s.messages.length === 0 && s.mode === "general"
            );
            if (emptySession) {
              setActiveSessionId(emptySession.id);
              setActiveMode("general");
            } else {
              handleNewSession("general");
            }
          }}
          onComplete={() => setShowOnboarding(false)}
        />
      )}

      {/* Gamification Achievements Unlock Celebration Toast */}
      <AnimatePresence>
        {unlockedBadgesToast && (
          <motion.div
            initial={{ opacity: 0, y: 50, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 30, scale: 0.95 }}
            className="fixed bottom-6 right-6 z-55 max-w-sm w-full bg-slate-900 border border-[#C96A3D] rounded-2xl p-4 shadow-xl text-white flex items-start gap-3 select-none"
            id="nexa-gamification-achievement-toast"
          >
            <div className="p-3 bg-[#C96A3D]/20 rounded-xl flex items-center justify-center shrink-0 border border-[#C96A3D]/30 shadow-[0_0_12px_rgba(201,106,61,0.3)] animate-bounce">
              <Trophy className="w-6 h-6 text-amber-400" />
            </div>
            
            <div className="space-y-1 w-full text-left">
              <div className="flex justify-between items-start">
                <span className="text-[10px] font-black uppercase text-[#C96A3D] tracking-widest">
                  Achievement Unlocked!
                </span>
                <button
                  onClick={() => setUnlockedBadgesToast(null)}
                  className="text-slate-400 hover:text-white transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              
              <h5 className="font-extrabold text-sm">{unlockedBadgesToast.title}</h5>
              <p className="text-xs text-slate-300 leading-normal font-normal">
                {unlockedBadgesToast.description}
              </p>
              
              <div className="flex justify-between items-center text-[10px] bg-slate-800/80 px-2 py-1 rounded-md mt-2 font-bold">
                <span className="text-slate-450">BONUS AWARDED</span>
                <span className="text-emerald-400">+{unlockedBadgesToast.pointsAwarded} XP</span>
              </div>
            </div>
          </motion.div>
        )}

        {customToast && (
          <motion.div
            initial={{ opacity: 0, y: 50, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 30, scale: 0.95 }}
            className="fixed bottom-6 right-6 z-55 max-w-sm w-full bg-slate-900 border border-[#C96A3D]/80 rounded-2xl p-4 shadow-xl text-white flex items-start gap-3 select-none"
            id="nexa-custom-toast"
          >
            <div className="p-3 bg-[#C96A3D]/20 rounded-xl flex items-center justify-center shrink-0 border border-[#C96A3D]/30 shadow-[0_0_12px_rgba(201,106,61,0.3)]">
              <AlertTriangle className="w-6 h-6 text-amber-500 animate-pulse" />
            </div>
            
            <div className="space-y-1 w-full text-left">
              <div className="flex justify-between items-start">
                <span className="text-[10px] font-black uppercase text-[#C96A3D] tracking-widest">
                  {customToast.title}
                </span>
                <button
                  onClick={() => setCustomToast(null)}
                  className="text-slate-400 hover:text-white transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              
              <h5 className="font-extrabold text-xs">{customToast.message}</h5>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modern Glassmorphic Feedback Modal */}
      {isFeedbackOpen && (
        <Suspense fallback={null}>
          <FeedbackModal
            isOpen={isFeedbackOpen}
            onClose={() => setIsFeedbackOpen(false)}
            user={user}
          />
        </Suspense>
      )}

      {/* Real-time Collaborative Shared Conversations Modals */}
      {showShareModal && (
        <Suspense fallback={null}>
          <ShareModal
            isOpen={showShareModal}
            onClose={() => setShowShareModal(false)}
            chatId={activeSessionId || activeSession?.id || "session-default"}
            userEmail={user?.email || "guest@nexa.ai"}
            userName={user?.fullName || "Guest Collaborator"}
            sessionTitle={activeSession?.title}
            messages={activeSession?.messages}
            onShareEnabled={(newConfig) => {
              console.log("[Nexa App] Collaborative sharing enabled from modal:", newConfig);
              setIsSharedSession(true);
              setSharedRole('owner');
              setSharedParticipants(newConfig.participants || []);
            }}
          />
        </Suspense>
      )}

      {showJoinModal && (
        <Suspense fallback={null}>
          <JoinModal
            isOpen={showJoinModal}
        onClose={() => setShowJoinModal(false)}
        userEmail={user?.email || "guest@nexa.ai"}
        userName={user?.fullName || "Guest Collaborator"}
        initialToken={joinTokenInput}
        onJoinSuccess={async (joinedChatId) => {
          console.log("[Nexa App] Joined shared session via modal. chatId:", joinedChatId);
          isJoiningSharedRef.current = true;
          
          console.log("[Join Debug] [JoinModal] Joined Chat ID:", joinedChatId);
          console.log("[Join Debug] [JoinModal] activeConversationId before join:", activeSessionIdRef.current, "state:", activeSessionId);
          
          try {
            const effectiveEmail = user?.email || "guest@nexa.ai";
            // Trigger diagnostic log for verification
            diagnoseSharedSessionFetch(joinedChatId, effectiveEmail, sessionsRef.current, joinedChatId);

            const res = await safeFetchJson(`/api/share/session/${joinedChatId}?email=${encodeURIComponent(effectiveEmail)}`);
            const sbMessages = await fetchMessagesFromSupabase(joinedChatId);

            let sessionTitle = "Collaborative Conversation";
            let apiMessages: Message[] = [];

            if (res.data && res.data.success && res.data.session) {
              if (res.data.session.title) sessionTitle = res.data.session.title;
              if (Array.isArray(res.data.session.messages)) apiMessages = res.data.session.messages;
            }

            const msgMap = new Map<string, Message>();
            sbMessages.forEach((m) => msgMap.set(m.id, m));
            apiMessages.forEach((m) => msgMap.set(m.id, m));

            let combinedMessages = Array.from(msgMap.values());
            combinedMessages.sort((a, b) => {
              const getTime = (m: Message) => {
                if (m.timestamp) {
                  const parsed = Date.parse(m.timestamp);
                  if (!isNaN(parsed)) return parsed;
                }
                const match = m.id.match(/\d+/);
                return match ? parseInt(match[0], 10) : 0;
              };
              return getTime(a) - getTime(b);
            });

            console.log("[Join Debug] [JoinModal] Messages fetched count:", combinedMessages.length);

            let updatedList: ChatSession[] = [];
            setSessions((prev) => {
              const existingIdx = prev.findIndex((s) => s.id === joinedChatId);
              if (existingIdx !== -1) {
                updatedList = [...prev];
                updatedList[existingIdx] = {
                  ...updatedList[existingIdx],
                  title: sessionTitle,
                  messages: combinedMessages.length > 0 ? combinedMessages : updatedList[existingIdx].messages,
                  isShared: true
                };
              } else {
                const newSession = {
                  id: joinedChatId,
                  title: sessionTitle,
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                  messages: combinedMessages,
                  isPinned: false,
                  mode: "general" as const,
                  userEmail: effectiveEmail,
                  isShared: true
                };
                updatedList = [newSession, ...prev];
              }
              sessionsRef.current = updatedList;
              return updatedList;
            });

            // Synchronously persist joined session to safeStorage so Guest/loadChats background tasks do not wipe it
            const uidKey = user?.isGuest ? "guest@nexa.ai" : (user?.uid || "guest@nexa.ai");
            try {
              if (updatedList.length > 0) {
                safeStorage.setItem(`nexa_sessions_${uidKey}`, JSON.stringify(updatedList));
                safeStorage.setItem("nexa_sessions", JSON.stringify(updatedList));
                safeStorage.setItem("nexa_sessions_guest@nexa.ai", JSON.stringify(updatedList));
              }
              safeStorage.setItem(`nexa_active_session_id_${uidKey}`, joinedChatId);
              safeStorage.setItem("nexa_active_session_id", joinedChatId);
              safeStorage.setItem("nexa_active_session_id_guest@nexa.ai", joinedChatId);
            } catch (e) {
              console.warn("[Join Debug] safeStorage synchronous persist error in JoinModal:", e);
            }

            setIsSharedSession(true);
            if (res.data && res.data.role) {
              setSharedRole(res.data.role);
            }
            if (res.data && res.data.config?.participants) {
              setSharedParticipants(res.data.config.participants);
            }
          } catch (err) {
            console.error("[Nexa App] Error loading joined session details:", err);
          } finally {
            setTimeout(() => {
              isJoiningSharedRef.current = false;
            }, 500);
          }

          activeSessionIdRef.current = joinedChatId;
          setActiveSessionId(joinedChatId);
          setCurrentView("chat");

          console.log("[Join Debug] [JoinModal] activeConversationId after join:", joinedChatId);
          console.log("[Join Debug] [JoinModal] selectedConversationId:", joinedChatId, "Current route/view:", "chat");
          playUiSound("success");
        }}
      />
        </Suspense>
      )}

      {/* Lazy-loaded Imbris PDF Studio Modal */}
      {activePdfStudio && (
        <Suspense fallback={null}>
          <PdfStudioModal
            document={activePdfStudio.doc}
            onClose={() => setActivePdfStudio(null)}
            onUpdateDocument={(next) => {
              const targetMsgId = activePdfStudio.messageId;
              setActivePdfStudio((prev) => (prev ? { ...prev, doc: next } : null));
              if (targetMsgId && activeSessionId) {
                setSessions((prev) =>
                  prev.map((s) =>
                    s.id === activeSessionId
                      ? {
                          ...s,
                          messages: s.messages.map((m) =>
                            m.id === targetMsgId ? { ...m, pdfDocument: next } : m
                          ),
                        }
                      : s
                  )
                );
              }
            }}
          />
        </Suspense>
      )}

      {/* Background Task Completion Toast (when user switched chats) */}
      <AnimatePresence>
        {backgroundAlertToast && (
          <motion.div
            initial={{ opacity: 0, y: -12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12, scale: 0.98 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            role="status"
            aria-live="polite"
            className="fixed top-4 right-4 z-[90] w-[min(360px,calc(100vw-2rem))] rounded-xl border border-[#C96A3D]/40 bg-white/95 dark:bg-[#262624]/95 backdrop-blur-md shadow-xl p-3.5 text-left"
          >
            <div className="flex items-start gap-2.5">
              <CheckCircle className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-semibold text-slate-900 dark:text-white truncate">
                  {backgroundAlertToast.title}
                </div>
                <p className="mt-0.5 text-[11.5px] text-slate-500 dark:text-[#A8A49B] line-clamp-2 leading-snug">
                  {backgroundAlertToast.preview}
                </p>
                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      activeSessionIdRef.current = backgroundAlertToast.sessionId;
                      setActiveSessionId(backgroundAlertToast.sessionId);
                      setCurrentView("chat");
                      setBackgroundAlertToast(null);
                      unreadTabAlertsRef.current = 0;
                      clearUnreadTabAlertTitle();
                    }}
                    className="px-2.5 py-1 rounded-lg bg-[#C96A3D] hover:bg-[#b55c32] text-white text-[11.5px] font-medium transition-colors cursor-pointer"
                  >
                    View reply
                  </button>
                  <button
                    type="button"
                    onClick={() => setBackgroundAlertToast(null)}
                    className="px-2 py-1 rounded-lg text-slate-500 hover:text-slate-800 dark:text-[#A8A49B] dark:hover:text-white text-[11.5px] font-medium cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBackgroundAlertToast(null)}
                aria-label="Dismiss completion alert"
                className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Vercel Analytics tracking tag */}
      <Analytics />

    </div>
  );
}
