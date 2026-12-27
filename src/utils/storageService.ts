/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { supabase } from "./supabaseClient";

export const AVATAR_BUCKET = "avatars";
export const CHAT_ATTACHMENTS_BUCKET = "chat-attachments";
export const IMBRIS_MEDIA_BUCKET = "imbris-media";

export type ImbrisStorageBucket =
  | typeof AVATAR_BUCKET
  | typeof CHAT_ATTACHMENTS_BUCKET
  | typeof IMBRIS_MEDIA_BUCKET;

export interface DocumentAttachment {
  name: string;
  type: string; // "image" | "video" | "pdf" | "docx" | "ppt" | "txt"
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
  "image/webp",
];
export const MAX_AVATAR_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "gif"];
export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
];

export const ALLOWED_VIDEO_EXTENSIONS = ["mp4", "webm", "mov"];
export const ALLOWED_VIDEO_MIME_TYPES = [
  "video/mp4",
  "video/webm",
  "video/quicktime",
];

export const ALLOWED_DOC_EXTENSIONS = [
  "pdf",
  "docx",
  "doc",
  "pptx",
  "ppt",
  "txt",
  "md",
  "csv",
  "json",
];

export const ALLOWED_ATTACHMENT_EXTENSIONS = [
  ...ALLOWED_IMAGE_EXTENSIONS,
  ...ALLOWED_VIDEO_EXTENSIONS,
  ...ALLOWED_DOC_EXTENSIONS,
];
export const MAX_ATTACHMENT_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB (supports short HD video clips)
export const MAX_GENERATED_MEDIA_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB (matches Supabase project limit)

// In-memory cache for signed URLs to avoid spamming the Supabase Storage API
// Key: bucket:path -> { url: string; expiresAt: number }
const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

/**
 * Detect whether a Supabase Storage error indicates the target bucket hasn't been created yet.
 */
export function isMissingBucketError(errorMessage?: string | null): boolean {
  const msg = (errorMessage || "").toLowerCase();
  return (
    msg.includes("bucket not found") ||
    msg.includes("does not exist") ||
    msg.includes("nosuchbucket")
  );
}

function formatStorageError(bucket: ImbrisStorageBucket, rawMessage?: string | null): string {
  if (isMissingBucketError(rawMessage)) {
    return `Supabase bucket "${bucket}" is not created yet. Run supabase_storage_policies.sql in your Supabase SQL Editor to enable cloud storage.`;
  }
  return rawMessage || "Failed to upload file to Supabase Storage.";
}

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
  return (name || "file")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_+/g, "_")
    .toLowerCase()
    .slice(0, 80);
}

/**
 * Get file extension from file name or MIME type
 */
export function getFileExtension(file: File | Blob, fallbackName = ""): string {
  const name = file instanceof File ? file.name : fallbackName;
  const nameParts = name.split(".");
  if (nameParts.length > 1) {
    return nameParts.pop()!.toLowerCase().trim();
  }
  const type = (file.type || "").toLowerCase();
  if (type === "image/jpeg" || type === "image/jpg") return "jpg";
  if (type === "image/png") return "png";
  if (type === "image/webp") return "webp";
  if (type === "image/gif") return "gif";
  if (type === "video/mp4") return "mp4";
  if (type === "video/webm") return "webm";
  if (type === "video/quicktime") return "mov";
  if (type === "application/pdf") return "pdf";
  return "bin";
}

function getDefaultMimeForExtension(ext: string): string {
  switch (ext) {
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "png":
      return "image/png";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "mp4":
      return "video/mp4";
    case "webm":
      return "video/webm";
    case "mov":
      return "video/quicktime";
    case "pdf":
      return "application/pdf";
    case "txt":
    case "md":
      return "text/plain";
    case "csv":
      return "text/csv";
    case "json":
      return "application/json";
    default:
      return "application/octet-stream";
  }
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
  const isValidMime = !file.type || ALLOWED_AVATAR_MIME_TYPES.includes(file.type.toLowerCase());

  if (!isValidExt || !isValidMime) {
    return {
      valid: false,
      error: `Unsupported file format (.${ext}). Only JPG, JPEG, PNG, and WEBP images are supported for profile avatars.`,
    };
  }

  if (file.size > MAX_AVATAR_SIZE_BYTES) {
    return {
      valid: false,
      error: `File size (${formatBytes(file.size)}) exceeds the maximum allowed limit of 5 MB.`,
    };
  }

  return { valid: true };
}

/**
 * Validate a chat attachment file (image, video, or document)
 */
