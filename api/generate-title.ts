/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import dotenv from "dotenv";
import { handleGenerateTitleRequest } from "../server/chatService.js";
import { createRateLimiter } from "../server/rateLimit.js";
import { isOriginAllowed, redactSensitiveText } from "../server/security.js";

dotenv.config();

const titleRateLimiter = createRateLimiter({
  id: "vercel-title",
  windowMs: 60 * 1000,
  maxRequests: 45,
  message: "Too many title generation requests. Please slow down.",
});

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

export default async function handler(req: any, res: any) {
  const abortController = new AbortController();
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
        return res.status(403).json({ error: "Origin not permitted by CORS policy." });
      }
    }
    res.setHeader("Access-Control-Allow-Methods", "OPTIONS,POST");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, X-Requested-With");

    if (req.method === "OPTIONS") {
      return res.status(204).end();
    }
    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed. Use POST." });
    }

    let passedRateLimit = false;
    await titleRateLimiter(req, res, () => {
      passedRateLimit = true;
    });
    if (!passedRateLimit || res.writableEnded) {
      return;
    }

    if (typeof res.on === "function") {
      res.on("close", () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });
    }

    const body = parseRequestBody(req);
    const { status, payload } = await handleGenerateTitleRequest(body, abortController.signal);
    if (abortController.signal.aborted || res.writableEnded) {
      return;
    }
    return res.status(status).json(payload);
  } catch (err: any) {
    console.error("[Imbris Title API Error]", redactSensitiveText(err?.message || err));
    if (abortController.signal.aborted || res.writableEnded) {
      return;
    }
    return res.status(500).json({ error: "Failed to generate title.", title: "New Chat" });
  }
}
