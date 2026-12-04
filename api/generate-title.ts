/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import dotenv from "dotenv";
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";

dotenv.config();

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

function resolveProviderKeys(): {
  geminiKey: string | null;
  anthropicKey: string | null;
} {
  const rawGemini = (process.env.GEMINI_API_KEY || "").trim();
  const rawAnthropic = (process.env.ANTHROPIC_API_KEY || "").trim();

  let geminiKey: string | null = null;
  let anthropicKey: string | null = isConfiguredSecret(rawAnthropic) ? rawAnthropic : null;

  if (isConfiguredSecret(rawGemini)) {
    if (rawGemini.startsWith("sk-ant-")) {
      if (!anthropicKey) {
        anthropicKey = rawGemini;
      }
    } else {
      geminiKey = rawGemini;
    }
  }

  return { geminiKey, anthropicKey };
}

function isAuthError(err: any): boolean {
  const status = err?.status ?? err?.statusCode;
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    status === 401 ||
    status === 403 ||
    msg.includes("api_key_invalid") ||
    msg.includes("invalid x-api-key") ||
    msg.includes("authentication_error") ||
    msg.includes("permission_denied") ||
    msg.includes("api key not valid")
  );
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
  systemInstruction: string
): Promise<string> {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });

  const config: any = { systemInstruction };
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
}

async function generateTitleWithAnthropic(
  apiKey: string,
  userContent: string,
  systemInstruction: string
): Promise<string> {
  const client = new Anthropic({ apiKey });
  const modelsToTry = ["claude-haiku-5-5", "claude-haiku-4-5", "claude-3-5-haiku-20241022"];
  let lastError: any = null;

  for (const model of modelsToTry) {
    try {
      const response = await client.messages.create({
        model,
        max_tokens: 64,
        system: systemInstruction,
        messages: [{ role: "user", content: [{ type: "text", text: userContent }] }],
      });

      const textParts: string[] = [];
      for (const block of response.content as any[]) {
        if (block?.type === "text" && typeof block.text === "string") {
          textParts.push(block.text);
        }
      }
      const text = textParts.join("").trim();
      if (text) return text;
    } catch (err: any) {
      lastError = err;
      if (isAuthError(err)) {
        throw err;
      }
    }
  }

  throw lastError || new Error("Anthropic failed to generate title.");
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

  try {
    const body = parseRequestBody(req);
    const { prompt, response } = body || {};
    if (!prompt) {
      return res.status(400).json({ error: "No prompt provided" });
    }

    const { geminiKey, anthropicKey } = resolveProviderKeys();
    if (!geminiKey && !anthropicKey) {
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
    let rawTitle = "";
    let geminiAuthFailed = false;

    if (geminiKey) {
      try {
        rawTitle = await generateTitleWithGemini(
          geminiKey,
          "gemini-3.1-flash-lite",
          userContent,
          systemInstruction
        );
      } catch (err: any) {
        geminiAuthFailed = isAuthError(err);
      }
    }

    if (!rawTitle && anthropicKey) {
      try {
        rawTitle = await generateTitleWithAnthropic(anthropicKey, userContent, systemInstruction);
      } catch {
        // continue to secondary Gemini model
      }
    }

    if (!rawTitle && geminiKey && !geminiAuthFailed) {
      try {
        rawTitle = await generateTitleWithGemini(
          geminiKey,
          "gemini-4-hydrogen",
          userContent,
          systemInstruction
        );
      } catch {
        // fallback to New Chat
      }
    }

    const title = rawTitle
      .trim()
      .replace(/^["']|["']$/g, "")
      .replace(/[#*_`]/g, "");

    return res.status(200).json({ title: title || "New Chat" });
  } catch (err: any) {
    console.error("[Nexa Vercel Server] Title generation exception:", err);
    return res.status(200).json({ title: "New Chat" });
  }
}