export function validateAttachmentFile(
  file: File
): { valid: boolean; error?: string; systemType?: string } {
  if (!file) {
    return { valid: false, error: "No file provided." };
  }

  const ext = getFileExtension(file);
  const mime = (file.type || "").toLowerCase();

  if (!ALLOWED_ATTACHMENT_EXTENSIONS.includes(ext)) {
    return {
      valid: false,
      error: `Unsupported file type (.${ext}). Supported formats: JPG, PNG, WEBP, GIF, MP4, WEBM, MOV, PDF, DOCX, PPTX, TXT.`,
    };
  }

  if (ALLOWED_IMAGE_EXTENSIONS.includes(ext) && mime && !ALLOWED_IMAGE_MIME_TYPES.includes(mime)) {
    return { valid: false, error: `Invalid image MIME type (${mime}).` };
  }
  if (ALLOWED_VIDEO_EXTENSIONS.includes(ext) && mime && !ALLOWED_VIDEO_MIME_TYPES.includes(mime)) {
    return { valid: false, error: `Invalid video MIME type (${mime}).` };
  }

  if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
    return {
      valid: false,
      error: `File size (${formatBytes(file.size)}) exceeds the maximum limit of 50 MB.`,
    };
  }

  let systemType = "txt";
  if (ALLOWED_IMAGE_EXTENSIONS.includes(ext)) {
    systemType = "image";
  } else if (ALLOWED_VIDEO_EXTENSIONS.includes(ext)) {
    systemType = "video";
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
 * Validate a generated studio image or video blob before saving to `imbris-media`.
 */
export function validateGeneratedMedia(
  blob: Blob,
  kind: "images" | "videos",
  fileName = ""
): { valid: boolean; ext?: string; mimeType?: string; error?: string } {
  if (!blob || blob.size === 0) {
    return { valid: false, error: "Generated media file is empty." };
  }
  if (blob.size > MAX_GENERATED_MEDIA_SIZE_BYTES) {
    return {
      valid: false,
      error: `File size (${formatBytes(blob.size)}) exceeds the 50 MB media storage limit.`,
    };
  }

  const ext = getFileExtension(blob, fileName);
  const allowedExts = kind === "videos" ? ALLOWED_VIDEO_EXTENSIONS : ALLOWED_IMAGE_EXTENSIONS;
  const allowedMimes = kind === "videos" ? ALLOWED_VIDEO_MIME_TYPES : ALLOWED_IMAGE_MIME_TYPES;

  const resolvedExt = allowedExts.includes(ext)
    ? ext
    : kind === "videos"
    ? "mp4"
    : "png";
  const candidateMime = (blob.type || getDefaultMimeForExtension(resolvedExt)).toLowerCase();

  if (!allowedMimes.includes(candidateMime)) {
    return {
      valid: false,
      error: `Unsupported ${kind === "videos" ? "video" : "image"} format (${candidateMime}).`,
    };
  }

  return { valid: true, ext: resolvedExt, mimeType: candidateMime };
}

/**
 * Strip bucket prefix if present in path (e.g. "avatars/uid/profile.jpg" -> "uid/profile.jpg")
 */
export function stripBucketPrefix(bucket: string, fullPath: string): string {
  const cleanPath = (fullPath || "").trim().replace(/^\/+/, "");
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
  if (
    !trimmed ||
    trimmed.startsWith("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("\0")
  ) {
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
 */
export async function getSignedUrl(
  bucket: ImbrisStorageBucket,
  storagePath?: string | null,
  expiresIn = 3600
): Promise<string | null> {
  if (!storagePath) return null;

  const rawPath = storagePath.trim();
  if (
    rawPath.startsWith("http://") ||
    rawPath.startsWith("https://") ||
    rawPath.startsWith("data:") ||
    rawPath.startsWith("blob:")
  ) {
    return rawPath;
  }

  const relativePath = stripBucketPrefix(bucket, rawPath);
  if (!relativePath || !isSafeRelativeStoragePath(relativePath)) return null;

  const cacheKey = `${bucket}:${relativePath}`;
  const cached = signedUrlCache.get(cacheKey);
  const now = Date.now();

  if (cached && cached.expiresAt > now + 5 * 60 * 1000) {
    return cached.url;
  }

  try {
    const { data, error } = await supabase.storage
      .from(bucket)
      .createSignedUrl(relativePath, expiresIn);

    if (error || !data?.signedUrl) {
      console.warn(
        `[Imbris Storage] Could not create signed URL for ${bucket}/${relativePath}:`,
        error?.message
      );
      return null;
    }

    signedUrlCache.set(cacheKey, {
      url: data.signedUrl,
      expiresAt: now + expiresIn * 1000,
    });

    return data.signedUrl;
  } catch (err: any) {
    console.error(
      `[Imbris Storage] Error fetching signed URL for ${bucket}/${relativePath}:`,
      err
    );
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
): Promise<{
  success: boolean;
  path?: string;
  signedUrl?: string;
  error?: string;
  bucketMissing?: boolean;
}> {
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
  const fullStorageRef = `${AVATAR_BUCKET}/${relativePath}`;

  try {
    const possibleOldExtensions = ALLOWED_AVATAR_EXTENSIONS.filter((e) => e !== ext);
    const filesToRemove = possibleOldExtensions.map((e) => `${sessionUid}/profile.${e}`);
    try {
      await supabase.storage.from(AVATAR_BUCKET).remove(filesToRemove);
    } catch {
      // Ignore cleanup warnings when replacing avatars
    }

    const { error: uploadError } = await supabase.storage
      .from(AVATAR_BUCKET)
      .upload(relativePath, file, {
        upsert: true,
        contentType: file.type || getDefaultMimeForExtension(ext),
        cacheControl: "3600",
      });

    if (uploadError) {
      return {
        success: false,
        bucketMissing: isMissingBucketError(uploadError.message),
        error: formatStorageError(AVATAR_BUCKET, uploadError.message),
      };
    }

    signedUrlCache.delete(`${AVATAR_BUCKET}:${relativePath}`);
    const signedUrl = await getSignedUrl(AVATAR_BUCKET, relativePath, 86400);

    return {
      success: true,
      path: fullStorageRef,
      signedUrl: signedUrl || undefined,
    };
  } catch (err: any) {
    return {
      success: false,
      bucketMissing: isMissingBucketError(err?.message),
      error: formatStorageError(AVATAR_BUCKET, err?.message || String(err)),
    };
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
    const allPossiblePaths = ALLOWED_AVATAR_EXTENSIONS.map(
      (e) => `${sessionUid}/profile.${e}`
    );
    const { error } = await supabase.storage.from(AVATAR_BUCKET).remove(allPossiblePaths);
    allPossiblePaths.forEach((p) => signedUrlCache.delete(`${AVATAR_BUCKET}:${p}`));
    return !error;
  } catch {
    return false;
  }
}

/**
 * Upload a chat attachment (image, video, or doc) to the private `chat-attachments` bucket.
 * Storage path: chat-attachments/{authenticated_user_id}/{chat_id}/{unique_filename}
 */
export async function uploadChatAttachment(
  file: File,
  userId: string,
  chatId: string
): Promise<{
  success: boolean;
  attachment?: DocumentAttachment;
  error?: string;
  bucketMissing?: boolean;
}> {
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

  const ext = getFileExtension(file);
  const safeName = sanitizeFileName(file.name);
  const uniqueId = `${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  const relativePath = `${sessionUid}/${chatId}/${uniqueId}_${safeName}`;
  if (!isSafeRelativeStoragePath(relativePath)) {
    return { success: false, error: "Invalid attachment storage path." };
  }
  const fullStorageRef = `${CHAT_ATTACHMENTS_BUCKET}/${relativePath}`;

  try {
    const contentType = file.type || getDefaultMimeForExtension(ext);
    const { error: uploadError } = await supabase.storage
      .from(CHAT_ATTACHMENTS_BUCKET)
      .upload(relativePath, file, {
        upsert: false,
        contentType,
        cacheControl: "3600",
      });

    if (uploadError) {
      return {
        success: false,
        bucketMissing: isMissingBucketError(uploadError.message),
        error: formatStorageError(CHAT_ATTACHMENTS_BUCKET, uploadError.message),
      };
    }

    const signedUrl = await getSignedUrl(CHAT_ATTACHMENTS_BUCKET, relativePath, 86400);

    return {
      success: true,
      attachment: {
        name: file.name,
        type: validation.systemType || "txt",
        size: formatBytes(file.size),
        storagePath: fullStorageRef,
        signedUrl: signedUrl || undefined,
        mimeType: contentType,
      },
    };
  } catch (err: any) {
    return {
      success: false,
      bucketMissing: isMissingBucketError(err?.message),
      error: formatStorageError(CHAT_ATTACHMENTS_BUCKET, err?.message || String(err)),
    };
  }
}

/**
 * Upload a generated studio image or video to the private `imbris-media` bucket.
 * Storage path: imbris-media/{authenticated_user_id}/{images|videos}/{unique_filename}
 */
export async function uploadGeneratedMedia(
  blob: Blob,
  userId: string,
  kind: "images" | "videos",
  fileName?: string
): Promise<{
  success: boolean;
  storagePath?: string;
  signedUrl?: string;
  mimeType?: string;
  size?: string;
  error?: string;
  bucketMissing?: boolean;
}> {
  if (!userId || userId === "guest") {
    return { success: false, error: "Sign in required to save studio media to cloud." };
  }
  const sessionUid = await getAuthenticatedUid();
  if (!sessionUid || sessionUid !== userId) {
    return { success: false, error: "Authenticated session mismatch for media upload." };
  }

  const validation = validateGeneratedMedia(blob, kind, fileName);
  if (!validation.valid || !validation.ext || !validation.mimeType) {
    return { success: false, error: validation.error || "Invalid media file." };
  }

  const baseName = sanitizeFileName(
    (fileName || `imbris_${kind === "videos" ? "video" : "image"}`).replace(
      /\.[^/.]+$/,
      ""
    )
  );
  const uniqueId = `${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  const relativePath = `${sessionUid}/${kind}/${uniqueId}_${baseName}.${validation.ext}`;
  if (!isSafeRelativeStoragePath(relativePath)) {
    return { success: false, error: "Invalid media storage path." };
  }
  const fullStorageRef = `${IMBRIS_MEDIA_BUCKET}/${relativePath}`;

  try {
    const { error: uploadError } = await supabase.storage
      .from(IMBRIS_MEDIA_BUCKET)
      .upload(relativePath, blob, {
        upsert: false,
        contentType: validation.mimeType,
        cacheControl: "3600",
      });

    if (uploadError) {
      return {
        success: false,
        bucketMissing: isMissingBucketError(uploadError.message),
        error: formatStorageError(IMBRIS_MEDIA_BUCKET, uploadError.message),
      };
    }

    const signedUrl = await getSignedUrl(IMBRIS_MEDIA_BUCKET, relativePath, 86400);

    return {
      success: true,
      storagePath: fullStorageRef,
      signedUrl: signedUrl || undefined,
      mimeType: validation.mimeType,
      size: formatBytes(blob.size),
    };
  } catch (err: any) {
    return {
      success: false,
      bucketMissing: isMissingBucketError(err?.message),
      error: formatStorageError(IMBRIS_MEDIA_BUCKET, err?.message || String(err)),
    };
  }
}

/**
 * Delete a generated image or video from the private `imbris-media` bucket.
 */
export async function deleteGeneratedMedia(storagePath: string): Promise<boolean> {
  if (!storagePath) return false;
  const relativePath = stripBucketPrefix(IMBRIS_MEDIA_BUCKET, storagePath);
  if (!relativePath || !isSafeRelativeStoragePath(relativePath)) return false;

  const sessionUid = await getAuthenticatedUid();
  const ownerSegment = relativePath.split("/")[0];
  if (!sessionUid || ownerSegment !== sessionUid) return false;

  try {
    const { error } = await supabase.storage
      .from(IMBRIS_MEDIA_BUCKET)
      .remove([relativePath]);
    signedUrlCache.delete(`${IMBRIS_MEDIA_BUCKET}:${relativePath}`);
    return !error;
  } catch {
    return false;
  }
}

/**
 * Delete a chat attachment by storage path.
 */
export async function deleteChatAttachment(storagePath: string): Promise<boolean> {
  if (!storagePath) return false;
  const relativePath = stripBucketPrefix(CHAT_ATTACHMENTS_BUCKET, storagePath);
  if (!relativePath || !isSafeRelativeStoragePath(relativePath)) return false;

  const sessionUid = await getAuthenticatedUid();
  const ownerSegment = relativePath.split("/")[0];
  if (!sessionUid || ownerSegment !== sessionUid) return false;

  try {
    const { error } = await supabase.storage
      .from(CHAT_ATTACHMENTS_BUCKET)
      .remove([relativePath]);
    signedUrlCache.delete(`${CHAT_ATTACHMENTS_BUCKET}:${relativePath}`);
    return !error;
  } catch {
    return false;
  }
}

/**
 * Batch delete all chat attachments for a specific chat ID.
 */
export async function deleteChatAttachmentsForChat(
  userId: string,
  chatId: string
): Promise<boolean> {
  if (!userId || !chatId || !/^[a-zA-Z0-9._-]+$/.test(chatId)) return false;
  const sessionUid = await getAuthenticatedUid();
  if (!sessionUid || sessionUid !== userId) return false;

  try {
    const folderPath = `${sessionUid}/${chatId}`;
    if (!isSafeRelativeStoragePath(folderPath)) return false;
    const { data: files, error: listError } = await supabase.storage
      .from(CHAT_ATTACHMENTS_BUCKET)
      .list(folderPath);

    if (listError || !files || files.length === 0) {
      return true;
    }

    const pathsToRemove = files.map((f) => `${folderPath}/${f.name}`);
    const { error: removeError } = await supabase.storage
      .from(CHAT_ATTACHMENTS_BUCKET)
      .remove(pathsToRemove);

    pathsToRemove.forEach((p) => signedUrlCache.delete(`${CHAT_ATTACHMENTS_BUCKET}:${p}`));

    return !removeError;
  } catch {
    return false;
  }
}
