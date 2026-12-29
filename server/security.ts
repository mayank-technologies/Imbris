/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from "crypto";
import dns from "dns";
import fs from "fs";
import path from "path";
import type { Request, Response, NextFunction } from "express";

// Ephemeral fallback secret used ONLY if SESSION_SECRET is unset (never a hardcoded string literal)
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString("hex");

function getSessionSecret(): string {
  const configured = (process.env.SESSION_SECRET || "").trim();
  if (configured.length >= 16) return configured;
  return EPHEMERAL_SESSION_SECRET;
}

// Track admin credentials safely on disk only when IMBRIS_ADMIN_PASSCODE env var is not configured
const ADMIN_CREDS_PATH = path.join(process.cwd(), "admin_credentials.json");

interface StoredAdminCreds {
  passcodeHash: string;
  salt: string;
  createdAt: string;
}

const ADMIN_TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const LOCAL_USER_TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

// Short-lived cache for verified Supabase JWTs (keyed by SHA-256 of JWT)
const verifiedJwtCache = new Map<
  string,
  { user: VerifiedAuthUser; expiresAt: number }
>();

export interface VerifiedAuthUser {
  uid: string;
  email: string;
  fullName?: string;
  source: "supabase" | "local_token";
}

export function normalizeEmail(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.toLowerCase().trim();
}

export function isValidEmail(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  if (/[\r\n\0]/.test(raw)) return false;
  const trimmed = raw.trim();
  if (trimmed.length < 3 || trimmed.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

export function containsCrlfInjection(raw: unknown): boolean {
  return typeof raw === "string" && /[\r\n\0]/.test(raw);
}

export function sanitizeEmailHeaderValue(raw: unknown, maxLen = 256): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\r\n\0]+/g, " ").trim().slice(0, maxLen);
}

export function isValidChatId(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  return /^[a-zA-Z0-9._-]{3,128}$/.test(trimmed);
}

export function sanitizePostgrestFilterValue(raw: string): string {
  return String(raw || "")
    .replace(/[,()\\'"`\s]/g, "")
    .slice(0, 160);
}

export function generateCryptoShareToken(): string {
  return `sh_${crypto.randomBytes(18).toString("base64url")}`;
}

export function generateCryptoAccessCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const segment = (len: number) => {
    let out = "";
    for (let i = 0; i < len; i++) {
      out += chars.charAt(crypto.randomInt(0, chars.length));
    }
    return out;
  };
  const pattern = crypto.randomInt(0, 3);
  if (pattern === 0) return `NXA-${segment(4)}-${segment(2)}`;
  if (pattern === 1) return `CHAT-${segment(4)}`;
  return `NXA-${segment(6)}`;
}

export function generateCryptoFeedbackId(): string {
  return `fb_${crypto.randomBytes(8).toString("hex")}`;
}

// --- Password Hashing (scrypt + random salt + timingSafeEqual) ---

export function hashPasswordScrypt(password: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash: derived };
}

export function verifyPasswordScrypt(
  password: string,
  salt: string,
  expectedHashHex: string
): boolean {
  if (!password || !salt || !expectedHashHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHashHex, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// --- Signed HMAC Tokens ---

function signHmacPayload(payloadObj: Record<string, any>): string {
  const encodedPayload = Buffer.from(JSON.stringify(payloadObj), "utf8").toString(
    "base64url"
  );
  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(encodedPayload)
    .digest("base64url");
  return `${encodedPayload}.${sig}`;
}

function verifyHmacToken<T = Record<string, any>>(
  token: string,
  expectedType: string
): T | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.trim().split(".");
  if (parts.length !== 2) return null;
  const [encodedPayload, signature] = parts;
  if (!encodedPayload || !signature) return null;

  try {
    const expectedSig = crypto
      .createHmac("sha256", getSessionSecret())
      .update(encodedPayload)
      .digest();
    const actualSig = Buffer.from(signature, "base64url");
    if (expectedSig.length !== actualSig.length) return null;
    if (!crypto.timingSafeEqual(expectedSig, actualSig)) return null;

    const parsed = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8")
    );
    if (!parsed || parsed.typ !== expectedType) return null;
    if (typeof parsed.exp !== "number" || Date.now() > parsed.exp) return null;
    return parsed as T;
  } catch {
    return null;
  }
}

