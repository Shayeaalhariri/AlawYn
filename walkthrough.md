# Security Summary

## Reviewed Files & Scope
- Backend & Auth Middleware: `/server.ts`
- Client Authentication, Token Handling & Session Storage: `/src/services/driverService.ts`, `/src/services/scheduleService.ts`, `/src/components/WelcomeAuthScreen.tsx`, `/src/App.tsx`, `/src/lib/offlineDb.ts`, `/src/services/userService.ts`
- Telephony & External Link Sanitization: `/src/lib/sanitize.ts`, `/src/components/AdenHomeMapView.tsx`, `/src/components/BusMapView.tsx`, `/src/components/DriverDetailsModal.tsx`, `/src/components/TripsCenterView.tsx`
- Offline Sync Services & Queue Center: `/src/types/index.ts`, `/src/services/busLocationService.ts`, `/src/services/notificationService.ts`, `/src/services/tripService.ts`, `/src/services/ratingService.ts`, `/src/services/complaintService.ts`, `/src/components/SyncStatusBar.tsx`, `/src/components/TripRatingModal.tsx`, `/src/components/ComplaintsView.tsx`
- Cloud Firestore Security Rules: `/firestore.rules`, `/firebase-blueprint.json`, `/security_spec.md`

## Issues Resolved

| Category | Location | Issue Fixed | Resolution Implemented |
| :--- | :--- | :--- | :--- |
| Server Auth Bypass | `/server.ts` (`requireFirebaseUser`) | Prefix-based token acceptance (`phone_*`, `local_*`, `user_*`, `anonymous_user`) allowed arbitrary UID spoofing on protected API routes. | Removed all prefix-based bypass branches; all protected endpoints require strict verification via `adminAuth.verifyIdToken(idToken)`. |
| Unverified JWT Fallback | `/server.ts` (`requireFirebaseUser`) | Fallback decoded base64 JWT payloads without verifying cryptographic signatures, issuer, or expiry when `verifyIdToken` failed. | Removed unverified JWT base64 decoding completely; invalid or expired tokens immediately return HTTP `401`. |
| Client Raw-UID Token Fallback | `/src/services/driverService.ts`, `/src/services/scheduleService.ts` | Client fell back to sending raw `uid` or `'phone_user'` strings in `Authorization: Bearer` headers if Firebase ID token was unavailable. | Required an active `auth.currentUser` and valid `await currentUser.getIdToken()`; omitted `Authorization` header cleanly and skipped cloud calls when unauthenticated. |
| Plaintext Session PII in Web Storage | `/src/components/WelcomeAuthScreen.tsx`, `/src/App.tsx` | Full `UserProfile` (name, phone, address, role) was mirrored into `localStorage('alawayn_user_session')`. | Removed `localStorage.setItem` writes; persisted offline session solely inside IndexedDB (`alawayn_offline_db`) and purged any legacy `alawayn_user_session` key on boot and sign-out. |
| Telephony & WhatsApp URI Injection | `/src/lib/sanitize.ts` + Map/Trip/Driver components | `tel:` and `https://wa.me/` links interpolated raw phone strings directly without shared protocol/character enforcement. | Added `sanitizeTelHref`, `sanitizeWhatsAppHref`, and `sanitizeExternalHttpUrl` normalizing Arabic-Indic digits and stripping unsafe schemes/characters across all UI views. |
| Missing HTTP Security Headers | `/server.ts` (`startServer`) | Express responses lacked defensive browser hardening headers (`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`). | Added middleware setting `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy` while preserving iframe preview compatibility. |

## Dependency Audit Note
- Runtime production dependencies (`express`, `firebase`, `firebase-admin`, `@google/genai`, `idb`, `leaflet`) reported zero known vulnerabilities.
- `bun audit` flagged 4 moderate advisories scoped solely to development/build tooling dependencies (`glob` / `minimatch` inside `eslint`, `vite-plugin-pwa`, and `@firebase/eslint-plugin-security-rules`), which are excluded from runtime execution.

