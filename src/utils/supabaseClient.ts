/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { createClient } from "@supabase/supabase-js";
import { UserProfile, ChatSession, Message } from "../types";

// Dynamic loading of environment variables with absolute fallback to the user's provided credentials
const SUPABASE_URL = ((import.meta as any).env?.VITE_SUPABASE_URL || "https://pfblkhotgrsabagnyxgn.supabase.co").trim();
const SUPABASE_ANON_KEY = ((import.meta as any).env?.VITE_SUPABASE_ANON_KEY || "sb_publishable_hhuGx6O2DN3KjivIi7CNMA_q9c9woiT").trim();

console.log("[Nexa Supabase] Initializing client with URL:", SUPABASE_URL);

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  }
});

export const ANDROID_OAUTH_REDIRECT_URL = "imbris://auth-callback";
export const NATIVE_APP_OAUTH_REDIRECT_URL = ANDROID_OAUTH_REDIRECT_URL;

export function isAndroidApkEnvironment(): boolean {
  if (typeof window === "undefined") return false;
  const win = window as any;
  try {
    if (win.ImbrisAndroid && typeof win.ImbrisAndroid.isAndroidApp === "function" && win.ImbrisAndroid.isAndroidApp()) {
      return true;
    }
  } catch {
    // Ignore bridge inspection failure
  }
  return typeof navigator !== "undefined" && navigator.userAgent.includes("ImbrisAndroidApp");
}

export function isDesktopAppEnvironment(): boolean {
  if (typeof window === "undefined") return false;
  const win = window as any;
  try {
    if (win.ImbrisDesktop && typeof win.ImbrisDesktop.isDesktopApp === "function" && win.ImbrisDesktop.isDesktopApp()) {
      return true;
    }
  } catch {
    // Ignore bridge inspection failure
  }
  return typeof navigator !== "undefined" && navigator.userAgent.includes("ImbrisDesktopApp");
}

export function isNativeAppShell(): boolean {
  return isAndroidApkEnvironment() || isDesktopAppEnvironment();
}

export function getOAuthRedirectUrl(explicitOrigin?: string): string {
  if (!explicitOrigin && isNativeAppShell()) {
    return NATIVE_APP_OAUTH_REDIRECT_URL;
  }

  const rawOrigin = (
    explicitOrigin ??
    (typeof window !== "undefined" ? window.location.origin : "")
  ).trim();

  if (!rawOrigin) {
    throw new Error("Unable to determine application origin for OAuth redirect.");
  }

  let parsed: URL;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    throw new Error("Invalid application origin for OAuth redirect.");
  }

  const host = parsed.hostname.toLowerCase();
  const isTargetLocal =
    host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0" || host === "[::1]";

  if (typeof window !== "undefined") {
    const currentHost = window.location.hostname.toLowerCase();
    const isRunningLocal =
      currentHost === "localhost" ||
      currentHost === "127.0.0.1" ||
      currentHost === "0.0.0.0" ||
      currentHost === "[::1]";
    if (!isRunningLocal && isTargetLocal) {
      throw new Error("Blocked OAuth redirect to localhost from non-local environment.");
    }
  }

  return parsed.origin;
}

export async function handleAndroidAuthCallbackUrl(
  callbackUrl: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const parsed = new URL(callbackUrl);
    const queryParams = parsed.searchParams;
    const hashRaw = parsed.hash.startsWith("#") ? parsed.hash.slice(1) : parsed.hash;
    const hashParams = new URLSearchParams(hashRaw);

    const oauthError =
      hashParams.get("error_description") ||
      queryParams.get("error_description") ||
      hashParams.get("error") ||
      queryParams.get("error");
    if (oauthError) {
      return { ok: false, error: decodeURIComponent(oauthError.replace(/\+/g, " ")) };
    }

    const accessToken = hashParams.get("access_token") || queryParams.get("access_token");
    const refreshToken = hashParams.get("refresh_token") || queryParams.get("refresh_token");
    if (accessToken && refreshToken) {
      const { error } = await supabase.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    }

    const code = queryParams.get("code") || hashParams.get("code");
    if (code) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    }

    return { ok: false, error: "No authentication session data returned from Google." };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Failed to process Android authentication callback." };
  }
}

console.log("Supabase URL:", SUPABASE_URL);

