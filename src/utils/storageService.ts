/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { supabase } from "./supabaseClient";

export interface DocumentAttachment {
  name: string;
  type: string; // "image" | "pdf" | "docx" | "ppt" | "txt"
  size: string;
  dataUrl?: string; // base64 preview for instant UI feedback
  textPreview?: string;
  storagePath?: string; // "chat-attachments/{user_id}/{chat_id}/{filename}"
  signedUrl?: string; // Short-lived signed URL for private bucket access
  mimeType?: string;
}

// Allowed MIME types and extensions
export const ALLOWED_AVATAR_EXTENSIONS = ["jpg", "jpeg", "png", "webp"];
export const ALLOWED_AVATAR_MIME_TYPES = [
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp"
];
export const MAX_AVATAR_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_ATTACHMENT_EXTENSIONS = [
  "jpg", "jpeg", "png", "webp", "gif",
  "pdf",
  "docx", "doc",
  "pptx", "ppt",
  "txt"
];
export const MAX_ATTACHMENT_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB

// In-memory cache for signed URLs to avoid spamming the Supabase Storage API
// Key: bucket:path -> { url: string; expiresAt: number }
const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

/**
 * Format bytes to human readable string (KB, MB)
 */
export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 Bytes";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

/**
 * Sanitize a file name for safe storage path usage
 */
export function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").toLowerCase();
}

/**
 * Get file extension from file name or MIME type
 */
export function getFileExtension(file: File): string {
  const nameParts = file.name.split(".");
  if (nameParts.length > 1) {
    return nameParts.pop()!.toLowerCase().trim();
  }
  if (file.type === "image/jpeg" || file.type === "image/jpg") return "jpg";
  if (file.type === "image/png") return "png";
  if (file.type === "image/webp") return "webp";
  if (file.type === "image/gif") return "gif";
  if (file.type === "application/pdf") return "pdf";
  return "bin";
}

/**
 * Validate an avatar file (type and size)
 */
export function validateAvatarFile(file: File): { valid: boolean; error?: string } {
  if (!file) {
    return { valid: false, error: "No file provided." };
  }

  const ext = getFileExtension(file);
  const isValidExt = ALLOWED_AVATAR_EXTENSIONS.includes(ext);
  const isValidMime = !file.type || ALLOWED_AVATAR_MIME_TYPES.includes(file.type);

  if (!isValidExt || !isValidMime) {
    return {
      valid: false,
      error: `Unsupported file format (.${ext}). Only JPG, JPEG, PNG, and WEBP images are supported for profile avatars.`
    };
  }

  if (file.size > MAX_AVATAR_SIZE_BYTES) {
    return {
      valid: false,
      error: `File size (${formatBytes(file.size)}) exceeds the maximum allowed limit of 5 MB.`
    };
  }

  return { valid: true };
}

/**
 * Validate a chat attachment file (type and size)
 */
export function validateAttachmentFile(file: File): { valid: boolean; error?: string; systemType?: string } {
  if (!file) {
    return { valid: false, error: "No file provided." };
  }

  const ext = getFileExtension(file);
  if (!ALLOWED_ATTACHMENT_EXTENSIONS.includes(ext)) {
    return {
      valid: false,
      error: `Unsupported file type (.${ext}). Supported formats: JPG, PNG, WEBP, GIF, PDF, DOCX, TXT.`
    };
  }

  if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
    return {
      valid: false,
      error: `File size (${formatBytes(file.size)}) exceeds the maximum limit of 25 MB.`
    };
  }

  let systemType = "txt";
  if (["jpg", "jpeg", "png", "webp", "gif"].includes(ext)) {
    systemType = "image";
  } else if (ext === "pdf") {
    systemType = "pdf";
  } else if (["docx", "doc"].includes(ext)) {
    systemType = "docx";
  } else if (["pptx", "ppt"].includes(ext)) {
    systemType = "ppt";
  }

  return { valid: true, systemType };
}

/**
 * Strip bucket prefix if present in path (e.g. "avatars/uid/profile.jpg" -> "uid/profile.jpg")
 */
export function stripBucketPrefix(bucket: string, fullPath: string): string {
  const cleanPath = (fullPath || "").trim();
  if (cleanPath.startsWith(`${bucket}/`)) {
    return cleanPath.substring(bucket.length + 1);
  }
  return cleanPath;
}

/**
 * Validate a relative storage path against traversal segments or invalid characters.
 */
export function isSafeRelativeStoragePath(relativePath: string): boolean {
  if (!relativePath) return false;
  const trimmed = relativePath.trim();
  if (!trimmed || trimmed.startsWith("/") || trimmed.includes("\\") || trimmed.includes("\0")) {
    return false;
  }
  const segments = trimmed.split("/");
  return segments.every((seg) => seg.length > 0 && seg !== "." && seg !== "..");
}

async function getAuthenticatedUid(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.user?.id || null;
  } catch {
    return null;
  }
}

