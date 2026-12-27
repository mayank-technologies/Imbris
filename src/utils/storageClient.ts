/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { supabase } from "./supabaseClient";
import { DocumentAttachment } from "../components/DocPreview";

export const AVATAR_BUCKET = "avatars";
export const CHAT_ATTACHMENTS_BUCKET = "chat-attachments";
export const IMBRIS_MEDIA_BUCKET = "imbris-media";

// 5 MB limit for profile avatars
export const MAX_AVATAR_SIZE_BYTES = 5 * 1024 * 1024;
// 50 MB limit for chat attachments (supports short HD videos)
export const MAX_ATTACHMENT_SIZE_BYTES = 50 * 1024 * 1024;

export const ALLOWED_AVATAR_EXTENSIONS = ["jpg", "jpeg", "png", "webp"];
export const ALLOWED_AVATAR_MIME_TYPES = [
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
];

export const ALLOWED_ATTACHMENT_IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "gif"];
export const ALLOWED_ATTACHMENT_VIDEO_EXTENSIONS = ["mp4", "webm", "mov"];
export const ALLOWED_ATTACHMENT_DOC_EXTENSIONS = ["pdf", "docx", "doc", "txt", "ppt", "pptx"];

// In-memory signed URL cache with TTL to avoid redundant network calls
interface SignedUrlCacheEntry {
  url: string;
  expiresAt: number;
}
const signedUrlCache = new Map<string, SignedUrlCacheEntry>();

/**
 * Validate avatar file type and size.
 */
export function validateAvatarFile(file: File): { valid: boolean; error?: string } {
  if (!file) {
    return { valid: false, error: "No file selected." };
  }

  const ext = (file.name.split(".").pop() || "").toLowerCase();
  const isValidExt = ALLOWED_AVATAR_EXTENSIONS.includes(ext);
  const isValidMime = ALLOWED_AVATAR_MIME_TYPES.includes(file.type.toLowerCase()) || isValidExt;

  if (!isValidExt || !isValidMime) {
    return {
      valid: false,
      error: `Unsupported file type (.${ext}). Only JPG, JPEG, PNG, and WEBP profile images are allowed.`,
    };
  }

  if (file.size > MAX_AVATAR_SIZE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      error: `File size (${sizeMb} MB) exceeds the 5 MB limit for profile images.`,
    };
  }

  return { valid: true };
}

/**
 * Validate chat attachment file type and size.
 */
export function validateAttachmentFile(file: File): { valid: boolean; error?: string } {
  if (!file) {
    return { valid: false, error: "No file selected." };
  }

  const ext = (file.name.split(".").pop() || "").toLowerCase();
  const isImage = ALLOWED_ATTACHMENT_IMAGE_EXTENSIONS.includes(ext);
  const isDoc = ALLOWED_ATTACHMENT_DOC_EXTENSIONS.includes(ext);

  if (!isImage && !isDoc) {
    return {
      valid: false,
      error: `Unsupported file type (.${ext}). Supported formats: JPG, JPEG, PNG, WEBP, PDF, DOCX, TXT.`,
    };
  }

  if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      error: `File size (${sizeMb} MB) exceeds the 20 MB limit for chat attachments.`,
    };
  }

  return { valid: true };
}

/**
 * Generate a clean, collision-safe filename for private chat attachment uploads.
 */
