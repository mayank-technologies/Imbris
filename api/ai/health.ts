/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { providerRegistry } from "../../server/providerRegistry.js";
import { applyRateLimit } from "../../server/rateLimit.js";
import {
  extractBearerToken,
  getAdminAllowlistEmails,
  isOriginAllowed,
  redactSensitiveText,
  verifyAdminBearerToken,
  verifyRequestAuth,
} from "../../server/security.js";

dotenv.config();

function getSupabaseServer() {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  if (url && anonKey) {
    return createClient(url, anonKey);
  }
  return null;
}

function parseRequestBody(req: any): any {
  const raw = req?.body;
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (Buffer.isBuffer(raw)) {
    try {
      return JSON.parse(raw.toString("utf8"));
    } catch {
      return {};
    }
  }
  return raw;
}

async function authorizeAdmin(req: any): Promise<{ ok: boolean; status: number; error?: string }> {
  const token = extractBearerToken(req?.headers?.authorization);
  if (!token) {
    return { ok: false, status: 401, error: "Admin authentication required." };
  }

  if (verifyAdminBearerToken(token)) {
    return { ok: true, status: 200 };
  }

  const allowlist = getAdminAllowlistEmails();
  if (allowlist.length > 0) {
    const supaUser = await verifyRequestAuth(req, getSupabaseServer());
    if (supaUser && allowlist.includes(supaUser.email)) {
      return { ok: true, status: 200 };
    }
  }

  return { ok: false, status: 403, error: "Forbidden: invalid or insufficient admin credentials." };
}

export default async function handler(req: any, res: any) {
  try {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");

    const origin = req?.headers?.origin;
    if (origin && typeof origin === "string") {
      if (isOriginAllowed(origin, req)) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Vary", "Origin");
        res.setHeader("Access-Control-Allow-Credentials", "true");
      } else if (req.method === "OPTIONS" || req.method === "POST") {
        return res.status(403).json({ success: false, error: "Origin not permitted by CORS policy." });
      }
    }
    res.setHeader("Access-Control-Allow-Methods", "POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, X-Requested-With");

    if (req.method === "OPTIONS") {
      return res.status(204).end();
    }
    if (req.method !== "POST") {
      return res.status(405).json({ success: false, error: "Method not allowed. Use POST." });
    }

    const allowed = await applyRateLimit(req, res, {
      id: "vercel-ai-health",
      windowMs: 60 * 1000,
      maxRequests: 15,
      message: "Too many health check attempts. Please try again later.",
    });
    if (!allowed || res.writableEnded) return;

    const auth = await authorizeAdmin(req);
    if (!auth.ok) {
      return res.status(auth.status).json({ success: false, error: auth.error });
    }

    const body = parseRequestBody(req);
    const providerParam = body?.provider;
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
  } catch (err: any) {
    console.error("[Imbris Health API Error]", redactSensitiveText(err?.message || err));
    if (res.writableEnded) return;
    return res.status(500).json({ success: false, error: "Failed to run AI provider health check." });
  }
}