/**
 * Get a short-lived signed URL for a private storage object.
 * Uses an in-memory cache to prevent redundant network requests.
 *
 * @param bucket "avatars" | "chat-attachments"
 * @param storagePath Path inside bucket, or path prefixed with bucket name
 * @param expiresIn Seconds until signed URL expires (default: 3600 = 1 hour)
 */
export async function getSignedUrl(
  bucket: "avatars" | "chat-attachments",
  storagePath?: string | null,
  expiresIn = 3600
): Promise<string | null> {
  if (!storagePath) return null;

  const rawPath = storagePath.trim();
  // If it is already a full external URL (e.g. dicebear, google avatar) or data URL, return directly
  if (rawPath.startsWith("http://") || rawPath.startsWith("https://") || rawPath.startsWith("data:")) {
    return rawPath;
  }

  const relativePath = stripBucketPrefix(bucket, rawPath);
  if (!relativePath || !isSafeRelativeStoragePath(relativePath)) return null;

  const cacheKey = `${bucket}:${relativePath}`;
  const cached = signedUrlCache.get(cacheKey);
  const now = Date.now();

  // If cached and has at least 5 minutes of validity remaining, return cached URL
  if (cached && cached.expiresAt > now + 5 * 60 * 1000) {
    return cached.url;
  }

  try {
    const { data, error } = await supabase.storage
      .from(bucket)
      .createSignedUrl(relativePath, expiresIn);

    if (error || !data?.signedUrl) {
      console.warn(`[Nexa Storage] Could not create signed URL for ${bucket}/${relativePath}:`, error?.message);
      return null;
    }

    // Cache the signed URL
    signedUrlCache.set(cacheKey, {
      url: data.signedUrl,
      expiresAt: now + expiresIn * 1000,
    });

    return data.signedUrl;
  } catch (err: any) {
    console.error(`[Nexa Storage] Error fetching signed URL for ${bucket}/${relativePath}:`, err);
    return null;
  }
}

/**
 * Upload a user profile avatar to the private `avatars` bucket.
 * Storage path: avatars/{authenticated_user_id}/profile.{extension}
 */
export async function uploadAvatar(
  file: File,
  userId: string
): Promise<{ success: boolean; path?: string; signedUrl?: string; error?: string }> {
  if (!userId || userId === "guest") {
    return { success: false, error: "Authentication required to upload profile avatar." };
  }

  const sessionUid = await getAuthenticatedUid();
  if (!sessionUid || sessionUid !== userId) {
    return { success: false, error: "Authenticated session mismatch for avatar upload." };
  }

  const validation = validateAvatarFile(file);
  if (!validation.valid) {
    return { success: false, error: validation.error };
  }

  const ext = getFileExtension(file);
  const relativePath = `${sessionUid}/profile.${ext}`;
  if (!isSafeRelativeStoragePath(relativePath)) {
    return { success: false, error: "Invalid avatar storage path." };
  }
  const fullStorageRef = `avatars/${relativePath}`;

  try {
    console.log(`[Nexa Storage] Uploading avatar for user ${userId} to ${fullStorageRef}...`);

    // 1. Remove any previous avatar with different extensions to avoid orphaned files
    const possibleOldExtensions = ALLOWED_AVATAR_EXTENSIONS.filter((e) => e !== ext);
    const filesToRemove = possibleOldExtensions.map((e) => `${userId}/profile.${e}`);
    try {
      await supabase.storage.from("avatars").remove(filesToRemove);
    } catch (_) {}

    // 2. Upload with upsert enabled so profile image replaces cleanly
    const { data: uploadData, error: uploadError } = await supabase.storage
      .from("avatars")
      .upload(relativePath, file, {
        upsert: true,
        contentType: file.type || `image/${ext}`,
        cacheControl: "3600",
      });

    if (uploadError) {
      console.error("[Nexa Storage] Avatar upload failed:", uploadError);
      return { success: false, error: uploadError.message || "Failed to upload avatar to storage." };
    }

    console.log("[Nexa Storage] ✅ Avatar uploaded successfully:", uploadData?.path);

    // 3. Clear signed URL cache for this avatar
    signedUrlCache.delete(`avatars:${relativePath}`);

    // 4. Generate fresh signed URL (24 hours expiry for comfortable browsing session)
    const signedUrl = await getSignedUrl("avatars", relativePath, 86400);

    return {
      success: true,
      path: fullStorageRef,
      signedUrl: signedUrl || undefined,
    };
  } catch (err: any) {
    console.error("[Nexa Storage] Unexpected exception in uploadAvatar:", err);
    return { success: false, error: err.message || String(err) };
  }
}

/**
 * Delete a user's avatar from the private `avatars` bucket.
 */