// --- Admin Credentials & Token Management ---

function readStoredAdminCreds(): StoredAdminCreds | null {
  try {
    if (!fs.existsSync(ADMIN_CREDS_PATH)) return null;
    const raw = fs.readFileSync(ADMIN_CREDS_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed?.passcodeHash && parsed?.salt) {
      return parsed as StoredAdminCreds;
    }
    return null;
  } catch {
    return null;
  }
}

export function getAdminConfigStatus(): {
  configured: boolean;
  source: "env" | "claimed" | "unconfigured";
} {
  const envPass = (process.env.IMBRIS_ADMIN_PASSCODE || "").trim();
  if (envPass.length >= 6) {
    return { configured: true, source: "env" };
  }
  const claimed = readStoredAdminCreds();
  if (claimed) {
    return { configured: true, source: "claimed" };
  }
  return { configured: false, source: "unconfigured" };
}

export function getAdminAllowlistEmails(): string[] {
  const raw = (process.env.IMBRIS_ADMIN_EMAILS || "").trim();
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.toLowerCase().trim())
    .filter(Boolean);
}

export function claimInitialAdminPasscode(passcode: string): {
  ok: boolean;
  status: number;
  error?: string;
  adminToken?: string;
  expiresAt?: number;
} {
  const current = getAdminConfigStatus();
  if (current.configured) {
    return {
      ok: false,
      status: 409,
      error: "Admin passcode has already been configured.",
    };
  }
  const trimmed = typeof passcode === "string" ? passcode.trim() : "";
  if (trimmed.length < 10 || trimmed.length > 128) {
    return {
      ok: false,
      status: 400,
      error: "Initial admin passcode must be between 10 and 128 characters.",
    };
  }

  const { salt, hash } = hashPasswordScrypt(trimmed);
  const record: StoredAdminCreds = {
    passcodeHash: hash,
    salt,
    createdAt: new Date().toISOString(),
  };

  try {
    fs.writeFileSync(ADMIN_CREDS_PATH, JSON.stringify(record, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
  } catch (err: any) {
    return {
      ok: false,
      status: 500,
      error: "Failed to persist initial admin setup.",
    };
  }

  const { token, expiresAt } = createAdminSessionToken("local-admin");
  return { ok: true, status: 200, adminToken: token, expiresAt };
}

export function verifyAdminPasscode(passcode: string): {
  ok: boolean;
  status: number;
  error?: string;
  adminToken?: string;
  expiresAt?: number;
} {
  const current = getAdminConfigStatus();
  if (!current.configured) {
    return {
      ok: false,
      status: 409,
      error: "Admin passcode is not configured yet. Complete initial admin setup first.",
    };
  }

  const candidate = typeof passcode === "string" ? passcode : "";
  if (!candidate) {
    return { ok: false, status: 400, error: "Passcode is required." };
  }

  let matched = false;
  if (current.source === "env") {
    const expected = (process.env.IMBRIS_ADMIN_PASSCODE || "").trim();
    matched = timingSafeStringEqual(candidate, expected);
  } else {
    const stored = readStoredAdminCreds();
    if (stored) {
      matched = verifyPasswordScrypt(candidate, stored.salt, stored.passcodeHash);
    }
  }

  if (!matched) {
    return { ok: false, status: 401, error: "Invalid admin passcode." };
  }

  const { token, expiresAt } = createAdminSessionToken("admin");
  return { ok: true, status: 200, adminToken: token, expiresAt };
}

export function createAdminSessionToken(subject: string): {
  token: string;
  expiresAt: number;
} {
  const expiresAt = Date.now() + ADMIN_TOKEN_TTL_MS;
  const token = signHmacPayload({
    typ: "imbris_admin",
    sub: subject,
    iat: Date.now(),
    exp: expiresAt,
    jti: crypto.randomBytes(8).toString("hex"),
  });
  return { token, expiresAt };
}

export function verifyAdminBearerToken(token: string): boolean {
  const payload = verifyHmacToken<{ typ: string; sub: string; exp: number }>(
    token,
    "imbris_admin"
  );
  return Boolean(payload);
}

// --- Local Non-Prod Auth Session Tokens ---

export function createLocalUserToken(email: string): {
  token: string;
  expiresAt: number;
} {
  const expiresAt = Date.now() + LOCAL_USER_TOKEN_TTL_MS;
  const token = signHmacPayload({
    typ: "imbris_local_user",
    email: normalizeEmail(email),
    iat: Date.now(),
    exp: expiresAt,
  });
  return { token, expiresAt };
}

export function verifyLocalUserToken(token: string): VerifiedAuthUser | null {
  const payload = verifyHmacToken<{ email: string }>(token, "imbris_local_user");
  if (!payload?.email) return null;
  return {
    uid: `local:${payload.email}`,
    email: normalizeEmail(payload.email),
    source: "local_token",
  };
}

// --- Supabase Bearer JWT Verification ---

export function extractBearerToken(
  authHeader?: string | string[] | null
): string | null {
  if (!authHeader) return null;
  const raw = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (typeof raw !== "string") return null;
  const match = raw.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export async function verifyRequestAuth(
  req: { headers?: Record<string, any> },
  supabaseClient: any
): Promise<VerifiedAuthUser | null> {
  const token = extractBearerToken(req?.headers?.authorization);
  if (!token) return null;

  // Allow non-production local session token verification when not using Supabase
  const localUser = verifyLocalUserToken(token);
  if (localUser) return localUser;

  const cacheKey = crypto.createHash("sha256").update(token).digest("hex");
  const cached = verifiedJwtCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.user;
  }

  if (!supabaseClient) return null;
  try {
    const { data, error } = await supabaseClient.auth.getUser(token);
    if (error || !data?.user?.email) {
      verifiedJwtCache.delete(cacheKey);
      return null;
    }
    const verified: VerifiedAuthUser = {
      uid: data.user.id,
      email: normalizeEmail(data.user.email),
      fullName:
        data.user.user_metadata?.full_name ||
        data.user.user_metadata?.name ||
        undefined,
      source: "supabase",
    };
    verifiedJwtCache.set(cacheKey, {
      user: verified,
      expiresAt: Date.now() + 30 * 1000,
    });
    if (verifiedJwtCache.size > 500) {
      const firstKey = verifiedJwtCache.keys().next().value;
      if (firstKey) verifiedJwtCache.delete(firstKey);
    }
    return verified;
  } catch {
    return null;
  }
}

export function createRequireAdminMiddleware(getSupabaseFn: () => any) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      return res.status(401).json({
        success: false,
        error: "Admin authentication required.",
      });
    }

    if (verifyAdminBearerToken(token)) {
      return next();
    }

    const allowlist = getAdminAllowlistEmails();
    if (allowlist.length > 0) {
      const supaUser = await verifyRequestAuth(req, getSupabaseFn());
      if (supaUser && allowlist.includes(supaUser.email)) {
        return next();
      }
    }

    return res.status(403).json({
      success: false,
      error: "Forbidden: invalid or insufficient admin credentials.",
    });
  };
}

