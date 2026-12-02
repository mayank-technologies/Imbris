-- ============================================================================
-- Supabase Storage RLS Policies for Nexa AI
-- Private Buckets: 'avatars' and 'chat-attachments'
-- ============================================================================

-- Ensure Row Level Security is enabled on storage.objects
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 1. POLICIES FOR 'avatars' BUCKET (Private)
-- Path format: {user_id}/profile.{extension}
-- ----------------------------------------------------------------------------

-- Drop existing policies if they already exist to avoid duplicate conflicts
DROP POLICY IF EXISTS "Authenticated users can upload own avatar" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can view own avatar" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can update own avatar" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can delete own avatar" ON storage.objects;

-- INSERT: Authenticated users can upload their own profile avatar
CREATE POLICY "Authenticated users can upload own avatar"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
    bucket_id = 'avatars' AND
    (storage.foldername(name))[1] = auth.uid()::text
);

-- SELECT: Authenticated users can read their own profile avatar
CREATE POLICY "Authenticated users can view own avatar"
ON storage.objects FOR SELECT
TO authenticated
USING (
    bucket_id = 'avatars' AND
    (storage.foldername(name))[1] = auth.uid()::text
);

-- UPDATE: Authenticated users can update/replace their own profile avatar
CREATE POLICY "Authenticated users can update own avatar"
ON storage.objects FOR UPDATE
TO authenticated
USING (
    bucket_id = 'avatars' AND
    (storage.foldername(name))[1] = auth.uid()::text
)
WITH CHECK (
    bucket_id = 'avatars' AND
    (storage.foldername(name))[1] = auth.uid()::text
);

-- DELETE: Authenticated users can delete their own profile avatar
CREATE POLICY "Authenticated users can delete own avatar"
ON storage.objects FOR DELETE
TO authenticated
USING (
    bucket_id = 'avatars' AND
    (storage.foldername(name))[1] = auth.uid()::text
);

-- ----------------------------------------------------------------------------
-- 2. POLICIES FOR 'chat-attachments' BUCKET (Private)
-- Path format: {user_id}/{chat_id}/{unique_filename}
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS "Authenticated users can upload own chat attachments" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can view own chat attachments" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can update own chat attachments" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can delete own chat attachments" ON storage.objects;

-- INSERT: Authenticated users can upload chat attachments to their own user_id and chat_id
CREATE POLICY "Authenticated users can upload own chat attachments"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
    bucket_id = 'chat-attachments' AND
    (storage.foldername(name))[1] = auth.uid()::text AND
    EXISTS (
        SELECT 1 FROM public.chats
        WHERE id = (storage.foldername(name))[2]
        AND (user_id = auth.uid()::text OR user_email = auth.jwt()->>'email')
    )
);

-- SELECT: Authenticated users can view and download their own chat attachments
CREATE POLICY "Authenticated users can view own chat attachments"
ON storage.objects FOR SELECT
TO authenticated
USING (
    bucket_id = 'chat-attachments' AND
    (storage.foldername(name))[1] = auth.uid()::text
);

-- UPDATE: Authenticated users can update their own chat attachments
CREATE POLICY "Authenticated users can update own chat attachments"
ON storage.objects FOR UPDATE
TO authenticated
USING (
    bucket_id = 'chat-attachments' AND
    (storage.foldername(name))[1] = auth.uid()::text
)
WITH CHECK (
    bucket_id = 'chat-attachments' AND
    (storage.foldername(name))[1] = auth.uid()::text
);

-- DELETE: Authenticated users can delete their own chat attachments
CREATE POLICY "Authenticated users can delete own chat attachments"
ON storage.objects FOR DELETE
TO authenticated
USING (
    bucket_id = 'chat-attachments' AND
    (storage.foldername(name))[1] = auth.uid()::text
);