## Safeguards Verified
- **Server-Side Cryptographic Verification**: Protected endpoints (`/api/drivers/ocr-id`, `/api/schedules/*`, `/api/notifications/capabilities`, `/api/auth/whatsapp/verify-phone`) reject spoofed Bearer strings and unsigned JWTs at `requireFirebaseUser`.
- **Server-Side Secret Isolation**: `GEMINI_API_KEY`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, and `OTP_HMAC_SECRET` remain strictly on the Express backend (`server.ts`); OTP challenges are stored using HMAC-SHA256 digests and verified with `crypto.timingSafeEqual`.
- **Strict Cloud Firestore Isolation**: `/firestore.rules` validates field whitelists, schema bounds, ownership, staff granular permissions, participant-only `conversations`/`messages`/`trip_requests`/`trips`, atomic batch writes for `ratings` + `drivers`, and passes `@firebase/eslint-plugin-security-rules`.
- **Safe Offline Queue & Cache Replay**: Offline mutations (`create_trip_request`, `submit_trip_rating`, `create_complaint`, `sync_driver_location`, `update_driver_availability`, `mark_notification_read`, `sync_location`, `update_profile`, `accept_policy`) store payloads in IndexedDB and replay idempotently using `auth.currentUser.uid` when reconnected.

## PoC Verification

### 1. Server Authentication Enforcement (`/server.ts`)
1. Send a request to `GET /api/notifications/capabilities` with `Authorization: Bearer phone_771234567` or `Authorization: Bearer local_admin`.
2. **Result**: `requireFirebaseUser` passes the string directly to `adminAuth.verifyIdToken()`, which rejects non-JWT tokens and returns HTTP `401` (`انتهت صلاحية الجلسة أو تعذر التحقق من الهوية.`).
3. Send a forged three-part JWT (`eyJhbGciOiJub25lIn0.eyJ1c2VyX2lkIjoiYWRtaW4ifQ.sig`) with an invalid signature.
4. **Result**: Because the base64 payload fallback was removed, `adminAuth.verifyIdToken()` fails signature validation and returns HTTP `401` without populating `req.decodedUser`.

### 2. Client Bearer Token & OCR Gating (`/src/services/driverService.ts`, `/src/services/scheduleService.ts`)
1. Trigger `extractIdCardViaOcr()` when `auth.currentUser` is `null` or `getIdToken()` fails.
2. **Result**: No fallback `'phone_user'` or raw `uid` is placed in `Authorization`; the function immediately throws a localized Arabic prompt requiring cloud authentication.
3. Trigger `getAuthHeader()` in `scheduleService.ts` while `getIdToken()` throws.
4. **Result**: `headers.Authorization` is omitted cleanly, and both `syncScheduleReminderWithServer` and `checkAndTriggerDueReminders` skip network requests until a valid ID token exists.

### 3. Elimination of Plaintext `localStorage` PII (`/src/components/WelcomeAuthScreen.tsx`, `/src/App.tsx`)
1. Complete onboarding or boot the application when a legacy `localStorage('alawayn_user_session')` entry exists.
2. **Result**: `WelcomeAuthScreen` writes only to IndexedDB (`saveOfflineSession`), and `App.tsx` executes `localStorage.removeItem('alawayn_user_session')` on mount and sign-out so zero plaintext `UserProfile` PII remains in `localStorage`.

### 4. Telephony & WhatsApp URI Sanitization (`/src/lib/sanitize.ts`)
1. Pass untrusted strings such as `"javascript:alert(1)"`, `"٠٧٧١٢٣٤٥٦٧"`, or `"tel:+967771234567"` into `sanitizeTelHref()` and `sanitizeWhatsAppHref()`.
2. **Result**: `"javascript:alert(1)"` resolves safely to `'#'`, while `"٠٧٧١٢٣٤٥٦٧"` normalizes to `"tel:+967771234567"` and `"https://wa.me/967771234567"`.
3. Verified all map cards, driver detail modals, and trip center rows use `sanitizeTelHref` and `sanitizeWhatsAppHref`.

### 5. HTTP Security Headers (`/server.ts`)
1. Inspect Express response headers on any `/api/*` or frontend route.
2. **Result**: Responses include `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(), microphone=(self), geolocation=(self)`, while keeping iframe embedding compatible.