// --- SSRF Protection (DNS Resolution + Redirect Hop Validation + Response Size Cap) ---

export function isPrivateOrBlockedIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!ip) return true;

  // Strip IPv6 zone index (e.g., fe80::1%eth0)
  const zoneClean = ip.split("%")[0];

  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(zoneClean)) {
    const parts = zoneClean.split(".").map((n) => Number(n));
    if (
      parts.length !== 4 ||
      parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
    ) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local + cloud metadata 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a === 192 && b === 0 && parts[2] === 0) return true;
    if (a === 192 && b === 0 && parts[2] === 2) return true;
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (zoneClean.includes(":")) {
    if (zoneClean === "::" || zoneClean === "::1") return true;
    if (zoneClean.startsWith("fe80:") || zoneClean.startsWith("fe9") || zoneClean.startsWith("fea") || zoneClean.startsWith("feb")) {
      return true;
    }
    if (/^(fc|fd)[0-9a-f]{2}:/i.test(zoneClean) || /^(fc|fd)[0-9a-f]{2}$/i.test(zoneClean)) {
      return true;
    }
    if (zoneClean.startsWith("::ffff:")) {
      const mapped = zoneClean.slice(7);
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(mapped)) {
        return isPrivateOrBlockedIpAddress(mapped);
      }
      // Also handle hex form ::ffff:7f00:0001
      const hexMatch = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
      if (hexMatch) {
        const hi = parseInt(hexMatch[1], 16);
        const lo = parseInt(hexMatch[2], 16);
        const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
        return isPrivateOrBlockedIpAddress(v4);
      }
      return true;
    }
    return false;
  }

  return true;
}