function sanitizePostgrestFilterVal(value: string): string {
  return (value || "").replace(/[,()\\'"`\s]/g, "").trim();
}

/**
 * Helper to identify whether a Supabase query error is due to missing tables or uninitialized schema cache.
 */
export function isMissingTableError(error: any): boolean {
  if (!error) return false;
  const msg = (error.message || "").toLowerCase();
  const details = (error.details || "").toLowerCase();
  const hint = (error.hint || "").toLowerCase();
  const code = (error.code || "").toString().toUpperCase();
  return (
    code === "42P01" ||
    code === "PGRST200" ||
    code === "PGRST204" ||
    code === "PGRST301" ||
    msg.includes("schema cache") ||
    msg.includes("could not find the table") ||
    details.includes("schema cache") ||
    hint.includes("schema cache") ||
    (msg.includes("relation") && msg.includes("does not exist"))
  );
}

/**
 * Helper to identify network connectivity issues or fetch failure exceptions from Supabase.
 */
export function isFetchOrNetworkError(error: any): boolean {
  if (!error) return false;
  const msg = typeof error === "string" ? error.toLowerCase() : (error.message || "").toLowerCase();
  const details = typeof error === "object" ? (error.details || "").toLowerCase() : "";
  const name = typeof error === "object" ? (error.name || "").toLowerCase() : "";
  const combined = `${msg} ${details} ${name}`;
  return (
    combined.includes("failed to fetch") ||
    combined.includes("fetcherror") ||
    combined.includes("networkerror") ||
    combined.includes("network error") ||
    combined.includes("network request failed") ||
    combined.includes("load failed") ||
    combined.includes("typeerror") ||
    combined.includes("offline")
  );
}

/**
 * Interface representing the integration health and table checks
 */
export interface SupabaseHealthStatus {
  connected: boolean;
  message: string;
  error?: string;
  tables: {
    users: boolean;
    chats: boolean;
    messages: boolean;
    waitlist: boolean;
  };
}

/**
 * Direct check of Supabase database table availability and credentials.
 * Runs queries on each table to verify if the tables exist and the RLS or anon key has read permission.
 */
export async function checkSupabaseHealth(): Promise<SupabaseHealthStatus> {
  const status: SupabaseHealthStatus = {
    connected: false,
    message: "Initializing connection checks...",
    tables: {
      users: false,
      chats: false,
      messages: false,
      waitlist: false,
    }
  };

  try {
    // 1. Check basic client connectivity by attempting to fetch something or checking domain
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
      status.message = "Supabase configuration missing.";
      return status;
    }

    // 2. Test 'users' table
    const { error: usersError } = await supabase.from("users").select("id").limit(1);
    status.tables.users = !usersError || (usersError.code !== "PGRST116" && usersError.code !== "42P01");

    // 3. Test 'chats' table
    const { error: chatsError } = await supabase.from("chats").select("id").limit(1);
    status.tables.chats = !chatsError || (chatsError.code !== "PGRST116" && chatsError.code !== "42P01");

    // 4. Test 'messages' table
    const { error: messagesError } = await supabase.from("messages").select("id").limit(1);
    status.tables.messages = !messagesError || (messagesError.code !== "PGRST116" && messagesError.code !== "42P01");

    // 5. Test 'waitlist' table
    const { error: waitlistError } = await supabase.from("waitlist").select("email").limit(1);
    status.tables.waitlist = !waitlistError || (waitlistError.code !== "PGRST116" && waitlistError.code !== "42P01");

    // Connection is considered active if we didn't receive a connection/network-level exception
    status.connected = true;
    status.message = "Supabase API Connection online. Some tables may require schema creation.";
  } catch (err: any) {
    status.connected = false;
    status.message = "Failed to connect to Supabase database.";
    status.error = err.message || String(err);
  }

  return status;
}

/**
 * Sync user profile details to Supabase.
 * Checks for table existence first and gracefully logs if schema has not yet been initialized.
 */
export async function syncUserProfileToSupabase(profile: UserProfile): Promise<boolean> {
  if (!profile || profile.isGuest || !profile.uid) {
    return false;
  }

  try {
    console.log("[Nexa Supabase] Syncing user profile for:", profile.email);
    const { error } = await supabase
      .from("users")
      .upsert({
        id: profile.uid,
        email: profile.email,
        full_name: profile.fullName,
        is_guest: false,
        avatar_url: profile.avatarUrl || null,
        preferences: profile.preferences || null,
        gamification: profile.gamification || null,
        updated_at: new Date().toISOString()
      }, { onConflict: "id" });

    if (error) {
      if (isMissingTableError(error)) {
        console.warn("[Nexa Supabase] 'users' table does not exist in Supabase yet or not found in schema cache. Please execute the SQL schema.");
      } else if (isFetchOrNetworkError(error)) {
        console.warn("[Nexa Supabase] Network connection to Supabase unavailable when syncing user profile:", error.message);
      } else {
        console.error("[Nexa Supabase] Error syncing user profile:", error.message);
      }
      return false;
    }

    console.log("[Nexa Supabase] Successfully synced user profile to Supabase!");
    return true;
  } catch (err: any) {
    if (isFetchOrNetworkError(err)) {
      console.warn("[Nexa Supabase] Network exception during user profile sync:", err?.message || err);
    } else {
      console.error("[Nexa Supabase] Unexpected error during profile sync:", err);
    }
    return false;
  }
}

/**
 * Explicitly update the pinned status and pin order for a chat in Supabase.
 * Executes an explicit UPDATE on public.chats (falling back to upsert if row does not exist yet).
 */
export async function updateChatPinStatusInSupabase(
  chatId: string,
  isPinned: boolean,
  pinOrder: number | null,
  userId?: string,
  sessionDetails?: Partial<ChatSession>
): Promise<{ success: boolean; data?: any; error?: string }> {
  if (!chatId) return { success: false, error: "Missing chatId" };

  try {
    // Ensure pinOrder is a valid PostgreSQL 32-bit signed INTEGER (-2147483648 to 2147483647)
    let sanitizedPinOrder: number | null = null;
    if (isPinned && pinOrder !== null && pinOrder !== undefined) {
      if (typeof pinOrder === "number" && pinOrder > 2147483647) {
        sanitizedPinOrder = Math.floor(pinOrder / 1000);
        if (sanitizedPinOrder > 2147483647) sanitizedPinOrder = 2147483647;
      } else {
        sanitizedPinOrder = Math.floor(pinOrder);
      }
    }

    const updatePayload = {
      is_pinned: isPinned,
      pin_order: isPinned ? sanitizedPinOrder : null,
      updated_at: new Date().toISOString(),
    };

    console.log("[CHAT DB WRITE] Explicit Pin Update:", {
      source: "updateChatPinStatusInSupabase",
      id: chatId,
      userId,
      is_pinned: updatePayload.is_pinned,
      pin_order: updatePayload.pin_order,
      timestamp: updatePayload.updated_at,
    });

    const { data, error } = await supabase
      .from("chats")
      .update(updatePayload)
      .eq("id", chatId)
      .select("id,user_id,title,is_pinned,pin_order");

    if (error) {
      if (isFetchOrNetworkError(error)) {
        console.warn("[Nexa Supabase] Network unavailable during pin update:", error.message);
      } else {
        console.error("[Nexa Supabase] Failed explicit pin update:", error.message, error.code);
      }
      return { success: false, error: error.message };
    }

    // If no row was updated because it doesn't exist yet in public.chats:
    if (!data || data.length === 0) {
      console.warn("[Nexa Supabase] Chat row did not exist yet for update, creating via upsert with pin state...");
      const resolvedTitle = sessionDetails?.title || "Conversation";
      const upsertPayload: any = {
        id: chatId,
        user_id: userId || "guest",
        title: resolvedTitle,
        is_pinned: isPinned,
        pin_order: isPinned ? sanitizedPinOrder : null,
        mode: sessionDetails?.mode || "general",
        created_at: sessionDetails?.createdAt || new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      if (sessionDetails?.userEmail) {
        upsertPayload.user_email = sessionDetails.userEmail;
      }
      const { data: upsertData, error: upsertErr } = await supabase
        .from("chats")
        .upsert(upsertPayload, { onConflict: "id" })
        .select("id,user_id,title,is_pinned,pin_order");

      if (upsertErr) {
        console.error("[Nexa Supabase] Failed pin fallback upsert:", upsertErr.message);
        return { success: false, error: upsertErr.message };
      }
      return { success: true, data: upsertData };
    }

    // Mirror to conversations table if present
    try {
      await supabase
        .from("conversations")
        .update(updatePayload)
        .eq("id", chatId);
    } catch (e) {
      // Non-blocking
    }

    // Mirror to pinned_conversations table if present
    try {
      if (isPinned) {
        await supabase
          .from("pinned_conversations")
          .upsert({
            id: chatId,
            chat_id: chatId,
            user_id: userId || "guest",
            pin_order: sanitizedPinOrder,
            pinned_at: new Date().toISOString(),
          }, { onConflict: "id" });
      } else {
        await supabase
          .from("pinned_conversations")
          .delete()
          .eq("id", chatId);
      }
    } catch (e) {
      // Non-blocking
    }

    console.log("[Nexa Supabase] ✅ Pin status successfully persisted in public.chats:", {
      chatId,
      isPinned,
      pinOrder: sanitizedPinOrder,
      rowsReturned: data?.length,
    });

    return { success: true, data };
  } catch (err: any) {
    if (isFetchOrNetworkError(err)) {
      console.warn("[Nexa Supabase] Network exception in updateChatPinStatusInSupabase:", err?.message || err);
    } else {
      console.error("[Nexa Supabase] Exception in updateChatPinStatusInSupabase:", err);
    }
    return { success: false, error: err?.message || String(err) };
  }
}

/**
 * Sync a chat session metadata to Supabase.
 */
export async function syncChatToSupabase(chat: ChatSession, userEmail?: string, userId?: string): Promise<boolean> {
  if (!chat || !chat.id) return false;

  try {
    const effectiveEmail = (userEmail || chat.userEmail || "guest@nexa.ai").toLowerCase().trim();
    const effectiveUserId = userId || (chat as any).userId || "guest";

    const payload: any = {
      id: chat.id,
      user_id: effectiveUserId,
      title: chat.title || "Untitled Session",
      created_at: chat.createdAt || new Date().toISOString(),
      updated_at: chat.updatedAt || new Date().toISOString(),
      mode: chat.mode || "general",
      selected_engine_id: chat.selectedEngineId || null,
      user_email: effectiveEmail
    };

    // Only include pin attributes if chat is explicitly marked isPinned === true.
    // If chat is not pinned, DO NOT include is_pinned/pin_order in general payload so that
    // normal session updates (e.g. streaming messages, renaming) never overwrite a pinned status.
    if (chat.isPinned === true) {
      let sanitizedPinOrder: number | null = null;
      if (chat.pinOrder !== undefined && chat.pinOrder !== null) {
        if (typeof chat.pinOrder === "number" && chat.pinOrder > 2147483647) {
          sanitizedPinOrder = Math.floor(chat.pinOrder / 1000);
          if (sanitizedPinOrder > 2147483647) sanitizedPinOrder = 2147483647;
        } else {
          sanitizedPinOrder = Math.floor(chat.pinOrder);
        }
      }
      payload.is_pinned = true;
      payload.pin_order = sanitizedPinOrder;
    }

    console.log("[CHAT DB WRITE]", {
      source: "syncChatToSupabase",
      id: payload.id,
      user_id: payload.user_id,
      is_pinned: payload.is_pinned,
      pin_order: payload.pin_order,
      timestamp: new Date().toISOString(),
    });

    console.log("[PIN DB TRACE] BEFORE UPDATE", {
      chatId: chat.id,
      userId: effectiveUserId,
      isPinned: chat.isPinned,
      pinOrder: chat.pinOrder,
    });

    if (chat.isDeleted === true) {
      payload.is_deleted = true;
      if (chat.deletedAt !== undefined) {
        payload.deleted_at = chat.deletedAt;
      }
      if (chat.autoDeleteAt !== undefined) {
        payload.auto_delete_at = chat.autoDeleteAt;
      }
    } else {
      payload.is_deleted = false;
      payload.deleted_at = null;
      payload.auto_delete_at = null;
    }
    if ((chat as any).isArchived !== undefined) {
      payload.is_archived = (chat as any).isArchived;
    }
    if ((chat as any).isFavorite !== undefined) {
      payload.is_favorite = (chat as any).isFavorite;
    }

    let { data, error } = await supabase
      .from("chats")
      .upsert(payload, { onConflict: "id" })
      .select("id,user_id,is_pinned,pin_order");

    console.log("[PIN DB TRACE] UPDATE RESULT", {
      data,
      error,
    });

    if (error && (error.code === "42703" || error.message?.includes("column"))) {
      console.warn("[Nexa Supabase] Column missing in schema. Retrying sync without optional columns...");
      const fallbackPayload = { ...payload };
      delete fallbackPayload.is_deleted;
      delete fallbackPayload.deleted_at;
      delete fallbackPayload.auto_delete_at;
      delete fallbackPayload.user_id;
      const { error: retryError } = await supabase
        .from("chats")
        .upsert(fallbackPayload, { onConflict: "id" });
      error = retryError;
    }

    // Mirror to conversations table if present
    try {
      await supabase.from("conversations").upsert(payload, { onConflict: "id" });
    } catch (e) {
      // Ignored if table does not exist
    }

    // Mirror to archived_conversations table if chat is archived
    if ((chat as any).isArchived) {
      try {
        const archivedPayload = {
          id: chat.id,
          user_id: effectiveUserId,
          chat_id: chat.id,
          archived_at: new Date().toISOString()
        };
        const { error: archErr } = await supabase.from("archived_conversations").upsert(archivedPayload, { onConflict: "id" });
        if (archErr) {
          console.warn("[Archive] archived_conversations upsert error:", archErr.message);
        } else {
          console.log("[Archive] Archived table updated for chat:", chat.id);
        }
      } catch (e) {
        console.warn("[Archive] archived_conversations mirror exception:", e);
      }
    } else {
      try {
        await supabase.from("archived_conversations").delete().eq("id", chat.id);
      } catch (e) {}
    }

    // If chat is soft-deleted, mirror to deleted_conversations and deleted_chats tables
    if (chat.isDeleted) {
      try {
        const delConvPayload = {
          id: chat.id,
          chat_id: chat.id,
          conversation_id: chat.id,
          user_id: effectiveUserId,
          user_email: effectiveEmail,
          title: chat.title || "Deleted Session",
          deleted_at: chat.deletedAt || new Date().toISOString(),
          created_at: chat.createdAt || new Date().toISOString(),
          updated_at: chat.updatedAt || new Date().toISOString(),
          is_deleted: true
        };
        const { error: delConvErr } = await supabase.from("deleted_conversations").upsert(delConvPayload, { onConflict: "id" });
        if (delConvErr) {
          console.warn("[Nexa Supabase] deleted_conversations upsert error:", delConvErr.message, "Retrying basic fallback...");
          const fbConv = await supabase.from("deleted_conversations").upsert({
            id: chat.id,
            chat_id: chat.id,
            user_id: effectiveUserId,
            user_email: effectiveEmail,
            title: chat.title || "Deleted Session",
            deleted_at: chat.deletedAt || new Date().toISOString(),
            is_deleted: true
          }, { onConflict: "id" });
          
          if (fbConv.error) {
            try {
              await supabase.from("deleted_conversations").insert({
                id: chat.id,
                title: chat.title || "Deleted Session",
                user_email: effectiveEmail
              });
            } catch (e) {}
          }
        } else {
          console.log("[Nexa Supabase] ✅ Soft-deleted chat synced to 'deleted_conversations' table:", chat.id);
        }
      } catch (e) {
        console.warn("[Nexa Supabase] deleted_conversations mirror exception:", e);
      }

      try {
        const delChatsPayload = {
          id: chat.id,
          chat_id: chat.id,
          user_id: effectiveUserId,
          user_email: effectiveEmail,
          title: chat.title || "Deleted Session",
          deleted_at: chat.deletedAt || new Date().toISOString(),
          is_deleted: true
        };
        const { error: delChatsErr } = await supabase.from("deleted_chats").upsert(delChatsPayload, { onConflict: "id" });
        if (delChatsErr) {
          console.warn("[Nexa Supabase] deleted_chats upsert error:", delChatsErr.message, "Retrying basic...");
          const fbChat = await supabase.from("deleted_chats").upsert({
            id: chat.id,
            title: chat.title || "Deleted Session",
            user_email: effectiveEmail
          }, { onConflict: "id" });
          if (fbChat.error) {
            try {
              await supabase.from("deleted_chats").insert({
                id: chat.id,
                title: chat.title || "Deleted Session",
                user_email: effectiveEmail
              });
            } catch (e) {}
          }
        } else {
          console.log("[Nexa Supabase] ✅ Soft-deleted chat synced to 'deleted_chats' table:", chat.id);
        }
      } catch (e) {
        console.warn("[Nexa Supabase] deleted_chats mirror exception:", e);
      }
    } else {
      // Active / restored chat: purge any leftover rows from mirror tables
      try {
        await supabase.from("deleted_conversations").delete().or(`id.eq.${chat.id},chat_id.eq.${chat.id}`);
      } catch (e) {}
      try {
        await supabase.from("deleted_chats").delete().or(`id.eq.${chat.id},chat_id.eq.${chat.id}`);
      } catch (e) {}
    }

    if (chat.messages && Array.isArray(chat.messages) && chat.messages.length > 0) {
      for (const msg of chat.messages) {
        try {
          await syncMessageToSupabase(chat.id, msg, effectiveUserId, effectiveEmail);
        } catch (mErr) {
          console.warn("[Nexa Supabase] Error syncing individual message during chat sync:", mErr);
        }
      }
    }

    if (error) {
      if (isMissingTableError(error)) {
        console.warn("[Nexa Supabase] 'chats' table does not exist in Supabase yet or not found in schema cache.");
      } else if (isFetchOrNetworkError(error)) {
        console.warn("[Nexa Supabase] Network connection to Supabase unavailable when syncing chat:", error.message);
      } else {
        console.error("[Nexa Supabase] Error syncing chat:", error.message);
      }
      return false;
    }

    console.log("[Nexa Supabase] Successfully synced chat to Supabase!");
    return true;
  } catch (err: any) {
    if (isFetchOrNetworkError(err)) {
      console.warn("[Nexa Supabase] Network exception during chat sync:", err?.message || err);
    } else {
      console.error("[Nexa Supabase] Unexpected error during chat sync:", err);
    }
    return false;
  }
}

/**
 * Sync an individual chat message to Supabase.
 */
export async function syncMessageToSupabase(
  chatId: string,
  message: Message,
  userId?: string,
  userEmail?: string
): Promise<boolean> {
  if (!chatId || !message || !message.id) {
    console.warn("⚠️ [Nexa Supabase] Aborted message sync: missing required chatId or message.id");
    return false;
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    console.warn("[Nexa Supabase] Browser is offline; skipping message sync for:", message.id);
    return false;
  }

  try {
    const effectiveUserId = userId || "guest";
    const effectiveUserEmail = (userEmail || "").trim().toLowerCase() || (effectiveUserId === "guest" ? "guest@nexa.ai" : "");

    // Proactively ensure parent chat exists in 'chats' and 'conversations' tables
    try {
      const parentPayload = {
        id: chatId,
        user_id: effectiveUserId,
        title: "Conversation",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        user_email: effectiveUserEmail
      };
      const { error: parentErr } = await supabase
        .from("chats")
        .upsert(parentPayload, { onConflict: "id", ignoreDuplicates: true });
      if (parentErr && isFetchOrNetworkError(parentErr)) {
        console.warn("[Nexa Supabase] Network connection to Supabase unavailable when syncing message; keeping local copy:", parentErr.message);
        return false;
      }
      try {
        await supabase.from("conversations").upsert(parentPayload, { onConflict: "id", ignoreDuplicates: true });
      } catch (e) {}
    } catch (e: any) {
      if (isFetchOrNetworkError(e)) {
        console.warn("[Nexa Supabase] Network connection to Supabase unavailable when syncing message; keeping local copy:", e?.message || e);
        return false;
      }
      console.warn("[Nexa Supabase] Non-blocking parent chat pre-upsert warning:", e);
    }

    const parsedTs = message.timestamp ? Date.parse(message.timestamp) : NaN;
    const idDigitsMatch = message.id ? message.id.match(/\d{10,}/) : null;
    const idEpoch = idDigitsMatch ? Number(idDigitsMatch[0]) : NaN;
    const resolvedIsoTimestamp = !Number.isNaN(parsedTs)
      ? new Date(parsedTs).toISOString()
      : !Number.isNaN(idEpoch)
      ? new Date(idEpoch).toISOString()
      : new Date().toISOString();

    const payload: any = {
      id: message.id,
      chat_id: chatId,
      conversation_id: chatId,
      user_id: effectiveUserId,
      user_email: effectiveUserEmail,
      role: message.role,
      content: message.content || "",
      timestamp: resolvedIsoTimestamp,
      created_at: resolvedIsoTimestamp,
      engine_id: message.engineId || null,
      sources: message.sources ? JSON.parse(JSON.stringify(message.sources)) : null,
      fact_check: message.factCheck ? JSON.parse(JSON.stringify(message.factCheck)) : null,
      research_report: message.researchReport ? JSON.parse(JSON.stringify(message.researchReport)) : null,
      quiz: message.quiz ? JSON.parse(JSON.stringify(message.quiz)) : null,
      attachment: message.attachment ? JSON.parse(JSON.stringify(message.attachment)) : null,
      reaction: message.reaction || null
    };

    const response = await supabase
      .from("messages")
      .upsert(payload, { onConflict: "id" })
      .select("id");

    const finalError = response.error;

    if (finalError) {
      if (isFetchOrNetworkError(finalError)) {
        console.warn("[Nexa Supabase] Network connection to Supabase unavailable when syncing message; keeping local copy:", finalError.message);
        return false;
      }

      console.warn("⚠️ [Nexa Supabase WARNING] Initial message upsert failed, code:", finalError.code, "msg:", finalError.message);

      // Fallback 1: Standard payload without complex JSON metadata
      const stdPayload: any = {
        id: message.id,
        chat_id: chatId,
        conversation_id: chatId,
        user_id: effectiveUserId,
        user_email: effectiveUserEmail,
        role: message.role,
        content: message.content || "",
        timestamp: resolvedIsoTimestamp,
        created_at: resolvedIsoTimestamp
      };
      let fb = await supabase.from("messages").upsert(stdPayload, { onConflict: "id" }).select("id");
      if (!fb.error) {
        console.log("✅ [Nexa Supabase SUCCESS] Message inserted with standard payload!");
        return true;
      }
      if (isFetchOrNetworkError(fb.error)) {
        console.warn("[Nexa Supabase] Network unavailable during message fallback sync:", fb.error.message);
        return false;
      }

      // Fallback 2: Basic payload with user_id and timestamp
      const basicPayload: any = {
        id: message.id,
        chat_id: chatId,
        user_id: effectiveUserId,
        role: message.role,
        content: message.content || "",
        timestamp: resolvedIsoTimestamp
      };
      fb = await supabase.from("messages").upsert(basicPayload, { onConflict: "id" }).select();
      if (!fb.error) {
        console.log("✅ [Nexa Supabase SUCCESS] Basic fallback message inserted successfully!");
        return true;
      }
      if (isFetchOrNetworkError(fb.error)) {
        console.warn("[Nexa Supabase] Network unavailable during message fallback sync:", fb.error.message);
        return false;
      }

      // Fallback 3: Basic payload with created_at instead of timestamp
      const basicCreatedAtPayload: any = {
        id: message.id,
        chat_id: chatId,
        user_id: effectiveUserId,
        role: message.role,
        content: message.content || "",
        created_at: resolvedIsoTimestamp
      };
      fb = await supabase.from("messages").upsert(basicCreatedAtPayload, { onConflict: "id" }).select();
      if (!fb.error) {
        console.log("✅ [Nexa Supabase SUCCESS] Basic created_at message inserted successfully!");
        return true;
      }
      if (isFetchOrNetworkError(fb.error)) {
        console.warn("[Nexa Supabase] Network unavailable during message fallback sync:", fb.error.message);
        return false;
      }

      // Fallback 4: Minimal payload with chat_id
      const minimalPayload: any = {
        id: message.id,
        chat_id: chatId,
        role: message.role,
        content: message.content || ""
      };
      fb = await supabase.from("messages").upsert(minimalPayload, { onConflict: "id" }).select();
      if (!fb.error) {
        console.log("✅ [Nexa Supabase SUCCESS] Minimal fallback message inserted successfully!");
        return true;
      }
      if (isFetchOrNetworkError(fb.error)) {
        console.warn("[Nexa Supabase] Network unavailable during message fallback sync:", fb.error.message);
        return false;
      }

      // Fallback 5: Minimal payload with conversation_id
      const convMinPayload: any = {
        id: message.id,
        conversation_id: chatId,
        role: message.role,
        content: message.content || ""
      };
      fb = await supabase.from("messages").upsert(convMinPayload, { onConflict: "id" }).select();
      if (!fb.error) {
        console.log("✅ [Nexa Supabase SUCCESS] Conversation_id minimal message inserted successfully!");
        return true;
      }
      if (isFetchOrNetworkError(fb.error)) {
        console.warn("[Nexa Supabase] Network unavailable during message fallback sync:", fb.error.message);
        return false;
      }

      // Fallback 6: Direct insert
      const directInsert = await supabase.from("messages").insert(minimalPayload).select();
      if (!directInsert.error) {
        console.log("✅ [Nexa Supabase SUCCESS] Direct insert message succeeded!");
        return true;
      }
      if (isFetchOrNetworkError(directInsert.error)) {
        console.warn("[Nexa Supabase] Network unavailable during direct message insert:", directInsert.error.message);
        return false;
      }

      if (isMissingTableError(finalError)) {
        console.warn("[Nexa Supabase] 'messages' table unavailable in schema cache:", finalError?.message);
      } else {
        console.error("❌ [Nexa Supabase FINAL ERROR] Unable to insert message into 'messages' table:", finalError?.message);
      }
      return false;
    }

    console.log("✅ [Nexa Supabase SUCCESS] Message inserted/upserted into 'messages' table!");
    return true;
  } catch (err: any) {
    if (isFetchOrNetworkError(err)) {
      console.warn("[Nexa Supabase] Network exception during message sync:", err?.message || err);
    } else {
      console.error("❌ [Nexa Supabase UNCAUGHT EXCEPTION] Exception during message sync:", err);
    }
    return false;
  }
}

/**
 * Sync waitlist join entry to Supabase.
 * Checks for duplicates, inserts safely, and calculates the waitlist position in real time.
 */
export async function syncWaitlistToSupabase(entry: {
  email: string;
  uid?: string;
  userId?: string;
  timestamp: string;
  source: string;
  fullName?: string;
  plan?: string;
}): Promise<{ success: boolean; alreadyExists?: boolean; position?: number; entry?: any; error?: any }> {
  if (!entry || !entry.email) {
    return { success: false, error: { message: "Invalid waitlist entry input." } };
  }

  try {
    const normalizedEmail = entry.email.toLowerCase().trim();
    console.log("[Nexa Supabase] Syncing premium waitlist entry for:", normalizedEmail);
    
    // 1. Check if email already exists in the waitlist table
    const { data: existing, error: checkError } = await supabase
      .from("waitlist")
      .select("*")
      .eq("email", normalizedEmail)
      .maybeSingle();

    if (checkError && checkError.code !== "PGRST116" && checkError.code !== "42P01") {
      console.error("[Nexa Supabase] Check error:", checkError);
      return { success: false, error: checkError };
    }

    if (existing) {
      console.log("[Nexa Supabase] Email already exists in waitlist. Calculating position...");
      const { count, error: countError } = await supabase
        .from("waitlist")
        .select("*", { count: "exact", head: true })
        .lte("created_at", existing.created_at);

      if (countError) {
        console.error("[Nexa Supabase] Count error for existing:", countError);
      }

      return {
        success: true,
        alreadyExists: true,
        position: count !== null ? count : 1,
        entry: existing
      };
    }

    // 2. Insert new entry and return all values (including id, created_at generated automatically)
    const { data: insertData, error: insertError } = await supabase
      .from("waitlist")
      .insert({
        email: normalizedEmail,
        full_name: entry.fullName || "Imbris User",
        plan: entry.plan || "Premium"
      })
      .select("*");

    if (insertError) {
      console.error("[Nexa Supabase] Insert error caught:", {
        code: insertError.code,
        message: insertError.message,
        details: insertError.details,
        hint: insertError.hint
      });
      return { success: false, error: insertError };
    }

    const newRow = insertData?.[0];
    if (!newRow) {
      return { success: false, error: { message: "Failed to retrieve inserted waitlist entry." } };
    }

    console.log("[Nexa Supabase] Successfully inserted new waitlist entry:", newRow);

    // 3. Calculate position (how many rows have created_at <= newRow.created_at)
    const { count, error: countError } = await supabase
      .from("waitlist")
      .select("*", { count: "exact", head: true })
      .lte("created_at", newRow.created_at);

    if (countError) {
      console.error("[Nexa Supabase] Count error for new row:", countError);
    }

    return {
      success: true,
      alreadyExists: false,
      position: count !== null ? count : 1,
      entry: newRow
    };

  } catch (err: any) {
    console.error("[Nexa Supabase] Unexpected error during waitlist sync:", err);
    return { success: false, error: err };
  }
}

/**
 * Diagnostic helper SQL script to copy-paste into the Supabase SQL editor.
 */
export const SUPABASE_SQL_SCHEMA = `-- Nexa Supabase Database Schema
-- Execute this script in your Supabase SQL Editor (https://supabase.com/dashboard/project/pfblkhotgrsabagnyxgn/sql/new)

-- 1. Create Users Table
CREATE TABLE IF NOT EXISTS public.users (
    id TEXT PRIMARY KEY,
    email TEXT,
    full_name TEXT,
    is_guest BOOLEAN DEFAULT FALSE,
    avatar_url TEXT,
    preferences JSONB,
    gamification JSONB,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- 2. Create Chats Table
CREATE TABLE IF NOT EXISTS public.chats (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    title TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE,
    updated_at TIMESTAMP WITH TIME ZONE,
    is_pinned BOOLEAN DEFAULT FALSE,
    pin_order INTEGER,
    mode TEXT DEFAULT 'general',
    selected_engine_id TEXT,
    user_email TEXT,
    is_deleted BOOLEAN DEFAULT FALSE,
    deleted_at TIMESTAMP WITH TIME ZONE,
    auto_delete_at TIMESTAMP WITH TIME ZONE
);

-- 3. Create Messages Table
CREATE TABLE IF NOT EXISTS public.messages (
    id TEXT PRIMARY KEY,
    chat_id TEXT REFERENCES public.chats(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT,
    timestamp TIMESTAMP WITH TIME ZONE,
    engine_id TEXT,
    sources JSONB,
    fact_check JSONB,
    research_report JSONB,
    quiz JSONB,
    attachment JSONB,
    reaction TEXT
);

-- 4. Create Deleted Conversations Table
CREATE TABLE IF NOT EXISTS public.deleted_conversations (
    id TEXT PRIMARY KEY,
    chat_id TEXT,
    user_id TEXT,
    user_email TEXT,
    title TEXT,
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    created_at TIMESTAMP WITH TIME ZONE,
    updated_at TIMESTAMP WITH TIME ZONE,
    is_deleted BOOLEAN DEFAULT TRUE
);

-- 5. Create Deleted Chats Table
CREATE TABLE IF NOT EXISTS public.deleted_chats (
    id TEXT PRIMARY KEY,
    chat_id TEXT,
    user_id TEXT,
    user_email TEXT,
    title TEXT,
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    is_deleted BOOLEAN DEFAULT TRUE
);

-- 6. Create Waitlist Table (Updated)
CREATE TABLE IF NOT EXISTS public.waitlist (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL CONSTRAINT unique_waitlist_email UNIQUE,
    full_name TEXT NOT NULL,
    plan TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now()
);

-- Enable Realtime for dynamic state updates (Optional)
alter publication supabase_realtime add table public.users;
alter publication supabase_realtime add table public.chats;
alter publication supabase_realtime add table public.messages;
alter publication supabase_realtime add table public.deleted_conversations;
alter publication supabase_realtime add table public.deleted_chats;
alter publication supabase_realtime add table public.waitlist;

-- Set up Row Level Security (RLS) Rules (Optional - or disable RLS for direct client operations)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deleted_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deleted_chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.waitlist ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow public read and write access for all" ON public.users FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow public read and write access for all" ON public.chats FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow public read and write access for all" ON public.messages FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow public read and write access for all" ON public.deleted_conversations FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow public read and write access for all" ON public.deleted_chats FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow public read and write access for all" ON public.waitlist FOR ALL USING (true) WITH CHECK (true);
`;

/**
 * Fetch all chat summaries from Supabase for a specific user ID or user email (excluding deleted chats)
 */
export async function fetchChatsFromSupabase(userEmail: string, userId?: string): Promise<ChatSession[]> {
  try {
    const normalizedEmail = (userEmail || "").toLowerCase().trim();
    console.log("[Nexa Supabase] Fetching active chats for email:", normalizedEmail, "userId:", userId);
    
    console.log("[ARCHIVE FETCH DEBUG] fetching archived chats");
    console.log("[ARCHIVE FETCH DEBUG] current Supabase user:", userId);

    const archivedChatIds = new Set<string>();
    if (userId) {
      const { data: archData, error: archError } = await supabase
        .from("archived_conversations")
        .select("chat_id, user_id")
        .eq("user_id", userId);

      console.log("[ARCHIVE FETCH DEBUG] data:", archData);
      console.log("[ARCHIVE FETCH DEBUG] error:", archError);

      if (archData && !archError) {
        archData.forEach((row: any) => {
          if (row.chat_id) archivedChatIds.add(row.chat_id);
          if (row.id) archivedChatIds.add(row.id);
        });
      }
    }

    const safeUserId = sanitizePostgrestFilterVal(userId || "");
    const safeEmail = sanitizePostgrestFilterVal(normalizedEmail);

    let query = supabase.from("chats").select("*");

    if (safeUserId && safeEmail) {
      query = query.or(`user_id.eq.${safeUserId},user_email.ilike.${safeEmail},user_email.eq.${safeEmail}`);
    } else if (safeUserId) {
      query = query.eq("user_id", safeUserId);
    } else if (safeEmail) {
      query = query.or(`user_email.ilike.${safeEmail},user_email.eq.${safeEmail}`);
    } else {
      return [];
    }

    let { data, error } = await query
      .or("is_deleted.eq.false,is_deleted.is.null")
      .order("updated_at", { ascending: false });

    // Fallback if is_deleted column or OR query filter fails
    if (error) {
      console.warn("[Nexa Supabase] Query with is_deleted filter failed, attempting fallback query. Error:", error.message);
      let fallbackQuery = supabase.from("chats").select("*");
      if (userId) {
        fallbackQuery = fallbackQuery.eq("user_id", userId);
      } else if (normalizedEmail) {
        fallbackQuery = fallbackQuery.eq("user_email", normalizedEmail);
      } else {
        return [];
      }
      fallbackQuery = fallbackQuery.or("is_deleted.eq.false,is_deleted.is.null");
      const { data: fallbackData, error: fallbackError } = await fallbackQuery.order("updated_at", { ascending: false });
      if (fallbackError) {
        if (!isMissingTableError(fallbackError)) {
          if (isFetchOrNetworkError(fallbackError)) {
            console.warn("[Nexa Supabase] Network unavailable when fetching chats:", fallbackError.message);
          } else {
            console.error("[Nexa Supabase] Fallback fetch error:", fallbackError.message);
          }
        }
        return [];
      }
      data = fallbackData;
    }

    return (data || [])
      .filter((row) => !row.is_deleted)
      .map((row) => {
      console.log("[PIN OVERWRITE DEBUG] SUPABASE VALUE:", {
        id: row.id,
        title: row.title,
        is_pinned: row.is_pinned,
        pin_order: row.pin_order
      });
      return {
        id: row.id,
        title: row.title,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        isPinned: row.is_pinned || false,
        isArchived: row.is_archived || archivedChatIds.has(row.id) || false,
        isFavorite: row.is_favorite || false,
        pinOrder: row.pin_order,
        mode: row.mode || "general",
        selectedEngineId: row.selected_engine_id,
        userEmail: row.user_email,
        userId: row.user_id,
        isDeleted: row.is_deleted || false,
        deletedAt: row.deleted_at,
        autoDeleteAt: row.auto_delete_at,
        messages: [] // loaded separately or via fetchAllChatsWithMessagesFromSupabase
      };
    }) as ChatSession[];
  } catch (err) {
    if (isFetchOrNetworkError(err)) {
      console.warn("[Nexa Supabase] Network unavailable when fetching chats:", (err as any)?.message || err);
    } else {
      console.error("[Nexa Supabase] Failed to fetch chats:", err);
    }
    return [];
  }
}

/**
 * Fetch all deleted chat summaries from Supabase for a specific user ID or user email
 */
export async function fetchDeletedChatsFromSupabase(userEmail: string, userId?: string): Promise<ChatSession[]> {
  try {
    const normalizedEmail = (userEmail || "").toLowerCase().trim();
    const safeEmail = sanitizePostgrestFilterVal(normalizedEmail);
    const safeUserId = sanitizePostgrestFilterVal(userId || "");

    if (!safeUserId && !safeEmail) {
      return [];
    }

    const resultsMap: Record<string, ChatSession> = {};
    const buildUserOrFilter = () => {
      if (safeUserId && safeEmail) {
        return `user_id.eq.${safeUserId},user_email.ilike.${safeEmail},user_email.eq.${safeEmail}`;
      }
      if (safeUserId) return `user_id.eq.${safeUserId}`;
      return `user_email.ilike.${safeEmail},user_email.eq.${safeEmail}`;
    };

    const rowBelongsToCurrentUser = (row: any): boolean => {
      const rUid = (row?.user_id || "").trim();
      const rEmail = (row?.user_email || "").toLowerCase().trim();
      if (safeUserId && rUid && rUid === safeUserId) return true;
      if (safeEmail && rEmail && rEmail === safeEmail) return true;
      return false;
    };

    const { data, error } = await supabase
      .from("chats")
      .select("*")
      .or(buildUserOrFilter())
      .eq("is_deleted", true)
      .order("deleted_at", { ascending: false });

    if (!error && data && data.length > 0) {
      for (const row of data) {
        if (!rowBelongsToCurrentUser(row)) continue;
        const delDate = row.deleted_at || row.updated_at || new Date().toISOString();
        const autoDelDate = row.auto_delete_at || new Date(new Date(delDate).getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
        resultsMap[row.id] = {
          id: row.id,
          title: row.title || "Deleted Session",
          createdAt: row.created_at || delDate,
          updatedAt: row.updated_at || delDate,
          isPinned: row.is_pinned || false,
          pinOrder: row.pin_order,
          mode: row.mode || "general",
          selectedEngineId: row.selected_engine_id,
          userEmail: row.user_email || normalizedEmail,
          isDeleted: true,
          deletedAt: delDate,
          autoDeleteAt: autoDelDate,
          messages: []
        };
      }
    } else if (error) {
      console.warn("[Nexa Supabase] Primary deleted chats fetch returned error:", error.message);
    }

    // Secondary fetch from deleted_conversations (strictly scoped to current user)
    try {
      const delConvQuery = supabase.from("deleted_conversations").select("*");
      const { data: delConvData } = safeUserId && safeEmail
        ? await delConvQuery.or(buildUserOrFilter())
        : safeUserId
        ? await delConvQuery.eq("user_id", safeUserId)
        : await delConvQuery.eq("user_email", safeEmail);
      if (delConvData && delConvData.length > 0) {
        for (const row of delConvData) {
          if (!rowBelongsToCurrentUser(row)) continue;
          const id = row.id || row.chat_id || row.conversation_id;
          if (id && !resultsMap[id]) {
            resultsMap[id] = {
              id: id,
              title: row.title || "Deleted Session",
              createdAt: row.created_at || new Date().toISOString(),
              updatedAt: row.updated_at || new Date().toISOString(),
              isPinned: false,
              mode: "general",
              userEmail: row.user_email || normalizedEmail,
              isDeleted: true,
              deletedAt: row.deleted_at || new Date().toISOString(),
              messages: []
            };
          }
        }
      }
    } catch (e) {}

    // Secondary fetch from deleted_chats (strictly scoped to current user)
    try {
      const delChatsQuery = supabase.from("deleted_chats").select("*");
      const { data: delChatsData } = safeUserId && safeEmail
        ? await delChatsQuery.or(buildUserOrFilter())
        : safeUserId
        ? await delChatsQuery.eq("user_id", safeUserId)
        : await delChatsQuery.eq("user_email", safeEmail);
      if (delChatsData && delChatsData.length > 0) {
        for (const row of delChatsData) {
          if (!rowBelongsToCurrentUser(row)) continue;
          const id = row.id || row.chat_id;
          if (id && !resultsMap[id]) {
            resultsMap[id] = {
              id: id,
              title: row.title || "Deleted Session",
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              isPinned: false,
              mode: "general",
              userEmail: row.user_email || normalizedEmail,
              isDeleted: true,
              deletedAt: row.deleted_at || new Date().toISOString(),
              messages: []
            };
          }
        }
      }
    } catch (e) {}

    return Object.values(resultsMap);
  } catch (err) {
    if (isFetchOrNetworkError(err)) {
      console.warn("[Nexa Supabase] Network unavailable when fetching deleted chats:", (err as any)?.message || err);
    } else {
      console.error("[Nexa Supabase] Failed to fetch deleted chats:", err);
    }
    return [];
  }
}

/**
 * Fetch all active chats AND their messages for a specific user from Supabase
 */
export async function fetchAllChatsWithMessagesFromSupabase(userEmail: string, userId?: string): Promise<ChatSession[]> {
  try {
    const chats = await fetchChatsFromSupabase(userEmail, userId);
    if (!chats || chats.length === 0) return [];

    const chatsWithMessages = await Promise.all(
      chats.map(async (chat) => {
        try {
          const msgs = await fetchMessagesFromSupabase(chat.id);
          return {
            ...chat,
            messages: msgs
          };
        } catch (err) {
          if (isFetchOrNetworkError(err)) {
            console.warn("[Nexa Supabase] Network unavailable loading messages for chat:", chat.id);
          } else {
            console.error("[Nexa Supabase] Failed to load messages for chat:", chat.id, err);
          }
          return chat;
        }
      })
    );

    return chatsWithMessages;
  } catch (err) {
    if (isFetchOrNetworkError(err)) {
      console.warn("[Nexa Supabase] Network unavailable loading chats with messages:", (err as any)?.message || err);
    } else {
      console.error("[Nexa Supabase] Failed to fetch all chats with messages:", err);
    }
    return [];
  }
}

/**
 * Fetch all messages for a specific chat ID from Supabase
 */
export async function fetchMessagesFromSupabase(chatId: string): Promise<Message[]> {
  try {
    console.log("[Nexa Supabase] Fetching messages for chat:", chatId);
    const { data, error } = await supabase
      .from("messages")
      .select("*")
      .eq("chat_id", chatId)
      .order("timestamp", { ascending: true });

    if (error) {
      if (isMissingTableError(error)) {
        console.warn("[Nexa Supabase] 'messages' table does not exist or not found in schema cache.");
      } else if (isFetchOrNetworkError(error)) {
        console.warn("[Nexa Supabase] Network connection to Supabase unavailable when fetching messages. Falling back to local state:", error.message);
      } else {
        console.error("[Nexa Supabase] Error fetching messages:", error.message);
      }
      return [];
    }

    return (data || []).map((row) => ({
      id: row.id,
      role: row.role,
      content: row.content || "",
      timestamp: row.timestamp || row.created_at || "",
      engineId: row.engine_id,
      sources: row.sources,
      followUpQuestions:
        Array.isArray((row as any).follow_up_questions) && (row as any).follow_up_questions.length > 0
          ? (row as any).follow_up_questions
          : undefined,
      factCheck: row.fact_check,
      researchReport: row.research_report,
      quiz: row.quiz,
      attachment: row.attachment,
      reaction: row.reaction
    })) as Message[];
  } catch (err: any) {
    if (isFetchOrNetworkError(err)) {
      console.warn("[Nexa Supabase] Network/Supabase fetch exception when fetching messages:", err?.message || err);
    } else {
      console.error("[Nexa Supabase] Failed to fetch messages:", err);
    }
    return [];
  }
}

/**
 * Soft-delete a chat session in Supabase:
 * 1. Sets is_deleted = true, deleted_at = now, auto_delete_at = 30 days in public.chats.
 * 2. Unsets is_pinned = false and pin_order = null in public.chats so no active pin slot is occupied.
 * 3. Removes from pinned_conversations and archived_conversations mirror tables.
 * 4. Mirrors to deleted_conversations.
 * 5. Does NOT delete messages or permanently remove the chat record.
 */
export async function softDeleteChatInSupabase(
  chatId: string,
  chatData?: Partial<ChatSession>,
  userId?: string,
  userEmail?: string
): Promise<{ success: boolean; error?: string; data?: ChatSession }> {
  if (!chatId) return { success: false, error: "Missing chatId" };

  try {
    const effectiveUserId = userId || "guest";
    const effectiveEmail = (userEmail || chatData?.userEmail || "guest@nexa.ai").toLowerCase().trim();
    const nowIso = chatData?.deletedAt || new Date().toISOString();
    const autoDeleteIso = chatData?.autoDeleteAt || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    console.log("[Nexa Supabase] Soft-deleting chat in Supabase:", chatId);

    // 1. Remove pin mirror
    try {
      await supabase
        .from("pinned_conversations")
        .delete()
        .or(`chat_id.eq.${chatId},id.eq.${chatId}`);
    } catch (e) {}

    // 2. Remove archive mirror
    try {
      await supabase
        .from("archived_conversations")
        .delete()
        .or(`chat_id.eq.${chatId},id.eq.${chatId}`);
    } catch (e) {}

    // 3. Upsert public.chats so chat is guaranteed to persist even if never synced before
    const upsertPayload: any = {
      id: chatId,
      title: chatData?.title || "Deleted Session",
      user_id: effectiveUserId,
      user_email: effectiveEmail,
      is_deleted: true,
      deleted_at: nowIso,
      auto_delete_at: autoDeleteIso,
      is_pinned: false,
      pin_order: null,
      mode: chatData?.mode || "general",
      selected_engine_id: chatData?.selectedEngineId || null,
      created_at: chatData?.createdAt || nowIso,
      updated_at: nowIso,
    };

    let savedRow: any = null;
    const { data: upsertData, error: chatUpsertErr } = await supabase
      .from("chats")
      .upsert(upsertPayload, { onConflict: "id" })
      .select();

    if (chatUpsertErr) {
      console.warn("[Nexa Supabase] Soft-delete upsert to public.chats failed:", chatUpsertErr.message, "Falling back to update...");
      const { data: updateData } = await supabase
        .from("chats")
        .update({
          is_deleted: true,
          deleted_at: nowIso,
          auto_delete_at: autoDeleteIso,
          is_pinned: false,
          pin_order: null,
          updated_at: nowIso,
        })
        .eq("id", chatId)
        .select();
      savedRow = updateData?.[0];
    } else {
      savedRow = upsertData?.[0];
    }

    if (chatData?.messages && chatData.messages.length > 0) {
      for (const msg of chatData.messages) {
        try {
          await syncMessageToSupabase(chatId, msg, effectiveUserId, effectiveEmail);
        } catch (e) {}
      }
    }

    // 4. Mirror to deleted_conversations (non-blocking if table or RLS policy restricts)
    try {
      const delConvPayload = {
        id: chatId,
        chat_id: chatId,
        user_id: effectiveUserId,
        deleted_at: nowIso,
      };
      await supabase.from("deleted_conversations").upsert(delConvPayload, { onConflict: "id" });
    } catch (e) {}

    // 5. Mirror to conversations
    try {
      await supabase
        .from("conversations")
        .update({ is_deleted: true, updated_at: nowIso })
        .eq("id", chatId);
    } catch (e) {}

    const fullDeletedRecord: ChatSession = {
      id: chatId,
      title: chatData?.title || savedRow?.title || "Deleted Session",
      createdAt: chatData?.createdAt || savedRow?.created_at || nowIso,
      updatedAt: nowIso,
      isPinned: false,
      pinOrder: null,
      mode: chatData?.mode || savedRow?.mode || "general",
      selectedEngineId: chatData?.selectedEngineId || savedRow?.selected_engine_id || null,
      userEmail: effectiveEmail,
      isDeleted: true,
      deletedAt: nowIso,
      autoDeleteAt: autoDeleteIso,
      messages: chatData?.messages || [],
    };

    console.log("[Nexa Supabase] ✅ Soft delete completed successfully for chat:", chatId);
    return { success: true, data: fullDeletedRecord };
  } catch (err: any) {
    if (isFetchOrNetworkError(err)) {
      console.warn("[Nexa Supabase] Network unavailable during soft delete:", err?.message || err);
    } else {
      console.error("[Nexa Supabase] Failed to soft delete chat in Supabase:", err);
    }
    return { success: false, error: err?.message || String(err) };
  }
}

/**
 * Restore a soft-deleted chat session in Supabase:
 * 1. Resets is_deleted = false, deleted_at = null, auto_delete_at = null in public.chats.
 * 2. Cleans up deleted_conversations and deleted_chats tables.
 * 3. Unmarks conversations table is_deleted = false.
 */
export async function restoreChatInSupabase(
  chatId: string,
  restoredChat?: Partial<ChatSession>,
  userId?: string,
  userEmail?: string
): Promise<{ success: boolean; error?: string; data?: any }> {
  if (!chatId) return { success: false, error: "Missing chatId" };

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    console.warn("[Nexa Supabase] Browser is offline; skipping Supabase restore for chat:", chatId);
    return { success: false, error: "Offline" };
  }

  try {
    const effectiveUserId = userId || (restoredChat as any)?.userId || "guest";
    const effectiveEmail = (userEmail || restoredChat?.userEmail || "guest@nexa.ai").toLowerCase().trim();
    const nowIso = new Date().toISOString();

    console.log("[Nexa Supabase] Restoring chat in Supabase:", chatId, "effectiveUserId:", effectiveUserId);

    // 1. Update public.chats with select to detect affected rows
    const updatePayload: any = {
      is_deleted: false,
      deleted_at: null,
      auto_delete_at: null,
      updated_at: nowIso,
    };

    if (effectiveUserId && effectiveUserId !== "guest") {
      updatePayload.user_id = effectiveUserId;
    }
    if (effectiveEmail) {
      updatePayload.user_email = effectiveEmail;
    }

    if (restoredChat?.isPinned !== undefined) {
      updatePayload.is_pinned = restoredChat.isPinned;
      updatePayload.pin_order = restoredChat.pinOrder ?? null;
    }

    const { data: updatedRows, error: chatUpdateErr } = await supabase
      .from("chats")
      .update(updatePayload)
      .eq("id", chatId)
      .select("*");

    if (chatUpdateErr) {
      if (isFetchOrNetworkError(chatUpdateErr)) {
        console.warn("[Nexa Supabase] Network unavailable restoring chat in Supabase:", chatUpdateErr.message);
        return { success: false, error: chatUpdateErr.message };
      }
      console.warn("[Nexa Supabase] Restore update to public.chats returned error:", chatUpdateErr.message);
    }

    let finalRow: any = updatedRows?.[0];

    // If 0 rows were updated, execute upsert to guarantee restoration
    if (!finalRow) {
      console.warn("[Nexa Supabase] Restore update affected 0 rows. Executing upsert fallback for chat:", chatId);
      const upsertPayload: any = {
        id: chatId,
        title: restoredChat?.title || "Restored Session",
        user_id: effectiveUserId,
        user_email: effectiveEmail,
        is_deleted: false,
        deleted_at: null,
        auto_delete_at: null,
        mode: restoredChat?.mode || "general",
        selected_engine_id: restoredChat?.selectedEngineId || null,
        is_pinned: restoredChat?.isPinned ?? false,
        pin_order: restoredChat?.pinOrder ?? null,
        created_at: restoredChat?.createdAt || nowIso,
        updated_at: nowIso,
      };

      const { data: upsertRows, error: upsertErr } = await supabase
        .from("chats")
        .upsert(upsertPayload, { onConflict: "id" })
        .select("*");

      if (upsertErr) {
        if (isFetchOrNetworkError(upsertErr)) {
          console.warn("[Nexa Supabase] Network unavailable during restore upsert:", upsertErr.message);
        } else {
          console.error("[Nexa Supabase] Restore upsert fallback failed:", upsertErr.message);
        }
        return { success: false, error: upsertErr.message };
      }
      finalRow = upsertRows?.[0];
    }

    // Immediately SELECT the row from public.chats to strictly verify DB state
    let { data: verifyRow, error: verifyErr } = await supabase
      .from("chats")
      .select("id, title, user_id, user_email, is_deleted, deleted_at, auto_delete_at, updated_at")
      .eq("id", chatId)
      .maybeSingle();

    if (verifyErr || !verifyRow) {
      if (isFetchOrNetworkError(verifyErr)) {
        console.warn("[Nexa Supabase] Network unavailable verifying restored chat:", verifyErr?.message);
      } else {
        console.error("[Nexa Supabase] Verification SELECT failed after restore:", verifyErr?.message);
      }
      return { success: false, error: verifyErr?.message || "Verification SELECT failed" };
    }

    console.log("[Nexa Supabase] Post-restore verified row in public.chats:", verifyRow);

    if (verifyRow.is_deleted !== false || verifyRow.deleted_at !== null || verifyRow.auto_delete_at !== null) {
      console.warn("[Nexa Supabase] Warning: DB row still had deleted flags, forcing clean update...");
      await supabase
        .from("chats")
        .update({ is_deleted: false, deleted_at: null, auto_delete_at: null, updated_at: nowIso })
        .eq("id", chatId);

      const reCheck = await supabase
        .from("chats")
        .select("id, title, user_id, user_email, is_deleted, deleted_at, auto_delete_at, updated_at")
        .eq("id", chatId)
        .maybeSingle();
      if (reCheck.data) {
        verifyRow = reCheck.data;
      }
    }

    // 2. Remove from deleted_conversations
    try {
      await supabase
        .from("deleted_conversations")
        .delete()
        .or(`id.eq.${chatId},chat_id.eq.${chatId}`);
    } catch (e) {}

    // 3. Remove from deleted_chats
    try {
      await supabase
        .from("deleted_chats")
        .delete()
        .or(`id.eq.${chatId},chat_id.eq.${chatId}`);
    } catch (e) {}

    // 4. Update conversations
    try {
      await supabase
        .from("conversations")
        .update({ is_deleted: false, updated_at: nowIso })
        .eq("id", chatId);
    } catch (e) {}

    console.log("[Nexa Supabase] ✅ Chat restored successfully and verified in Supabase:", chatId);
    return { success: true, data: verifyRow };
  } catch (err: any) {
    if (isFetchOrNetworkError(err)) {
      console.warn("[Nexa Supabase] Network unavailable restoring chat in Supabase:", err?.message || err);
    } else {
      console.error("[Nexa Supabase] Failed to restore chat in Supabase:", err);
    }
    return { success: false, error: err?.message || String(err) };
  }
}

/**
 * Delete a chat session completely from Supabase across all related tables.
 * Deletes from:
 * 1. public.chats
 * 2. public.messages
 * 3. public.conversations
 * 4. public.archived_conversations
 * 5. public.pinned_conversations
 * 6. public.deleted_conversations
 */
export async function deleteChatFromSupabase(
  chatId: string,
  userId?: string
): Promise<{ success: boolean; error?: string }> {
  if (!chatId) return { success: false, error: "Missing chatId" };

  try {
    console.log("[Nexa Supabase] Permanently deleting chat across tables:", chatId);

    // 1. Delete associated messages
    try {
      await supabase.from("messages").delete().eq("chat_id", chatId);
    } catch (e) {
      console.warn("[Nexa Supabase] Failed to delete messages for chat:", chatId, e);
    }

    // 2. Delete from conversations (mirror table)
    try {
      await supabase.from("conversations").delete().eq("id", chatId);
    } catch (e) {}

    // 3. Delete from archived_conversations
    try {
      await supabase
        .from("archived_conversations")
        .delete()
        .or(`chat_id.eq.${chatId},id.eq.${chatId}`);
    } catch (e) {}

    // 4. Delete from pinned_conversations
    try {
      await supabase
        .from("pinned_conversations")
        .delete()
        .or(`chat_id.eq.${chatId},id.eq.${chatId}`);
    } catch (e) {}

    // 5. Delete from deleted_conversations
    try {
      await supabase
        .from("deleted_conversations")
        .delete()
        .or(`chat_id.eq.${chatId},id.eq.${chatId}`);
    } catch (e) {}

    // 6. Delete from primary chats table
    const { error } = await supabase
      .from("chats")
      .delete()
      .eq("id", chatId);

    if (error) {
      if (isFetchOrNetworkError(error)) {
        console.warn("[Nexa Supabase] Network unavailable deleting chat from public.chats:", error.message);
      } else {
        console.error("[Nexa Supabase] Error deleting chat from public.chats:", error.message);
      }
      return { success: false, error: error.message };
    }

    console.log("[Nexa Supabase] ✅ Chat successfully deleted from public.chats:", chatId);
    return { success: true };
  } catch (err: any) {
    if (isFetchOrNetworkError(err)) {
      console.warn("[Nexa Supabase] Network unavailable deleting chat from Supabase:", err?.message || err);
    } else {
      console.error("[Nexa Supabase] Failed to delete chat from Supabase:", err);
    }
    return { success: false, error: err?.message || String(err) };
  }
}

/**
 * Delete a single message from Supabase
 */
export async function deleteMessageFromSupabase(messageId: string): Promise<boolean> {
  try {
    console.log("[Nexa Supabase] Deleting message:", messageId);
    const { error } = await supabase
      .from("messages")
      .delete()
      .eq("id", messageId);

    if (error) {
      if (isMissingTableError(error)) {
        console.warn("[Nexa Supabase] Table does not exist or not found in schema cache.");
      } else if (isFetchOrNetworkError(error)) {
        console.warn("[Nexa Supabase] Network unavailable deleting message:", error.message);
      } else {
        console.error("[Nexa Supabase] Error deleting message from Supabase:", error.message);
      }
      return false;
    }
    return true;
  } catch (err) {
    if (isFetchOrNetworkError(err)) {
      console.warn("[Nexa Supabase] Network unavailable deleting message from Supabase:", (err as any)?.message || err);
    } else {
      console.error("[Nexa Supabase] Failed to delete message from Supabase:", err);
    }
    return false;
  }
}

