/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import dotenv from "dotenv";
import { handleChatRequest } from "../server/chatService";
import { createRateLimiter } from "../server/rateLimit";
import { isOriginAllowed } from "../server/security";

dotenv.config();

const chatRateLimiter = createRateLimiter({
  id: "vercel-chat",
  windowMs: 60 * 1000,
  maxRequests: 30,
  message: "Rate limit exceeded. Please wait before sending more messages.",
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

  const abortController = new AbortController();
  if (typeof res.on === "function") {
    res.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });
  }

  const body = parseRequestBody(req);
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

  let headersSentAsStream = false;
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
      ensureStreamHeaders();
      res.write(`event: ${evt.event}\ndata: ${JSON.stringify(evt.data)}\n\n`);
    },
  });

  if (abortController.signal.aborted || res.writableEnded) {
    return;
  }

  if (!headersSentAsStream) {
    return res.status(status).json(payload);
  }
  return res.end();
}
