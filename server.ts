/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express from "express";
import path from "path";
import fs from "fs";
import { createServer as createViteServer } from "vite";
import dotenv from "dotenv";
import nodemailer from "nodemailer";
import { WebSocketServer, WebSocket } from "ws";
import { createClient } from "@supabase/supabase-js";
import { getProviderAvailability } from "./server/aiProvider.js";
import { providerRegistry } from "./server/providerRegistry.js";
import { handleChatRequest, handleGenerateTitleRequest } from "./server/chatService.js";
import { handleTtsRequest } from "./server/ttsService.js";
import { handleAudioOverviewRequest } from "./server/audioOverviewService.js";
import { attachLiveAudioSession } from "./server/liveAudioBridge.js";
import {
  generateIdeCodingPlan,
  getIdeAgentCapabilities,
  handleIdeWebSearch,
} from "./server/ideAgentBridge.js";
import { createWorkspaceRouter } from "./server/workspaceRoutes.js";
import { resolveWorkspaceOwner } from "./server/workspaceStore.js";
import { startAutomationScheduler } from "./server/automationEngine.js";
import {
  createSharedPreview,
  getSharedPreviewById,
  inlinePreviewAssetsFromDisk,
  renderSharedPreviewViewerHtml,
  sanitizeDownloadFilename,
} from "./server/previewShareStore.js";
import { getPreviewAssetById } from "./server/scenePhotoPipeline.js";
import {
  createSharedPdf,
  getSharedPdfById,
  getSharedPdfFilePath,
  renderSharedPdfViewerHtml,
  sanitizePdfDownloadName,
} from "./server/pdfShareStore.js";
import { generateImageToVideoPlanWithAI } from "./server/videoStoryboardBuilder.js";
import { generateImbrisNeuralImage } from "./server/imbrisImageEngine.js";
import { regenerateCinematicBeat } from "./server/imbrisVideoEngine.js";
import { rewriteReelSceneWithAI } from "./server/imbrisReelsEngine.js";
import {
  applyApiCorsAndOriginGuard,
  applySecurityHeadersMiddleware,
  claimInitialAdminPasscode,
  createLocalUserToken,
  createRequireAdminMiddleware,
  generateCryptoAccessCode,
  generateCryptoFeedbackId,
  generateCryptoShareToken,
  getAdminConfigStatus,
  hashPasswordScrypt,
  isOriginAllowed,
  isValidChatId,
  isValidEmail,
  isValidFeedbackStatus,
  normalizeEmail,
  redactSensitiveText,
  sanitizeEmailHeaderValue,
  sanitizePostgrestFilterValue,
  validateFeedbackSubmission,
  verifyAdminPasscode,
  verifyPasswordScrypt,
  verifyRequestAuth,
} from "./server/security.js";
import { createRateLimiter, getClientIp } from "./server/rateLimit.js";

dotenv.config();
const initialProviders = getProviderAvailability();
console.info(
  `[Nexa Server] AI Providers -> Gemini: ${initialProviders.gemini ? "configured" : "missing"}, Groq Backup: ${initialProviders.groq ? "configured" : "missing"}, OpenRouter Backup: ${initialProviders.openrouter ? "configured" : "missing"}, Anthropic: ${initialProviders.anthropic ? "configured" : "missing"}`
);

// Helper to detect transient network/DNS fetch errors from Supabase client
function isSupabaseNetworkError(err: any): boolean {
  if (!err) return false;
  const msg = String(err?.message || err || "").toLowerCase();
  const details = String(err?.details || "").toLowerCase();
  return (
    msg.includes("fetch failed") ||
    msg.includes("enotfound") ||
    msg.includes("econnrefused") ||
    msg.includes("etimedout") ||
    msg.includes("network") ||
    details.includes("enotfound") ||
    details.includes("fetch failed")
  );
}

// Helper to get Supabase Client lazily on server-side with offline cooldown
let supabaseServerClient: any = null;
let supabaseOfflineUntil = 0;

function markSupabaseOffline(cooldownMs: number = 5 * 60 * 1000) {
  supabaseOfflineUntil = Date.now() + cooldownMs;
}

function getSupabaseServer(): any {
  if (Date.now() < supabaseOfflineUntil) {
    return null;
  }
  if (!supabaseServerClient) {
    const url = (process.env.VITE_SUPABASE_URL || "https://pfblkhotgrsabagnyxgn.supabase.co").trim();
    const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || "").trim();
    if (url && anonKey) {
      supabaseServerClient = createClient(url, anonKey);
      console.log("[Nexa Server] Supabase server-side client initialized successfully.");
    } else {
      console.info("[Nexa Server] Supabase env credentials not configured; using local JSON persistence.");
    }
  }
  return supabaseServerClient;
}

