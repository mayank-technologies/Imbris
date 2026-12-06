import { createClient } from "@supabase/supabase-js";
import crypto from "crypto";
import fs from "fs";
import path from "path";

const DB_PATH = path.join("/tmp", "nexa_shared_db.json");
let memorySharedDb: Record<string, any> = {};

function readSharedDB(): Record<string, any> {
  try {
    if (fs.existsSync(DB_PATH)) {
      const content = fs.readFileSync(DB_PATH, "utf8");
      return JSON.parse(content);
    }
  } catch (e) {
    console.error("[Imbris Share Serverless] Error reading DB");
  }
  return memorySharedDb;
}

function writeSharedDB(data: Record<string, any>) {
  memorySharedDb = data;
  try {
    fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
  } catch {
    // ignore read-only fs errors
  }
}

function getSupabaseServer() {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  if (url && anonKey) {
    return createClient(url, anonKey);
  }
  return null;
}

function getAllowedCorsOrigin(req: any): string | null {
  const origin = req?.headers?.origin;
  if (!origin || typeof origin !== "string") return null;
  const allowed = new Set<string>();
  const addUrlOrigin = (val?: string) => {
    if (!val) return;
    try {
      allowed.add(new URL(val.trim()).origin);
    } catch {
      // ignore
    }
  };
  addUrlOrigin(process.env.APP_URL);
  addUrlOrigin(process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined);
  for (const item of (process.env.ALLOWED_ORIGINS || "").split(",")) {
    addUrlOrigin(item);
  }
  const host = typeof req?.headers?.host === "string" ? req.headers.host.split(",")[0].trim() : "";
  if (host) {
    addUrlOrigin(`https://${host}`);
    addUrlOrigin(`http://${host}`);
  }
  if (process.env.NODE_ENV !== "production") {
    allowed.add("http://localhost:3000");
    allowed.add("http://127.0.0.1:3000");
    allowed.add("http://localhost:5173");
    allowed.add("http://127.0.0.1:5173");
  }
  if (allowed.has(origin)) return origin;
  try {
    if (host && new URL(origin).host.toLowerCase() === host.toLowerCase()) {
      return origin;
    }
  } catch {
    return null;
  }
  return null;
}

const shareRateBuckets = new Map<string, { count: number; resetAt: number }>();
function checkShareRateLimit(
  req: any,
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const fwd = req?.headers?.["x-forwarded-for"];
  const rawIp = Array.isArray(fwd) ? fwd[0] : typeof fwd === "string" ? fwd.split(",")[0] : "";
  const ip = (rawIp || req?.socket?.remoteAddress || "unknown").trim();
  const key = `${bucketKey}:${ip}`;
  const now = Date.now();
  let bucket = shareRateBuckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    shareRateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  if (shareRateBuckets.size > 3000) {
    for (const [k, v] of shareRateBuckets) {
      if (v.resetAt <= now) shareRateBuckets.delete(k);
    }
  }
  return {
    allowed: bucket.count <= maxRequests,
    retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
  };
}

function isValidChatId(raw: unknown): raw is string {
  return typeof raw === "string" && /^[a-zA-Z0-9._-]{3,128}$/.test(raw.trim());
}

function sanitizePostgrestFilterValue(raw: string): string {
  return String(raw || "")
    .replace(/[,()\\'"`\s]/g, "")
    .slice(0, 160);
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

interface VerifiedUser {
  uid: string;
  email: string;
  fullName?: string;
}

async function verifySupabaseBearer(
  req: any,
  supabase: ReturnType<typeof getSupabaseServer>
): Promise<VerifiedUser | null> {
  const rawAuth = req?.headers?.authorization;
  const headerStr = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
  const match = typeof headerStr === "string" ? headerStr.match(/^Bearer\s+(.+)$/i) : null;
  const token = match?.[1]?.trim();
  if (!token || !supabase) return null;

  try {
    const { data, error } = await supabase.auth.getUser(token);
    const email = data?.user?.email?.toLowerCase().trim();
    if (error || !email) return null;
    return {
      uid: data.user.id,
      email,
      fullName:
        data.user.user_metadata?.full_name || data.user.user_metadata?.name || undefined,
    };
  } catch {
    return null;
  }
}

async function isVerifiedUserPremium(
  email: string,
  supabase: ReturnType<typeof getSupabaseServer>
): Promise<boolean> {
  const normalizedEmail = email.toLowerCase().trim();
  if (!normalizedEmail || !supabase) return false;
  try {
    const { data: wl } = await supabase
      .from("waitlist")
      .select("email")
      .eq("email", normalizedEmail)
      .maybeSingle();
    if (wl) return true;

    const { data: usr } = await supabase
      .from("users")
      .select("preferences")
      .eq("email", normalizedEmail)
      .maybeSingle();
    if (usr?.preferences?.isPremium || usr?.preferences?.plan === "premium") return true;
  } catch {
    // fail closed
  }
  return false;
}

function isAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  const allowlist = (process.env.IMBRIS_ADMIN_EMAILS || "")
    .split(",")
    .map((s) => s.toLowerCase().trim())
    .filter(Boolean);
  return allowlist.includes(email.toLowerCase().trim());
}

function generateAccessCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 6; i++) {
    s += chars.charAt(crypto.randomInt(0, chars.length));
  }
  return `NXA-${s}`;
}

