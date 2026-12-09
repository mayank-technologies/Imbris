# IMBRIS INTELLIGENCE — Deployment & Operations Guide

Developed under Mayank Technologies. This guide covers environment configuration, database hardening, runtime topologies (Node/Express vs. Vercel Serverless), AI provider operations, and production verification.

---

## 1. Environment Variables

Never commit real secrets, keys, or passcodes to git or client-side code. All AI provider credentials stay strictly server-side.

### Required for Core App & AI Chat
| Variable | Purpose | Scope |
|---|---|---|
| `GEMINI_API_KEY` | Primary Google Gemini API key (`gemini-4-hydrogen`, `gemini-3.1-flash-lite`) | Server-only |
| `VITE_SUPABASE_URL` | Supabase project HTTPS URL | Client + Server |
| `VITE_SUPABASE_ANON_KEY` | Supabase public anon key (safe with hardened RLS policies) | Client + Server |

### Optional Security & Production Hardening
| Variable | Default / Behavior if Unset | Scope |
|---|---|---|
| `SESSION_SECRET` | Ephemeral CSPRNG secret per boot (set >= 32 random chars in prod so signed tokens survive restarts/instances) | Server-only |
| `IMBRIS_ADMIN_PASSCODE` | If unset, first admin passcode is claimed once via Admin Unlock and scrypt-hashed locally | Server-only |
| `IMBRIS_ADMIN_EMAILS` | Comma-separated Supabase user emails granted Admin Dashboard / API access | Server-only |
| `ALLOWED_ORIGINS` | Comma-separated CORS origins in addition to `APP_URL`, `VERCEL_URL`, and request host | Server-only |
| `APP_URL` | Canonical deployed origin (used for CORS and share links) | Server-only |
| `UPSTASH_REDIS_REST_URL` | Optional distributed rate-limiter REST URL; falls back to per-instance memory if unset | Server-only |
| `UPSTASH_REDIS_REST_TOKEN` | Optional Upstash REST token paired with `UPSTASH_REDIS_REST_URL` | Server-only |

### Optional AI Provider & Feature Flags
| Variable | Default | Notes |
|---|---|---|
| `ANTHROPIC_ENABLED` | `false` | Must remain `false` until Anthropic API billing is funded |
| `ANTHROPIC_API_KEY` | unset | Validated (`sk-ant-...`) only when `ANTHROPIC_ENABLED=true` |
| `AI_PRIMARY_PROVIDER` | `gemini` | Active primary provider (`gemini` or `anthropic` when enabled) |
| `AI_ALLOW_CROSS_PROVIDER_FALLBACK` | `false` | Allows Smart Router (`auto`) fallback across enabled providers |

### Optional SMTP Email Notifications
| Variable | Default | Notes |
|---|---|---|
| `SMTP_HOST` | `smtp.gmail.com` | SMTP relay host |
| `SMTP_PORT` | `587` | `465` enables TLS, `587` uses STARTTLS |
| `SMTP_USER` | unset | Required for sending waitlist confirmation and admin test emails |
| `SMTP_PASS` | unset | App password / SMTP secret |
| `SMTP_FROM` | `Imbris <no-reply@imbris.ai>` | CRLF-sanitized `From` / `Reply-To` header |

---

## 2. Active AI Architecture & Failover Behavior

- **Active Default**: Google Gemini (`gemini-4-hydrogen` primary chat/research with Google Search grounding, `gemini-3.1-flash-lite` fast chat/title/fallback).
- **Per-Model Cooldown**: If `gemini-4-hydrogen` hits upstream HTTP `429` quota/rate limits, a request timeout, or a transient server error, it enters a 60-second model cooldown. Subsequent standard/auto requests immediately route to healthy `gemini-3.1-flash-lite` with `fallbackUsed: true` and `fallbackFrom` metadata, avoiding wasted retries/hangs while keeping fallback telemetry transparent.
- **Claude Readiness**: `AnthropicProviderAdapter`, model capability filtering, and SSE streaming normalization are dormant behind `ANTHROPIC_ENABLED=false`. Explicit `requestedProvider: "anthropic"` returns HTTP `400 provider_disabled` without calling Anthropic.

---

## 3. Supabase Database, RLS & Storage Setup

Run the SQL scripts in your Supabase SQL Editor in the following order:

1. `supabase_schema.sql` — creates base tables (`chats`, `messages`, `waitlist`, `shared_conversations`, `shared_participants`).
2. `supabase_chats_deleted_migration.sql` — ensures soft-delete (`is_deleted`, `deleted_at`, `auto_delete_at`) and archive columns exist.
3. `supabase_waitlist_migration.sql` — configures waitlist columns & indexes.
4. `supabase_rls_hardening.sql` — replaces permissive starter policies with strict `auth.uid()` / authenticated user ownership rules.
5. `supabase_storage_policies.sql` — secures the `avatars` storage bucket to authenticated folder ownership and safe extensions.