export function isStaticPublicUrlSyntaxValid(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    if (parsed.port && parsed.port !== "80" && parsed.port !== "443") {
      return false;
    }
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!host) return false;
    if (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host.endsWith(".arpa") ||
      host.endsWith(".home") ||
      host.endsWith(".lan") ||
      host.endsWith(".corp")
    ) {
      return false;
    }
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) {
      return !isPrivateOrBlockedIpAddress(host);
    }
    return true;
  } catch {
    return false;
  }
}

export async function validatePublicUrlWithDns(
  rawUrl: string
): Promise<{ safe: boolean; url?: URL; reason?: string }> {
  if (!isStaticPublicUrlSyntaxValid(rawUrl)) {
    return {
      safe: false,
      reason: "Private, loopback, non-standard port, or unsupported URL targets cannot be fetched.",
    };
  }

  try {
    const parsed = new URL(rawUrl);
    const hostname = parsed.hostname.replace(/^\[|\]$/g, "");

    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(":")) {
      if (isPrivateOrBlockedIpAddress(hostname)) {
        return {
          safe: false,
          reason: "Private or reserved IP targets are blocked.",
        };
      }
      return { safe: true, url: parsed };
    }

    let records: Array<{ address: string; family: number }> = [];
    try {
      records = await dns.promises.lookup(hostname, { all: true, verbatim: true });
    } catch (lookupErr: any) {
      const code = String(lookupErr?.code || "");
      if (code === "EAI_AGAIN" || code === "ETIMEOUT" || code === "ESERVFAIL" || code === "ENOTFOUND") {
        await new Promise((resolve) => setTimeout(resolve, 150));
        records = await dns.promises.lookup(hostname, { all: true });
      } else {
        throw lookupErr;
      }
    }
    if (!Array.isArray(records) || records.length === 0) {
      return { safe: false, reason: "Domain resolution returned no addresses." };
    }

    for (const rec of records) {
      if (isPrivateOrBlockedIpAddress(rec.address)) {
        return {
          safe: false,
          reason: "Target resolved to a private, loopback, or reserved network address.",
        };
      }
    }

    return { safe: true, url: parsed };
  } catch (err: any) {
    const code = err?.code ? ` (${String(err.code)})` : "";
    return {
      safe: false,
      reason: `Could not safely resolve target hostname${code}.`,
    };
  }
}

export async function readResponseBufferWithLimit(
  response: globalThis.Response,
  maxBytes: number
): Promise<Buffer> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`Remote response exceeded size limit (${maxBytes} bytes).`);
    }
  }

  if (!response.body) {
    return Buffer.alloc(0);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        throw new Error(`Remote response exceeded size limit (${maxBytes} bytes).`);
      }
      chunks.push(value);
    }
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c)));
}