function generateShareToken(): string {
  return `sh_${crypto.randomBytes(18).toString("base64url")}`;
}

function cleanShareInput(input: string): string {
  if (!input) return "";
  let clean = input.trim();
  if (clean.includes("://")) {
    try {
      const url = new URL(clean);
      clean = url.pathname + url.search + url.hash;
    } catch {
      clean = clean.split("://")[1] || clean;
      if (clean.includes("/")) clean = clean.substring(clean.indexOf("/"));
    }
  }
  if (clean.includes("/share/thread/")) clean = clean.split("/share/thread/")[1] || clean;
  else if (clean.includes("/share/")) clean = clean.split("/share/")[1] || clean;
  else if (clean.includes("/code/")) clean = clean.split("/code/")[1] || clean;

  if (clean.startsWith("thread/")) clean = clean.replace("thread/", "");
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
}

function sanitizeConfigForViewer(config: any, isOwner: boolean) {
  if (!config) return null;
  if (isOwner) return config;
  return {
    id: config.id,
    ownerName: config.ownerName,
    isSharingActive: config.isSharingActive,
    defaultPermission: config.defaultPermission,
    participants: Array.isArray(config.participants)
      ? config.participants.map((p: any) => ({ name: p.name, role: p.role }))
      : [],
  };
}

const syncSharedConfigToSupabase = async (config: any) => {
  const supabase = getSupabaseServer();
  if (!supabase || !config || !config.id) return;
  try {
    try {
      await supabase.from("shared_conversations").upsert(
        {
          id: config.id,
          chat_id: config.id,
          owner_email: config.ownerEmail,
          owner_name: config.ownerName,
          is_sharing_active: config.isSharingActive !== false,
          share_token: config.shareToken,
          expires_at: config.expiresAt || null,
          default_permission: config.defaultPermission || "chat",
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" }
      );
    } catch {}

    if (Array.isArray(config.participants)) {
      for (const p of config.participants) {
        try {
          await supabase.from("shared_participants").upsert(
            {
              chat_id: config.id,
              email: p.email,
              name: p.name,
              role: p.role || "editor",
              joined_at: p.joinedAt || new Date().toISOString(),
            },
            { onConflict: "chat_id,email" }
          );
        } catch {}
      }
    }

    if (config.accessCode) {
      try {
        await supabase.from("share_codes").upsert(
          {
            chat_id: config.id,
            access_code: config.accessCode,
            is_active: config.accessCodeIsActive !== false,
            expires_at: config.accessCodeExpiresAt || null,
            permission: config.accessCodePermission || "chat",
            duration_type: config.accessCodeDurationType || "never",
          },
          { onConflict: "chat_id" }
        );
      } catch {}
    }
  } catch (e: any) {
    console.warn("[Imbris Share Serverless] Supabase sync notice:", e?.message || "sync_warning");
  }
};

const findSharedConfig = (input: string) => {
  if (!input) return null;
  const sharedDb = readSharedDB();
  const clean = cleanShareInput(input);

  if (sharedDb[clean]) return { actualChatId: clean, config: sharedDb[clean] };
  if (sharedDb[input]) return { actualChatId: input, config: sharedDb[input] };

  const foundByTokenKey = Object.keys(sharedDb).find(
    (id) => sharedDb[id].shareToken === clean || sharedDb[id].shareToken === input
  );
  if (foundByTokenKey) return { actualChatId: foundByTokenKey, config: sharedDb[foundByTokenKey] };

  const normalizedInput = clean.toUpperCase().replace(/[- ]/g, "");
  if (normalizedInput) {
    const foundByCodeKey = Object.keys(sharedDb).find((id) => {
      const dbCode = sharedDb[id].accessCode;
      if (!dbCode) return false;
      return dbCode.toUpperCase().replace(/[- ]/g, "") === normalizedInput;
    });
    if (foundByCodeKey) return { actualChatId: foundByCodeKey, config: sharedDb[foundByCodeKey] };
  }

  return null;
};

const findSharedConfigAsync = async (input: string) => {
  if (!input) return null;
  const syncResult = findSharedConfig(input);
  if (syncResult) return syncResult;

  const clean = cleanShareInput(input);
  const safeClean = sanitizePostgrestFilterValue(clean);
  const safeInput = sanitizePostgrestFilterValue(input);
  const safeNormalized = sanitizePostgrestFilterValue(clean.toUpperCase().replace(/[- ]/g, ""));
  if (!safeClean && !safeInput) return null;

  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      const { data: convData } = await supabase
        .from("shared_conversations")
        .select("*")
        .or(
          `chat_id.eq.${safeClean || safeInput},share_token.eq.${safeClean || safeInput}`
        )
        .maybeSingle();

      let matchedChatId: string | null = null;
      if (convData) {
        matchedChatId = convData.chat_id || convData.id;
      } else if (safeNormalized) {
        const { data: codeData } = await supabase
          .from("share_codes")
          .select("*")
          .or(
            `access_code.eq.${safeClean},access_code.ilike.${safeClean},access_code.ilike.${safeNormalized}`
          )
          .maybeSingle();
        if (codeData) matchedChatId = codeData.chat_id;
      }

      if (matchedChatId) {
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
          const config = {
            id: sc.chat_id || sc.id,
            ownerEmail: sc.owner_email || "",
            ownerName: sc.owner_name || "Owner",
            isSharingActive: sc.is_sharing_active !== false,
            shareToken: sc.share_token,
            expiresAt: sc.expires_at || null,
            defaultPermission: sc.default_permission || "chat",
            participants: (parts || []).map((p: any) => ({
              email: p.email,
              name: p.name,
              role: p.role || "editor",
              joinedAt: p.joined_at,
            })),
            accessCode: scode?.access_code || null,
            accessCodeExpiresAt: scode?.expires_at || null,
            accessCodePermission: scode?.permission || "chat",
            accessCodeIsActive: scode?.is_active !== false,
            accessCodeDurationType: scode?.duration_type || "never",
          };

          const sharedDb = readSharedDB();
          sharedDb[config.id] = config;
          writeSharedDB(sharedDb);

          return { actualChatId: config.id, config };
        }
      }
    } catch {
      console.warn("[Imbris Share Serverless] Error querying Supabase share record");
    }
  }

  return null;
};

