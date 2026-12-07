/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import dotenv from "dotenv";
import { getProviderStatusSnapshot } from "../../server/providerRegistry.js";
import { isOriginAllowed, redactSensitiveText } from "../../server/security.js";

dotenv.config();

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
      } else if (req.method === "OPTIONS") {
        return res.status(403).json({ error: "Origin not permitted by CORS policy." });
      }
    }
    res.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, X-Requested-With");

    if (req.method === "OPTIONS") {
      return res.status(204).end();
    }
    if (req.method !== "GET") {
      return res.status(405).json({ error: "Method not allowed. Use GET." });
    }

    return res.status(200).json(getProviderStatusSnapshot());
  } catch (err: any) {
    console.error("[Imbris Providers API Error]", redactSensitiveText(err?.message || err));
    if (res.writableEnded) return;
    return res.status(500).json({ error: "Failed to load AI provider status." });
  }
}
