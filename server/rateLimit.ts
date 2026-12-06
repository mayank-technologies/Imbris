/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Request, Response, NextFunction } from "express";

export interface RateLimitOptions {
  id: string;
  windowMs: number;
  maxRequests: number;
  message?: string;
  keyGenerator?: (req: Request) => string;
}

interface BucketEntry {
  count: number;
  resetAt: number;
}

const stores = new Map<string, Map<string, BucketEntry>>();

// Periodic cleanup of expired rate-limit entries without blocking Node shutdown
const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const store of stores.values()) {
    for (const [k, entry] of store.entries()) {
      if (entry.resetAt <= now) {
        store.delete(k);
      }
    }
  }
}, 60 * 1000);
cleanupTimer.unref?.();

export function getClientIp(req: Request): string {
  if (req.ip) return req.ip;
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    return xff.split(",")[0].trim();
  }
  return req.socket?.remoteAddress || "unknown";
}

async function checkUpstashSlidingLimit(
  bucketKey: string,
  windowMs: number,
  maxRequests: number
): Promise<{ count: number; resetAt: number } | null> {
  const url = (process.env.UPSTASH_REDIS_REST_URL || "").trim();
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || "").trim();
  if (!url || !token) return null;

  try {
    const pipelineUrl = `${url.replace(/\/$/, "")}/pipeline`;
    const ttlSeconds = Math.max(1, Math.ceil(windowMs / 1000));
    const res = await fetch(pipelineUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        ["INCR", bucketKey],
        ["EXPIRE", bucketKey, ttlSeconds, "NX"],
        ["TTL", bucketKey],
      ]),
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Array<{ result?: number }>;
    const count = Number(data?.[0]?.result ?? 1);
    const ttl = Math.max(1, Number(data?.[2]?.result ?? ttlSeconds));
    return { count, resetAt: Date.now() + ttl * 1000 };
  } catch {
    return null;
  }
}

export async function applyRateLimit(
  req: any,
  res: any,
  options: RateLimitOptions
): Promise<boolean> {
  let store = stores.get(options.id);
  if (!store) {
    store = new Map<string, BucketEntry>();
    stores.set(options.id, store);
  }

  const clientKey = options.keyGenerator
    ? options.keyGenerator(req)
    : getClientIp(req);
  const bucketKey = `rl:${options.id}:${clientKey}`;
  const now = Date.now();

  let count = 1;
  let resetAt = now + options.windowMs;

  const distributed = await checkUpstashSlidingLimit(
    bucketKey,
    options.windowMs,
    options.maxRequests
  );

  if (distributed) {
    count = distributed.count;
    resetAt = distributed.resetAt;
  } else {
    const existing = store.get(clientKey);
    if (!existing || existing.resetAt <= now) {
      store.set(clientKey, { count: 1, resetAt });
      count = 1;
    } else {
      existing.count += 1;
      count = existing.count;
      resetAt = existing.resetAt;
    }
    if (store.size > 4000) {
      for (const [k, entry] of store.entries()) {
        if (entry.resetAt <= now) store.delete(k);
      }
    }
  }

  const remaining = Math.max(0, options.maxRequests - count);
  const retryAfterSec = Math.max(1, Math.ceil((resetAt - now) / 1000));

  res.setHeader?.("RateLimit-Limit", String(options.maxRequests));
  res.setHeader?.("RateLimit-Remaining", String(remaining));
  res.setHeader?.("RateLimit-Reset", String(retryAfterSec));

  if (count > options.maxRequests) {
    res.setHeader?.("Retry-After", String(retryAfterSec));
    res.status(429).json({
      success: false,
      error:
        options.message ||
        "Too many requests. Please slow down and try again shortly.",
    });
    return false;
  }

  return true;
}

export function createRateLimiter(options: RateLimitOptions) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const allowed = await applyRateLimit(req, res, options);
    if (allowed) {
      next();
    }
  };
}