// Unified AI generation (Gemini + Anthropic Claude) & chat routing live in ./server/aiProvider.ts and ./server/chatService.ts

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Respect first reverse proxy hop (Cloud Run / Vercel / Nginx) for accurate rate-limit IPs and HTTPS detection
  app.set("trust proxy", 1);

  // Block direct HTTP access to local runtime JSON databases or hidden env/git files
  app.use((req, res, next) => {
    const cleanPath = (req.path || "").toLowerCase();
    if (
      cleanPath === "/admin_credentials.json" ||
      cleanPath === "/users_db.json" ||
      cleanPath === "/feedback_db.json" ||
      cleanPath === "/shared_chats_db.json" ||
      cleanPath === "/shared_previews_db.json" ||
      cleanPath === "/shared_pdfs_db.json" ||
      cleanPath.startsWith("/shared_pdfs/") ||
      cleanPath.startsWith("/imbris_workspace_data/") ||
      cleanPath.includes("imbris_rag_db.json") ||
      cleanPath.includes("imbris_tasks_db.json") ||
      cleanPath.includes("imbris_cowork_db.json") ||
      cleanPath.includes("imbris_workspaces_db.json") ||
      cleanPath.startsWith("/.env") ||
      cleanPath.startsWith("/.git")
    ) {
      return res.status(404).json({ success: false, error: "Not found." });
    }
    next();
  });

  // Security headers across all routes
  app.use(applySecurityHeadersMiddleware);

  // Strict CORS and cross-origin CSRF guard on all API routes
  app.use("/api", applyApiCorsAndOriginGuard);

  // Scoped payload size limits (12MB only for AI chat / screenshot feedback; 15MB for Office/RAG uploads; 2MB default elsewhere)
  app.use("/api/chat", express.json({ limit: "12mb" }));
  app.use("/api/video", express.json({ limit: "12mb" }));
  app.use("/api/feedback", express.json({ limit: "12mb" }));
  app.use("/api/pdf", express.json({ limit: "6mb" }));
  app.use("/api/workspaces", express.json({ limit: "15mb" }));
  app.use("/api/rag", express.json({ limit: "15mb" }));
  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: true, limit: "2mb" }));

  // Rate limiters
  const chatLimiter = createRateLimiter({
    id: "chat",
    windowMs: 60 * 1000,
    maxRequests: 30,
    message: "Chat request rate limit exceeded. Please wait a moment before sending more messages.",
  });
  const titleLimiter = createRateLimiter({
    id: "title",
    windowMs: 60 * 1000,
    maxRequests: 45,
  });
  const ttsLimiter = createRateLimiter({
    id: "tts",
    windowMs: 60 * 1000,
    maxRequests: 35,
    message: "Too many voice playback requests. Please wait a moment.",
  });
  const feedbackWriteLimiter = createRateLimiter({
    id: "feedback-write",
    windowMs: 10 * 60 * 1000,
    maxRequests: 10,
  });
  const authLimiter = createRateLimiter({
    id: "auth",
    windowMs: 15 * 60 * 1000,
    maxRequests: 15,
    message: "Too many authentication attempts. Please try again in 15 minutes.",
  });
  const adminAuthLimiter = createRateLimiter({
    id: "admin-auth",
    windowMs: 15 * 60 * 1000,
    maxRequests: 10,
    message: "Too many admin verification attempts. Please wait 15 minutes.",
  });
  const waitlistLimiter = createRateLimiter({
    id: "waitlist",
    windowMs: 15 * 60 * 1000,
    maxRequests: 10,
  });
  const shareJoinLimiter = createRateLimiter({
    id: "share-join",
    windowMs: 10 * 60 * 1000,
    maxRequests: 25,
    message: "Too many share join or validation attempts. Please wait before trying again.",
  });
  const diagnosticsLimiter = createRateLimiter({
    id: "share-diagnostics",
    windowMs: 5 * 60 * 1000,
    maxRequests: 20,
  });
  const previewShareLimiter = createRateLimiter({
    id: "preview-share",
    windowMs: 10 * 60 * 1000,
    maxRequests: 30,
    message: "Too many shared preview links created. Please wait a moment.",
  });

  const requireAdminAuth = createRequireAdminMiddleware(() => getSupabaseServer());

  // --- ADMIN AUTHENTICATION ENDPOINTS ---
  app.get("/api/admin/status", (_req, res) => {
    const status = getAdminConfigStatus();
    return res.status(200).json({
      success: true,
      configured: status.configured,
      source: status.source,
    });
  });

  app.post("/api/admin/claim", adminAuthLimiter, (req, res) => {
    const { passcode } = req.body || {};
    const result = claimInitialAdminPasscode(passcode);
    if (!result.ok) {
      return res.status(result.status).json({ success: false, error: result.error });
    }
    return res.status(200).json({
      success: true,
      adminToken: result.adminToken,
      expiresAt: result.expiresAt,
    });
  });

  app.post("/api/admin/verify", adminAuthLimiter, (req, res) => {
    const { passcode } = req.body || {};
    const result = verifyAdminPasscode(passcode);
    if (!result.ok) {
      return res.status(result.status).json({ success: false, error: result.error });
    }
    return res.status(200).json({
      success: true,
      adminToken: result.adminToken,
      expiresAt: result.expiresAt,
    });
  });

  // --- PERSISTENT USER CHAT DATABASE SETUP ---
  const DB_PATH = path.join(process.cwd(), "users_db.json");

  const readDB = () => {
    try {
      if (fs.existsSync(DB_PATH)) {
        const fileContent = fs.readFileSync(DB_PATH, "utf8");
        return JSON.parse(fileContent);
      }
    } catch (e) {
      console.error("Failed to read user database:", e);
    }
    return {};
  };

  const writeDB = (data: any) => {
    try {
      fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), {
        encoding: "utf8",
        mode: 0o600,
      });
    } catch (e) {
      console.error("Failed to write to user database:", e);
    }
  };

  // --- SHARED CHATS DATABASE SETUP ---
  const SHARED_DB_PATH = path.join(process.cwd(), "shared_chats_db.json");

  const readSharedDB = () => {
    try {
      if (fs.existsSync(SHARED_DB_PATH)) {
        const fileContent = fs.readFileSync(SHARED_DB_PATH, "utf8");
        return JSON.parse(fileContent);
      }
    } catch (e) {
      console.error("Failed to read shared chats database:", e);
    }
    return {};
  };

  const writeSharedDB = (data: any) => {
    try {
      fs.writeFileSync(SHARED_DB_PATH, JSON.stringify(data, null, 2), {
        encoding: "utf8",
        mode: 0o600,
      });
    } catch (e) {
      console.error("Failed to write to shared chats database:", e);
    }
  };

  // Legacy local preview auth fallback (strictly disabled in production; passwords hashed via scrypt)
  app.post("/api/auth/login", authLimiter, async (req, res) => {
    try {
      if (process.env.NODE_ENV === "production") {
        return res.status(403).json({
          success: false,
          error: "Legacy local authentication is disabled in production. Use Supabase Auth.",
        });
      }

      const { email, password, fullName, currentChats, isSignUp } = req.body || {};

      if (!isValidEmail(email)) {
        return res.status(400).json({ success: false, error: "A valid email address is required." });
      }

      const normalizedEmail = normalizeEmail(email);
      const authUser = await verifyRequestAuth(req, getSupabaseServer());
      const verifiedSupabaseMatch = Boolean(
        authUser && authUser.source === "supabase" && authUser.email === normalizedEmail
      );

      if (!verifiedSupabaseMatch && (typeof password !== "string" || password.length < 6)) {
        return res.status(400).json({
          success: false,
          error: "Password must be at least 6 characters.",
        });
      }

      const db = readDB();
      const userExists = !!db[normalizedEmail];

      if (userExists && isSignUp) {
        return res.status(400).json({
          success: false,
          error: "An account with this email address already exists. Please select Sign In instead.",
        });
      }

      if (!userExists && !isSignUp && !verifiedSupabaseMatch) {
        return res.status(401).json({
          success: false,
          error: "Invalid email or password.",
        });
      }

      if (!userExists) {
        const initialChats =
          Array.isArray(currentChats) && currentChats.length > 0
            ? currentChats.slice(0, 100)
            : [];
        const cleanName =
          typeof fullName === "string" && fullName.trim()
            ? fullName.trim().slice(0, 80)
            : normalizedEmail.split("@")[0];

        const { salt, hash } = verifiedSupabaseMatch
          ? { salt: "", hash: "" }
          : hashPasswordScrypt(password);

        db[normalizedEmail] = {
          email: normalizedEmail,
          fullName: cleanName,
          passwordSalt: salt,
          passwordHash: hash,
          chats: initialChats,
          createdAt: new Date().toISOString(),
        };

        writeDB(db);
        const { token: sessionToken, expiresAt } = createLocalUserToken(normalizedEmail);

        return res.status(200).json({
          success: true,
          message: "Registration successful! Welcome to Imbris.",
          sessionToken,
          expiresAt,
          user: {
            email: normalizedEmail,
            fullName: cleanName,
            isGuest: false,
            avatarUrl: `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(cleanName)}`,
            preferences: {
              primaryLanguage: "English",
              rememberPersonalization: true,
              personalizationContext: "",
            },
          },
          chats: initialChats,
        });
      }

      const userRecord = db[normalizedEmail];

      if (!verifiedSupabaseMatch) {
        let validPass = false;
        if (userRecord.passwordHash && userRecord.passwordSalt) {
          validPass = verifyPasswordScrypt(
            password,
            userRecord.passwordSalt,
            userRecord.passwordHash
          );
        } else if (typeof userRecord.password === "string" && userRecord.password.length > 0) {
          // One-time transparent migration from legacy plaintext record
          validPass = userRecord.password === password;
          if (validPass) {
            const migrated = hashPasswordScrypt(password);
            userRecord.passwordSalt = migrated.salt;
            userRecord.passwordHash = migrated.hash;
            delete userRecord.password;
            writeDB(db);
          }
        }

        if (!validPass) {
          return res.status(401).json({
            success: false,
            error: "Invalid email or password.",
          });
        }
      }

      const { token: sessionToken, expiresAt } = createLocalUserToken(normalizedEmail);
      const displayName = userRecord.fullName || normalizedEmail.split("@")[0];

      return res.status(200).json({
        success: true,
        message: "Successfully synchronized with Cloud!",
        sessionToken,
        expiresAt,
        user: {
          email: normalizedEmail,
          fullName: displayName,
          isGuest: false,
          avatarUrl: `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(displayName)}`,
          preferences: {
            primaryLanguage: "English",
            rememberPersonalization: true,
            personalizationContext: "",
          },
        },
        chats: userRecord.chats || [],
      });
    } catch (error: any) {
      console.error("Authentication error:", redactSensitiveText(error?.message || error));
      return res.status(500).json({ success: false, error: "Authentication service error." });
    }
  });

  // Client-to-Server syncing of chat sessions (requires verified Bearer JWT matching target email; disabled in production)
  app.post("/api/auth/sync", authLimiter, async (req, res) => {
    try {
      if (process.env.NODE_ENV === "production") {
        return res.status(403).json({
          success: false,
          error: "Legacy local sync is disabled in production. Use Supabase synchronization.",
        });
      }

      const authUser = await verifyRequestAuth(req, getSupabaseServer());
      if (!authUser) {
        return res.status(401).json({
          success: false,
          error: "Authentication required for session sync.",
        });
      }

      const { email, chats } = req.body || {};
      const targetEmail = email ? normalizeEmail(email) : authUser.email;

      if (targetEmail !== authUser.email) {
        return res.status(403).json({
          success: false,
          error: "Forbidden: cannot sync chats for another account.",
        });
      }

      const db = readDB();
      if (!db[targetEmail]) {
        return res.status(404).json({ success: false, error: "User profile not found." });
      }

      db[targetEmail].chats = Array.isArray(chats) ? chats.slice(0, 200) : [];
      writeDB(db);

      return res.status(200).json({ success: true });
    } catch (error: any) {
      console.error("Sync error:", redactSensitiveText(error?.message || error));
      return res.status(500).json({ success: false, error: "Failed to sync." });
    }
  });

  const sendWaitlistEmail = async (toEmail: string): Promise<{ success: boolean; error?: string; info?: any }> => {
    if (!isValidEmail(toEmail)) {
      return { success: false, error: "Invalid email address." };
    }

    const host = process.env.SMTP_HOST || "smtp.gmail.com";
    const port = parseInt(process.env.SMTP_PORT || "587", 10);
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;
    const from = sanitizeEmailHeaderValue(
      process.env.SMTP_FROM || (user ? `Imbris <${user}>` : "Imbris <no-reply@imbris.ai>")
    );
    const safeTo = sanitizeEmailHeaderValue(toEmail);

    if (!user || !pass) {
      console.warn("[Imbris SMTP] SMTP credentials are not configured. Skipping confirmation email.");
      return { success: false, error: "SMTP_UNCONFIGURED" };
    }

    try {
      const allowSelfSigned = process.env.SMTP_ALLOW_SELF_SIGNED === "true";
      const transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
        ...(allowSelfSigned ? { tls: { rejectUnauthorized: false } } : {}),
        connectionTimeout: 15000,
        greetingTimeout: 15000,
        socketTimeout: 15000,
      });

      await transporter.verify();

      const mailOptions = {
        from,
        to: safeTo,
        replyTo: from,
        subject: "You're on the Imbris Premium Waitlist 🎉",
        text: `Hi there,\n\nThank you for joining the Imbris Premium Waitlist! We are absolutely thrilled to have you with us.\n\nYou are officially on the list and will be among the first to gain early access when Imbris Premium officially launches.\n\nExclusive features you will unlock with Imbris Premium:\n- Faster AI Responses\n- Unlimited Deep Research\n- Advanced Study Mode\n- AI Image Generator\n- Long-Term Memory\n- AI Group Chat & Voice Calls\n- Early Access to Upcoming Features\n\nWe will reach out to you as soon as early access slots open up for your spot in line.\n\nBest regards,\n\nThe Imbris Team`,
        html: `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Imbris Premium Waitlist</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f8fafc; font-family: Arial, sans-serif; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%;">
  <table border="0" cellpadding="0" cellspacing="0" width="100%" style="border-collapse: collapse; background-color: #f8fafc;">
    <tr>
      <td align="center" style="padding: 20px 0;">
        <table border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 600px; border-collapse: collapse; background-color: #ffffff; border-radius: 8px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
          <tr>
            <td align="center" style="background-color: #0f172a; padding: 30px 20px;">
              <h1 style="color: #ffffff; margin: 0; font-size: 28px; font-weight: bold; letter-spacing: -0.5px;">Imbris</h1>
              <p style="color: #94a3b8; margin: 5px 0 0 0; font-size: 14px; letter-spacing: 1px; text-transform: uppercase;">Premium Waitlist</p>
            </td>
          </tr>
          <tr>
            <td style="padding: 40px 30px; background-color: #ffffff;">
              <p style="margin: 0 0 20px 0; font-size: 16px; line-height: 24px; color: #334155;">Hi there,</p>
              <p style="margin: 0 0 24px 0; font-size: 16px; line-height: 24px; color: #334155;">Thank you for joining the <strong>Imbris Premium Waitlist</strong>! We are absolutely thrilled to have you with us.</p>
              <p style="margin: 0 0 30px 0; font-size: 16px; line-height: 24px; color: #334155;">You are officially on the list and will be among the first to gain early access when Imbris Premium officially launches.</p>
              <table border="0" cellpadding="0" cellspacing="0" width="100%" style="border-collapse: collapse; background-color: #f1f5f9; border-radius: 6px; margin-bottom: 30px;">
                <tr>
                  <td style="padding: 20px;">
                    <p style="margin: 0 0 15px 0; font-size: 15px; font-weight: bold; color: #0f172a;">Exclusive features you will unlock with Imbris Premium:</p>
                    <ul style="margin: 0; padding-left: 20px; font-size: 14px; line-height: 22px; color: #475569;">
                      <li style="margin-bottom: 8px;"><strong>Faster AI Responses</strong> - Priority speed with zero delay.</li>
                      <li style="margin-bottom: 8px;"><strong>Unlimited Deep Research</strong> - In-depth reports on any topic.</li>
                      <li style="margin-bottom: 8px;"><strong>Advanced Study Mode</strong> - Tailored learning systems.</li>
                      <li style="margin-bottom: 8px;"><strong>AI Image Generator</strong> - High-fidelity creative assets.</li>
                      <li style="margin-bottom: 8px;"><strong>Long-Term Memory</strong> - Persistent personalized companion.</li>
                      <li style="margin-bottom: 8px;"><strong>AI Group Chat & Voice</strong> - Interactive audio & group environments.</li>
                      <li style="margin-bottom: 0;"><strong>Early Access</strong> - Be the first to try all new features.</li>
                    </ul>
                  </td>
                </tr>
              </table>
              <p style="margin: 0 0 30px 0; font-size: 16px; line-height: 24px; color: #334155;">We will reach out to you as soon as early access slots open up for your spot in line.</p>
              <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 30px 0;">
              <p style="margin: 0 0 5px 0; font-size: 16px; line-height: 24px; color: #334155;">Best regards,</p>
              <p style="margin: 0; font-size: 16px; line-height: 24px; font-weight: bold; color: #0f172a;">The Imbris Team</p>
            </td>
          </tr>
          <tr>
            <td align="center" style="background-color: #f8fafc; padding: 20px; border-top: 1px solid #e2e8f0;">
              <p style="margin: 0; font-size: 12px; color: #94a3b8; line-height: 18px;">&copy; 2026 Imbris. All rights reserved.</p>
              <p style="margin: 5px 0 0 0; font-size: 11px; color: #cbd5e1; line-height: 16px;">If you did not sign up for this waitlist, please ignore this email.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`,
      };

      const info = await transporter.sendMail(mailOptions);
      console.info("[Imbris SMTP] Waitlist confirmation sent:", { messageId: info.messageId });
      return { success: true, info };
    } catch (err: any) {
      console.error("[Imbris SMTP] Delivery error:", redactSensitiveText(err?.message || err));
      return { success: false, error: "Failed to deliver confirmation email." };
    }
  };

  // --- FEEDBACK DATABASE SETUP ---
  const FEEDBACK_DB_PATH = path.join(process.cwd(), "feedback_db.json");

  const readFeedbackDB = (): any[] => {
    try {
      if (fs.existsSync(FEEDBACK_DB_PATH)) {
        const fileContent = fs.readFileSync(FEEDBACK_DB_PATH, "utf8");
        return JSON.parse(fileContent);
      }
    } catch (e) {
      console.error("Failed to read feedback database:", e);
    }
    return [];
  };

  const writeFeedbackDB = (data: any[]) => {
    try {
      fs.writeFileSync(FEEDBACK_DB_PATH, JSON.stringify(data, null, 2), {
        encoding: "utf8",
        mode: 0o600,
      });
    } catch (e) {
      console.error("Failed to write to feedback database:", e);
    }
  };

  // Get all feedback (Admin only)
  app.get("/api/feedback", requireAdminAuth, (_req, res) => {
    try {
      const feedbackList = readFeedbackDB();
      return res.status(200).json({ success: true, feedback: feedbackList });
    } catch (error: any) {
      console.error("[Nexa Server] Error getting feedback:", redactSensitiveText(error?.message || error));
      return res.status(500).json({ success: false, error: "Failed to load feedback." });
    }
  });

  // Submit new feedback (public, rate-limited & strictly validated)
  app.post("/api/feedback", feedbackWriteLimiter, (req, res) => {
    try {
      const validation = validateFeedbackSubmission(req.body);
      if (!validation.valid || !validation.sanitized) {
        return res.status(400).json({ success: false, error: validation.error || "Invalid feedback submission." });
      }

      const s = validation.sanitized;
      const feedbackList = readFeedbackDB();
      const newFeedback = {
        id: generateCryptoFeedbackId(),
        userEmail: s.userEmail,
        userName: s.userName,
        email: s.email,
        feedbackType: s.feedbackType,
        message: s.message,
        screenshotUrl: s.screenshotUrl,
        browser: s.browser,
        deviceType: s.deviceType,
        operatingSystem: s.operatingSystem,
        status: "pending",
        timestamp: new Date().toISOString(),
      };

      feedbackList.push(newFeedback);
      writeFeedbackDB(feedbackList);

      return res.status(200).json({
        success: true,
        feedback: newFeedback,
        message: "🎉 Thank you for your feedback! It has been successfully received.",
      });
    } catch (error: any) {
      console.error("[Nexa Server] Error submitting feedback:", redactSensitiveText(error?.message || error));
      return res.status(500).json({ success: false, error: "Failed to submit feedback." });
    }
  });

  // Update feedback status (Admin only)
  app.put("/api/feedback/:id", requireAdminAuth, (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body || {};

      if (!isValidFeedbackStatus(status)) {
        return res.status(400).json({ success: false, error: "Status must be 'pending', 'reviewed', or 'resolved'." });
      }

      const feedbackList = readFeedbackDB();
      const index = feedbackList.findIndex((item: any) => item.id === id);

      if (index === -1) {
        return res.status(404).json({ success: false, error: "Feedback not found." });
      }

      feedbackList[index].status = status;
      writeFeedbackDB(feedbackList);

      return res.status(200).json({ success: true, feedback: feedbackList[index] });
    } catch (error: any) {
      console.error("[Nexa Server] Error updating feedback:", redactSensitiveText(error?.message || error));
      return res.status(500).json({ success: false, error: "Failed to update feedback." });
    }
  });

  // Delete feedback (Admin only)
  app.delete("/api/feedback/:id", requireAdminAuth, (req, res) => {
    try {
      const { id } = req.params;
      const feedbackList = readFeedbackDB();
      const filtered = feedbackList.filter((item: any) => item.id !== id);

      if (feedbackList.length === filtered.length) {
        return res.status(404).json({ success: false, error: "Feedback not found." });
      }

      writeFeedbackDB(filtered);
      return res.status(200).json({ success: true, message: "Feedback deleted successfully." });
    } catch (error: any) {
      console.error("[Nexa Server] Error deleting feedback:", redactSensitiveText(error?.message || error));
      return res.status(500).json({ success: false, error: "Failed to delete feedback." });
    }
  });

  // Premium Waitlist Post endpoint
  app.post("/api/premium/waitlist", waitlistLimiter, async (req, res) => {
    try {
      const { email } = req.body || {};

      if (!isValidEmail(email)) {
        return res.status(400).json({ success: false, error: "A valid email address is required to join the waitlist." });
      }

      const normalizedEmail = normalizeEmail(email);
      const emailResult = await sendWaitlistEmail(normalizedEmail);

      if (emailResult.success) {
        return res.status(200).json({
          success: true,
          status: "joined",
          message: "🎉 You're officially on the Imbris Premium Waitlist!\n\nA confirmation email has been sent to your email address.",
        });
      }

      if (emailResult.error === "SMTP_UNCONFIGURED") {
        return res.status(200).json({
          success: true,
          status: "joined",
          message: "You're on the waitlist!",
        });
      }

      return res.status(500).json({
        success: false,
        error: emailResult.error || "Failed to send confirmation email.",
      });
    } catch (error: any) {
      console.error("[Imbris Waitlist] Error:", redactSensitiveText(error?.message || error));
      return res.status(500).json({
        success: false,
        error: "Failed to join the waitlist. Please try again.",
      });
    }
  });

  // Check waitlist status endpoint
  app.get("/api/premium/waitlist/check", async (_req, res) => {
    return res.status(200).json({ success: true, registered: false });
  });

  // Leave waitlist endpoint
  app.post("/api/premium/waitlist/leave", waitlistLimiter, async (_req, res) => {
    return res.status(200).json({
      success: true,
      message: "You've successfully left the Imbris Premium Waitlist.\n\nYou can join again anytime.",
    });
  });

  // Test email endpoint (Admin only)
  app.all("/api/test-email", requireAdminAuth, async (_req, res) => {
    const host = process.env.SMTP_HOST || "smtp.gmail.com";
    const port = parseInt(process.env.SMTP_PORT || "587", 10);
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;
    const from = sanitizeEmailHeaderValue(
      process.env.SMTP_FROM || (user ? `Imbris <${user}>` : "Imbris <no-reply@imbris.ai>")
    );

    if (!user || !pass) {
      return res.status(500).json({
        success: false,
        error: "SMTP credentials are not configured.",
      });
    }

    const recipients = ["bittomaurya0@gmail.com", "mayanktechnologies00@gmail.com"];

    try {
      const transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 10000,
      });

      await transporter.verify();
      const info = await transporter.sendMail({
        from,
        to: sanitizeEmailHeaderValue(recipients.join(", ")),
        replyTo: from,
        subject: "Imbris SMTP Test",
        text: "Hello! This is a test email from Imbris.",
        html: "<p>Hello! This is a test email from Imbris.</p>",
      });

      return res.status(200).json({
        success: true,
        message: "Test emails sent successfully!",
        messageId: info.messageId,
      });
    } catch (err: any) {
      console.error("[Imbris SMTP Test] Error:", redactSensitiveText(err?.message || err));
      return res.status(500).json({
        success: false,
        error: "SMTP test delivery failed.",
      });
    }
  });

  // Expose safe boolean availability & capability registry of configured AI providers (never exposes keys)
  app.get("/api/ai/providers", (_req, res) => {
    return res.json(getProviderAvailability());
  });

  // Admin-only non-PII AI usage accounting summary
  app.get("/api/ai/usage", requireAdminAuth, (_req, res) => {
    return res.json({
      success: true,
      ...providerRegistry.getUsageReport(),
    });
  });

  // Admin-only controlled provider health check (never runs live Anthropic checks unless ANTHROPIC_ENABLED=true)
  app.post("/api/ai/health", adminAuthLimiter, requireAdminAuth, async (req, res) => {
    const providerParam = req.body?.provider;
    const allowedProviders = new Set(["gemini", "anthropic", "groq", "openrouter"]);
    if (providerParam !== undefined && !allowedProviders.has(providerParam)) {
      return res.status(400).json({
        success: false,
        error: "Invalid provider specified. Expected 'gemini', 'groq', 'openrouter', or 'anthropic'.",
      });
    }
    const targetProvider = allowedProviders.has(providerParam) ? providerParam : "gemini";
    const result = await providerRegistry.runControlledHealthCheck(targetProvider);
    return res.status(200).json({
      success: result.ok,
      ...result,
    });
  });

  // IDE Coding Agent Bridge v1 (foundation for external/local IDE coding agent clients)
  app.get("/api/ide/v1/capabilities", (_req, res) => {
    return res.json({
      success: true,
      ...getIdeAgentCapabilities(),
    });
  });

  app.post("/api/ide/v1/plan", chatLimiter, async (req, res) => {
    const abortController = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) abortController.abort();
    });
    try {
      const outcome = await generateIdeCodingPlan(req.body, abortController.signal);
      return res.status(outcome.status).json(outcome.payload);
    } catch (err: any) {
      return res.status(502).json({
        success: false,
        error: redactSensitiveText(String(err?.message || "Failed to generate IDE plan.")).slice(0, 300),
      });
    }
  });

  app.post("/api/ide/v1/search", chatLimiter, async (req, res) => {
    const abortController = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) abortController.abort();
    });
    try {
      const outcome = await handleIdeWebSearch(req.body, abortController.signal);
      return res.status(outcome.status).json(outcome.payload);
    } catch (err: any) {
      return res.status(502).json({
        success: false,
        error: redactSensitiveText(String(err?.message || "Live web search failed.")).slice(0, 300),
      });
    }
  });

  // Workspaces (Sheets, Slides, Docs, Whiteboard, Notebook), Semantic RAG, Tasks, Cowork & Auto-Memory
  app.use("/api", createWorkspaceRouter(chatLimiter));

  // Imbris Core Smart Chat API Gateway (supports standard JSON & opt-in SSE streaming + AbortSignal cancellation)
  app.post("/api/chat", chatLimiter, async (req, res) => {
    let headersSentAsStream = false;
    const abortController = new AbortController();
    const workspaceOwner = resolveWorkspaceOwner(req);
    try {
      res.on("close", () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });

      const wantsStream =
        req.body?.stream === true &&
        req.body?.mode !== "research" &&
        req.body?.mode !== "quiz" &&
        req.body?.mode !== "factcheck";

      if (!wantsStream) {
        const { status, payload } = await handleChatRequest(req.body, {
          signal: abortController.signal,
          workspaceOwner,
        });
        if (abortController.signal.aborted || res.writableEnded) {
          return;
        }
        return res.status(status).json(payload);
      }

      const ensureStreamHeaders = () => {
        if (!headersSentAsStream) {
          headersSentAsStream = true;
          res.status(200);
          res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
          res.setHeader("Cache-Control", "no-cache, no-transform");
          res.setHeader("X-Accel-Buffering", "no");
          res.flushHeaders?.();
        }
      };

      const { status, payload } = await handleChatRequest(req.body, {
        signal: abortController.signal,
        stream: true,
        workspaceOwner,
        onStreamEvent: (evt) => {
          if (abortController.signal.aborted || res.writableEnded) return;
          try {
            ensureStreamHeaders();
            res.write(`event: ${evt.event}\ndata: ${JSON.stringify(evt.data)}\n\n`);
          } catch {
            abortController.abort();
          }
        },
      });

      if (abortController.signal.aborted || res.writableEnded) {
        return;
      }

      if (!headersSentAsStream) {
        return res.status(status).json(payload);
      }
      return res.end();
    } catch (err: any) {
      console.error("[Imbris Express Chat Error]", redactSensitiveText(err?.message || err));
      if (abortController.signal.aborted || res.writableEnded) {
        return;
      }
      if (headersSentAsStream) {
        try {
          res.write(
            `event: error\ndata: ${JSON.stringify({
              content: "### 🔴 Server Error\n\nImbris encountered an internal error while streaming your response.",
              engineId: "core",
              isError: true,
              errorCategory: "server_error",
            })}\n\n`
          );
          return res.end();
        } catch {
          return;
        }
      }
      return res.status(500).json({
        error: "Imbris gateway encountered an internal server error.",
        errorCategory: "server_error",
        isError: true,
      });
    }
  });

  // Imbris Free AI Image Regeneration & Edit Endpoint
  app.post("/api/image/regenerate", chatLimiter, async (req, res) => {
    const abortController = new AbortController();
    try {
      res.on("close", () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });

      const { prompt, options } = req.body || {};
      const cleanPrompt = typeof prompt === "string" ? prompt.trim().slice(0, 1000) : "";
      if (!cleanPrompt) {
        return res.status(400).json({
          error: "A prompt is required to regenerate an image.",
        });
      }

      const result = await generateImbrisNeuralImage({
        prompt: cleanPrompt,
        options,
        signal: abortController.signal,
      });

      if (abortController.signal.aborted || res.writableEnded) {
        return;
      }

      return res.status(200).json({
        imageGeneration: result.imageGeneration,
        modelUsed: result.model,
        fallbackUsed: result.fallbackUsed,
        durationMs: result.durationMs,
      });
    } catch (err: any) {
      if (abortController.signal.aborted || res.writableEnded) {
        return;
      }
      console.error("[Imbris Image Regenerate Error]", redactSensitiveText(err?.message || err));
      return res.status(502).json({
        error: err?.message || "Free image engine is temporarily busy. Please try again.",
      });
    }
  });

  // Single-beat regeneration for Imbris Cinematic AI Video
  app.post("/api/video/regenerate-beat", chatLimiter, async (req, res) => {
    const abortController = new AbortController();
    try {
      res.on("close", () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });

      const { prompt, visualBible, aspectRatio, quality, seed } = req.body || {};
      const cleanPrompt = typeof prompt === "string" ? prompt.trim().slice(0, 900) : "";
      if (!cleanPrompt || !visualBible || typeof visualBible !== "object") {
        return res.status(400).json({
          error: "A scene prompt and visual style lock are required.",
        });
      }

      const safeRatio =
        aspectRatio === "9:16" || aspectRatio === "1:1" || aspectRatio === "16:9"
          ? aspectRatio
          : "16:9";
      const safeQuality = quality === "1080p30" ? "1080p30" : "720p24";
      const safeSeed =
        typeof seed === "number" && Number.isFinite(seed) && seed >= 0
          ? Math.floor(seed)
          : undefined;

      const result = await regenerateCinematicBeat({
        prompt: cleanPrompt,
        visualBible,
        aspectRatio: safeRatio,
        quality: safeQuality,
        seed: safeSeed,
        signal: abortController.signal,
      });

      if (abortController.signal.aborted || res.writableEnded) return;
      return res.status(200).json(result);
    } catch (err: any) {
      if (abortController.signal.aborted || res.writableEnded) return;
      console.error("[Imbris Video Beat Regenerate Error]", redactSensitiveText(err?.message || err));
      return res.status(502).json({
        error: err?.message || "Could not regenerate scene frame. Please try again.",
      });
    }
  });

  // Inline AI scene rewrite for Reel & Video Script Editor Studio
  app.post("/api/reels/rewrite-scene", chatLimiter, async (req, res) => {
    const abortController = new AbortController();
    try {
      res.on("close", () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });

      const { scene, instruction, tone, language, topic } = req.body || {};
      if (!scene || typeof scene !== "object" || typeof scene.voiceover !== "string") {
        return res.status(400).json({ error: "A valid scene object with voiceover is required." });
      }

      const rewritten = await rewriteReelSceneWithAI({
        scene,
        instruction: typeof instruction === "string" ? instruction : "Make this scene punchier",
        tone: typeof tone === "string" ? tone : undefined,
        language: language === "english" ? "english" : "hinglish",
        topic: typeof topic === "string" ? topic : undefined,
        signal: abortController.signal,
      });

      if (abortController.signal.aborted || res.writableEnded) return;
      return res.status(200).json(rewritten);
    } catch (err: any) {
      if (abortController.signal.aborted || res.writableEnded) return;
      console.error("[Imbris Reel Rewrite Error]", redactSensitiveText(err?.message || err));
      return res.status(502).json({
        error: err?.message || "Could not rewrite scene right now. Please try again.",
      });
    }
  });

  // Free Image-to-Video Motion Plan Generator (accepts chat or Library image dataUrl/base64)
  app.post("/api/video/animate-image", chatLimiter, async (req, res) => {
    const abortController = new AbortController();
    try {
      res.on("close", () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });

      const { prompt, imageDataUrl, imageId, imageMimeType } = req.body || {};
      const cleanPrompt =
        typeof prompt === "string" && prompt.trim()
          ? prompt.trim().slice(0, 600)
          : "Animate this image with smooth cinematic camera motion and atmosphere";

      let base64Data = "";
      let mimeType = typeof imageMimeType === "string" ? imageMimeType.trim() : "image/png";

      if (typeof imageDataUrl === "string" && imageDataUrl.trim()) {
        const match = imageDataUrl.trim().match(/^data:([^;]+);base64,(.+)$/);
        if (match) {
          mimeType = match[1];
          base64Data = match[2];
        } else if (!imageDataUrl.startsWith("http")) {
          base64Data = imageDataUrl.trim();
        }
      }

      if (!base64Data || !mimeType.startsWith("image/")) {
        return res.status(400).json({
          error: "A valid image payload is required to animate an image.",
        });
      }

      const motionPlan = await generateImageToVideoPlanWithAI({
        prompt: cleanPrompt,
        imageBase64: base64Data,
        imageMimeType: mimeType,
        sourceImageId: typeof imageId === "string" && imageId.trim() ? imageId.trim() : undefined,
        signal: abortController.signal,
      });

      if (abortController.signal.aborted || res.writableEnded) {
        return;
      }

      return res.status(200).json({
        videoGeneration: {
          id: `vid-${Date.now()}`,
          prompt: cleanPrompt,
          title: motionPlan.imageMotionSpec.title,
          durationSec: 8,
          engineMode: "image_to_video" as const,
          imageMotionSpec: motionPlan.imageMotionSpec,
          status: "pending" as const,
          progressPct: 0,
        },
        providerUsed: motionPlan.provider,
        modelUsed: motionPlan.model,
        durationMs: motionPlan.durationMs,
      });
    } catch (err: any) {
      if (abortController.signal.aborted || res.writableEnded) {
        return;
      }
      console.error("[Imbris Animate Image Error]", redactSensitiveText(err?.message || err));
      return res.status(500).json({
        error: "Failed to create image animation plan.",
      });
    }
  });

  // Automated Title Generation from Prompt and Response
  app.post("/api/generate-title", titleLimiter, async (req, res) => {
    const abortController = new AbortController();
    try {
      res.on("close", () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });
      const { status, payload } = await handleGenerateTitleRequest(req.body, abortController.signal);
      if (abortController.signal.aborted || res.writableEnded) {
        return;
      }
      return res.status(status).json(payload);
    } catch (err: any) {
      console.error("[Imbris Express Title Error]", redactSensitiveText(err?.message || err));
      if (abortController.signal.aborted || res.writableEnded) {
        return;
      }
      return res.status(500).json({ error: "Failed to generate title.", title: "New Chat" });
    }
  });

  // Natural Human-Like Neural Text-to-Speech (gemini-3.8-flash-tts on v1beta)
  app.post("/api/tts", ttsLimiter, async (req, res) => {
    try {
      const { status, payload } = await handleTtsRequest(req.body);
      if (res.writableEnded) {
        return;
      }
      return res.status(status).json(payload);
    } catch (err: any) {
      console.error("[Imbris Express TTS Error]", redactSensitiveText(err?.message || err));
      if (res.writableEnded) {
        return;
      }
      return res.status(500).json({ error: "Failed to synthesize speech." });
    }
  });

  // 2-Host Audio Overview Podcast Generator (NotebookLM-style, free-tier script + gemini-3.8-flash-tts v1beta)
  app.post("/api/audio-overview", ttsLimiter, async (req, res) => {
    const abortController = new AbortController();
    const workspaceOwner = resolveWorkspaceOwner(req);
    try {
      res.on("close", () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });
      const { status, payload } = await handleAudioOverviewRequest(
        req.body,
        workspaceOwner,
        abortController.signal
      );
      if (abortController.signal.aborted || res.writableEnded) {
        return;
      }
      return res.status(status).json(payload);
    } catch (err: any) {
      console.error("[Imbris Express Audio Overview Error]", redactSensitiveText(err?.message || err));
      if (abortController.signal.aborted || res.writableEnded) {
        return;
      }
      return res.status(500).json({
        ok: false,
        error: "Failed to generate Audio Overview.",
      });
    }
  });

  // --- GENERATED SCENE PHOTO ASSETS (used by sandboxed preview iframes) ---
  app.get("/api/preview-assets/:id", (req, res) => {
    const asset = getPreviewAssetById(req.params.id);
    if (!asset) {
      return res.status(404).end();
    }
    res.setHeader("Content-Type", asset.mime);
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.status(200).send(asset.buf);
  });

  // --- SHAREABLE APP PREVIEW LINKS (strictly sandboxed iframe viewer) ---
  app.post("/api/preview/share", previewShareLimiter, (req, res) => {
    const result = createSharedPreview({
      title: req.body?.title,
      html: req.body?.html,
    });
    if (result.ok === false) {
      const errRes = result as { ok: false; status: number; error: string };
      return res.status(errRes.status).json({ success: false, error: errRes.error });
    }
    return res.json({
      success: true,
      id: result.record.id,
      title: result.record.title,
      url: `/preview/${result.record.id}`,
      downloadUrl: `/api/preview/share/${result.record.id}/download`,
    });
  });

  app.get("/api/preview/share/:id/download", (req, res) => {
    const record = getSharedPreviewById(req.params.id);
    if (!record) {
      return res.status(404).send("Preview not found.");
    }
    const filename = sanitizeDownloadFilename(record.title);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.send(inlinePreviewAssetsFromDisk(record.html));
  });

  app.get("/preview/:id", (req, res) => {
    const record = getSharedPreviewById(req.params.id);
    if (!record) {
      return res.status(404).type("html").send(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Preview not found</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f172a;color:#e2e8f0;font-family:system-ui,sans-serif}a{color:#C96A3D}</style></head><body><div style="text-align:center;padding:24px"><h1>Preview not found</h1><p>This shared preview link may have expired or been removed.</p><p><a href="/">Back to Imbris</a></p></div></body></html>`
      );
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https://cdn.tailwindcss.com https://unpkg.com https://cdn.jsdelivr.net; style-src 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net; font-src https://fonts.gstatic.com data:; img-src * data: blob:; media-src * data: blob:; connect-src 'none'; frame-ancestors 'self';"
    );
    const proto = req.protocol || "https";
    const host = req.get("host") || "";
    const origin = host ? `${proto}://${host}` : undefined;
    return res.send(renderSharedPreviewViewerHtml(record, origin));
  });

  // --- SHAREABLE PDF DOCUMENTS (real .pdf binary download + isolated viewer) ---
  app.post("/api/pdf/share", previewShareLimiter, (req, res) => {
    const result = createSharedPdf({
      title: req.body?.title,
      layout: req.body?.layout,
      html: req.body?.html,
      pdfBase64: req.body?.pdfBase64,
    });
    if (result.ok === false) {
      const errRes = result as { ok: false; status: number; error: string };
      return res.status(errRes.status).json({ success: false, error: errRes.error });
    }
    return res.json({
      success: true,
      id: result.record.id,
      title: result.record.title,
      url: `/pdf/${result.record.id}`,
      downloadUrl: `/api/pdf/share/${result.record.id}/download`,
    });
  });

  app.get("/api/pdf/share/:id/download", (req, res) => {
    const record = getSharedPdfById(req.params.id);
    const pdfPath = getSharedPdfFilePath(req.params.id);
    if (!record || !pdfPath) {
      return res.status(404).send("PDF not found.");
    }
    const filename = sanitizePdfDownloadName(record.title);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.sendFile(pdfPath);
  });

  app.get("/pdf/:id", (req, res) => {
    const record = getSharedPdfById(req.params.id);
    if (!record) {
      return res.status(404).type("html").send(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>PDF not found</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f172a;color:#e2e8f0;font-family:system-ui,sans-serif}a{color:#C96A3D}</style></head><body><div style="text-align:center;padding:24px"><h1>PDF not found</h1><p>This shared PDF link may have expired or been removed.</p><p><a href="/">Back to Imbris</a></p></div></body></html>`
      );
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; img-src * data: blob:; font-src data:; frame-ancestors 'self';"
    );
    return res.send(renderSharedPdfViewerHtml(record));
  });

  // --- SHARED CONVERSATIONS ENDPOINTS ---

  function generateAccessCode(): string {
    return generateCryptoAccessCode();
  }

  // --- SHARED CHATS DATABASE SYNC HELPERS ---
  const syncSharedConfigToSupabase = async (config: any) => {
    const supabase = getSupabaseServer();
    if (!supabase || !config || !config.id) return;
    try {
      const { error: convErr } = await supabase.from("shared_conversations").upsert({
        id: config.id,
        chat_id: config.id,
        owner_email: config.ownerEmail,
        owner_name: config.ownerName,
        is_sharing_active: config.isSharingActive !== false,
        share_token: config.shareToken,
        expires_at: config.expiresAt || null,
        default_permission: config.defaultPermission || "chat",
        updated_at: new Date().toISOString()
      }, { onConflict: "id" });

      if (convErr && isSupabaseNetworkError(convErr)) {
        markSupabaseOffline();
        console.info("[Nexa Server] Cloud store offline during share sync; local DB remains active.");
        return;
      }

      if (Array.isArray(config.participants)) {
        for (const p of config.participants) {
          await supabase.from("shared_participants").upsert({
            chat_id: config.id,
            email: p.email,
            name: p.name,
            role: p.role || "editor",
            joined_at: p.joinedAt || new Date().toISOString()
          }, { onConflict: "chat_id,email" });
        }
      }

      if (config.accessCode) {
        await supabase.from("share_codes").upsert({
          chat_id: config.id,
          access_code: config.accessCode,
          is_active: config.accessCodeIsActive !== false,
          expires_at: config.accessCodeExpiresAt || null,
          permission: config.accessCodePermission || "chat",
          duration_type: config.accessCodeDurationType || "never"
        }, { onConflict: "chat_id" });
      }
    } catch (e: any) {
      if (isSupabaseNetworkError(e)) {
        markSupabaseOffline();
      }
      console.info("[Nexa Server] Share sync using local persistence.");
    }
  };

  const cleanShareInput = (input: string): string => {
    if (!input) return "";
    let clean = input.trim();

    // Strip full domain / origin if present
    if (clean.includes("://")) {
      try {
        const url = new URL(clean);
        clean = url.pathname + url.search + url.hash;
      } catch (e) {
        clean = clean.split("://")[1] || clean;
        if (clean.includes("/")) {
          clean = clean.substring(clean.indexOf("/"));
        }
      }
    }

    // Strip common path prefixes
    if (clean.includes("/share/thread/")) {
      clean = clean.split("/share/thread/")[1] || clean;
    } else if (clean.includes("/share/")) {
      clean = clean.split("/share/")[1] || clean;
    } else if (clean.includes("/code/")) {
      clean = clean.split("/code/")[1] || clean;
    }

    if (clean.startsWith("thread/")) {
      clean = clean.replace("thread/", "");
    }

    // Strip hash or query parameters
    if (clean.includes("#share=")) clean = clean.split("#share=")[1] || clean;
    else if (clean.includes("share=")) clean = clean.split("share=")[1] || clean;
    else if (clean.includes("#code=")) clean = clean.split("#code=")[1] || clean;
    else if (clean.includes("code=")) clean = clean.split("code=")[1] || clean;
    else if (clean.includes("#join=")) clean = clean.split("#join=")[1] || clean;
    else if (clean.includes("join=")) clean = clean.split("join=")[1] || clean;

    if (clean.includes("#")) clean = clean.split("#")[0];
    if (clean.includes("&")) clean = clean.split("&")[0];
    if (clean.includes("?")) clean = clean.split("?")[0];

    return clean.trim();
  };

  // Helper to find shared chat config by chatId, shareToken, or accessCode
  const findSharedConfig = (input: string) => {
    if (!input) return null;
    const sharedDb = readSharedDB();
    const clean = cleanShareInput(input);
    
    // 1. Direct match on chatId key
    if (sharedDb[clean]) {
      return { actualChatId: clean, config: sharedDb[clean] };
    }
    if (sharedDb[input]) {
      return { actualChatId: input, config: sharedDb[input] };
    }
    
    // 2. Match on shareToken
    const foundByTokenKey = Object.keys(sharedDb).find(
      id => sharedDb[id].shareToken === clean || sharedDb[id].shareToken === input
    );
    if (foundByTokenKey) {
      return { actualChatId: foundByTokenKey, config: sharedDb[foundByTokenKey] };
    }
    
    // 3. Match on accessCode (normalized comparison)
    const normalizedInput = clean.toUpperCase().replace(/[- ]/g, "");
    if (normalizedInput) {
      const foundByCodeKey = Object.keys(sharedDb).find(id => {
        const dbCode = sharedDb[id].accessCode;
        if (!dbCode) return false;
        return dbCode.toUpperCase().replace(/[- ]/g, "") === normalizedInput;
      });
      if (foundByCodeKey) {
        return { actualChatId: foundByCodeKey, config: sharedDb[foundByCodeKey] };
      }
    }

    return null;
  };

  const findSharedConfigAsync = async (input: string) => {
    if (!input || typeof input !== "string" || input.length > 512) return null;
    const syncResult = findSharedConfig(input);
    if (syncResult) {
      return syncResult;
    }

    const clean = cleanShareInput(input);
    const safeClean = sanitizePostgrestFilterValue(clean);
    const safeInput = sanitizePostgrestFilterValue(input);
    const normalizedInput = sanitizePostgrestFilterValue(
      clean.toUpperCase().replace(/[- ]/g, "")
    );
    if (!safeClean && !safeInput) return null;

    const supabase = getSupabaseServer();
    if (supabase) {
      try {
        const orClauses = [
          safeClean ? `chat_id.eq.${safeClean}` : "",
          safeClean ? `share_token.eq.${safeClean}` : "",
          safeInput && safeInput !== safeClean ? `chat_id.eq.${safeInput}` : "",
          safeInput && safeInput !== safeClean ? `share_token.eq.${safeInput}` : "",
        ]
          .filter(Boolean)
          .join(",");

        const { data: convData } = orClauses
          ? await supabase.from("shared_conversations").select("*").or(orClauses).maybeSingle()
          : { data: null };

        let matchedChatId: string | null = null;
        if (convData) {
          matchedChatId = convData.chat_id || convData.id;
        } else {
          const codeClauses = [
            safeClean ? `access_code.eq.${safeClean}` : "",
            normalizedInput ? `access_code.ilike.${normalizedInput}` : "",
          ]
            .filter(Boolean)
            .join(",");

          const { data: codeData } = codeClauses
            ? await supabase.from("share_codes").select("*").or(codeClauses).maybeSingle()
            : { data: null };
          if (codeData) {
            matchedChatId = codeData.chat_id;
          }
        }

        if (matchedChatId && isValidChatId(matchedChatId)) {
          const { data: sc } = await supabase
            .from("shared_conversations")
            .select("*")
            .eq("chat_id", matchedChatId)
            .maybeSingle();

          const { data: parts } = await supabase
            .from("shared_participants")
            .select("*")
            .eq("chat_id", matchedChatId);

          const { data: scode } = await supabase
            .from("share_codes")
            .select("*")
            .eq("chat_id", matchedChatId)
            .maybeSingle();

          if (sc) {
            const rehydratedConfig = {
              id: matchedChatId,
              ownerEmail: sc.owner_email,
              ownerName: sc.owner_name || sc.owner_email?.split("@")[0],
              isSharingActive: sc.is_sharing_active !== false,
              shareToken: sc.share_token,
              expiresAt: sc.expires_at || null,
              defaultPermission: sc.default_permission || "chat",
              participants: (parts || []).map((p: any) => ({
                email: p.email,
                name: p.name || p.email?.split("@")[0],
                role: p.role || "editor",
                joinedAt: p.joined_at || p.created_at,
              })),
              accessCode: scode?.access_code || generateAccessCode(),
              accessCodeExpiresAt: scode?.expires_at || null,
              accessCodePermission: scode?.permission || "chat",
              accessCodeIsActive: scode?.is_active !== false,
              accessCodeDurationType: scode?.duration_type || "never",
            };

            const sharedDb = readSharedDB();
            sharedDb[matchedChatId] = rehydratedConfig;
            writeSharedDB(sharedDb);
            return { actualChatId: matchedChatId, config: rehydratedConfig };
          }
        }
      } catch (supaErr: any) {
        if (isSupabaseNetworkError(supaErr)) {
          markSupabaseOffline();
        }
      }
    }

    return null;
  };

  function sanitizeShareConfigForViewer(config: any, isOwner: boolean) {
    if (!config) return null;
    if (isOwner) return config;
    return {
      id: config.id,
      ownerEmail: config.ownerEmail,
      ownerName: config.ownerName,
      isSharingActive: Boolean(config.isSharingActive),
      defaultPermission: config.defaultPermission || "chat",
      expiresAt: config.expiresAt || null,
      participants: Array.isArray(config.participants)
        ? config.participants.map((p: any) => ({
            email: p.email,
            name: p.name,
            role: p.role,
            joinedAt: p.joinedAt,
          }))
        : [],
    };
  }

  async function resolveShareActor(req: any) {
    const authUser = await verifyRequestAuth(req, getSupabaseServer());
    return {
      authUser,
      effectiveEmail: authUser ? authUser.email : "guest@nexa.ai",
      isAuthenticated: Boolean(authUser),
    };
  }

  function isOwnerAuthorizedForConfig(config: any, actor: { authUser: any; effectiveEmail: string }): {
    allowed: boolean;
    status: number;
    error?: string;
  } {
    if (!actor.authUser) {
      return {
        allowed: false,
        status: 401,
        error: "Authentication required to manage this shared conversation.",
      };
    }
    const storedOwner = normalizeEmail(config?.ownerEmail || "");
    if (!storedOwner || storedOwner === "guest@nexa.ai" || actor.authUser.email !== storedOwner) {
      return {
        allowed: false,
        status: 403,
        error: "Only the conversation owner can perform this action.",
      };
    }
    return { allowed: true, status: 200 };
  }

  // Unified Sharing API: POST /api/share/enable AND /api/share/create
  const handleEnableSharingLogic = async (req: any, res: any) => {
    try {
      const { chatId, ownerName, defaultPermission = "chat", expiresAt = null, messages, title } = req.body || {};
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "A valid chatId is required." });
      }

      const safePermission = defaultPermission === "view" ? "view" : "chat";
      const actor = await resolveShareActor(req);
      if (!actor.authUser) {
        return res.status(401).json({ success: false, error: "Authentication required to enable collaborative sharing." });
      }

      const sharedDb = readSharedDB();
      const existing = sharedDb[chatId];
      if (existing) {
        const authCheck = isOwnerAuthorizedForConfig(existing, actor);
        if (!authCheck.allowed) {
          return res.status(authCheck.status).json({ success: false, error: authCheck.error });
        }
      }

      const effectiveOwnerEmail = actor.authUser.email;
      const token = existing?.shareToken || generateCryptoShareToken();
      const code = existing?.accessCode || generateAccessCode();

      sharedDb[chatId] = {
        id: chatId,
        ownerEmail: existing?.ownerEmail && existing.ownerEmail !== "guest@nexa.ai"
          ? existing.ownerEmail
          : effectiveOwnerEmail,
        ownerName:
          (typeof ownerName === "string" && ownerName.trim().slice(0, 80)) ||
          actor.authUser?.fullName ||
          effectiveOwnerEmail.split("@")[0],
        isSharingActive: true,
        shareToken: token,
        expiresAt: expiresAt,
        defaultPermission: safePermission,
        participants: existing?.participants || [],
        messages: Array.isArray(messages) ? messages.slice(0, 200) : existing?.messages || [],
        title: (typeof title === "string" && title.trim().slice(0, 120)) || existing?.title || "Collaborative Conversation",
        accessCode: code,
        accessCodeExpiresAt: existing?.accessCodeExpiresAt || null,
        accessCodePermission: existing?.accessCodePermission || "chat",
        accessCodeIsActive: existing?.accessCodeIsActive !== undefined ? existing.accessCodeIsActive : true,
        accessCodeDurationType: existing?.accessCodeDurationType || "never",
      };

      writeSharedDB(sharedDb);
      syncSharedConfigToSupabase(sharedDb[chatId]);

      return res.status(200).json({
        success: true,
        shareToken: token,
        config: sharedDb[chatId],
        config_alias: sharedDb[chatId],
      });
    } catch (e: any) {
      console.error("Error enabling share:", redactSensitiveText(e?.message || e));
      return res.status(500).json({ success: false, error: "Failed to enable sharing." });
    }
  };

  app.post("/api/share/enable", handleEnableSharingLogic);
  app.post("/api/share/create", handleEnableSharingLogic);

  // Unified Toggle/Disable API
  const handleToggleSharingLogic = async (req: any, res: any) => {
    try {
      const chatId = req.params.chatId || req.body?.chatId;
      const { isSharingActive } = req.body || {};

      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "A valid chatId is required." });
      }

      const actor = await resolveShareActor(req);
      if (!actor.authUser) {
        return res.status(401).json({ success: false, error: "Authentication required to toggle sharing." });
      }

      const sharedDb = readSharedDB();
      const config = sharedDb[chatId];

      if (!config) {
        return res.status(404).json({ success: false, error: "Sharing configuration not found." });
      }
      const authCheck = isOwnerAuthorizedForConfig(config, actor);
      if (!authCheck.allowed) {
        return res.status(authCheck.status).json({ success: false, error: authCheck.error });
      }
      config.isSharingActive =
        isSharingActive !== undefined ? Boolean(isSharingActive) : !config.isSharingActive;

      writeSharedDB(sharedDb);
      syncSharedConfigToSupabase(config);

      if (!config.isSharingActive) {
        broadcastToRoom(chatId, {
          type: "revoked",
          message: "Sharing has been disabled by the owner.",
        });
      }

      return res.status(200).json({ success: true, config });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: "Failed to toggle sharing." });
    }
  };

  app.post("/api/share/disable", (req, res) => {
    req.body = req.body || {};
    req.body.isSharingActive = false;
    handleToggleSharingLogic(req, res);
  });
  app.patch("/api/share/toggle/:chatId", handleToggleSharingLogic);

  // Unified Permission API
  const handlePermissionUpdateLogic = async (req: any, res: any) => {
    try {
      const chatId = req.params.chatId || req.body?.chatId;
      const { defaultPermission, participantEmail, targetEmail, role } = req.body || {};

      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "A valid chatId is required." });
      }

      const actor = await resolveShareActor(req);
      const sharedDb = readSharedDB();
      const config = sharedDb[chatId];
      if (!config) {
        return res.status(404).json({ success: false, error: "Sharing configuration not found." });
      }

      const authCheck = isOwnerAuthorizedForConfig(config, actor);
      if (!authCheck.allowed) {
        return res.status(authCheck.status).json({ success: false, error: authCheck.error });
      }

      const activeTargetEmail = participantEmail || targetEmail;
      if (activeTargetEmail) {
        if (!isValidEmail(activeTargetEmail)) {
          return res.status(400).json({ success: false, error: "Invalid participant email." });
        }
        if (role !== "editor" && role !== "viewer") {
          return res.status(400).json({ success: false, error: "Role must be 'editor' or 'viewer'." });
        }
        const pEmail = normalizeEmail(activeTargetEmail);
        const participant = config.participants?.find((p: any) => p.email === pEmail);
        if (participant) {
          participant.role = role;
          broadcastToRoom(chatId, {
            type: "permission-updated",
            participantEmail: pEmail,
            role,
          });
        }
      } else if (defaultPermission) {
        if (defaultPermission !== "chat" && defaultPermission !== "view") {
          return res.status(400).json({ success: false, error: "defaultPermission must be 'chat' or 'view'." });
        }
        config.defaultPermission = defaultPermission;
        broadcastToRoom(chatId, {
          type: "general-permission-updated",
          defaultPermission,
        });
      }

      writeSharedDB(sharedDb);
      syncSharedConfigToSupabase(config);
      return res.status(200).json({ success: true, config });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: "Failed to update permissions." });
    }
  };

  app.post("/api/share/update-permission", handlePermissionUpdateLogic);
  app.patch("/api/share/participant/role/:chatId", handlePermissionUpdateLogic);

  // Unified Remove Participant API
  const handleRemoveParticipantLogic = async (req: any, res: any) => {
    try {
      const chatId = req.params.chatId || req.body?.chatId;
      const { participantEmail, targetEmail } = req.body || {};

      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "A valid chatId is required." });
      }

      const actor = await resolveShareActor(req);
      const sharedDb = readSharedDB();
      const config = sharedDb[chatId];
      if (!config) {
        return res.status(404).json({ success: false, error: "Sharing configuration not found." });
      }

      const authCheck = isOwnerAuthorizedForConfig(config, actor);
      if (!authCheck.allowed) {
        return res.status(authCheck.status).json({ success: false, error: authCheck.error });
      }

      const activeTargetEmail = participantEmail || targetEmail;
      if (!isValidEmail(activeTargetEmail)) {
        return res.status(400).json({ success: false, error: "Valid target email is required." });
      }

      const pEmail = normalizeEmail(activeTargetEmail);
      const index = Array.isArray(config.participants)
        ? config.participants.findIndex((p: any) => p.email === pEmail)
        : -1;

      if (index !== -1) {
        config.participants.splice(index, 1);
        writeSharedDB(sharedDb);
        syncSharedConfigToSupabase(config);

        broadcastToRoom(chatId, { type: "participant-removed", participantEmail: pEmail });
        broadcastToRoom(chatId, {
          type: "notification",
          message: `${pEmail} has been removed by the owner`,
          timestamp: new Date().toISOString(),
        });
      }

      return res.status(200).json({ success: true, config });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: "Failed to remove participant." });
    }
  };

  app.post("/api/share/remove-participant", handleRemoveParticipantLogic);
  app.delete("/api/share/participant/remove/:chatId", handleRemoveParticipantLogic);

  // Unified Regenerate API
  const handleRegenerateLogic = async (req: any, res: any) => {
    try {
      const chatId = req.params.chatId || req.body?.chatId;
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "A valid chatId is required." });
      }

      const actor = await resolveShareActor(req);
      const sharedDb = readSharedDB();
      const config = sharedDb[chatId];
      if (!config) {
        return res.status(404).json({ success: false, error: "Sharing configuration not found." });
      }

      const authCheck = isOwnerAuthorizedForConfig(config, actor);
      if (!authCheck.allowed) {
        return res.status(authCheck.status).json({ success: false, error: authCheck.error });
      }

      const newToken = generateCryptoShareToken();
      config.shareToken = newToken;
      writeSharedDB(sharedDb);
      syncSharedConfigToSupabase(config);

      return res.status(200).json({ success: true, shareToken: newToken, config });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: "Failed to regenerate share link." });
    }
  };

  app.post("/api/share/regenerate-link", handleRegenerateLogic);
  app.post("/api/share/regenerate/:chatId", handleRegenerateLogic);

  // Add Participant Directly
  app.post("/api/share/participant/add/:chatId", async (req, res) => {
    try {
      const { chatId } = req.params;
      const { targetEmail, role = "editor" } = req.body || {};

      if (!isValidChatId(chatId) || !isValidEmail(targetEmail)) {
        return res.status(400).json({ success: false, error: "Valid chatId and targetEmail are required." });
      }
      if (role !== "editor" && role !== "viewer") {
        return res.status(400).json({ success: false, error: "Role must be 'editor' or 'viewer'." });
      }

      const actor = await resolveShareActor(req);
      const sharedDb = readSharedDB();
      const config = sharedDb[chatId];
      if (!config) {
        return res.status(404).json({ success: false, error: "Sharing configuration not found." });
      }

      const authCheck = isOwnerAuthorizedForConfig(config, actor);
      if (!authCheck.allowed) {
        return res.status(authCheck.status).json({ success: false, error: authCheck.error });
      }

      const pEmail = normalizeEmail(targetEmail);
      if (!Array.isArray(config.participants)) config.participants = [];
      const existing = config.participants.find((p: any) => p.email === pEmail);

      if (!existing) {
        config.participants.push({
          email: pEmail,
          name: pEmail.split("@")[0],
          role,
          joinedAt: new Date().toISOString(),
        });
      } else {
        existing.role = role;
      }

      writeSharedDB(sharedDb);
      syncSharedConfigToSupabase(config);
      return res.status(200).json({ success: true, config });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: "Failed to invite participant." });
    }
  });

  // --- ACCESS CODE DEDICATED ENDPOINTS ---
  app.post("/api/share/access-code/generate", async (req, res) => {
    try {
      const { chatId, expiresAfterValue = "never", defaultPermission = "chat", messages, title } = req.body || {};
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "A valid chatId is required." });
      }

      const safePermission = defaultPermission === "view" ? "view" : "chat";
      const actor = await resolveShareActor(req);
      if (!actor.authUser) {
        return res.status(401).json({ success: false, error: "Authentication required to generate access codes." });
      }
      const sharedDb = readSharedDB();
      let config = sharedDb[chatId];

      if (config) {
        const authCheck = isOwnerAuthorizedForConfig(config, actor);
        if (!authCheck.allowed) {
          return res.status(authCheck.status).json({ success: false, error: authCheck.error });
        }
      } else {
        config = {
          id: chatId,
          ownerEmail: actor.authUser.email,
          ownerName: actor.authUser?.fullName || actor.authUser.email.split("@")[0],
          isSharingActive: true,
          shareToken: generateCryptoShareToken(),
          expiresAt: null,
          defaultPermission: safePermission,
          participants: [],
          messages: Array.isArray(messages) ? messages.slice(0, 200) : [],
          title: (typeof title === "string" && title.trim().slice(0, 120)) || "Collaborative Conversation",
        };
        sharedDb[chatId] = config;
      }

      if (Array.isArray(messages) && messages.length > 0) {
        config.messages = messages.slice(0, 200);
      }
      if (typeof title === "string" && title.trim()) {
        config.title = title.trim().slice(0, 120);
      }

      let newCode = generateAccessCode();
      let collisionCount = 0;
      while (Object.values(sharedDb).some((c: any) => c.accessCode === newCode) && collisionCount < 10) {
        newCode = generateAccessCode();
        collisionCount++;
      }

      let expiresAtStr: string | null = null;
      const now = new Date();
      if (expiresAfterValue === "1h") {
        expiresAtStr = new Date(now.getTime() + 60 * 60 * 1000).toISOString();
      } else if (expiresAfterValue === "24h") {
        expiresAtStr = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
      } else if (expiresAfterValue === "7d") {
        expiresAtStr = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
      }

      config.accessCode = newCode;
      config.accessCodeExpiresAt = expiresAtStr;
      config.accessCodePermission = safePermission;
      config.accessCodeIsActive = true;
      config.accessCodeDurationType = ["1h", "24h", "7d", "never"].includes(expiresAfterValue)
        ? expiresAfterValue
        : "never";

      writeSharedDB(sharedDb);
      syncSharedConfigToSupabase(config);
      return res.status(200).json({ success: true, config });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: "Failed to generate access code." });
    }
  });

  // Sync messages into shared DB (owner or authorized editor only)
  app.post("/api/share/sync-messages", async (req, res) => {
    try {
      const { chatId, messages, title } = req.body || {};
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "A valid chatId is required." });
      }

      const actor = await resolveShareActor(req);
      if (!actor.authUser) {
        return res.status(401).json({ success: false, error: "Authentication required to sync shared messages." });
      }
      const sharedDb = readSharedDB();
      const config = sharedDb[chatId];

      if (!config) {
        return res.status(404).json({ success: false, error: "Shared configuration not found." });
      }

      const storedOwner = normalizeEmail(config.ownerEmail || "");
      const isOwner = Boolean(storedOwner && storedOwner !== "guest@nexa.ai" && actor.authUser.email === storedOwner);
      const isEditor =
        Array.isArray(config.participants) &&
        config.participants.some(
          (p: any) => normalizeEmail(p.email) === actor.authUser!.email && p.role === "editor"
        );
      if (!isOwner && !isEditor) {
        return res.status(403).json({ success: false, error: "Forbidden: insufficient permissions to sync messages." });
      }

      if (Array.isArray(messages)) config.messages = messages.slice(0, 200);
      if (typeof title === "string" && title.trim()) config.title = title.trim().slice(0, 120);

      writeSharedDB(sharedDb);
      syncSharedConfigToSupabase(config);

      return res.status(200).json({
        success: true,
        count: Array.isArray(messages) ? Math.min(messages.length, 200) : 0,
      });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: "Failed to sync shared messages." });
    }
  });

  // Toggle/Disable access code
  app.post("/api/share/access-code/disable", async (req, res) => {
    try {
      const { chatId } = req.body || {};
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "A valid chatId is required." });
      }

      const actor = await resolveShareActor(req);
      const sharedDb = readSharedDB();
      const config = sharedDb[chatId];
      if (!config) {
        return res.status(404).json({ success: false, error: "Sharing configuration not found." });
      }

      const authCheck = isOwnerAuthorizedForConfig(config, actor);
      if (!authCheck.allowed) {
        return res.status(authCheck.status).json({ success: false, error: authCheck.error });
      }

      config.accessCodeIsActive = false;
      writeSharedDB(sharedDb);
      syncSharedConfigToSupabase(config);
      return res.status(200).json({ success: true, config });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: "Failed to disable access code." });
    }
  });

  // Join shared conversation handler logic
  const handleJoinLogic = async (req: any, res: any) => {
    try {
      const body = req.body || {};
      const query = req.query || {};
      const params = req.params || {};

      const authUser = await verifyRequestAuth(req, getSupabaseServer());
      const requestedEmail = normalizeEmail(body.email || query.email || "");
      const email = authUser ? authUser.email : requestedEmail === "guest@nexa.ai" || !requestedEmail ? "guest@nexa.ai" : "guest@nexa.ai";
      const fullName = (
        authUser?.fullName ||
        body.fullName ||
        query.fullName ||
        body.name ||
        query.name ||
        "Guest Collaborator"
      )
        .toString()
        .trim()
        .slice(0, 80);

      const rawInput = (
        params.input ||
        params.chatId ||
        body.accessCode ||
        body.shareToken ||
        body.token ||
        body.input ||
        body.code ||
        body.chatId ||
        query.accessCode ||
        query.shareToken ||
        query.token ||
        query.input ||
        query.code ||
        query.chatId ||
        ""
      )
        .toString()
        .trim();

      if (!rawInput || rawInput.length > 512) {
        return res.status(400).json({
          success: false,
          error: "A valid share link, share token, or access code is required.",
        });
      }

      const found = await findSharedConfigAsync(rawInput);
      if (!found) {
        return res.status(404).json({
          success: false,
          error: "Invalid share link, access code, or the conversation no longer exists.",
        });
      }

      const { actualChatId: chatId, config } = found;
      const clean = cleanShareInput(rawInput);
      const isJoiningViaCode = Boolean(
        config.accessCode &&
          clean.toUpperCase().replace(/[- ]/g, "") ===
            config.accessCode.toUpperCase().replace(/[- ]/g, "")
      );
      const isJoiningViaShareToken = Boolean(config.shareToken && clean === config.shareToken);
      const isOwner = Boolean(
        (authUser && normalizeEmail(config.ownerEmail) === authUser.email) ||
          (normalizeEmail(config.ownerEmail) === "guest@nexa.ai" && email === "guest@nexa.ai")
      );

      if (!isJoiningViaCode && !isJoiningViaShareToken && !isOwner) {
        return res.status(403).json({
          success: false,
          error: "A valid share link token or access code is required to join.",
        });
      }

      if (isJoiningViaCode) {
        if (!config.accessCodeIsActive) {
          return res.status(400).json({ success: false, error: "This chat access code has been disabled by the owner." });
        }
        if (config.accessCodeExpiresAt && new Date(config.accessCodeExpiresAt) < new Date()) {
          return res.status(400).json({ success: false, error: "This chat access code has expired." });
        }
      } else {
        if (!config.isSharingActive) {
          return res.status(400).json({ success: false, error: "This shared conversation has been disabled by the owner." });
        }
        if (config.expiresAt && new Date(config.expiresAt) < new Date()) {
          return res.status(400).json({ success: false, error: "This shared conversation link has expired." });
        }
      }

      if (isOwner) {
        return res.status(200).json({ success: true, chatId, role: "owner", config });
      }

      const defaultPerm = isJoiningViaCode
        ? config.accessCodePermission || "chat"
        : config.defaultPermission || "chat";
      let role = defaultPerm === "chat" ? "editor" : "viewer";

      if (!Array.isArray(config.participants)) config.participants = [];
      const existingPart =
        email !== "guest@nexa.ai"
          ? config.participants.find((p: any) => normalizeEmail(p.email) === email)
          : null;

      if (!existingPart && email !== "guest@nexa.ai") {
        config.participants.push({
          email,
          name: fullName || email.split("@")[0],
          role,
          joinedAt: new Date().toISOString(),
        });
        const sharedDb = readSharedDB();
        sharedDb[chatId] = config;
        writeSharedDB(sharedDb);
        syncSharedConfigToSupabase(config);
      } else if (existingPart) {
        role = existingPart.role;
      }

      return res.status(200).json({
        success: true,
        chatId,
        role,
        config: sanitizeShareConfigForViewer(config, false),
      });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: "An internal error occurred while joining." });
    }
  };

  app.post("/api/share/join", shareJoinLimiter, handleJoinLogic);
  app.get("/api/share/join", shareJoinLimiter, handleJoinLogic);
  app.post("/api/share/join/:input", shareJoinLimiter, handleJoinLogic);
  app.get("/api/share/join/:input", shareJoinLimiter, handleJoinLogic);
  app.post("/api/share/:chatId/join", shareJoinLimiter, handleJoinLogic);

  // Validate Share Token or Access Code Endpoint (never returns secrets/config blob)
  const handleValidateLogic = async (req: any, res: any) => {
    try {
      const body = req.body || {};
      const query = req.query || {};
      const params = req.params || {};

      const rawInput = (
        params.input ||
        body.accessCode ||
        body.shareToken ||
        body.token ||
        body.input ||
        body.code ||
        body.chatId ||
        query.accessCode ||
        query.shareToken ||
        query.token ||
        query.input ||
        query.code ||
        query.chatId ||
        ""
      )
        .toString()
        .trim();

      if (!rawInput || rawInput.length > 512) {
        return res.status(400).json({ success: false, valid: false, error: "Share token or access code input is required." });
      }

      const found = await findSharedConfigAsync(rawInput);
      if (!found) {
        return res.status(200).json({ success: true, valid: false, error: "Invalid share link or access code." });
      }

      const { actualChatId, config } = found;
      if (!config.isSharingActive && !config.accessCodeIsActive) {
        return res.status(200).json({ success: true, valid: false, error: "Sharing has been disabled by the owner." });
      }

      const now = new Date();
      if (config.expiresAt && new Date(config.expiresAt) < now) {
        return res.status(200).json({ success: true, valid: false, error: "This share link has expired." });
      }

      return res.status(200).json({
        success: true,
        valid: true,
        chatId: actualChatId,
        isSharingActive: Boolean(config.isSharingActive),
        accessCodeIsActive: Boolean(config.accessCodeIsActive),
        defaultPermission: config.defaultPermission || "chat",
      });
    } catch (e: any) {
      return res.status(500).json({ success: false, valid: false, error: "Validation error." });
    }
  };

  app.post("/api/share/validate", shareJoinLimiter, handleValidateLogic);
  app.get("/api/share/validate", shareJoinLimiter, handleValidateLogic);
  app.post("/api/share/validate/:input", shareJoinLimiter, handleValidateLogic);
  app.get("/api/share/validate/:input", shareJoinLimiter, handleValidateLogic);

  // Revoke Share API Endpoint
  const handleRevokeLogic = async (req: any, res: any) => {
    try {
      const chatId = req.params.chatId || req.body?.chatId || req.body?.id;
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "A valid chatId is required." });
      }

      const actor = await resolveShareActor(req);
      const sharedDb = readSharedDB();
      const config = sharedDb[chatId];
      if (!config) {
        return res.status(404).json({ success: false, error: "Sharing configuration not found." });
      }

      const authCheck = isOwnerAuthorizedForConfig(config, actor);
      if (!authCheck.allowed) {
        return res.status(authCheck.status).json({ success: false, error: authCheck.error });
      }

      config.isSharingActive = false;
      config.accessCodeIsActive = false;
      writeSharedDB(sharedDb);
      syncSharedConfigToSupabase(config);

      broadcastToRoom(chatId, { type: "revoked", message: "Sharing has been revoked by the owner." });
      return res.status(200).json({ success: true, message: "Sharing revoked successfully.", config });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: "Failed to revoke sharing." });
    }
  };

  app.post("/api/share/revoke", handleRevokeLogic);
  app.post("/api/share/revoke/:chatId", handleRevokeLogic);

  // 7. Get share info
  app.get("/api/share/info/:chatId", async (req, res) => {
    try {
      const { chatId } = req.params;
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "Valid chatId is required." });
      }

      const found = await findSharedConfigAsync(chatId);
      if (!found) {
        return res.status(200).json({ success: true, isShared: false });
      }

      const { actualChatId, config } = found;
      const authUser = await verifyRequestAuth(req, getSupabaseServer());
      const storedOwner = normalizeEmail(config.ownerEmail || "");
      const token = ((req.query.token as string) || (req.query.shareToken as string) || "").trim();

      const isOwner = Boolean(authUser && storedOwner && storedOwner !== "guest@nexa.ai" && authUser.email === storedOwner);
      const isParticipant = Boolean(
        authUser &&
          Array.isArray(config.participants) &&
          config.participants.some((p: any) => normalizeEmail(p.email) === authUser.email)
      );
      const isTokenHolder = Boolean(
        token &&
          (token === config.shareToken ||
            (config.accessCode &&
              token.toUpperCase().replace(/[- ]/g, "") ===
                config.accessCode.toUpperCase().replace(/[- ]/g, "")))
      );

      if (!isOwner && !isParticipant && !isTokenHolder) {
        return res.status(403).json({
          success: false,
          isShared: true,
          actualChatId,
          isOwner: false,
          isParticipant: false,
          error: "Authentication or valid share token required.",
        });
      }

      return res.status(200).json({
        success: true,
        isShared: true,
        actualChatId,
        config: sanitizeShareConfigForViewer(config, isOwner),
        isOwner,
        isParticipant,
      });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: "Failed to load share info." });
    }
  });

  // 8. Get complete shared session (conversations & messages)
  app.get("/api/share/session/:chatId", async (req, res) => {
    try {
      const { chatId } = req.params;
      if (!chatId || chatId.length > 512) {
        return res.status(400).json({ success: false, error: "Valid chatId is required." });
      }

      const token = (
        (req.query.token as string) ||
        (req.query.shareToken as string) ||
        (req.query.accessCode as string) ||
        ""
      ).trim();

      const found = await findSharedConfigAsync(chatId);
      if (!found) {
        return res.status(404).json({
          success: false,
          error: "Shared conversation not found. The chat link or access code may be invalid or deleted.",
        });
      }

      const { actualChatId, config } = found;
      const authUser = await verifyRequestAuth(req, getSupabaseServer());
      const storedOwner = normalizeEmail(config.ownerEmail || "");

      const isOwner = Boolean(
        authUser && storedOwner && storedOwner !== "guest@nexa.ai" && authUser.email === storedOwner
      );
      const isParticipant = Boolean(
        authUser &&
          Array.isArray(config.participants) &&
          config.participants.some((p: any) => normalizeEmail(p.email) === authUser.email)
      );
      const isAccessViaValidToken = Boolean(
        token &&
          (token === config.shareToken ||
            (config.accessCode &&
              token.toUpperCase().replace(/[- ]/g, "") ===
                config.accessCode.toUpperCase().replace(/[- ]/g, "")))
      );
      const isDirectTokenMatch = Boolean(
        chatId === config.shareToken ||
          (config.accessCode &&
            chatId.toUpperCase().replace(/[- ]/g, "") ===
              config.accessCode.toUpperCase().replace(/[- ]/g, ""))
      );

      // Strict authorization: never allow access solely from config.isSharingActive without token/owner/participant
      if (!isOwner && !isParticipant && !isAccessViaValidToken && !isDirectTokenMatch) {
        return res.status(403).json({
          success: false,
          error: "Access denied. Valid credentials or share token required.",
        });
      }

      if (!config.isSharingActive && !isOwner) {
        return res.status(403).json({
          success: false,
          error: "Access denied. The owner has disabled sharing for this conversation.",
        });
      }

      if (config.expiresAt && new Date(config.expiresAt) < new Date()) {
        return res.status(400).json({
          success: false,
          error: "This shared conversation link has expired.",
        });
      }

      // Register authenticated collaborator once verified via valid token
      if (authUser && !isOwner && !isParticipant && (isAccessViaValidToken || isDirectTokenMatch)) {
        if (!Array.isArray(config.participants)) config.participants = [];
        const role = config.defaultPermission === "chat" ? "editor" : "viewer";
        config.participants.push({
          email: authUser.email,
          name: authUser.fullName || authUser.email.split("@")[0],
          role,
          joinedAt: new Date().toISOString(),
        });
        const sharedDb = readSharedDB();
        sharedDb[actualChatId] = config;
        writeSharedDB(sharedDb);
        syncSharedConfigToSupabase(config);
      }

      let session: any = null;
      const supabase = getSupabaseServer();
      if (supabase) {
        try {
          const { data: chatData, error: chatError } = await supabase
            .from("chats")
            .select("*")
            .eq("id", actualChatId)
            .maybeSingle();

          if (chatData && !chatError) {
            const { data: messagesData } = await supabase
              .from("messages")
              .select("*")
              .eq("chat_id", actualChatId)
              .order("timestamp", { ascending: true });

            session = {
              id: chatData.id,
              title: chatData.title,
              createdAt: chatData.created_at,
              updatedAt: chatData.updated_at,
              isPinned: chatData.is_pinned || false,
              pinOrder: chatData.pin_order,
              mode: chatData.mode || "general",
              selectedEngineId: chatData.selected_engine_id,
              userEmail: chatData.user_email,
              messages: (messagesData || []).map((msg: any) => ({
                id: msg.id,
                role: msg.role,
                content: msg.content,
                timestamp: msg.timestamp,
                engineId: msg.engine_id,
                sources: msg.sources || null,
                factCheck: msg.fact_check || null,
                researchReport: msg.research_report || null,
                quiz: msg.quiz || null,
                attachment: msg.attachment || null,
                reaction: msg.reaction || null,
              })),
            };
          } else if (chatError && isSupabaseNetworkError(chatError)) {
            markSupabaseOffline();
          }
        } catch (supaErr: any) {
          if (isSupabaseNetworkError(supaErr)) {
            markSupabaseOffline();
          }
        }
      }

      if (!session) {
        const userDb = readDB();
        const ownerRecord = userDb[config.ownerEmail];
        if (ownerRecord && Array.isArray(ownerRecord.chats)) {
          session = ownerRecord.chats.find((c: any) => c.id === actualChatId);
        }
      }

      if (!session) {
        const sharedDb = readSharedDB();
        const sharedRecord = sharedDb[actualChatId];
        session = {
          id: actualChatId,
          title: sharedRecord?.title || "Collaborative Chat",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          isPinned: false,
          mode: "general",
          userEmail: config.ownerEmail,
          messages: sharedRecord?.messages || [],
        };
      } else if (!session.messages || session.messages.length === 0) {
        const sharedDb = readSharedDB();
        const sharedRecord = sharedDb[actualChatId];
        if (sharedRecord && Array.isArray(sharedRecord.messages) && sharedRecord.messages.length > 0) {
          session.messages = sharedRecord.messages;
          if (sharedRecord.title) session.title = sharedRecord.title;
        }
      }

      return res.status(200).json({
        success: true,
        session,
        config: sanitizeShareConfigForViewer(config, isOwner),
      });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: "Failed to retrieve shared session." });
    }
  });

  // 9. Diagnostic info for shared chats (strictly owner, participant, or admin only; redacted secrets)
  app.get("/api/share/diagnostics/:chatId", diagnosticsLimiter, async (req, res) => {
    try {
      const { chatId } = req.params;
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "Valid chatId is required." });
      }

      const authUser = await verifyRequestAuth(req, getSupabaseServer());
      if (!authUser) {
        return res.status(401).json({ success: false, error: "Authentication required for diagnostics." });
      }

      const sharedDb = readSharedDB();
      const config = sharedDb[chatId];
      if (!config) {
        return res.status(404).json({ success: false, error: "Shared configuration not found." });
      }

      const isOwner = normalizeEmail(config.ownerEmail) === authUser.email;
      const isParticipant =
        Array.isArray(config.participants) &&
        config.participants.some((p: any) => normalizeEmail(p.email) === authUser.email);

      if (!isOwner && !isParticipant) {
        return res.status(403).json({ success: false, error: "Forbidden: only the owner or registered participants can view diagnostics." });
      }

      const results: any = {
        timestamp: new Date().toISOString(),
        chatId,
        errors: [],
        warnings: [],
        checks: {
          sharedDb: {
            exists: true,
            hasConfig: true,
            config: {
              isSharingActive: Boolean(config.isSharingActive),
              expiresAt: config.expiresAt || null,
              hasExpired: config.expiresAt ? new Date(config.expiresAt) < new Date() : false,
              participantsCount: Array.isArray(config.participants) ? config.participants.length : 0,
              accessCodeEnabled: Boolean(config.accessCode && config.accessCodeIsActive),
            },
          },
          authorization: {
            isOwner,
            isParticipant,
            isSharingActive: Boolean(config.isSharingActive),
            canAccess: true,
          },
          supabase: {
            clientInitialized: Boolean(getSupabaseServer()),
            urlConfigured: Boolean(process.env.VITE_SUPABASE_URL),
            anonKeyConfigured: Boolean(process.env.VITE_SUPABASE_ANON_KEY),
          },
        },
        success: true,
      };

      return res.status(200).json(results);
    } catch (err: any) {
      return res.status(500).json({ success: false, error: "Diagnostic check failed." });
    }
  });

  // Lightweight health probe endpoint
  app.get("/api/health", (_req, res) => {
    return res.status(200).json({ ok: true, status: "healthy" });
  });

  // Catch-All 404 for API endpoints to ensure JSON response instead of HTML
  app.all("/api/*", (req, res) => {
    console.warn(`[Nexa Server] 404 Unhandled API route requested: ${req.method} ${req.originalUrl}`);
    return res.status(404).json({
      success: false,
      error: `API endpoint not found: ${req.method} ${req.originalUrl}`
    });
  });

  // JSON error handler for /api/* (handles malformed JSON bodies, payload too large, and unexpected errors without HTML)
  app.use("/api", (err: any, _req: any, res: any, _next: any) => {
    if (res.writableEnded) return;
    const status = err?.status || err?.statusCode || (err?.type === "entity.parse.failed" ? 400 : 500);
    const isJsonSyntax = err?.type === "entity.parse.failed" || (err instanceof SyntaxError && status === 400);
    const message = isJsonSyntax
      ? "Invalid JSON request body."
      : status === 413
        ? "Request payload exceeds allowed size limit."
        : "Internal API error.";
    console.error("[Imbris Express API Error]", redactSensitiveText(err?.message || err));
    return res.status(status).json({
      success: false,
      error: message,
      errorCategory: status >= 500 ? "server_error" : "validation",
      isError: true,
    });
  });

  // Serve static UI assets
  if (process.env.NODE_ENV !== "production") {
    // Vite middleware for dev serving with HMR disabled (platform-managed restarts)
    if (!process.env.DISABLE_HMR) {
      process.env.DISABLE_HMR = "true";
    }
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    // Static distribution serving in production runtime
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  // WebSocket active rooms
  // Key: chatId, Value: Set of WebSocket connections with custom metadata
  const activeRooms = new Map<string, Set<any>>();

  function broadcastToRoom(chatId: string, payload: any, skipSocket?: any) {
    const clients = activeRooms.get(chatId);
    if (!clients) return;

    const messageString = JSON.stringify(payload);
    clients.forEach((client: any) => {
      if (client !== skipSocket && client.readyState === WebSocket.OPEN) {
        client.send(messageString);
      }
    });
  }

  // Bind to 0.0.0.0 on port 3000 exclusively
  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`[Imbris Server] Dynamic fullstack service running on http://0.0.0.0:${PORT}`);
  });
  server.on("error", (err: NodeJS.ErrnoException) => {
    console.error(`[Imbris Server] Failed to bind http://0.0.0.0:${PORT}:`, err?.message || err);
    process.exit(1);
  });

  // WebSocket upgrade and connection setup (Origin validation + maxPayload)
  const wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
  const liveWss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });

  server.on("upgrade", (request, socket, head) => {
    const wsProtocol = String(request.headers["sec-websocket-protocol"] || "");
    if (wsProtocol.includes("vite-hmr")) {
      socket.destroy();
      return;
    }
    const origin = request.headers.origin as string | undefined;
    if (origin && !isOriginAllowed(origin, request)) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }

    let pathname = "/";
    try {
      pathname = new URL(request.url || "/", "http://127.0.0.1").pathname;
    } catch {
      pathname = "/";
    }

    if (pathname === "/ws/live") {
      liveWss.handleUpgrade(request, socket, head, (ws) => {
        liveWss.emit("connection", ws, request);
      });
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request);
    });
  });

  liveWss.on("connection", (ws, request) => {
    attachLiveAudioSession(ws, request.url);
  });

  wss.on("connection", (ws: any) => {
    ws.isAlive = true;

    ws.on("pong", () => {
      ws.isAlive = true;
    });

    ws.on("message", async (message: string) => {
      try {
        const raw = typeof message === "string" ? message : String(message);
        if (raw.length > 128 * 1024) return;
        const payload = JSON.parse(raw);
        const { type, chatId } = payload || {};

        if (!isValidChatId(chatId)) return;

        switch (type) {
          case "join-room": {
            const { user, shareToken, accessCode, authToken } = payload;
            const found = await findSharedConfigAsync(chatId);
            if (!found || !found.config) {
              ws.send(JSON.stringify({ type: "revoked", message: "Shared conversation does not exist." }));
              ws.close(1008, "Room not found");
              return;
            }

            const config = found.config;
            const reqAuthHeader = typeof authToken === "string" && authToken.trim()
              ? { headers: { authorization: `Bearer ${authToken.trim()}` } }
              : { headers: {} };
            const verifiedUser = await verifyRequestAuth(reqAuthHeader, getSupabaseServer());

            const storedOwner = normalizeEmail(config.ownerEmail || "");
            const isOwner = Boolean(
              verifiedUser && storedOwner && storedOwner !== "guest@nexa.ai" && verifiedUser.email === storedOwner
            );
            const matchedParticipant = verifiedUser && Array.isArray(config.participants)
              ? config.participants.find((p: any) => normalizeEmail(p.email) === verifiedUser.email)
              : null;
            const normalizedToken = typeof shareToken === "string" ? shareToken.trim() : "";
            const normalizedCode = typeof accessCode === "string" ? accessCode.trim().toUpperCase().replace(/[- ]/g, "") : "";
            const configCode = (config.accessCode || "").toUpperCase().replace(/[- ]/g, "");

            const hasValidToken = Boolean(
              (normalizedToken && normalizedToken === config.shareToken) ||
                (normalizedCode && configCode && normalizedCode === configCode) ||
                (normalizedToken && configCode && normalizedToken.toUpperCase().replace(/[- ]/g, "") === configCode)
            );

            if (!isOwner && !matchedParticipant && !hasValidToken) {
              ws.send(JSON.stringify({ type: "revoked", message: "Unauthorized to join this room." }));
              ws.close(1008, "Unauthorized");
              return;
            }

            if (!config.isSharingActive && !isOwner) {
              ws.send(JSON.stringify({ type: "revoked", message: "Sharing is currently disabled by the owner." }));
              ws.close(1008, "Sharing disabled");
              return;
            }

            let resolvedRole: "owner" | "editor" | "viewer" = "viewer";
            if (isOwner) {
              resolvedRole = "owner";
            } else if (matchedParticipant) {
              resolvedRole = matchedParticipant.role === "editor" ? "editor" : "viewer";
            } else {
              resolvedRole = config.defaultPermission === "chat" ? "editor" : "viewer";
            }

            const email = verifiedUser?.email || normalizeEmail(user?.email) || "guest@nexa.ai";
            const displayName = (verifiedUser?.fullName || user?.fullName || email.split("@")[0] || "Collaborator")
              .toString()
              .trim()
              .slice(0, 60);

            ws.chatId = found.actualChatId;
            ws.userEmail = email;
            ws.userName = displayName;
            ws.role = resolvedRole;
            ws.userAvatar = `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(displayName)}`;

            if (!activeRooms.has(ws.chatId)) {
              activeRooms.set(ws.chatId, new Set());
            }
            activeRooms.get(ws.chatId)!.add(ws);

            const participants = Array.from(activeRooms.get(ws.chatId)!).map((client: any) => ({
              email: client.userEmail,
              name: client.userName,
              avatarUrl: client.userAvatar,
              isTyping: Boolean(client.isTyping),
            }));

            broadcastToRoom(ws.chatId, { type: "presence-update", participants });
            broadcastToRoom(ws.chatId, {
              type: "notification",
              message: `${ws.userName} joined the session`,
              timestamp: new Date().toISOString(),
            });
            break;
          }

          case "leave-room": {
            handleClientLeave(ws);
            break;
          }

          case "typing": {
            if (!ws.chatId || ws.chatId !== chatId) return;
            ws.isTyping = Boolean(payload.isTyping);
            const roomClients = activeRooms.get(chatId);
            if (!roomClients) return;

            const participants = Array.from(roomClients).map((client: any) => ({
              email: client.userEmail,
              name: client.userName,
              avatarUrl: client.userAvatar,
              isTyping: Boolean(client.isTyping),
            }));

            broadcastToRoom(chatId, { type: "presence-update", participants }, ws);
            break;
          }

          case "message-sync": {
            if (!ws.chatId || ws.chatId !== chatId) return;
            if (ws.role === "viewer") {
              ws.send(JSON.stringify({ type: "error", message: "Viewers have read-only access in this room." }));
              return;
            }

            const { message: msg } = payload;
            if (!msg || typeof msg !== "object" || typeof msg.id !== "string" || typeof msg.content !== "string") {
              return;
            }

            const sanitizedContent = msg.content.slice(0, 32000);
            const safeRole = msg.role === "assistant" ? "assistant" : "user";

            const sharedDb = readSharedDB();
            const config = sharedDb[chatId];
            if (config && (config.isSharingActive || ws.role === "owner")) {
              const enrichedMsg = {
                id: msg.id.slice(0, 128),
                role: safeRole,
                content: sanitizedContent,
                timestamp: typeof msg.timestamp === "string" ? msg.timestamp : new Date().toISOString(),
                senderName: ws.userName,
                senderEmail: ws.userEmail,
              };

              const userDb = readDB();
              const ownerRecord = userDb[config.ownerEmail];
              if (ownerRecord && Array.isArray(ownerRecord.chats)) {
                const session = ownerRecord.chats.find((c: any) => c.id === chatId);
                if (session) {
                  if (!Array.isArray(session.messages)) session.messages = [];
                  const exists = session.messages.some((m: any) => m.id === enrichedMsg.id);
                  if (!exists) {
                    session.messages.push(enrichedMsg);
                    session.updatedAt = new Date().toISOString();
                    writeDB(userDb);
                  }
                }
              }

              broadcastToRoom(
                chatId,
                {
                  type: "message-sync",
                  message: enrichedMsg,
                },
                ws
              );
            }
            break;
          }

          case "read-receipt": {
            if (!ws.chatId || ws.chatId !== chatId) return;
            const { messageId } = payload;
            if (typeof messageId !== "string") return;
            broadcastToRoom(
              chatId,
              {
                type: "read-receipt",
                messageId: messageId.slice(0, 128),
                userEmail: ws.userEmail,
                userName: ws.userName,
              },
              ws
            );
            break;
          }
        }
      } catch {
        // Ignore malformed WS payloads cleanly
      }
    });

    ws.on("close", () => {
      handleClientLeave(ws);
    });

    ws.on("error", () => {
      handleClientLeave(ws);
    });
  });

  function handleClientLeave(ws: any) {
    const chatId = ws.chatId;
    if (!chatId) return;

    const clients = activeRooms.get(chatId);
    if (clients) {
      clients.delete(ws);

      if (clients.size === 0) {
        activeRooms.delete(chatId);
      } else {
        const participants = Array.from(clients).map((client: any) => ({
          email: client.userEmail,
          name: client.userName,
          avatarUrl: client.userAvatar,
          isTyping: Boolean(client.isTyping),
        }));

        broadcastToRoom(chatId, {
          type: "presence-update",
          participants,
        });

        broadcastToRoom(chatId, {
          type: "notification",
          message: `${ws.userName} left the session`,
          timestamp: new Date().toISOString(),
        });
      }
    }
    ws.chatId = null;
  }

  // Heartbeat keep-alive loop
  const interval = setInterval(() => {
    wss.clients.forEach((ws: any) => {
      const customWs = ws as any;
      if (customWs.isAlive === false) {
        return ws.terminate();
      }
      customWs.isAlive = false;
      ws.ping();
    });
  }, 30000);

  wss.on("close", () => {
    clearInterval(interval);
  });

  startAutomationScheduler();
}

startServer().catch((err) => {
  console.error("[Imbris Server] Fatal startup error:", err);
  process.exit(1);
});
