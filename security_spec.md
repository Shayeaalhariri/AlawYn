# Ala Wayn — Security Specification (Phase 1)

## 1. Data Invariants
1. **User Identity Integrity**: A `/users/{userId}` document can only be created when `request.auth != null`, `userId == request.auth.uid`, and `request.resource.data.uid == request.auth.uid`.
2. **No Self-Promotion (RBAC)**: A regular user registering themselves can ONLY create a profile with `role == 'passenger'` and `status == 'active'` (unless the authenticated verified email matches the designated Super Admin email `eng.shayea@gmail.com`). Users can NEVER update their own `role`, `status`, `suspendedUntil`, `suspensionReason`, `uid`, or `createdAt`.
3. **Moderator Isolation**: Only the Super Admin can create, modify, or delete `/moderators/{userId}` documents. Moderators can read their own permissions document, and cannot grant themselves additional permissions.
4. **PII Protection**: `/users/{userId}` contains phone, email, and residential address. `get` and `list` are strictly forbidden to unauthenticated users and other passengers/drivers; only `isOwner(userId)` or `isSuperAdmin()` or an active moderator with `manage_users` permission can read user documents.
5. **Policy Enforcement**: `/policies/{policyId}` can only be modified by Super Admin (or active moderator with `manage_policies`). Any authenticated user can `get` policies to review and accept terms.
6. **Immutable Audit Logs**: `/audit_logs/{logId}` cannot be updated or deleted by anyone (`allow update, delete: if false`). Every write requires `actorUid == request.auth.uid` and server timestamp `request.time`.
7. **Temporal Integrity**: All `createdAt` and `updatedAt` timestamps must match `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated User Read**: `get(/users/victimUid)` with `auth == null` -> `PERMISSION_DENIED`.
2. **Self-Role Escalation on Create**: `set(/users/attackerUid, { ..., role: "super_admin" })` as non-admin user -> `PERMISSION_DENIED`.
3. **Self-Role Escalation on Update**: `update(/users/attackerUid, { role: "moderator" })` as passenger -> `PERMISSION_DENIED`.
4. **Self-Unsuspension**: `update(/users/suspendedUid, { status: "active" })` as suspended user -> `PERMISSION_DENIED`.
5. **Shadow Field Injection**: `set(/users/attackerUid, { ..., isVerifiedAdmin: true })` -> `PERMISSION_DENIED` (blocked by `hasOnly`).
6. **Unverified Email Spoof**: `set(/users/attackerUid, { ... })` with `token.email == "eng.shayea@gmail.com"` and `token.email_verified == false` -> `PERMISSION_DENIED`.
7. **Cross-User PII Scraping**: `list(/users)` as a regular passenger -> `PERMISSION_DENIED`.
8. **Unauthorized Moderator Creation**: `set(/moderators/friendUid, { permissions: ["manage_users"] })` as a regular moderator -> `PERMISSION_DENIED`.
9. **Audit Log Tampering**: `update(/audit_logs/log1, { actionType: "noop" })` or `delete(/audit_logs/log1)` even as Super Admin -> `PERMISSION_DENIED`.
10. **Audit Log Impersonation**: `create(/audit_logs/log2, { actorUid: "otherUid", ... })` -> `PERMISSION_DENIED`.
11. **Oversized ID / Resource Poisoning**: `set(/users/<1500-char-id>, ...)` -> `PERMISSION_DENIED` (blocked by `isValidId`).
12. **Client Timestamp Forgery**: `set(/users/u1, { ..., createdAt: "2020-01-01T00:00:00Z" })` -> `PERMISSION_DENIED` (blocked by `== request.time`).
