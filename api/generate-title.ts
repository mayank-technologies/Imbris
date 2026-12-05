/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import dotenv from "dotenv";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";

dotenv.config();

/**
 * Self-contained Vercel title generation handler.
 * Active provider: Google Gemini only (gemini-3.1-flash-lite primary -> gemini-4-hydrogen fallback).
 * Anthropic remains disabled until billing and live verification are active.
 */
const TITLE_CONFIG = {
  anthropicEnabled: false,
  primaryModel: "gemini-3.1-flash-lite",
  fallbackModel: "gemini-4-hydrogen",
} as const;

const PLACEHOLDER_KEYS = new Set([
  "MY_GEMINI_API_KEY",
  "MY_ANTHROPIC_API_KEY",
  "YOUR_GEMINI_API_KEY",
  "YOUR_ANTHROPIC_API_KEY",
  "REPLACE_ME",
]);

function isConfiguredSecret(val?: string): val is string {
  if (!val) return false;
  const trimmed = val.trim();
  return trimmed.length > 8 && !PLACEHOLDER_KEYS.has(trimmed);
}

function resolveGeminiKey(): string | null {
  const rawGemini = (process.env.GEMINI_API_KEY || "").trim();
  if (isConfiguredSecret(rawGemini) && !rawGemini.startsWith("sk-ant-")) {
    return rawGemini;
  }
  return null;
}

function isAbortError(err: any, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  const name = String(err?.name || "");
  const msg = String(err?.message || err || "").toLowerCase();
  return name === "AbortError" || msg.includes("aborted");
}

function isAuthError(err: any): boolean {
  const status = err?.status ?? err?.statusCode;
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    status === 401 ||
    status === 403 ||
    msg.includes("api_key_invalid") ||
    msg.includes("permission_denied") ||
    msg.includes("api key not valid")
  );
}

function isPermanentBadRequestError(err: any): boolean {
  const status = err?.status ?? err?.statusCode;
  return status === 400;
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

async function generateTitleWithGemini(
  apiKey: string,
  model: string,
  userContent: string,
  systemInstruction: string,
  signal?: AbortSignal
): Promise<string> {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const config: any = {
      systemInstruction,
      abortSignal: controller.signal,
    };
    if (model.includes("gemini-4")) {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    } else if (model.includes("gemini-3")) {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
    }

    const result = await ai.models.generateContent({
      model,
      contents: [{ role: "user", parts: [{ text: userContent }] }],
      config,
    });

    const text = (result.text || "").trim();
    if (!text) {
      throw new Error(`Gemini model ${model} returned an empty title.`);
    }
    return text;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
}

export default async function handler(req: any, res: any) {
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS,PATCH,DELETE,POST,PUT");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version"
  );

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed. Use POST." });
  }

  const abortController = new AbortController();
  if (typeof res.on === "function") {
    res.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });
  }

  try {
    const body = parseRequestBody(req);
    const { prompt, response } = body || {};
    if (!prompt) {
      return res.status(400).json({ error: "No prompt provided" });
    }

    const geminiKey = resolveGeminiKey();
    if (!geminiKey) {
      return res.status(200).json({ title: "New Chat" });
    }

    const systemInstruction =
      "You are a helpful assistant. Generate a highly concise, creative, and professional title summarizing the user query and response. " +
      "CRITICAL RULES:\n" +
      "- The title must be between 2 to 5 words long.\n" +
      "- Do NOT wrap the title in quotes, backticks, or any markdown.\n" +
      "- Do NOT use any emojis, punctuation, or special characters.\n" +
      "- Respond ONLY with the title itself, with no extra text or pleasantries.\n" +
      "- Keep it in the same language/script as the prompt (e.g. if prompt is in Hindi/Hinglish, summarize in Hinglish or simple Hindi; otherwise English).";

    const userContent = `Prompt: ${prompt}\n\nResponse: ${response || ""}\n\nGenerate Title:`;
    const startedAt = Date.now();
    let rawTitle = "";
    let usedModel: string = TITLE_CONFIG.primaryModel;
    let fallbackUsed = false;

    try {
      rawTitle = await generateTitleWithGemini(
        geminiKey,
        TITLE_CONFIG.primaryModel,
        userContent,
        systemInstruction,
        abortController.signal
      );
    } catch (err: any) {
      if (
        !isAbortError(err, abortController.signal) &&
        !isAuthError(err) &&
        !isPermanentBadRequestError(err) &&
        !abortController.signal.aborted
      ) {
        try {
          usedModel = TITLE_CONFIG.fallbackModel;
          fallbackUsed = true;
          rawTitle = await generateTitleWithGemini(
            geminiKey,
            TITLE_CONFIG.fallbackModel,
            userContent,
            systemInstruction,
            abortController.signal
          );
        } catch {
          // fallback cleanly to New Chat
        }
      }
    }

    if (abortController.signal.aborted || res.writableEnded) {
      return;
    }

    const title = rawTitle
      .trim()
      .replace(/^["']|["']$/g, "")
      .replace(/[#*_`]/g, "");

    console.info(
      `[Imbris Vercel Title Metrics] provider=gemini model=${usedModel} fallback=${fallbackUsed} durationMs=${Date.now() - startedAt}`
    );

    return res.status(200).json({ title: title || "New Chat" });
  } catch (err: any) {
    console.error("[Imbris Vercel Server] Title generation exception:", err?.message || err);
    return res.status(200).json({ title: "New Chat" });
  }
}