export function generateCollisionSafeFileName(originalName: string): string {
  const ext = (originalName.split(".").pop() || "").toLowerCase();
  const baseName = originalName
    .replace(/\.[^/.]+$/, "")
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .substring(0, 40);
  const uniqueId = `${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  return `${baseName}_${uniqueId}.${ext}`;
}

/**
 * Strip bucket prefix from path if present, returning relative object path.
 */
export function normalizeObjectPath(path: string, bucketName: string): string {
  let clean = (path || "").trim().replace(/^\/+/, "");
  if (clean.startsWith(`${bucketName}/`)) {
    clean = clean.substring(bucketName.length + 1);
  }
  return clean;
}

/**
 * Upload a profile image to the private 'avatars' bucket.
 * Storage path: avatars/{authenticated_user_id}/profile.{extension}
 */
export async function uploadAvatar(
  file: File,
  userId: string
): Promise<{ success: boolean; storagePath?: string; signedUrl?: string; error?: string }> {
  try {
    if (!userId || userId === "guest") {
      return { success: false, error: "Authentication required to upload profile image." };
    }

    const validation = validateAvatarFile(file);
    if (!validation.valid) {
      return { success: false, error: validation.error };
    }

    const ext = (file.name.split(".").pop() || "png").toLowerCase();
    const relativePath = `${userId}/profile.${ext}`;
    const fullStoragePath = `avatars/${relativePath}`;

    console.log("[Nexa Storage] Uploading avatar to path:", fullStoragePath);

    // Clean up potential existing avatar files with different extensions
    for (const otherExt of ALLOWED_AVATAR_EXTENSIONS) {
      if (otherExt !== ext) {
        try {
          await supabase.storage.from(AVATAR_BUCKET).remove([`${userId}/profile.${otherExt}`]);
        } catch (_) {}
      }
    }

    // Upload new avatar with upsert
    const { data: uploadData, error: uploadErr } = await supabase.storage
      .from(AVATAR_BUCKET)
      .upload(relativePath, file, {
        contentType: file.type || `image/${ext}`,
        upsert: true,
      });

    if (uploadErr) {
      console.error("[Nexa Storage] Avatar upload failed:", uploadErr);
      return {
        success: false,
        error: uploadErr.message || "Failed to upload avatar to Supabase Storage.",
      };
    }

    // Invalidate cache for this user
    signedUrlCache.delete(fullStoragePath);
    signedUrlCache.delete(relativePath);

    // Generate signed URL valid for 7 days (604800 seconds)
    const { data: signedData, error: signedErr } = await supabase.storage
      .from(AVATAR_BUCKET)
      .createSignedUrl(relativePath, 60 * 60 * 24 * 7);

    if (signedErr || !signedData?.signedUrl) {
      console.warn("[Nexa Storage] Failed to generate signed URL after avatar upload:", signedErr);
      return { success: true, storagePath: fullStoragePath };
    }

    // Cache the signed URL
    signedUrlCache.set(fullStoragePath, {
      url: signedData.signedUrl,
      expiresAt: Date.now() + 6 * 24 * 60 * 60 * 1000,
    });

    console.log("[Nexa Storage] ✅ Avatar successfully uploaded & signed URL generated.");
    return {
      success: true,
      storagePath: fullStoragePath,
      signedUrl: signedData.signedUrl,
    };
  } catch (err: any) {
    console.error("[Nexa Storage] Unexpected error uploading avatar:", err);
    return { success: false, error: err?.message || String(err) };
  }
}

/**
 * Remove user's avatar from the private 'avatars' bucket.
 */
export async function deleteAvatar(userId: string): Promise<{ success: boolean; error?: string }> {
  try {
    if (!userId || userId === "guest") {
      return { success: true };
    }

    console.log("[Nexa Storage] Removing avatar for user:", userId);

    const filesToRemove = ALLOWED_AVATAR_EXTENSIONS.map((ext) => `${userId}/profile.${ext}`);
    const { error } = await supabase.storage.from(AVATAR_BUCKET).remove(filesToRemove);

    for (const f of filesToRemove) {
      signedUrlCache.delete(`avatars/${f}`);
      signedUrlCache.delete(f);
    }

    if (error) {
      console.warn("[Nexa Storage] Delete avatar returned warning:", error.message);
    }

    return { success: true };
  } catch (err: any) {
    console.error("[Nexa Storage] Error deleting avatar:", err);
    return { success: false, error: err?.message || String(err) };
  }
}

/**
 * Resolve a fresh short-lived signed URL for an avatar storage path.
 */
export async function getSignedUrlForAvatar(
  storagePathOrUrl: string,
  expiresInSeconds: number = 60 * 60 * 24
): Promise<string | null> {
  if (!storagePathOrUrl) return null;

  // External URLs (Google, Dicebear, etc.) don't require Supabase Storage signing
  if (storagePathOrUrl.startsWith("http://") || storagePathOrUrl.startsWith("https://")) {
    // If it's already an active Supabase signed URL with token, return directly
    if (storagePathOrUrl.includes("token=")) {
      return storagePathOrUrl;
    }
    // External URL (Dicebear, Google OAuth)
    if (!storagePathOrUrl.includes(AVATAR_BUCKET)) {
      return storagePathOrUrl;
    }
  }

  // Check in-memory cache
  const cached = signedUrlCache.get(storagePathOrUrl);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.url;
  }

  try {
    const relativePath = normalizeObjectPath(storagePathOrUrl, AVATAR_BUCKET);
    const { data, error } = await supabase.storage
      .from(AVATAR_BUCKET)
      .createSignedUrl(relativePath, expiresInSeconds);

    if (error || !data?.signedUrl) {
      console.warn("[Nexa Storage] Could not create signed URL for avatar:", relativePath, error?.message);
      return null;
    }

    signedUrlCache.set(storagePathOrUrl, {
      url: data.signedUrl,
      expiresAt: Date.now() + (expiresInSeconds - 60) * 1000,
    });

    return data.signedUrl;
  } catch (e) {
    console.warn("[Nexa Storage] Exception creating signed URL for avatar:", e);
    return null;
  }
}

/**
 * Upload a chat attachment to the private 'chat-attachments' bucket.
 * Storage path: chat-attachments/{authenticated_user_id}/{chat_id}/{unique_filename}
 */
export async function uploadChatAttachment(
  file: File,
  userId: string,
  chatId: string
): Promise<{ success: boolean; attachment?: DocumentAttachment; error?: string }> {
  try {
    if (!userId || userId === "guest") {
      return { success: false, error: "Please log in to upload attachments." };
    }
    if (!chatId) {
      return { success: false, error: "Invalid conversation ID for attachment." };
    }

    const validation = validateAttachmentFile(file);
    if (!validation.valid) {
      return { success: false, error: validation.error };
    }

    const ext = (file.name.split(".").pop() || "").toLowerCase();
    const isImage = ALLOWED_ATTACHMENT_IMAGE_EXTENSIONS.includes(ext);
    const systemType = isImage ? "image" : ext === "pdf" ? "pdf" : ext === "docx" || ext === "doc" ? "docx" : "txt";

    const safeFileName = generateCollisionSafeFileName(file.name);
    const relativePath = `${userId}/${chatId}/${safeFileName}`;
    const fullStoragePath = `chat-attachments/${relativePath}`;

    console.log("[Nexa Storage] Uploading chat attachment to:", fullStoragePath);

    const { data: uploadData, error: uploadErr } = await supabase.storage
      .from(CHAT_ATTACHMENTS_BUCKET)
      .upload(relativePath, file, {
        contentType: file.type || "application/octet-stream",
        upsert: false,
      });

    if (uploadErr) {
      console.error("[Nexa Storage] Chat attachment upload error:", uploadErr);
      return {
        success: false,
        error: uploadErr.message || "Failed to upload file to Supabase Storage.",
      };
    }

    // Format human-readable file size
    const formatBytes = (bytes: number): string => {
      if (bytes === 0) return "0 Bytes";
      const k = 1024;
      const sizes = ["Bytes", "KB", "MB"];
      const i = Math.floor(Math.log(bytes) / Math.log(k));
      return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
    };

    // Create a 7-day signed URL for the newly uploaded file
    const { data: signedData, error: signedErr } = await supabase.storage
      .from(CHAT_ATTACHMENTS_BUCKET)
      .createSignedUrl(relativePath, 60 * 60 * 24 * 7);

    const signedUrl = signedData?.signedUrl || undefined;
    if (signedUrl) {
      signedUrlCache.set(fullStoragePath, {
        url: signedUrl,
        expiresAt: Date.now() + 6 * 24 * 60 * 60 * 1000,
      });
    }

    const resultingAttachment: DocumentAttachment = {
      name: file.name,
      type: systemType,
      size: formatBytes(file.size),
      storagePath: fullStoragePath,
      signedUrl: signedUrl,
    };

    console.log("[Nexa Storage] ✅ Chat attachment uploaded successfully:", resultingAttachment);
    return {
      success: true,
      attachment: resultingAttachment,
    };
  } catch (err: any) {
    console.error("[Nexa Storage] Unexpected error uploading chat attachment:", err);
    return { success: false, error: err?.message || String(err) };
  }
}

/**
 * Resolve a signed URL for a chat attachment stored in the private bucket.
 */
export async function getSignedUrlForAttachment(
  storagePathOrUrl: string,
  expiresInSeconds: number = 60 * 60 * 24
): Promise<string | null> {
  if (!storagePathOrUrl) return null;

  // If already an active URL with signed token or external
  if (storagePathOrUrl.startsWith("http://") || storagePathOrUrl.startsWith("https://")) {
    if (storagePathOrUrl.includes("token=")) {
      return storagePathOrUrl;
    }
    if (!storagePathOrUrl.includes(CHAT_ATTACHMENTS_BUCKET)) {
      return storagePathOrUrl;
    }
  }

  // Check in-memory cache
  const cached = signedUrlCache.get(storagePathOrUrl);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.url;
  }

  try {
    const relativePath = normalizeObjectPath(storagePathOrUrl, CHAT_ATTACHMENTS_BUCKET);
    const { data, error } = await supabase.storage
      .from(CHAT_ATTACHMENTS_BUCKET)
      .createSignedUrl(relativePath, expiresInSeconds);

    if (error || !data?.signedUrl) {
      console.warn("[Nexa Storage] Could not resolve signed URL for attachment:", relativePath, error?.message);
      return null;
    }

    signedUrlCache.set(storagePathOrUrl, {
      url: data.signedUrl,
      expiresAt: Date.now() + (expiresInSeconds - 60) * 1000,
    });

    return data.signedUrl;
  } catch (e) {
    console.warn("[Nexa Storage] Error resolving signed URL for attachment:", e);
    return null;
  }
}
