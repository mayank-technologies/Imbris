/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { applyRateLimit } from "../../../server/rateLimit.js";
import { isOriginAllowed, redactSensitiveText } from "../../../server/security.js";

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

    const rlAllowed = await applyRateLimit(req, res, {
      id: "vercel-waitlist-leave",
      windowMs: 60_000,
      maxRequests: 10,
      message: "Too many waitlist requests. Please try again shortly.",
    });
    if (!rlAllowed || res.writableEnded) {
      return;
    }

    return res.status(200).json({
      success: true,
      message: "Successfully removed from premium waitlist.",
    });
  } catch (err: any) {
    console.error("[Imbris Waitlist Leave API Error]", redactSensitiveText(err?.message || err));
    if (res.writableEnded) return;
    return res.status(500).json({ success: false, error: "Failed to leave waitlist." });
  }
}