function isAccessCodeMatchAndValid(conf: any, rawInput: string): boolean {
  if (!conf?.accessCode || conf.accessCodeIsActive === false) return false;
  if (conf.accessCodeExpiresAt && new Date(conf.accessCodeExpiresAt).getTime() < Date.now()) {
    return false;
  }
  const clean = cleanShareInput(rawInput).toUpperCase().replace(/[- ]/g, "");
  const expected = String(conf.accessCode).toUpperCase().replace(/[- ]/g, "");
  return Boolean(clean && expected && timingSafeEqualStr(clean, expected));
}

function isShareTokenMatchAndValid(conf: any, rawInput: string): boolean {
  if (!conf?.shareToken || conf.isSharingActive === false) return false;
  if (conf.expiresAt && new Date(conf.expiresAt).getTime() < Date.now()) {
    return false;
  }
  const clean = cleanShareInput(rawInput);
  return Boolean(clean && timingSafeEqualStr(clean, conf.shareToken));
}

function isOwnerAuthorized(conf: any, authUser: VerifiedUser | null): boolean {
  if (!conf || !authUser?.email) return false;
  const ownerEmail = String(conf.ownerEmail || "").toLowerCase().trim();
  if (!ownerEmail || ownerEmail === "guest@nexa.ai") return false;
  return ownerEmail === authUser.email;
}

