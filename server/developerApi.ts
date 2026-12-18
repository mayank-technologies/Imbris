/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { Request, Response } from "express";
import { buildImbrisSystemInstruction } from "./promptConfig.js";
import {
  generateUnifiedContent,
  generateUnifiedStream,
  UnifiedContent,
  UnifiedPart,
} from "./aiProvider.js";
import { routeTask } from "./chatService.js";
import { redactSensitiveText } from "./security.js";

export interface ImbrisApiModelInfo {
  id: "imbris-auto" | "imbris-core" | "imbris-reasoning" | "imbris-vision" | "imbris-language";
  object: "model";
  created: number;
  owned_by: "imbris";
  engine: "auto" | "core" | "reasoning" | "vision" | "language";
  title: string;
  description: string;
  capabilities: {
    streaming: boolean;
    vision: boolean;
    reasoning: boolean;
    smartModes: boolean;
  };
}

export const IMBRIS_API_MODELS: ImbrisApiModelInfo[] = [
  {
    id: "imbris-auto",
    object: "model",
    created: 1735689600,
    owned_by: "imbris",
    engine: "auto",
    title: "Imbris Auto-Router",
    description:
      "Automatically analyzes each prompt and routes across Core, Reasoning, Vision, and Language engines.",
    capabilities: { streaming: true, vision: true, reasoning: true, smartModes: true },
  },
  {
    id: "imbris-core",
    object: "model",
    created: 1735689600,
    owned_by: "imbris",
    engine: "core",
    title: "Imbris Core",
    description:
      "Low-latency general-purpose conversational engine optimized for everyday assistant tasks and Q&A.",
    capabilities: { streaming: true, vision: true, reasoning: false, smartModes: true },
  },
  {
    id: "imbris-reasoning",
    object: "model",
    created: 1735689600,
    owned_by: "imbris",
    engine: "reasoning",
    title: "Imbris Reasoning",
    description:
      "Deep analytical engine built for software engineering, mathematics, debugging, and complex trade-offs.",
    capabilities: { streaming: true, vision: false, reasoning: true, smartModes: true },
  },
  {
    id: "imbris-vision",
    object: "model",
    created: 1735689600,
    owned_by: "imbris",
    engine: "vision",
    title: "Imbris Vision",
    description:
      "Multimodal visual understanding engine for screenshots, diagrams, OCR, and UI inspection.",
    capabilities: { streaming: true, vision: true, reasoning: false, smartModes: true },
  },
  {
    id: "imbris-language",
    object: "model",
    created: 1735689600,
    owned_by: "imbris",
    engine: "language",
    title: "Imbris Language",
    description:
      "Editorial writing and multilingual engine for crisp summaries, localization, and structured prose.",
    capabilities: { streaming: true, vision: false, reasoning: false, smartModes: true },
  },
];

export interface DeveloperApiKeyRecord {
  id: string;
  ownerEmail: string;
  ownerUid: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  createdAt: string;
  lastUsedAt: string | null;
  requestCount: number;
  status: "active" | "revoked";
  rateLimitRpm: number;
}

export type DeveloperApiKeySummary = Omit<DeveloperApiKeyRecord, "keyHash" | "ownerUid">;

const DEV_KEYS_DB_PATH = path.join(process.cwd(), "dev_api_keys_db.json");
const MAX_ACTIVE_KEYS_PER_USER = 10;
const DEFAULT_KEY_RPM = 60;

// In-memory sliding-window buckets per API key ID
const keyRateBuckets = new Map<string, { timestamps: number[]; resetAtMs: number }>();