export async function deleteAvatar(userId: string): Promise<boolean> {
  if (!userId || userId === "guest") return false;
  const sessionUid = await getAuthenticatedUid();
  if (!sessionUid || sessionUid !== userId) return false;

  try {
    const allPossiblePaths = ALLOWED_AVATAR_EXTENSIONS.map((e) => `${sessionUid}/profile.${e}`);
    const { error } = await supabase.storage.from("avatars").remove(allPossiblePaths);

    allPossiblePaths.forEach((p) => signedUrlCache.delete(`avatars:${p}`));

    if (error) {
      console.warn("[Nexa Storage] Could not delete avatar from storage:", error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error("[Nexa Storage] Error deleting avatar:", err);
    return false;
  }
}

/**
 * Upload a chat attachment to the private `chat-attachments` bucket.
 * Storage path: chat-attachments/{authenticated_user_id}/{chat_id}/{unique_filename}
 */
export async function uploadChatAttachment(
  file: File,
  userId: string,
  chatId: string
): Promise<{ success: boolean; attachment?: DocumentAttachment; error?: string }> {
  if (!userId || userId === "guest") {
    return { success: false, error: "Authentication required to upload chat attachments." };
  }
  const sessionUid = await getAuthenticatedUid();
  if (!sessionUid || sessionUid !== userId) {
    return { success: false, error: "Authenticated session mismatch for attachment upload." };
  }
  if (!chatId || !/^[a-zA-Z0-9._-]+$/.test(chatId)) {
    return { success: false, error: "Invalid chat session for attachment." };
  }

  const validation = validateAttachmentFile(file);
  if (!validation.valid) {
    return { success: false, error: validation.error };
  }

  const safeName = sanitizeFileName(file.name);
  const uniqueId = `${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  const relativePath = `${sessionUid}/${chatId}/${uniqueId}_${safeName}`;
  if (!isSafeRelativeStoragePath(relativePath)) {
    return { success: false, error: "Invalid attachment storage path." };
  }
  const fullStorageRef = `chat-attachments/${relativePath}`;

  try {
    console.log(`[Nexa Storage] Uploading chat attachment to ${fullStorageRef}...`);

    const { data: uploadData, error: uploadError } = await supabase.storage
      .from("chat-attachments")
      .upload(relativePath, file, {
        upsert: false,
        contentType: file.type || "application/octet-stream",
        cacheControl: "3600",
      });

    if (uploadError) {
      console.error("[Nexa Storage] Chat attachment upload failed:", uploadError);
      return { success: false, error: uploadError.message || "Failed to upload file to storage." };
    }

    console.log("[Nexa Storage] ✅ Chat attachment uploaded:", uploadData?.path);

    // Generate signed URL (24 hours)
    const signedUrl = await getSignedUrl("chat-attachments", relativePath, 86400);

    const attachmentPayload: DocumentAttachment = {
      name: file.name,
      type: validation.systemType || "txt",
      size: formatBytes(file.size),
      storagePath: fullStorageRef,
      signedUrl: signedUrl || undefined,
      mimeType: file.type,
    };

    return {
      success: true,
      attachment: attachmentPayload,
    };
  } catch (err: any) {
    console.error("[Nexa Storage] Unexpected exception in uploadChatAttachment:", err);
    return { success: false, error: err.message || String(err) };
  }
}

/**
 * Delete a chat attachment by storage path.
 */
export async function deleteChatAttachment(storagePath: string): Promise<boolean> {
  if (!storagePath) return false;
  const relativePath = stripBucketPrefix("chat-attachments", storagePath);
  if (!relativePath || !isSafeRelativeStoragePath(relativePath)) return false;

  const sessionUid = await getAuthenticatedUid();
  const ownerSegment = relativePath.split("/")[0];
  if (!sessionUid || ownerSegment !== sessionUid) return false;

  try {
    const { error } = await supabase.storage.from("chat-attachments").remove([relativePath]);
    signedUrlCache.delete(`chat-attachments:${relativePath}`);
    return !error;
  } catch (err) {
    console.error("[Nexa Storage] Error deleting chat attachment:", err);
    return false;
  }
}

/**
 * Batch delete all chat attachments for a specific chat ID.
 */
export async function deleteChatAttachmentsForChat(userId: string, chatId: string): Promise<boolean> {
  if (!userId || !chatId || !/^[a-zA-Z0-9._-]+$/.test(chatId)) return false;
  const sessionUid = await getAuthenticatedUid();
  if (!sessionUid || sessionUid !== userId) return false;

  try {
    const folderPath = `${sessionUid}/${chatId}`;
    if (!isSafeRelativeStoragePath(folderPath)) return false;
    const { data: files, error: listError } = await supabase.storage
      .from("chat-attachments")
      .list(folderPath);

    if (listError || !files || files.length === 0) {
      return true;
    }

    const pathsToRemove = files.map((f) => `${folderPath}/${f.name}`);
    const { error: removeError } = await supabase.storage
      .from("chat-attachments")
      .remove(pathsToRemove);

    pathsToRemove.forEach((p) => signedUrlCache.delete(`chat-attachments:${p}`));

    return !removeError;
  } catch (err) {
    console.error("[Nexa Storage] Error batch deleting chat attachments:", err);
    return false;
  }
}