export default async function handler(req: any, res: any) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Content-Type", "application/json");

  const origin = req?.headers?.origin;
  const allowedOrigin = getAllowedCorsOrigin(req);
  if (origin) {
    if (allowedOrigin) {
      res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Credentials", "true");
    } else if (
      req.method === "OPTIONS" ||
      ["POST", "PUT", "PATCH", "DELETE"].includes((req.method || "").toUpperCase())
    ) {
      return res.status(403).json({ success: false, error: "Origin not permitted by CORS policy." });
    }
  }
  res.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS,POST,PUT,DELETE");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, X-Requested-With");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  const generalRl = checkShareRateLimit(req, "share_general", 60, 60_000);
  if (!generalRl.allowed) {
    res.setHeader("Retry-After", String(generalRl.retryAfterSec));
    return res.status(429).json({ success: false, error: "Too many share requests. Please slow down." });
  }

  const pathQuery = req.query ? req.query.path : undefined;
  const pathSegments = Array.isArray(pathQuery) ? pathQuery : typeof pathQuery === "string" ? [pathQuery] : [];

  let action = pathSegments[0] || "";
  let targetId = pathSegments[1] || "";
  let subAction = pathSegments[2] || "";

  if (!action && req.url) {
    const urlParts = req.url.split("?")[0].split("/").filter(Boolean);
    const shareIdx = urlParts.indexOf("share");
    if (shareIdx !== -1) {
      action = urlParts[shareIdx + 1] || "";
      targetId = urlParts[shareIdx + 2] || "";
      subAction = urlParts[shareIdx + 3] || "";
    }
  }

  const method = req.method ? req.method.toUpperCase() : "GET";
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const reqQuery = req.query || {};

  const supabase = getSupabaseServer();
  const authUser = await verifySupabaseBearer(req, supabase);

  try {
    // 1. CREATE or ENABLE sharing (requires authenticated Premium owner)
    if (action === "create" || action === "enable") {
      if (!authUser) {
        return res.status(401).json({ success: false, error: "Authentication required to manage sharing." });
      }
      const isPremium = await isVerifiedUserPremium(authUser.email, supabase);
      if (!isPremium) {
        return res.status(403).json({ success: false, error: "Premium subscription required." });
      }

      const chatId = body.chatId || targetId;
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "Invalid chatId." });
      }

      const ownerEmail = authUser.email;
      const ownerName = authUser.fullName || body.ownerName || ownerEmail.split("@")[0] || "Owner";
      const defaultPermission = body.defaultPermission === "view" ? "view" : "chat";

      const existingResult = await findSharedConfigAsync(chatId);
      const sharedDb = readSharedDB();

      let config = existingResult?.config;
      if (config && !isOwnerAuthorized(config, authUser)) {
        return res.status(403).json({ success: false, error: "Only the conversation owner can manage sharing." });
      }

      if (!config) {
        config = {
          id: chatId,
          ownerEmail,
          ownerName,
          isSharingActive: true,
          shareToken: generateShareToken(),
          expiresAt: null,
          defaultPermission,
          participants: [],
          accessCode: generateAccessCode(),
          accessCodeExpiresAt: null,
          accessCodePermission: defaultPermission,
          accessCodeIsActive: true,
          accessCodeDurationType: "never",
        };
      } else {
        config.isSharingActive = true;
        if (!config.shareToken) config.shareToken = generateShareToken();
        if (!config.accessCode) config.accessCode = generateAccessCode();
      }

      const initialMessages = Array.isArray(body.messages) ? body.messages.slice(0, 300) : [];
      const initialTitle = typeof body.title === "string" ? body.title.slice(0, 140) : "";
      if (initialMessages.length > 0) (config as any).messages = initialMessages;
      if (initialTitle) (config as any).title = initialTitle;

      sharedDb[chatId] = config;
      writeSharedDB(sharedDb);
      await syncSharedConfigToSupabase(config);

      if (supabase) {
        try {
          if (initialTitle) {
            await supabase.from("chats").upsert(
              {
                id: chatId,
                title: initialTitle,
                user_email: ownerEmail,
                updated_at: new Date().toISOString(),
              },
              { onConflict: "id" }
            );
          }

          if (initialMessages.length > 0) {
            for (const msg of initialMessages) {
              if (msg && msg.id) {
                await supabase.from("messages").upsert(
                  {
                    id: msg.id,
                    chat_id: chatId,
                    role: msg.role,
                    content: typeof msg.content === "string" ? msg.content.slice(0, 24000) : "",
                    timestamp: msg.timestamp || new Date().toISOString(),
                    engine_id: msg.engineId || null,
                    sources: msg.sources || null,
                    fact_check: msg.factCheck || null,
                    research_report: msg.researchReport || null,
                    quiz: msg.quiz || null,
                    attachment: msg.attachment || null,
                    reaction: msg.reaction || null,
                  },
                  { onConflict: "id" }
                );
              }
            }
          }
        } catch {
          // non-fatal sync warning
        }
      }

      return res.status(200).json({
        success: true,
        shareToken: config.shareToken,
        config,
        config_alias: config,
      });
    }

    // 2. GET INFO (strict owner/participant/token gating, secret redaction for non-owners)
    if (action === "info") {
      const chatId = targetId || (reqQuery.chatId as string);
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "Invalid chatId." });
      }

      const found = await findSharedConfigAsync(chatId);
      if (!found) {
        return res.status(200).json({
          success: true,
          isShared: false,
          actualChatId: chatId,
          config: null,
          isOwner: false,
          isParticipant: false,
        });
      }

      const conf = found.config;
      const tokenParam =
        (typeof reqQuery.token === "string" ? reqQuery.token : "") ||
        (typeof reqQuery.shareToken === "string" ? reqQuery.shareToken : "");
      const isOwner = isOwnerAuthorized(conf, authUser);
      const isParticipant = Boolean(
        authUser?.email &&
          Array.isArray(conf.participants) &&
          conf.participants.some((p: any) => p.email?.toLowerCase() === authUser.email)
      );
      const hasValidToken = Boolean(tokenParam && isShareTokenMatchAndValid(conf, tokenParam));

      if (!isOwner && !isParticipant && !hasValidToken) {
        return res.status(403).json({
          success: false,
          error: "Authentication or valid share token required to view share info.",
        });
      }

      return res.status(200).json({
        success: true,
        isShared: conf.isSharingActive !== false,
        actualChatId: found.actualChatId,
        config: sanitizeConfigForViewer(conf, isOwner),
        isOwner,
        isParticipant,
      });
    }

    // 3. TOGGLE SHARING (owner only)
    if (action === "toggle") {
      if (!authUser) {
        return res.status(401).json({ success: false, error: "Authentication required." });
      }
      const chatId = targetId || body.chatId;
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "Invalid chatId." });
      }
      const found = await findSharedConfigAsync(chatId);
      const sharedDb = readSharedDB();

      if (!found || !sharedDb[found.actualChatId]) {
        return res.status(404).json({ success: false, error: "Share configuration not found." });
      }
      if (!isOwnerAuthorized(sharedDb[found.actualChatId], authUser)) {
        return res.status(403).json({ success: false, error: "Only the owner can toggle sharing." });
      }

      sharedDb[found.actualChatId].isSharingActive =
        body.isSharingActive !== undefined ? Boolean(body.isSharingActive) : true;
      writeSharedDB(sharedDb);
      await syncSharedConfigToSupabase(sharedDb[found.actualChatId]);

      return res.status(200).json({
        success: true,
        config: sharedDb[found.actualChatId],
      });
    }

    // 4. REGENERATE LINK (owner only)
    if (action === "regenerate" || action === "regenerate-link") {
      if (!authUser) {
        return res.status(401).json({ success: false, error: "Authentication required." });
      }
      const chatId = targetId || body.chatId;
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "Invalid chatId." });
      }
      const found = await findSharedConfigAsync(chatId);
      const sharedDb = readSharedDB();

      if (!found || !sharedDb[found.actualChatId]) {
        return res.status(404).json({ success: false, error: "Share configuration not found." });
      }
      if (!isOwnerAuthorized(sharedDb[found.actualChatId], authUser)) {
        return res.status(403).json({ success: false, error: "Only the owner can regenerate the share link." });
      }

      const newToken = generateShareToken();
      sharedDb[found.actualChatId].shareToken = newToken;
      writeSharedDB(sharedDb);
      await syncSharedConfigToSupabase(sharedDb[found.actualChatId]);

      return res.status(200).json({
        success: true,
        shareToken: newToken,
        config: sharedDb[found.actualChatId],
      });
    }

    // 5. PARTICIPANT MANAGEMENT (owner only)
    if (action === "participant") {
      if (!authUser) {
        return res.status(401).json({ success: false, error: "Authentication required." });
      }
      const chatId = subAction || body.chatId;
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "Invalid chatId." });
      }
      const found = await findSharedConfigAsync(chatId);
      const sharedDb = readSharedDB();

      if (!found || !sharedDb[found.actualChatId]) {
        return res.status(404).json({ success: false, error: "Share configuration not found." });
      }

      const conf = sharedDb[found.actualChatId];
      if (!isOwnerAuthorized(conf, authUser)) {
        return res.status(403).json({ success: false, error: "Only the owner can manage participants." });
      }
      if (!Array.isArray(conf.participants)) conf.participants = [];

      const roleValue = body.role === "view" || body.role === "viewer" ? "view" : "editor";

      if (targetId === "add") {
        const targetEmail = String(body.targetEmail || body.email || "").toLowerCase().trim();
        const name = String(body.name || targetEmail.split("@")[0] || "Collaborator").slice(0, 80);
        if (targetEmail && !conf.participants.some((p: any) => p.email.toLowerCase() === targetEmail)) {
          conf.participants.push({ email: targetEmail, name, role: roleValue, joinedAt: new Date().toISOString() });
        }
      } else if (targetId === "role") {
        const targetEmail = String(body.targetEmail || "").toLowerCase().trim();
        const p = conf.participants.find((item: any) => item.email.toLowerCase() === targetEmail);
        if (p) p.role = roleValue;
      } else if (targetId === "remove") {
        const targetEmail = String(body.targetEmail || "").toLowerCase().trim();
        conf.participants = conf.participants.filter((item: any) => item.email.toLowerCase() !== targetEmail);
      }

      writeSharedDB(sharedDb);
      await syncSharedConfigToSupabase(conf);

      return res.status(200).json({ success: true, config: conf });
    }

    if (action === "update-permission") {
      if (!authUser) {
        return res.status(401).json({ success: false, error: "Authentication required." });
      }
      const chatId = body.chatId;
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "Invalid chatId." });
      }
      const found = await findSharedConfigAsync(chatId);
      const sharedDb = readSharedDB();

      if (!found || !sharedDb[found.actualChatId]) {
        return res.status(404).json({ success: false, error: "Share configuration not found." });
      }

      const conf = sharedDb[found.actualChatId];
      if (!isOwnerAuthorized(conf, authUser)) {
        return res.status(403).json({ success: false, error: "Only the owner can update permissions." });
      }
      if (body.targetEmail) {
        const roleValue = body.role === "view" || body.role === "viewer" ? "view" : "editor";
        const p = (conf.participants || []).find(
          (item: any) => item.email.toLowerCase() === String(body.targetEmail).toLowerCase().trim()
        );
        if (p) p.role = roleValue;
      }

      writeSharedDB(sharedDb);
      await syncSharedConfigToSupabase(conf);

      return res.status(200).json({ success: true, config: conf });
    }

    if (action === "remove-participant") {
      if (!authUser) {
        return res.status(401).json({ success: false, error: "Authentication required." });
      }
      const chatId = body.chatId;
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "Invalid chatId." });
      }
      const found = await findSharedConfigAsync(chatId);
      const sharedDb = readSharedDB();

      if (!found || !sharedDb[found.actualChatId]) {
        return res.status(404).json({ success: false, error: "Share configuration not found." });
      }

      const conf = sharedDb[found.actualChatId];
      if (!isOwnerAuthorized(conf, authUser)) {
        return res.status(403).json({ success: false, error: "Only the owner can remove participants." });
      }
      if (body.targetEmail && Array.isArray(conf.participants)) {
        conf.participants = conf.participants.filter(
          (item: any) => item.email.toLowerCase() !== String(body.targetEmail).toLowerCase().trim()
        );
      }

      writeSharedDB(sharedDb);
      await syncSharedConfigToSupabase(conf);

      return res.status(200).json({ success: true, config: conf });
    }

    // 6. ACCESS CODE GENERATE / DISABLE (owner + premium required)
    if (action === "access-code") {
      if (!authUser) {
        return res.status(401).json({ success: false, error: "Authentication required." });
      }
      const isPremium = await isVerifiedUserPremium(authUser.email, supabase);
      if (!isPremium) {
        return res.status(403).json({ success: false, error: "Premium subscription required." });
      }

      const chatId = body.chatId;
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "Invalid chatId." });
      }
      const found = await findSharedConfigAsync(chatId);
      const sharedDb = readSharedDB();

      let conf = found ? sharedDb[found.actualChatId] : null;
      if (conf && !isOwnerAuthorized(conf, authUser)) {
        return res.status(403).json({ success: false, error: "Only the owner can manage access codes." });
      }

      if (!conf) {
        conf = {
          id: chatId,
          ownerEmail: authUser.email,
          ownerName: authUser.fullName || authUser.email.split("@")[0] || "Owner",
          isSharingActive: true,
          shareToken: generateShareToken(),
          expiresAt: null,
          defaultPermission: "chat",
          participants: [],
          accessCode: generateAccessCode(),
          accessCodeExpiresAt: null,
          accessCodePermission: "chat",
          accessCodeIsActive: true,
          accessCodeDurationType: "never",
        };
        sharedDb[chatId] = conf;
      }

      if (targetId === "generate" || targetId === "create") {
        conf.accessCode = generateAccessCode();
        conf.accessCodeIsActive = true;
        conf.accessCodeDurationType = body.expiresAfterValue || "never";
        conf.accessCodePermission = body.defaultPermission === "view" ? "view" : "chat";

        let expiresAt: string | null = null;
        const now = new Date();
        if (body.expiresAfterValue === "1h") now.setHours(now.getHours() + 1);
        else if (body.expiresAfterValue === "24h") now.setHours(now.getHours() + 24);
        else if (body.expiresAfterValue === "7d") now.setDate(now.getDate() + 7);

        if (body.expiresAfterValue && body.expiresAfterValue !== "never") expiresAt = now.toISOString();
        conf.accessCodeExpiresAt = expiresAt;
      } else if (targetId === "disable") {
        conf.accessCodeIsActive = false;
      }

      writeSharedDB(sharedDb);
      await syncSharedConfigToSupabase(conf);

      return res.status(200).json({ success: true, config: conf });
    }

    // 7. JOIN (rate limited + requires verified credential + authenticated user)
    if (action === "join") {
      const joinRl = checkShareRateLimit(req, "share_join", 10, 60_000);
      if (!joinRl.allowed) {
        res.setHeader("Retry-After", String(joinRl.retryAfterSec));
        return res.status(429).json({ success: false, error: "Too many join attempts. Try again shortly." });
      }
      if (!authUser) {
        return res.status(401).json({ success: false, error: "Please sign in to join a shared conversation." });
      }

      const input =
        body.input || targetId || (reqQuery.input as string) || (reqQuery.code as string) || (reqQuery.token as string) || "";
      if (!input || typeof input !== "string" || input.length > 512) {
        return res.status(400).json({ success: false, error: "Valid share code or link is required." });
      }

      const found = await findSharedConfigAsync(input);
      if (!found) {
        return res.status(404).json({ success: false, error: "Invalid share code or link." });
      }

      const conf = found.config;
      if (conf.isSharingActive === false) {
        return res.status(400).json({ success: false, error: "Sharing has been disabled for this thread." });
      }

      const validCode = isAccessCodeMatchAndValid(conf, input);
      const validToken = isShareTokenMatchAndValid(conf, input);
      if (!validCode && !validToken) {
        return res.status(403).json({ success: false, error: "Share link or access code is invalid or expired." });
      }

      const sharedDb = readSharedDB();
      const dbConf = sharedDb[found.actualChatId] || conf;
      if (!Array.isArray(dbConf.participants)) dbConf.participants = [];

      const email = authUser.email;
      const fullName = authUser.fullName || email.split("@")[0] || "Collaborator";
      const defaultRole = validCode ? (dbConf.accessCodePermission || dbConf.defaultPermission || "editor") : (dbConf.defaultPermission || "editor");

      let role = defaultRole;
      const existing = dbConf.participants.find((p: any) => p.email?.toLowerCase() === email);
      if (!existing) {
        dbConf.participants.push({ email, name: fullName, role, joinedAt: new Date().toISOString() });
      } else {
        role = existing.role || role;
      }

      writeSharedDB(sharedDb);
      await syncSharedConfigToSupabase(dbConf);

      const isOwner = isOwnerAuthorized(dbConf, authUser);
      return res.status(200).json({
        success: true,
        chatId: found.actualChatId,
        role,
        config: sanitizeConfigForViewer(dbConf, isOwner),
      });
    }

    // 8. VALIDATE (rate limited, NEVER leaks full config or secrets)
    if (action === "validate") {
      const valRl = checkShareRateLimit(req, "share_validate", 12, 60_000);
      if (!valRl.allowed) {
        res.setHeader("Retry-After", String(valRl.retryAfterSec));
        return res.status(429).json({ success: false, error: "Too many validation attempts. Try again shortly." });
      }

      const input = body.input || targetId || (reqQuery.input as string) || "";
      if (!input || typeof input !== "string" || input.length > 512) {
        return res.status(200).json({ success: true, isValid: false, message: "Code or link not found." });
      }

      const found = await findSharedConfigAsync(input);
      if (!found || found.config.isSharingActive === false) {
        return res.status(200).json({ success: true, isValid: false, message: "Code or link not found." });
      }

      const validCode = isAccessCodeMatchAndValid(found.config, input);
      const validToken = isShareTokenMatchAndValid(found.config, input);
      if (!validCode && !validToken) {
        return res.status(200).json({ success: true, isValid: false, message: "Code or link is invalid or expired." });
      }

      return res.status(200).json({
        success: true,
        isValid: true,
        type: validCode ? "accessCode" : "shareLink",
        chatId: found.actualChatId,
      });
    }

    // 9. DISABLE or REVOKE (owner only)
    if (action === "disable" || action === "revoke") {
      if (!authUser) {
        return res.status(401).json({ success: false, error: "Authentication required." });
      }
      const chatId = body.chatId || targetId;
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "Invalid chatId." });
      }
      const found = await findSharedConfigAsync(chatId);
      const sharedDb = readSharedDB();

      if (!found || !sharedDb[found.actualChatId]) {
        return res.status(404).json({ success: false, error: "Share configuration not found." });
      }
      if (!isOwnerAuthorized(sharedDb[found.actualChatId], authUser)) {
        return res.status(403).json({ success: false, error: "Only the owner can disable sharing." });
      }

      sharedDb[found.actualChatId].isSharingActive = false;
      writeSharedDB(sharedDb);
      await syncSharedConfigToSupabase(sharedDb[found.actualChatId]);

      return res.status(200).json({
        success: true,
        config: sharedDb[found.actualChatId],
      });
    }

    // 9b. USER SESSIONS (strict authenticated identity match)
    if (action === "user-sessions" || action === "user-shares") {
      if (!authUser) {
        return res.status(401).json({ success: false, error: "Authentication required." });
      }
      const requestedEmail = String((reqQuery.email as string) || body.email || authUser.email).toLowerCase().trim();
      if (requestedEmail !== authUser.email && !isAdminEmail(authUser.email)) {
        return res.status(403).json({ success: false, error: "Forbidden: cannot query another user's shared sessions." });
      }
      const email = authUser.email;

      const sharedDb = readSharedDB();
      const matchedConfigs: any[] = [];

      for (const chatId of Object.keys(sharedDb)) {
        const conf = sharedDb[chatId];
        if (!conf || conf.isSharingActive === false) continue;
        const isOwner = conf.ownerEmail?.toLowerCase() === email;
        const isParticipant =
          Array.isArray(conf.participants) &&
          conf.participants.some((p: any) => p.email?.toLowerCase() === email);
        if (isOwner || isParticipant) {
          matchedConfigs.push({
            id: chatId,
            title: conf.title || "Collaborative Conversation",
            createdAt: conf.createdAt || new Date().toISOString(),
            updatedAt: conf.updatedAt || new Date().toISOString(),
            isPinned: false,
            mode: conf.mode || "general",
            userEmail: conf.ownerEmail,
            isShared: true,
            messages: conf.messages || [],
          });
        }
      }

      if (supabase) {
        try {
          const { data: partRows } = await supabase
            .from("shared_participants")
            .select("chat_id")
            .eq("email", email);
          if (partRows && partRows.length > 0) {
            for (const prow of partRows) {
              if (!matchedConfigs.some((m) => m.id === prow.chat_id)) {
                const { data: confRow } = await supabase
                  .from("shared_conversations")
                  .select("*")
                  .eq("chat_id", prow.chat_id)
                  .maybeSingle();
                if (confRow) {
                  matchedConfigs.push({
                    id: confRow.chat_id,
                    title: "Collaborative Conversation",
                    createdAt: confRow.updated_at || new Date().toISOString(),
                    updatedAt: confRow.updated_at || new Date().toISOString(),
                    isPinned: false,
                    mode: "general",
                    userEmail: confRow.owner_email,
                    isShared: true,
                    messages: [],
                  });
                }
              }
            }
          }
        } catch {
          // non-fatal
        }
      }

      return res.status(200).json({ success: true, sessions: matchedConfigs });
    }

    // 10. SESSION FETCH (must exist, fail-closed access check, NO fallback auto-creation)
    if (action === "session") {
      const chatId = targetId || (reqQuery.chatId as string);
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "Invalid chatId." });
      }
      const found = await findSharedConfigAsync(chatId);
      if (!found) {
        return res.status(404).json({ success: false, error: "Shared session not found." });
      }

      const actualChatId = found.actualChatId;
      const config = found.config;
      if (config.isSharingActive === false && !isOwnerAuthorized(config, authUser)) {
        return res.status(403).json({ success: false, error: "Sharing has been revoked for this thread." });
      }

      const tokenParam =
        (typeof reqQuery.token === "string" ? reqQuery.token : "") ||
        (typeof reqQuery.shareToken === "string" ? reqQuery.shareToken : "");
      const codeParam =
        (typeof reqQuery.code === "string" ? reqQuery.code : "") ||
        (typeof reqQuery.accessCode === "string" ? reqQuery.accessCode : "");

      const isOwner = isOwnerAuthorized(config, authUser);
      const participantRecord =
        authUser?.email && Array.isArray(config.participants)
          ? config.participants.find((p: any) => p.email?.toLowerCase() === authUser.email)
          : null;
      const isParticipant = Boolean(participantRecord);
      const validToken = Boolean(tokenParam && isShareTokenMatchAndValid(config, tokenParam));
      const validCode = Boolean(codeParam && isAccessCodeMatchAndValid(config, codeParam));

      if (!isOwner && !isParticipant && !validToken && !validCode) {
        return res.status(403).json({
          success: false,
          error: "Authentication or valid share credential required to access this session.",
        });
      }

      let title = (config as any).title || "Collaborative Conversation";
      let messages: any[] = (config as any).messages || [];

      if (supabase) {
        try {
          const { data: chatRow } = await supabase.from("chats").select("*").eq("id", actualChatId).maybeSingle();
          if (chatRow?.title) title = chatRow.title;

          const { data: msgRows } = await supabase
            .from("messages")
            .select("*")
            .eq("chat_id", actualChatId)
            .order("timestamp", { ascending: true });

          if (msgRows && msgRows.length > 0) {
            messages = msgRows.map((r: any) => ({
              id: r.id,
              role: r.role,
              content: r.content,
              timestamp: r.timestamp,
              engineId: r.engine_id,
              sources: r.sources,
              factCheck: r.fact_check,
              researchReport: r.research_report,
              quiz: r.quiz,
              attachment: r.attachment,
              reaction: r.reaction,
            }));
          }
        } catch {
          // fallback to stored db
        }
      }

      const sharedDb = readSharedDB();
      if (messages.length === 0 && sharedDb[actualChatId]?.messages) {
        messages = sharedDb[actualChatId].messages;
      }
      if (sharedDb[actualChatId]?.title) {
        title = sharedDb[actualChatId].title;
      }

      const resolvedRole = isOwner
        ? "owner"
        : participantRecord?.role || (validCode ? config.accessCodePermission : config.defaultPermission) || "view";

      return res.status(200).json({
        success: true,
        session: {
          id: actualChatId,
          title,
          messages,
        },
        role: resolvedRole,
        isOwner,
        isParticipant,
        config: sanitizeConfigForViewer(config, isOwner),
      });
    }

    // 10b. SYNC MESSAGES (requires verified owner or non-viewer participant on existing share)
    if (action === "sync-messages" || action === "update-messages") {
      if (!authUser) {
        return res.status(401).json({ success: false, error: "Authentication required to sync shared messages." });
      }
      const chatId = body.chatId || targetId;
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "Invalid chatId." });
      }

      const found = await findSharedConfigAsync(chatId);
      const sharedDb = readSharedDB();
      if (!found || !sharedDb[found.actualChatId]) {
        return res.status(404).json({ success: false, error: "Shared session not found." });
      }

      const conf = sharedDb[found.actualChatId];
      const isOwner = isOwnerAuthorized(conf, authUser);
      const participantRecord = Array.isArray(conf.participants)
        ? conf.participants.find((p: any) => p.email?.toLowerCase() === authUser.email)
        : null;
      const role = participantRecord?.role || "";
      const canWrite = isOwner || (participantRecord && role !== "view" && role !== "viewer");

      if (!canWrite || (!isOwner && conf.isSharingActive === false)) {
        return res.status(403).json({
          success: false,
          error: "Write permission required to update shared messages.",
        });
      }

      const messages = Array.isArray(body.messages) ? body.messages.slice(0, 300) : [];
      const title = typeof body.title === "string" ? body.title.slice(0, 140) : "";

      if (messages.length > 0) conf.messages = messages;
      if (title) conf.title = title;

      writeSharedDB(sharedDb);

      if (supabase) {
        try {
          if (title) {
            await supabase
              .from("chats")
              .upsert(
                {
                  id: found.actualChatId,
                  title,
                  user_email: conf.ownerEmail,
                  updated_at: new Date().toISOString(),
                },
                { onConflict: "id" }
              );
          }

          for (const msg of messages) {
            if (msg && msg.id) {
              await supabase.from("messages").upsert(
                {
                  id: msg.id,
                  chat_id: found.actualChatId,
                  role: msg.role,
                  content: typeof msg.content === "string" ? msg.content.slice(0, 24000) : "",
                  timestamp: msg.timestamp || new Date().toISOString(),
                  engine_id: msg.engineId || null,
                  sources: msg.sources || null,
                  fact_check: msg.factCheck || null,
                  research_report: msg.researchReport || null,
                  quiz: msg.quiz || null,
                  attachment: msg.attachment || null,
                  reaction: msg.reaction || null,
                },
                { onConflict: "id" }
              );
            }
          }
        } catch {
          // non-fatal
        }
      }

      return res.status(200).json({ success: true, count: messages.length });
    }

    // 11. DIAGNOSTICS (owner, participant, or allowlisted admin only + rate limited)
    if (action === "diagnostics") {
      const diagRl = checkShareRateLimit(req, "share_diag", 10, 60_000);
      if (!diagRl.allowed) {
        res.setHeader("Retry-After", String(diagRl.retryAfterSec));
        return res.status(429).json({ success: false, error: "Too many diagnostic requests." });
      }
      if (!authUser) {
        return res.status(401).json({ success: false, error: "Authentication required for share diagnostics." });
      }
      const chatId = targetId || (reqQuery.chatId as string);
      if (!isValidChatId(chatId)) {
        return res.status(400).json({ success: false, error: "Invalid chatId." });
      }

      const found = await findSharedConfigAsync(chatId);
      if (!found) {
        return res.status(404).json({ success: false, error: "Share configuration not found." });
      }

      const isOwner = isOwnerAuthorized(found.config, authUser);
      const isParticipant =
        Array.isArray(found.config.participants) &&
        found.config.participants.some((p: any) => p.email?.toLowerCase() === authUser.email);
      if (!isOwner && !isParticipant && !isAdminEmail(authUser.email)) {
        return res.status(403).json({ success: false, error: "Forbidden: unauthorized diagnostics access." });
      }

      return res.status(200).json({
        success: true,
        chatId,
        checks: {
          exists: true,
          isSharingActive: found.config.isSharingActive !== false,
          hasAccessCode: Boolean(found.config.accessCode),
          hasShareToken: Boolean(found.config.shareToken),
          participantCount: found.config.participants?.length || 0,
        },
      });
    }

    return res.status(404).json({
      success: false,
      error: `Share API route not found: ${method} /api/share/${action}`,
    });
  } catch {
    console.error("[Imbris Share Serverless Error]");
    return res.status(500).json({
      success: false,
      error: "Internal serverless error processing share request.",
    });
  }
}