Note: In `AuthModal`, Google OAuth and Email/Password authentication are active via Supabase. Apple Sign-In is not configured or enabled in this release.

---

## 4. Express Node Server vs. Vercel Serverless Runtimes

Imbris ships with two server execution models:

1. **Full-Stack Node Server (`server.ts`, build `npm run build` -> `npm start`)**
   - Serves the built SPA (`dist/`), all `/api/*` endpoints, WebSocket collaborative room sync (`/ws`), admin endpoints (`/api/admin/*`, `/api/feedback*`, `/api/ai/*`), and local non-prod fallback endpoints (`/api/auth/login` disabled in `NODE_ENV=production`).
   - Run with `NODE_ENV=production` on port `3000` (or `PORT` env).

2. **Vercel Serverless Functions (`api/**/*.ts` + `vercel.json`)**
   - Stateless function handlers provided for:
     - `/api/chat` (JSON + SSE + `AbortSignal`)
     - `/api/generate-title`
     - `/api/ai/providers`, `/api/ai/usage`, `/api/ai/health`
     - `/api/share/[...path]`
     - `/api/premium/waitlist`, `/api/premium/waitlist/leave`
     - `/api/test-email`
   - **Important Serverless Caveats**:
     - Set `SESSION_SECRET`, `GEMINI_API_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` in Vercel Environment Variables. Without Upstash Redis, rate limiting falls back to per-container memory across serverless cold starts.
     - Express-only endpoints (`/api/admin/*`, `/api/feedback`, and WebSocket rooms) do not run inside Vercel serverless functions; admin feedback portal management and real-time WebSocket rooms require running the Node/Express `server.ts` runtime (or Supabase Realtime fallback on Vercel).
     - `/api/ai/usage` telemetry and per-model cooldowns on Vercel reflect the warm serverless instance memory only.

---

## 5. Build, Verification & Troubleshooting

- **Install dependencies**: `npm install`
- **Production build**: `npm run build` (outputs SPA bundle to `dist/` and Node server to `dist/server.cjs`)
- **Automated backend/security tests**:
  - `npx tsx tests/partC.verify.ts`
  - `npx tsx tests/partD.verify.ts`
- **Common Issues**:
  - *429 on `gemini-4-hydrogen`*: Free-tier Google AI keys cap `gemini-4-hydrogen` at 20 requests/day or RPM limit; per-model cooldown routes subsequent traffic cleanly to `gemini-3.1-flash-lite` until quota resets or billing is enabled.
  - *Admin login 403 on multi-instance deploy*: Set `SESSION_SECRET` explicitly so signed HMAC admin tokens verify across instances, or authenticate with an allowlisted Supabase account listed in `IMBRIS_ADMIN_EMAILS`.
  - *CORS 403 in custom domain deploy*: Add your domain origin (e.g., `https://imbris.yourdomain.com`) to `ALLOWED_ORIGINS` or `APP_URL`.

---

## 6. Android App (PWA & Google Play Store TWA)

Imbris Intelligence is configured as an installable Progressive Web App (`vite-plugin-pwa` + Workbox) ready for both direct Android installation and Google Play Store packaging via Trusted Web Activity (TWA).

1. **Direct Android Install**:
   - Visit your deployed HTTPS origin in Android Chrome.
   - Tap **Install App** in the sidebar, **Settings -> General -> App installation**, or the mobile install prompt.
2. **Generate a Play Store `.aab` / `.apk` (PWABuilder or Bubblewrap)**:
   - Using **PWABuilder** (`https://www.pwabuilder.com`): enter your production HTTPS URL (e.g., `https://imbris.vercel.app`), choose **Android -> Store Package**, set package ID `com.mayanktechnologies.imbris`, and download the `.aab` + signing key.
   - Or using **Google Bubblewrap CLI**:
     ```bash
     npm i -g @bubblewrap/cli
     bubblewrap init --manifest https://imbris.vercel.app/manifest.webmanifest
     bubblewrap build
     ```
3. **Verify Fullscreen TWA (Remove Chrome Address Bar)**:
   - Copy the **SHA-256 certificate fingerprint** from Google Play Console (*Release -> Setup -> App signing*) or your signing keystore.
   - Replace `REPLACE_WITH_PLAY_APP_SIGNING_SHA256_FINGERPRINT` in `public/.well-known/assetlinks.json` with that SHA-256 fingerprint and redeploy.
   - Confirm `https://<your-domain>/.well-known/assetlinks.json` returns HTTP `200` with `application/json`.