function readDevKeysDb(): DeveloperApiKeyRecord[] {
  try {
    if (!fs.existsSync(DEV_KEYS_DB_PATH)) {
      return [];
    }
    const raw = fs.readFileSync(DEV_KEYS_DB_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn("[Imbris DevAPI] Failed reading key store:", redactSensitiveText(err));
    return [];
  }
}

function writeDevKeysDb(records: DeveloperApiKeyRecord[]): void {
  const tmpPath = `${DEV_KEYS_DB_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(records, null, 2), { mode: 0o600 });
  fs.renameSync(tmpPath, DEV_KEYS_DB_PATH);
}

function hashApiKey(rawKey: string): string {
  return crypto.createHash("sha256").update(rawKey, "utf8").digest("hex");
}

function toSummary(rec: DeveloperApiKeyRecord): DeveloperApiKeySummary {
  return {
    id: rec.id,
    ownerEmail: rec.ownerEmail,
    name: rec.name,
    keyPrefix: rec.keyPrefix,
    createdAt: rec.createdAt,
    lastUsedAt: rec.lastUsedAt,
    requestCount: rec.requestCount,
    status: rec.status,
    rateLimitRpm: rec.rateLimitRpm,
  };
}

export function listDeveloperKeysForUser(ownerEmail: string): DeveloperApiKeySummary[] {
  const normalized = ownerEmail.toLowerCase().trim();
  const records = readDevKeysDb();
  return records
    .filter((r) => r.ownerEmail === normalized)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map(toSummary);
}

export function createDeveloperKeyForUser(params: {
  ownerEmail: string;
  ownerUid: string;
  name: string;
}): { ok: boolean; status: number; error?: string; key?: DeveloperApiKeySummary; rawKey?: string } {
  const ownerEmail = params.ownerEmail.toLowerCase().trim();
  const cleanName = String(params.name || "")
    .replace(/[\r\n\0<>]/g, "")
    .trim()
    .slice(0, 60);

  if (cleanName.length < 2) {
    return {
      ok: false,
      status: 400,
      error: "Please enter a key name (at least 2 characters).",
    };
  }

  const records = readDevKeysDb();
  const activeCount = records.filter(
    (r) => r.ownerEmail === ownerEmail && r.status === "active"
  ).length;
  if (activeCount >= MAX_ACTIVE_KEYS_PER_USER) {
    return {
      ok: false,
      status: 400,
      error: `Active API key limit reached (${MAX_ACTIVE_KEYS_PER_USER}). Revoke an unused key first.`,
    };
  }

  const randomPart = crypto.randomBytes(24).toString("base64url");
  const rawKey = `imb_live_${randomPart}`;
  const keyPrefix = `${rawKey.slice(0, 12)}••••${rawKey.slice(-4)}`;
  const keyHash = hashApiKey(rawKey);
  const newRecord: DeveloperApiKeyRecord = {
    id: `dk_${crypto.randomBytes(8).toString("hex")}`,
    ownerEmail,
    ownerUid: params.ownerUid,
    name: cleanName,
    keyPrefix,
    keyHash,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    requestCount: 0,
    status: "active",
    rateLimitRpm: DEFAULT_KEY_RPM,
  };

  records.push(newRecord);
  writeDevKeysDb(records);

  return {
    ok: true,
    status: 201,
    key: toSummary(newRecord),
    rawKey,
  };
}

export function revokeDeveloperKeyForUser(params: {
  ownerEmail: string;
  keyId: string;
}): { ok: boolean; status: number; error?: string; key?: DeveloperApiKeySummary } {
  const ownerEmail = params.ownerEmail.toLowerCase().trim();
  const cleanId = String(params.keyId || "").trim();
  if (!/^dk_[a-f0-9]{16}$/.test(cleanId)) {
    return { ok: false, status: 400, error: "Invalid API key identifier." };
  }

  const records = readDevKeysDb();
  const target = records.find((r) => r.id === cleanId);
  if (!target) {
    return { ok: false, status: 404, error: "API key not found." };
  }
  if (target.ownerEmail !== ownerEmail) {
    return { ok: false, status: 403, error: "You do not have permission to revoke this key." };
  }

  target.status = "revoked";
  writeDevKeysDb(records);
  return { ok: true, status: 200, key: toSummary(target) };
}

export function authenticateDeveloperApiKey(
  rawKey: string
): { ok: true; record: DeveloperApiKeySummary } | { ok: false; error: string } {
  if (!rawKey || !rawKey.startsWith("imb_live_") || rawKey.length < 24 || rawKey.length > 128) {
    return { ok: false, error: "Invalid Imbris API key format." };
  }

  const candidateHashBuf = Buffer.from(hashApiKey(rawKey), "hex");
  const records = readDevKeysDb();

  let matchedIndex = -1;
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (rec.status !== "active" || typeof rec.keyHash !== "string") continue;
    try {
      const recBuf = Buffer.from(rec.keyHash, "hex");
      if (recBuf.length === candidateHashBuf.length && crypto.timingSafeEqual(recBuf, candidateHashBuf)) {
        matchedIndex = i;
        break;
      }
    } catch {
      // Ignore malformed entry
    }
  }

  if (matchedIndex === -1) {
    return { ok: false, error: "Incorrect or revoked API key provided." };
  }

  records[matchedIndex].lastUsedAt = new Date().toISOString();
  records[matchedIndex].requestCount = (records[matchedIndex].requestCount || 0) + 1;
  try {
    writeDevKeysDb(records);
  } catch (err) {
    console.warn("[Imbris DevAPI] Failed updating key usage:", redactSensitiveText(err));
  }

  return { ok: true, record: toSummary(records[matchedIndex]) };
}

export function checkDeveloperKeyRateLimit(
  keyId: string,
  limitRpm: number = DEFAULT_KEY_RPM
): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  const now = Date.now();
  const windowMs = 60_000;
  const bucket = keyRateBuckets.get(keyId) || { timestamps: [], resetAtMs: now + windowMs };
  bucket.timestamps = bucket.timestamps.filter((t) => now - t < windowMs);

  if (bucket.timestamps.length >= limitRpm) {
    const oldest = bucket.timestamps[0] || now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    keyRateBuckets.set(keyId, bucket);
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  bucket.timestamps.push(now);
  bucket.resetAtMs = now + windowMs;
  keyRateBuckets.set(keyId, bucket);

  if (keyRateBuckets.size > 2000) {
    const first = keyRateBuckets.keys().next().value;
    if (first) keyRateBuckets.delete(first);
  }

  return {
    allowed: true,
    remaining: Math.max(0, limitRpm - bucket.timestamps.length),
    retryAfterSeconds: 0,
  };
}

function sendOpenAIError(
  res: Response,
  status: number,
  message: string,
  type: "invalid_request_error" | "authentication_error" | "rate_limit_error" | "server_error",
  code: string,
  param: string | null = null
) {
  return res.status(status).json({
    error: {
      message,
      type,
      param,
      code,
    },
  });
}

function extractTextAndPartsFromOpenAIMessageContent(
  content: unknown
): { text: string; parts: UnifiedPart[]; hasImage: boolean; error?: string } {
  if (typeof content === "string") {
    const clean = content.slice(0, 64_000);
    return {
      text: clean,
      parts: clean ? [{ text: clean }] : [],
      hasImage: false,
    };
  }

  if (Array.isArray(content)) {
    const parts: UnifiedPart[] = [];
    const textChunks: string[] = [];
    let hasImage = false;

    for (const item of content.slice(0, 12)) {
      if (!item || typeof item !== "object") continue;
      if (item.type === "text" && typeof item.text === "string") {
        const clean = item.text.slice(0, 32_000);
        textChunks.push(clean);
        parts.push({ text: clean });
      } else if (item.type === "image_url" && item.image_url?.url) {
        const url = String(item.image_url.url).trim();
        const dataUriMatch = url.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([a-zA-Z0-9+/=]+)$/i);
        if (!dataUriMatch) {
          return {
            text: "",
            parts: [],
            hasImage: false,
            error: "Only base64 data:image/(png|jpeg|webp|gif) URLs are supported for image_url inputs.",
          };
        }
        hasImage = true;
        parts.push({
          inlineData: {
            mimeType: dataUriMatch[1].toLowerCase() === "image/jpg" ? "image/jpeg" : dataUriMatch[1].toLowerCase(),
            data: dataUriMatch[2],
          },
        });
      }
    }

    return {
      text: textChunks.join("\n").trim(),
      parts,
      hasImage,
    };
  }

  return { text: "", parts: [], hasImage: false };
}

export async function handleOpenAIChatCompletions(req: Request, res: Response) {
  const abortController = new AbortController();
  let headersSentAsStream = false;

  res.on("close", () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  try {
    const body = req.body || {};
    const requestedModel = typeof body.model === "string" && body.model.trim()
      ? body.model.trim().toLowerCase()
      : "imbris-auto";

    const modelEntry = IMBRIS_API_MODELS.find((m) => m.id === requestedModel);
    if (!modelEntry) {
      return sendOpenAIError(
        res,
        400,
        `The model '${requestedModel}' does not exist. Available models: ${IMBRIS_API_MODELS.map((m) => m.id).join(", ")}.`,
        "invalid_request_error",
        "model_not_found",
        "model"
      );
    }

    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      return sendOpenAIError(
        res,
        400,
        "Missing or empty 'messages' array.",
        "invalid_request_error",
        "invalid_messages",
        "messages"
      );
    }

    if (body.messages.length > 60) {
      return sendOpenAIError(
        res,
        400,
        "Too many messages in conversation (maximum 60 messages per request).",
        "invalid_request_error",
        "messages_limit_exceeded",
        "messages"
      );
    }

    const systemPrompts: string[] = [];
    const contents: UnifiedContent[] = [];
    let lastUserPrompt = "";
    let hasImage = false;

    for (const msg of body.messages) {
      if (!msg || typeof msg !== "object") continue;
      const role = String(msg.role || "").toLowerCase();
      const extracted = extractTextAndPartsFromOpenAIMessageContent(msg.content);
      if (extracted.error) {
        return sendOpenAIError(
          res,
          400,
          extracted.error,
          "invalid_request_error",
          "invalid_image_url",
          "messages"
        );
      }

      if (role === "system" || role === "developer") {
        if (extracted.text.trim()) {
          systemPrompts.push(extracted.text.trim());
        }
        continue;
      }

      if (role !== "user" && role !== "assistant") {
        return sendOpenAIError(
          res,
          400,
          `Unsupported message role '${role}'. Expected 'system', 'user', or 'assistant'.`,
          "invalid_request_error",
          "invalid_role",
          "messages"
        );
      }

      if (extracted.hasImage) hasImage = true;
      if (role === "user" && extracted.text.trim()) {
        lastUserPrompt = extracted.text.trim();
      }
      if (extracted.parts.length > 0) {
        contents.push({
          role: role === "assistant" ? "model" : "user",
          parts: extracted.parts,
        });
      }
    }

    if (contents.length === 0) {
      return sendOpenAIError(
        res,
        400,
        "At least one non-empty 'user' or 'assistant' message is required.",
        "invalid_request_error",
        "empty_messages",
        "messages"
      );
    }

    const allowedModes = new Set(["general", "research", "study", "factcheck", "writing"]);
    const rawImbrisMode = typeof body.imbris_mode === "string" ? body.imbris_mode.trim().toLowerCase() : "general";
    const mode = allowedModes.has(rawImbrisMode) ? rawImbrisMode : "general";

    const routedEngine =
      modelEntry.engine === "auto"
        ? routeTask(lastUserPrompt, mode, hasImage)
        : modelEntry.engine;

    const smartOptions = body.smart_options && typeof body.smart_options === "object" ? body.smart_options : {};
    const autoTldr = Boolean(smartOptions.autoTldr || smartOptions.auto_tldr);
    const compareTable = Boolean(smartOptions.compareTable || smartOptions.compare_table);
    const visualAnswer = Boolean(smartOptions.visualAnswer || smartOptions.visual_answer);

    const baseInstruction = buildImbrisSystemInstruction({
      mode,
      engineId: routedEngine,
      hasUrls: false,
      useSearch: false,
      explainLikeIm10: false,
      writingStyle: "casual",
      smartModes: {
        autoTldr,
        compareTable,
        visualAnswer,
      },
    });

    const systemInstruction = [
      baseInstruction,
      ...(systemPrompts.length > 0
        ? [`CALLER SYSTEM INSTRUCTIONS:\n${systemPrompts.join("\n\n")}`]
        : []),
    ]
      .filter(Boolean)
      .join("\n\n");

    const wantsStream = body.stream === true;
    const completionId = `chatcmpl-imb_${crypto.randomBytes(10).toString("hex")}`;
    const createdTs = Math.floor(Date.now() / 1000);
    const thinkingDepth: "medium" | "high" = routedEngine === "reasoning" ? "high" : "medium";
    const parsedTemp =
      typeof body.temperature === "number" && Number.isFinite(body.temperature)
        ? Math.max(0, Math.min(2, body.temperature))
        : undefined;
    const parsedMaxTokens =
      typeof body.max_tokens === "number" && Number.isFinite(body.max_tokens)
        ? Math.max(1, Math.min(8192, Math.floor(body.max_tokens)))
        : undefined;

    if (!wantsStream) {
      const result = await generateUnifiedContent({
        taskType: "chat",
        mode,
        engineId: routedEngine,
        hasImage,
        requestedProvider: "auto",
        contents,
        systemInstruction,
        thinkingDepth,
        temperature: parsedTemp,
        maxOutputTokens: parsedMaxTokens,
        signal: abortController.signal,
      });

      if (abortController.signal.aborted || res.writableEnded) return;

      const promptTokens = result.usage?.inputTokens ?? 0;
      const completionTokens = result.usage?.outputTokens ?? 0;
      const totalTokens = result.usage?.totalTokens ?? promptTokens + completionTokens;

      return res.status(200).json({
        id: completionId,
        object: "chat.completion",
        created: createdTs,
        model: modelEntry.id,
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: result.text || "",
            },
            finish_reason: "stop",
          },
        ],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: totalTokens,
        },
        imbris_meta: {
          engine_routed: routedEngine,
          imbris_mode: mode,
          duration_ms: result.durationMs,
        },
      });
    }

    // Streaming OpenAI SSE format
    const ensureStreamHeaders = () => {
      if (!headersSentAsStream) {
        headersSentAsStream = true;
        res.status(200);
        res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("X-Accel-Buffering", "no");
        res.flushHeaders?.();
        res.write(
          `data: ${JSON.stringify({
            id: completionId,
            object: "chat.completion.chunk",
            created: createdTs,
            model: modelEntry.id,
            choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }],
          })}\n\n`
        );
      }
    };

    const result = await generateUnifiedStream(
      {
        taskType: "chat",
        mode,
        engineId: routedEngine,
        hasImage,
        requestedProvider: "auto",
        contents,
        systemInstruction,
        thinkingDepth,
        temperature: parsedTemp,
        maxOutputTokens: parsedMaxTokens,
        signal: abortController.signal,
      },
      (chunkText) => {
        if (abortController.signal.aborted || res.writableEnded || !chunkText) return;
        ensureStreamHeaders();
        res.write(
          `data: ${JSON.stringify({
            id: completionId,
            object: "chat.completion.chunk",
            created: createdTs,
            model: modelEntry.id,
            choices: [{ index: 0, delta: { content: chunkText }, finish_reason: null }],
          })}\n\n`
        );
      }
    );

    if (abortController.signal.aborted || res.writableEnded) return;

    ensureStreamHeaders();
    const promptTokens = result.usage?.inputTokens ?? 0;
    const completionTokens = result.usage?.outputTokens ?? 0;
    const totalTokens = result.usage?.totalTokens ?? promptTokens + completionTokens;

    res.write(
      `data: ${JSON.stringify({
        id: completionId,
        object: "chat.completion.chunk",
        created: createdTs,
        model: modelEntry.id,
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: totalTokens,
        },
        imbris_meta: {
          engine_routed: routedEngine,
          imbris_mode: mode,
          duration_ms: result.durationMs,
        },
      })}\n\n`
    );
    res.write("data: [DONE]\n\n");
    return res.end();
  } catch (err: any) {
    console.error("[Imbris /v1 Error]", redactSensitiveText(err?.message || err));
    if (abortController.signal.aborted || res.writableEnded) return;
    if (headersSentAsStream) {
      try {
        res.write(
          `data: ${JSON.stringify({
            error: {
              message: "Imbris upstream generation failed while streaming.",
              type: "server_error",
              code: "stream_error",
            },
          })}\n\n`
        );
        res.write("data: [DONE]\n\n");
        return res.end();
      } catch {
        return;
      }
    }
    return sendOpenAIError(
      res,
      502,
      "Imbris could not complete the API request due to an upstream provider error.",
      "server_error",
      "upstream_error"
    );
  }
}
