/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import dotenv from "dotenv";
import { handleChatRequest } from "../server/chatService.js";
import { createRateLimiter } from "../server/rateLimit.js";
import { isOriginAllowed, redactSensitiveText } from "../server/security.js";

dotenv.config();

const chatRateLimiter = createRateLimiter({
  id: "vercel-chat",
  windowMs: 60 * 1000,
  maxRequests: 30,
  message: "Rate limit exceeded. Please wait before sending more messages.",
});

function parseRequestBody(req: any): { body: any; parseError?: boolean } {
  const raw = req?.body;
  if (!raw) return { body: {} };
  if (typeof raw === "string") {
    try {
      return { body: JSON.parse(raw) };
    } catch {
      return { body: {}, parseError: true };
    }
  }
  if (Buffer.isBuffer(raw)) {
    try {
      return { body: JSON.parse(raw.toString("utf8")) };
    } catch {
      return { body: {}, parseError: true };
    }
  }
  if (typeof raw === "object") {
    return { body: raw };
  }
  return { body: {} };
}

export default async function handler(req: any, res: any) {
  let headersSentAsStream = false;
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
    await chatRateLimiter(req, res, () => {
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

    const parsed = parseRequestBody(req);
    if (parsed.parseError) {
      return res.status(400).json({
        error: "Invalid JSON request body.",
        errorCategory: "validation",
        isError: true,
      });
    }
    const body = parsed.body;

    const wantsStream =
      body?.stream === true &&
      body?.mode !== "research" &&
      body?.mode !== "quiz" &&
      body?.mode !== "factcheck";

    if (!wantsStream) {
      const { status, payload } = await handleChatRequest(body, {
        signal: abortController.signal,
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
        res.setHeader("Connection", "keep-alive");
        res.flushHeaders?.();
      }
    };

    const { status, payload } = await handleChatRequest(body, {
      signal: abortController.signal,
      stream: true,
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
    console.error("[Imbris Chat API Error]", redactSensitiveText(err?.message || err));
    if (abortController.signal.aborted || res.writableEnded) {
      return;
    }
    if (headersSentAsStream) {
      try {
        const sseErr = {
          content:
            "### 🔴 Server Error\n\nImbris encountered an internal error while streaming your response. Please try again.",
          engineId: "core",
          isError: true,
          errorCategory: "server_error",
        };
        res.write(`event: error\ndata: ${JSON.stringify(sseErr)}\n\n`);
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
}
