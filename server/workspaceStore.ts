/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { Request } from "express";

const WORKSPACE_DATA_DIR = path.join(process.cwd(), "imbris_workspace_data");
const SAFE_KEY_RE = /^[a-zA-Z0-9_-]{16,128}$/;

export function getWorkspaceDataDir(): string {
  if (!fs.existsSync(WORKSPACE_DATA_DIR)) {
    fs.mkdirSync(WORKSPACE_DATA_DIR, { recursive: true });
  }
  return WORKSPACE_DATA_DIR;
}

export function getProtectedStorePath(filename: string): string {
  const safeBase = path.basename(filename);
  return path.join(getWorkspaceDataDir(), safeBase);
}

export function readJsonStore<T>(filename: string, fallback: T): T {
  const filePath = getProtectedStorePath(filename);
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, "utf-8");
    if (!raw.trim()) return fallback;
    const parsed = JSON.parse(raw);
    return parsed as T;
  } catch (err) {
    console.error(`[Imbris Store] Failed to read ${filename}:`, err);
    return fallback;
  }
}

export function writeJsonStoreAtomic<T>(filename: string, data: T): void {
  const filePath = getProtectedStorePath(filename);
  const tmpPath = `${filePath}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(data), "utf-8");
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    console.error(`[Imbris Store] Failed to write ${filename}:`, err);
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
  }
}

/**
 * Resolves a stable, isolated owner scope key for Workspaces, Tasks, Cowork jobs,
 * RAG Knowledge documents, and Auto-Organized Memory.
 */
export function resolveWorkspaceOwner(req: Request): string {
  const authHeader = String(req.headers.authorization || "").trim();
  if (authHeader.toLowerCase().startsWith("bearer ") && authHeader.length > 24) {
    const tokenDigest = crypto
      .createHash("sha256")
      .update(`bearer:${authHeader.slice(7).trim()}`)
      .digest("hex")
      .slice(0, 24);
    return `u_${tokenDigest}`;
  }

  const rawKey = String(req.headers["x-imbris-workspace-key"] || "").trim();
  if (rawKey && SAFE_KEY_RE.test(rawKey)) {
    const digest = crypto
      .createHash("sha256")
      .update(`ws:${rawKey}`)
      .digest("hex")
      .slice(0, 24);
    return `g_${digest}`;
  }

  return "g_default_workspace";
}

export function generateShortId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(5).toString("hex")}`;
}

export function sanitizeDisplayFilename(name: string, maxLen: number = 100): string {
  const base = path.basename(String(name || "document"));
  const cleaned = base.replace(/[\r\n\t<>:"/\\|?*\x00-\x1f]/g, "_").trim();
  return (cleaned || "document").slice(0, maxLen);
}
