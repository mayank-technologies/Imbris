# Security Summary

**Reviewed Files**: 22
**Issues Resolved**: 13

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Hardcoded Client Admin Passcode | `src/App.tsx` | 2383 | The admin panel check relied on a hardcoded client passcode string and stored an unlocked admin flag inside `localStorage`. | High | Fixed | Removed the hardcoded passcode and `localStorage` persistence; switched to memory-only session tokens obtained from `/api/admin/status`, `/api/admin/claim`, and `/api/admin/verify`. |
| Deterministic OAuth Password Bridge | `src/components/AuthModal.tsx` | 65 | Google OAuth fallback computed deterministic email-derived passwords on the client to sign into accounts silently. | High | Fixed | Removed deterministic password generation completely while keeping standard Email/Password and Google OAuth flows intact. |
| Missing Admin Authentication on Sensitive Routes | `server.ts` | 585 | `/api/feedback` management routes (`GET`, `PUT`, `DELETE`) and `/api/test-email` lacked verified admin authorization checks. | High | Fixed | Added `requireAdminAuth` middleware enforcing signed HMAC admin Bearer tokens or allowlisted Supabase admin emails. |
| Share Authorization & WebSocket Write Escalation | `server.ts` | 1133 | Share endpoints allowed anonymous or `guest@nexa.ai` auto-promotion to room owner, leaked `shareToken`/`accessCode` to non-owners, and ignored viewer write restrictions cleanly. | High | Fixed | Enforced fail-closed owner authorization via `isOwnerAuthorizedForConfig`, stripped share secrets for non-owners, and rejected WebSocket `message-sync` frames from `viewer` roles with an explicit error event. |
| Client-Spoofed Premium Header | `src/utils/safeFetch.ts` | 12 | Same-origin API calls attached `localStorage`-controlled `x-nexa-premium` and `x-is-premium` flags. | Medium | Fixed | Stopped reading or forwarding spoofable premium headers; same-origin `/api/` calls now automatically attach verified Supabase `Authorization: Bearer` tokens. |
| Unscoped Database Queries & Filter Formatting | `src/utils/supabaseClient.ts` | 1016 | `.or(...)` filter strings accepted raw email/user values without character sanitization, and deleted-chat queries could broaden scope when identifiers were empty. | Medium | Fixed | Added `sanitizePostgrestFilterVal()` before building filter expressions, returned `[]` early when identifiers are empty, and verified ownership in query scope. |
| Client Storage Path Traversal | `src/utils/storageService.ts` | 156 | Storage upload, delete, and signed-URL helpers forwarded relative object paths without rejecting traversal or empty-session operations. | Medium | Fixed | Added `isSafeRelativeStoragePath()` blocking `..`, backslashes, null bytes, and leading slashes, plus `getAuthenticatedUid()` verification before storage requests. |
| Server-Side Request Forgery (SSRF) | `server/security.ts` | 525 | Outbound web-reading fetches in chat research (`server/chatService.ts` and `api/chat.ts`) needed full DNS, IP-range, port, and redirect-hop enforcement. | High | Fixed | Added `validatePublicUrlWithDns()` and `safePublicFetch()` blocking loopback, private IPv4/IPv6 ranges, cloud metadata IPs, non-80/443 ports, credentials in URLs, unsafe redirects, and responses over 2 MB. |
| Weak Local Auth Hashing & Prod Exposure | `server.ts` | 262 | Legacy local preview auth stored or migrated passwords without `scrypt` everywhere and remained reachable if deployed with `NODE_ENV=production`. | High | Fixed | Disabled `/api/auth/login` and `/api/auth/sync` with `403` when `NODE_ENV=production`, enforced per-user random salts with `crypto.scryptSync` + `timingSafeEqual`, and required matching Bearer tokens on `/api/auth/sync`. |
| Missing Security Headers & Strict API CSP | `server/security.ts` | 730 | Responses lacked unified security headers and API routes needed an explicit non-scriptable Content Security Policy. | Medium | Fixed | Applied `applySecurityHeadersMiddleware` setting `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, HTTPS `Strict-Transport-Security`, SPA CSP on HTML routes, and `default-src 'none'; frame-ancestors 'none'` on `/api/*`. |
| Permissive CORS & Unprotected Local DB Files | `server.ts` | 98 | Cross-origin requests and direct HTTP requests to runtime JSON files (`*.json`, `/.env*`, `/.git*`) needed strict boundary guards. | Medium | Fixed | Added `applyApiCorsAndOriginGuard` rejecting disallowed cross-origin writes/preflights with `403`, plus root middleware returning `404` for local JSON databases and dotfiles. |
| Unvalidated Feedback Payloads & Email Injection | `server/security.ts` | 823 | Feedback endpoints needed strict field enum/length validation, screenshot MIME/size checks, and CRLF header hardening in email transport. | Medium | Fixed | Added `validateFeedbackSubmission()`, strict status validation, SMTP header sanitization, and error log redaction. |
| Unthrottled Auth & AI Routes | `server/rateLimit.ts` | 80 | Auth, admin unlock, diagnostics, feedback, waitlist, and AI routes needed rate limiting and `Retry-After` throttling. | Medium | Fixed | Implemented sliding-window rate limiters (with optional Upstash Redis backing) across Express and Vercel serverless handlers returning `429` and `Retry-After`. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `.env.example`, `server/security.ts` | AI, Supabase service, and SMTP credentials stay strictly server-side (`process.env`) and sensitive tokens/keys are stripped from error logs via `redactSensitiveText`. |
| Database Access Policies | `supabase_rls_hardening.sql` | Non-destructive Row-Level Security migration scopes `users`, `chats`, `conversations`, `messages`, `archived_conversations`, `deleted_conversations`, `pinned_conversations`, and `waitlist` to `auth.uid()` and JWT email. |
| Vercel Serverless Handlers | `api/chat.ts`, `api/generate-title.ts`, `api/test-email.ts`, `api/share/[...path].ts`, `api/premium/waitlist/*.ts` | Each serverless endpoint is self-contained, validates inputs, enforces auth/rate limits, and blocks private/metadata SSRF targets independently. |
| Patched Runtime Dependencies | `package.json` | Upgraded `express` (`4.22.3`), `nodemailer` (`10.6.3`), `ws` (`8.23.1`), and `vite` (`6.4.6`). Note: `package-lock.json` retains initial lock metadata and should be refreshed cleanly if deploying from lockfile checks. |

## PoC Verification

### Legacy Hardcoded Admin Passcode & Admin Route Protection
#### Summary
| Field | Value |
|---|---|
| Issue Type | Hardcoded Passcode & Unauthenticated Admin Endpoints |
| Impact | High |
| Affected File | `server.ts:183`, `server.ts:585`, `server/security.ts:255` |
| Test Scenario | `POST /api/admin/verify` with the legacy hardcoded passcode and `GET /api/feedback` / `POST /api/test-email` without Bearer auth |

#### How It Was Fixed
Removed the legacy client passcode completely and guarded `/api/feedback` management endpoints and `/api/test-email` behind `requireAdminAuth`, backed by `scrypt` hashed credentials (`admin_credentials.json` or `IMBRIS_ADMIN_PASSCODE`) and short-lived HMAC-signed `adminToken` values.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated request hits `GET /api/feedback` or `POST /api/test-email` (`server.ts:585`, `server.ts:727`). | Passes into `requireAdminAuth` (`server/security.ts:403`). |
| 2 | `extractBearerToken(req.headers.authorization)` returns `null` (`server/security.ts:405`). | Handler returns HTTP `401` (`Admin authentication required.`). |
| 3 | `POST /api/admin/verify` receives the legacy passcode (`server.ts:196` -> `verifyAdminPasscode` at `server/security.ts:255`). | `verifyPasswordScrypt` / `timingSafeStringEqual` returns `false`, yielding HTTP `401` (or `409` before initial claim). |

#### Conclusion
**Fix Verified** - Neither the removed legacy passcode nor unauthenticated requests can access admin feedback or email-testing endpoints.

---

### SSRF Private Network & HTTP Redirect Blocking
#### Summary
| Field | Value |
|---|---|
| Issue Type | Server-Side Request Forgery (SSRF) |
| Impact | High |
| Affected File | `server/security.ts:525`, `server/security.ts:612`, `server/chatService.ts:362` |
| Test Scenario | Research/web-read URL targeting `http://169.254.169.254/latest/meta-data/`, `http://127.0.0.1:3000/`, or an open redirector bouncing to `127.0.0.1` |

#### How It Was Fixed
Every outbound fetch from `server/chatService.ts` and `api/chat.ts` uses `safePublicFetch`, which performs syntax/port checks, DNS resolution verification against `isPrivateOrBlockedIpAddress`, manual redirect hop re-validation, a 5s timeout, and a 2 MB streaming byte limit.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Candidate URL enters `safePublicFetch` (`server/security.ts:612`). | Hop `0` runs `validatePublicUrlWithDns(currentUrl)` (`server/security.ts:631`). |
| 2 | Direct metadata/loopback IP fails `isPrivateOrBlockedIpAddress` (`server/security.ts:434`); public redirector receives `redirect: "manual"` (`server/security.ts:639`). | Redirect `Location` (`http://127.0.0.1/...`) is resolved and checked on the next loop iteration (`server/security.ts:651` -> `631`). |
| 3 | `validatePublicUrlWithDns` rejects loopback/private/link-local targets before connecting. | Request aborts with **Blocked SSRF target** (`redirHits = 0`). |

#### Conclusion
**Fix Verified** - Private networks, cloud metadata endpoints, and redirect-to-loopback chains are blocked before data can be fetched.

---

### Share Ownership Enforcement & WebSocket Role Isolation
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Ownership Check & Viewer Role Write Escalation |
| Impact | High |
| Affected File | `server.ts:1133`, `server.ts:1863`, `server.ts:2241`, `server.ts:2349` |
| Test Scenario | Unauthenticated `POST /api/share/create`, non-owner reading `GET /api/share/info/:chatId`, and WebSocket `viewer` sending `message-sync` |

#### How It Was Fixed
Tightened `isOwnerAuthorizedForConfig` to reject unauthenticated callers and never treat `guest@nexa.ai` as a claimable owner, sanitized `shareToken`/`accessCode` for non-owners, and updated WebSocket `message-sync` to reject `viewer` frames.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated caller sends `POST /api/share/create` (`server.ts:1157`). | `verifyRequestAuth` returns `null`; rejected with HTTP `401`. |
| 2 | Non-owner/participant requests `GET /api/share/info/:chatId` (`server.ts:1863`). | `sanitizeShareConfigForViewer(config, false)` strips `shareToken` and `accessCode`; unauthorized callers receive `403`. |
| 3 | Viewer-role WebSocket client sends `{ type: "message-sync" }` (`server.ts:2349`). | Line `2351` checks `if (ws.role === "viewer")` and emits `{ type: "error", message: "Viewers have read-only access in this room." }`. |

#### Conclusion
**Fix Verified** - Non-owners cannot hijack shares, read secret room credentials, or broadcast unauthorized writes over WebSockets.

---

### Storage Path Traversal & PostgREST Filter Hardening
#### Summary
| Field | Value |
|---|---|
| Issue Type | Path Traversal & Query Filter Manipulation |
| Impact | Medium |
| Affected File | `src/utils/storageService.ts:156`, `src/utils/supabaseClient.ts:25` |
| Test Scenario | Storage helper invoked with `../../private/secret.png` or `fetchDeletedChatsFromSupabase("", "")` |

#### How It Was Fixed
Added client-side path containment checks requiring an active Supabase user session and blocking traversal/separator patterns, plus strict filter sanitization and empty-identity short-circuiting in Supabase query helpers.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `getSignedUrl` / `uploadChatAttachment` / `deleteChatAttachment` receives `../../private/secret.png` (`src/utils/storageService.ts:197`, `255`, `407`). | Calls `isSafeRelativeStoragePath(relativePath)` (`src/utils/storageService.ts:156`). |
| 2 | Helper detects `..` / empty or unsafe path segments and returns `false` before calling Supabase Storage. | **Rejected Safely** (`null` / `false`). |
| 3 | `fetchChatsFromSupabase` and `fetchDeletedChatsFromSupabase` pass identifiers through `sanitizePostgrestFilterVal` (`src/utils/supabaseClient.ts:25`, `1016`, `1105`) and return `[]` if both UID and email are empty. | **Safe Query Scope Enforced**. |

#### Conclusion
**Fix Verified** - Unsafe storage paths and malformed filter characters are rejected before reaching Supabase endpoints.

---

### Production Local-Auth Guard & Rate Limiting
#### Summary
| Field | Value |
|---|---|
| Issue Type | Weak Legacy Auth Fallback & Unthrottled Requests |
| Impact | High |
| Affected File | `server.ts:262`, `server.ts:411`, `server/rateLimit.ts:80` |
| Test Scenario | `POST /api/auth/login` with invalid credentials or `POST /api/auth/sync` without Bearer token; rapid burst to auth endpoints |

#### How It Was Fixed
Added `scrypt` password hashing with random 16-byte salts, disabled legacy `/api/auth/login` and `/api/auth/sync` in `production`, enforced matching Bearer tokens on `/api/auth/sync`, and attached `createRateLimiter` returning `429` with `Retry-After`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Rapid requests hit `authLimiter` / `adminAuthLimiter` (`server/rateLimit.ts:87`). | Sliding counter exceeds `maxRequests` at line `125`, setting `Retry-After` and returning HTTP `429`. |
| 2 | Wrong password at `POST /api/auth/login` (`server.ts:262`) fails `verifyPasswordScrypt` (`server.ts:358`). | Returns HTTP `401` (`Invalid email or password.`). |
| 3 | Unauthenticated `POST /api/auth/sync` (`server.ts:411`) fails `verifyRequestAuth`. | Returns HTTP `401` without modifying `users_db.json`. |

#### Conclusion
**Fix Verified** - Password guessing, unauthorized local sync, and production legacy auth abuse are blocked.
