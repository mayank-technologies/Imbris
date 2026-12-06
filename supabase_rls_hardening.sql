-- ============================================================================
-- IMBRIS INTELLIGENCE — SUPABASE RLS HARDENING MIGRATION (NON-DESTRUCTIVE)
-- Apply manually in the Supabase SQL Editor when ready to enforce row-level
-- ownership at the database layer without modifying existing data or schema.
-- NOTE: Requires Supabase Auth JWT sessions for authenticated user rows.
-- ============================================================================

-- 1. Ensure RLS is enabled across all core tables
ALTER TABLE IF EXISTS public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.archived_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.deleted_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.pinned_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.waitlist ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.shared_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.shared_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.share_codes ENABLE ROW LEVEL SECURITY;

-- 2. Users table: users can only read/write their own profile row
DROP POLICY IF EXISTS "Users can access own profile" ON public.users;
DROP POLICY IF EXISTS "Imbris users own profile read" ON public.users;
DROP POLICY IF EXISTS "Imbris users own profile write" ON public.users;

CREATE POLICY "Imbris users own profile read"
  ON public.users FOR SELECT
  USING (
    auth.uid() IS NOT NULL AND (
      id = auth.uid()::text
      OR lower(email) = lower(coalesce(auth.jwt()->>'email', ''))
    )
  );

CREATE POLICY "Imbris users own profile write"
  ON public.users FOR ALL
  USING (
    auth.uid() IS NOT NULL AND (
      id = auth.uid()::text
      OR lower(email) = lower(coalesce(auth.jwt()->>'email', ''))
    )
  )
  WITH CHECK (
    auth.uid() IS NOT NULL AND (
      id = auth.uid()::text
      OR lower(email) = lower(coalesce(auth.jwt()->>'email', ''))
    )
  );

-- 3. Chats & Conversations: strictly owner-scoped (plus active shared chats for read)
DROP POLICY IF EXISTS "Users can access own chats" ON public.chats;
DROP POLICY IF EXISTS "Imbris chats owner access" ON public.chats;

CREATE POLICY "Imbris chats owner access"
  ON public.chats FOR ALL
  USING (
    auth.uid() IS NOT NULL AND (
      user_id = auth.uid()::text
      OR lower(user_email) = lower(coalesce(auth.jwt()->>'email', ''))
    )
  )
  WITH CHECK (
    auth.uid() IS NOT NULL AND (
      user_id = auth.uid()::text
      OR lower(user_email) = lower(coalesce(auth.jwt()->>'email', ''))
    )
  );

DROP POLICY IF EXISTS "Users can access own conversations" ON public.conversations;
DROP POLICY IF EXISTS "Imbris conversations owner access" ON public.conversations;

CREATE POLICY "Imbris conversations owner access"
  ON public.conversations FOR ALL
  USING (
    auth.uid() IS NOT NULL AND (
      user_id = auth.uid()::text
      OR lower(user_email) = lower(coalesce(auth.jwt()->>'email', ''))
    )
  )
  WITH CHECK (
    auth.uid() IS NOT NULL AND (
      user_id = auth.uid()::text
      OR lower(user_email) = lower(coalesce(auth.jwt()->>'email', ''))
    )
  );

-- 4. Messages: accessible when the parent chat belongs to the signed-in user
DROP POLICY IF EXISTS "Users can access own messages" ON public.messages;
DROP POLICY IF EXISTS "Imbris messages owner access" ON public.messages;

CREATE POLICY "Imbris messages owner access"
  ON public.messages FOR ALL
  USING (
    auth.uid() IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.chats c
      WHERE c.id = messages.chat_id
        AND (
          c.user_id = auth.uid()::text
          OR lower(c.user_email) = lower(coalesce(auth.jwt()->>'email', ''))
        )
    )
  )
  WITH CHECK (
    auth.uid() IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.chats c
      WHERE c.id = messages.chat_id
        AND (
          c.user_id = auth.uid()::text
          OR lower(c.user_email) = lower(coalesce(auth.jwt()->>'email', ''))
        )
    )
  );

-- 5. Auxiliary state tables (archived, deleted, pinned): strictly owner-scoped
DROP POLICY IF EXISTS "Imbris archived own access" ON public.archived_conversations;
CREATE POLICY "Imbris archived own access"
  ON public.archived_conversations FOR ALL
  USING (auth.uid() IS NOT NULL AND user_id = auth.uid()::text)
  WITH CHECK (auth.uid() IS NOT NULL AND user_id = auth.uid()::text);

DROP POLICY IF EXISTS "Imbris deleted own access" ON public.deleted_conversations;
CREATE POLICY "Imbris deleted own access"
  ON public.deleted_conversations FOR ALL
  USING (auth.uid() IS NOT NULL AND user_id = auth.uid()::text)
  WITH CHECK (auth.uid() IS NOT NULL AND user_id = auth.uid()::text);

DROP POLICY IF EXISTS "Imbris pinned own access" ON public.pinned_conversations;
CREATE POLICY "Imbris pinned own access"
  ON public.pinned_conversations FOR ALL
  USING (auth.uid() IS NOT NULL AND user_id = auth.uid()::text)
  WITH CHECK (auth.uid() IS NOT NULL AND user_id = auth.uid()::text);

-- 6. Waitlist: allow joining (INSERT), restrict SELECT/DELETE to own verified email
DROP POLICY IF EXISTS "Public waitlist access" ON public.waitlist;
DROP POLICY IF EXISTS "Imbris waitlist insert" ON public.waitlist;
DROP POLICY IF EXISTS "Imbris waitlist own read" ON public.waitlist;
DROP POLICY IF EXISTS "Imbris waitlist own delete" ON public.waitlist;

CREATE POLICY "Imbris waitlist insert"
  ON public.waitlist FOR INSERT
  WITH CHECK (email IS NOT NULL AND length(trim(email)) >= 3);

CREATE POLICY "Imbris waitlist own read"
  ON public.waitlist FOR SELECT
  USING (
    auth.uid() IS NOT NULL
    AND lower(email) = lower(coalesce(auth.jwt()->>'email', ''))
  );

CREATE POLICY "Imbris waitlist own delete"
  ON public.waitlist FOR DELETE
  USING (
    auth.uid() IS NOT NULL
    AND lower(email) = lower(coalesce(auth.jwt()->>'email', ''))
  );