export async function safePublicFetch(
  rawUrl: string,
  options?: {
    headers?: Record<string, string>;
    timeoutMs?: number;
    maxBytes?: number;
    maxRedirects?: number;
  }
): Promise<{
  response: globalThis.Response;
  finalUrl: string;
  bodyBuffer: Buffer;
}> {
  const maxRedirects = options?.maxRedirects ?? 3;
  const timeoutMs = options?.timeoutMs ?? 5000;
  const maxBytes = options?.maxBytes ?? 2 * 1024 * 1024;
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = await validatePublicUrlWithDns(currentUrl);
    if (!check.safe) {
      throw new Error(check.reason || "Blocked SSRF target URL.");
    }

    const res = await fetch(currentUrl, {
      method: "GET",
      headers: options?.headers,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) {
        throw new Error(`Redirect (${res.status}) missing Location header.`);
      }
      if (hop === maxRedirects) {
        throw new Error("Too many redirects while fetching external URL.");
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    const bodyBuffer = await readResponseBufferWithLimit(res, maxBytes);
    return { response: res, finalUrl: currentUrl, bodyBuffer };
  }

  throw new Error("Too many redirects while fetching external URL.");
}

// --- CORS, Origin Validation & Security Headers ---

export function getAllowedOrigins(req?: { headers?: Record<string, any> }): Set<string> {
  const allowed = new Set<string>();
  const addUrlOrigin = (val?: string) => {
    if (!val) return;
    try {
      const parsed = new URL(val.trim());
      allowed.add(parsed.origin);
    } catch {
      // ignore non-URL values
    }
  };

  addUrlOrigin(process.env.APP_URL);
  addUrlOrigin(process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined);

  const extra = (process.env.ALLOWED_ORIGINS || "").split(",");
  for (const item of extra) {
    addUrlOrigin(item);
  }

  // Same-origin host from request
  const host = req?.headers?.host;
  if (typeof host === "string" && host.trim()) {
    const cleanHost = host.split(",")[0].trim();
    const proto =
      req?.headers?.["x-forwarded-proto"] === "https" ? "https" : "http";
    addUrlOrigin(`${proto}://${cleanHost}`);
    addUrlOrigin(`https://${cleanHost}`);
    addUrlOrigin(`http://${cleanHost}`);
  }

  // Local development origins
  if (process.env.NODE_ENV !== "production") {
    allowed.add("http://localhost:3000");
    allowed.add("http://127.0.0.1:3000");
    allowed.add("http://0.0.0.0:3000");
    allowed.add("http://localhost:5173");
    allowed.add("http://127.0.0.1:5173");
  }

  return allowed;
}

export function isOriginAllowed(
  origin: string | undefined,
  req?: { headers?: Record<string, any> }
): boolean {
  if (!origin) return true; // Non-browser / same-origin requests without Origin header
  const allowed = getAllowedOrigins(req);
  if (allowed.has(origin)) return true;

  // Match same host explicitly across dynamic AI Studio Cloud Run / Vercel hostnames
  const reqHost = typeof req?.headers?.host === "string" ? req.headers.host.split(",")[0].trim().toLowerCase() : "";
  if (reqHost) {
    try {
      const parsedOrigin = new URL(origin);
      if (parsedOrigin.host.toLowerCase() === reqHost) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

export function applySecurityHeadersMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader(
    "Permissions-Policy",
    "camera=(self), microphone=(self), geolocation=()"
  );
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");

  const isHttps =
    req.secure || req.headers["x-forwarded-proto"] === "https";
  if (isHttps) {
    res.setHeader(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains"
    );
  }

  // CSP tailored for Imbris SPA + Supabase + Google Auth + AI Studio preview iframe
  if (!req.path.startsWith("/api/")) {
    res.setHeader(
      "Content-Security-Policy",
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' https://accounts.google.com https://apis.google.com",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' data: https://fonts.gstatic.com",
        "img-src 'self' data: blob: https:",
        "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://accounts.google.com https://api.dicebear.com wss: ws:",
        "frame-src 'self' https://accounts.google.com",
        "frame-ancestors 'self' https://aistudio.google.com https://*.google.com https://*.googleusercontent.com",
        "object-src 'none'",
        "base-uri 'self'",
      ].join("; ")
    );
  } else {
    res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  }

  next();
}

export function applyApiCorsAndOriginGuard(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const origin = req.headers.origin as string | undefined;

  if (origin) {
    if (isOriginAllowed(origin, req)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Credentials", "true");
    } else if (
      req.method === "OPTIONS" ||
      ["POST", "PUT", "PATCH", "DELETE"].includes(req.method.toUpperCase())
    ) {
      return res.status(403).json({
        success: false,
        error: "Origin not permitted by CORS policy.",
      });
    }
  }

  res.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS,PATCH,DELETE,POST,PUT");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Authorization, Content-Type, Accept, X-Requested-With, X-Imbris-Workspace-Key"
  );

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  next();
}

// --- Input Validation & Redaction ---

const ALLOWED_FEEDBACK_TYPES = new Set([
  "bug",
  "feature",
  "improvement",
  "general",
  "other",
]);
const ALLOWED_FEEDBACK_STATUSES = new Set(["pending", "reviewed", "resolved"]);

export function validateFeedbackSubmission(body: any): {
  valid: boolean;
  error?: string;
  sanitized?: {
    email: string | null;
    feedbackType: string;
    message: string;
    screenshotUrl: string | null;
    browser: string;
    deviceType: string;
    operatingSystem: string;
    userEmail: string | null;
    userName: string | null;
  };
} {
  if (!body || typeof body !== "object") {
    return { valid: false, error: "Invalid request payload." };
  }

  const rawType = typeof body.feedbackType === "string" ? body.feedbackType.trim().toLowerCase() : "";
  if (!ALLOWED_FEEDBACK_TYPES.has(rawType)) {
    return { valid: false, error: "Invalid feedbackType." };
  }

  const rawMsg = typeof body.message === "string" ? body.message.trim() : "";
  if (rawMsg.length < 1 || rawMsg.length > 2000) {
    return {
      valid: false,
      error: "Feedback message must be between 1 and 2000 characters.",
    };
  }

  const rawEmail = typeof body.email === "string" ? body.email.trim() : "";
  if (rawEmail && rawEmail.toLowerCase() !== "anonymous" && !isValidEmail(rawEmail)) {
    return { valid: false, error: "Invalid optional email address." };
  }

  let screenshotUrl: string | null = null;
  if (body.screenshot !== undefined && body.screenshot !== null && body.screenshot !== "") {
    if (typeof body.screenshot !== "string") {
      return { valid: false, error: "Invalid screenshot format." };
    }
    const trimmedShot = body.screenshot.trim();
    if (trimmedShot.length > 7 * 1024 * 1024) {
      return { valid: false, error: "Screenshot exceeds maximum allowed size." };
    }
    if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmedShot)) {
      return {
        valid: false,
        error: "Screenshot must be a base64 PNG, JPG, JPEG, or WEBP data URL.",
      };
    }
    screenshotUrl = trimmedShot;
  }

  const clampStr = (v: unknown, max: number, fallback: string) =>
    typeof v === "string" && v.trim() ? v.trim().slice(0, max) : fallback;

  return {
    valid: true,
    sanitized: {
      email: rawEmail || null,
      feedbackType: rawType,
      message: rawMsg,
      screenshotUrl,
      browser: clampStr(body.browser, 64, "Unknown"),
      deviceType: clampStr(body.deviceType, 32, "Unknown"),
      operatingSystem: clampStr(body.operatingSystem, 64, "Unknown"),
      userEmail:
        typeof body.userEmail === "string" && isValidEmail(body.userEmail)
          ? normalizeEmail(body.userEmail)
          : null,
      userName: clampStr(body.userName, 80, "") || null,
    },
  };
}

export function isValidFeedbackStatus(status: unknown): status is "pending" | "reviewed" | "resolved" {
  return typeof status === "string" && ALLOWED_FEEDBACK_STATUSES.has(status);
}

export function redactSensitiveText(input: unknown): string {
  const raw = String(input ?? "");
  return raw
    .replace(/AIza[A-Za-z0-9_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/sk-ant-[A-Za-z0-9_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/gsk_[A-Za-z0-9_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/sk-or-v1-[A-Za-z0-9_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED_TOKEN]")
    .replace(/__AISTUDIO_[A-Za-z0-9_-]+/g, "[REDACTED_KEY]");
}
