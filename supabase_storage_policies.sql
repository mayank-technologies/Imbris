-- ============================================================================
-- Imbris — Complete Supabase Storage Bucket Setup & Private RLS Policies
-- Paste and run this entire script once in Supabase Dashboard -> SQL Editor.
-- It is safe (idempotent) to re-run anytime.
--
-- Creates 3 PRIVATE buckets (served only via short-lived signed URLs):
--   1. avatars           (5 MB max, profile images)
--   2. chat-attachments  (50 MB max, chat images, videos, and documents)
--   3. imbris-media      (100 MB max, generated studio images and videos)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. CREATE / UPDATE PRIVATE BUCKETS
-- ----------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'avatars',
    'avatars',
    false,
    5242880, -- 5 MB
    ARRAY[
        'image/jpeg',
        'image/jpg',
        'image/png',
        'image/webp'
    ]
)
ON CONFLICT (id) DO UPDATE SET
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'chat-attachments',
    'chat-attachments',
    false,
    52428800, -- 50 MB
    ARRAY[
        'image/jpeg',
        'image/jpg',
        'image/png',
        'image/webp',
        'image/gif',
        'video/mp4',
        'video/webm',
        'video/quicktime',
        'application/pdf',
        'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-powerpoint',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'text/plain',
        'text/markdown',
        'text/csv',
        'application/json'
    ]
)
ON CONFLICT (id) DO UPDATE SET
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'imbris-media',
    'imbris-media',
    false,
    52428800, -- 50 MB (matches your Supabase project limit)
    ARRAY[
        'image/jpeg',
        'image/jpg',
        'image/png',
        'image/webp',
        'image/gif',
        'video/mp4',
        'video/webm',
        'video/quicktime'
    ]
)
ON CONFLICT (id) DO UPDATE SET
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Note: Row Level Security is already enabled on storage.objects by default in Supabase.
-- Running ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY throws ERROR 42501.

-- ----------------------------------------------------------------------------
-- 1. POLICIES FOR 'avatars' BUCKET (Private)
-- Path format: {user_id}/profile.{extension}
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS "Authenticated users can upload own avatar" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can view own avatar" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can update own avatar" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can delete own avatar" ON storage.objects;

CREATE POLICY "Authenticated users can upload own avatar"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
    bucket_id = 'avatars' AND
    (storage.foldername(name))[1] = auth.uid()::text
);

CREATE POLICY "Authenticated users can view own avatar"
ON storage.objects FOR SELECT
TO authenticated
USING (
    bucket_id = 'avatars' AND
    (storage.foldername(name))[1] = auth.uid()::text
);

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
-- Owner-prefix isolation allows uploading on brand-new chats before DB sync.
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS "Authenticated users can upload own chat attachments" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can view own chat attachments" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can update own chat attachments" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can delete own chat attachments" ON storage.objects;

CREATE POLICY "Authenticated users can upload own chat attachments"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
    bucket_id = 'chat-attachments' AND
    (storage.foldername(name))[1] = auth.uid()::text
);

CREATE POLICY "Authenticated users can view own chat attachments"
ON storage.objects FOR SELECT
TO authenticated
USING (
    bucket_id = 'chat-attachments' AND
    (storage.foldername(name))[1] = auth.uid()::text
);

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

CREATE POLICY "Authenticated users can delete own chat attachments"
ON storage.objects FOR DELETE
TO authenticated
USING (
    bucket_id = 'chat-attachments' AND
    (storage.foldername(name))[1] = auth.uid()::text
);

-- ----------------------------------------------------------------------------
-- 3. POLICIES FOR 'imbris-media' BUCKET (Private)
-- Path format: {user_id}/{images|videos}/{unique_filename}
-- Stores generated images and videos privately per signed-in user.
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS "Authenticated users can upload own imbris media" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can view own imbris media" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can update own imbris media" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can delete own imbris media" ON storage.objects;

CREATE POLICY "Authenticated users can upload own imbris media"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
    bucket_id = 'imbris-media' AND
    (storage.foldername(name))[1] = auth.uid()::text
);

CREATE POLICY "Authenticated users can view own imbris media"
ON storage.objects FOR SELECT
TO authenticated
USING (
    bucket_id = 'imbris-media' AND
    (storage.foldername(name))[1] = auth.uid()::text
);

CREATE POLICY "Authenticated users can update own imbris media"
ON storage.objects FOR UPDATE
TO authenticated
USING (
    bucket_id = 'imbris-media' AND
    (storage.foldername(name))[1] = auth.uid()::text
)
WITH CHECK (
    bucket_id = 'imbris-media' AND
    (storage.foldername(name))[1] = auth.uid()::text
);

CREATE POLICY "Authenticated users can delete own imbris media"
ON storage.objects FOR DELETE
TO authenticated
USING (
    bucket_id = 'imbris-media' AND
    (storage.foldername(name))[1] = auth.uid()::text
);
