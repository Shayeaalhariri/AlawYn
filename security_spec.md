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

---

## 3. Phases 2–4 Security Invariants (Areas, Drivers, KYC & Consented Locations)
8. **Admin-Only Geographic Catalog**: `/areas`, `/area_places`, and `/routes` are readable by verified users, but writable ONLY by Super Admin or moderators with `manage_areas` (or `manage_drivers` for `/routes`).
9. **KYC PII Isolation**: `/driver_documents/{driverId}` contains national ID images and OCR extractions and is strictly isolated to the applicant (`isOwner(driverId)`) and driver management staff (`isStaffDriverManager()`). Passengers NEVER have read access.
10. **Unapproved Driver Isolation**: `/drivers/{driverId}` hides `pending_review`, `needs_completion`, and `rejected` records from regular passengers (`allow list` requires `approvalStatus == 'approved'`).
11. **Approved Driver Update Lockdown**: Approved drivers can ONLY modify `availabilityStatus`, `routeAreaIds`, `routeSummary`, `whatsappPhone`, `vehiclePhotoData`, and `updatedAt`. They cannot alter `approvalStatus`, `ratingAvg`, `tripsCount`, or `driverCode`.
12. **Consented Operational GPS**: `/driver_locations/{driverId}` NEVER stores home address or KYC data. Passengers can only `get` or `list` driver locations where `sharingEnabled == true`, and only approved drivers can publish their own location.

## 4. Additional Adversarial Payloads (Phases 2–4)
13. **Passenger Reading Driver KYC**: `get(/driver_documents/driver1)` as passenger -> `PERMISSION_DENIED`.
14. **Driver Self-Approval Bypass**: `update(/drivers/myUid, { approvalStatus: "approved", isActive: true })` as applicant -> `PERMISSION_DENIED`.
15. **Driver Manipulating Rating/Trips**: `update(/drivers/myUid, { ratingAvg: 5, tripsCount: 999 })` as approved driver -> `PERMISSION_DENIED`.
16. **Passenger Scraping Private User Locations**: `list(/user_locations)` as passenger -> `PERMISSION_DENIED`.
17. **Passenger Reading Unshared Driver Location**: `get(/driver_locations/hiddenDriver)` where `sharingEnabled == false` -> `PERMISSION_DENIED`.
18. **Unapproved Driver Publishing Live Bus Location**: `set(/driver_locations/pendingUid, { sharingEnabled: true, ... })` while `drivers/pendingUid.approvalStatus != 'approved'` -> `PERMISSION_DENIED`.

---

## 5. Phase 5 Security Invariants (Pricing, Mutual-Confirmation Requests & Trips)
13. **Admin-Only Official Pricing**: `/pricing/{pricingId}` is readable by verified users, and writable ONLY by Super Admin or active moderators with `manage_pricing`.
14. **Participant Isolation on Requests & Trips**: `/trip_requests/{requestId}` and `/trips/{tripId}` contain passenger/driver contact numbers and route details; `get` and `list` are restricted strictly to the participating `passengerUid`, participating `driverUid`, or authorized staff (`isSuperAdmin() || isStaffAuditReader() || isStaffDriverManager()`).
15. **Action-Enforced Mutual Confirmation**:
   - Requests MUST be created with `status == 'pending_driver'`, `tripId == ''`, and targeting an existing `approved` + `isActive` driver.
   - Only the targeted `driverUid` can transition `'pending_driver' -> 'accepted_by_driver'`.
   - Only the originating `passengerUid` can transition `'accepted_by_driver' -> 'confirmed_by_passenger'`, and MUST atomically create `/trips/{tripId}` in the same batch (`existsAfter` + `getAfter`).
16. **Terminal State Locking**: Once a `trip_request` reaches `confirmed_by_passenger | rejected_by_driver | cancelled_by_passenger | expired` or a `trip` reaches `completed | cancelled`, participants cannot mutate or reopen it (only `isSuperAdmin()`).
17. **Monotonic Driver Trips Counter**: An approved driver completing a trip may only increment their own `drivers/{driverId}.tripsCount` by exactly `+1` (`existing().tripsCount + 1`).

## 6. Phase 5 Adversarial Payloads (Must Return PERMISSION_DENIED)
19. **Non-Staff Pricing Tampering**: `set(/pricing/tawahi_crater, { baseFareYer: 1 })` as passenger or driver -> `PERMISSION_DENIED`.
20. **Passenger Self-Accepting Trip Request**: `update(/trip_requests/req1, { status: 'accepted_by_driver' })` as `passengerUid` -> `PERMISSION_DENIED`.
21. **Creating Trip Without Driver Approval**: `set(/trips/trip1, { requestId: 'pendingReq', status: 'confirmed' })` while `trip_requests/pendingReq.status != 'accepted_by_driver'` -> `PERMISSION_DENIED`.
22. **Unrelated User Reading Private Trip/Request**: `get(/trips/trip1)` or `list(/trip_requests)` as third-party passenger -> `PERMISSION_DENIED`.
23. **Mutating Completed Trip Terminal State**: `update(/trips/completedTrip, { status: 'cancelled' })` as passenger or driver -> `PERMISSION_DENIED`.

---

## 7. Phase 6 Security Invariants (Schedules, Notifications & Private Chat)
18. **Strict Chat Privacy**: `/conversations/{conversationId}` and `/conversations/{conversationId}/messages/{messageId}` are readable ONLY by the two participating users (`request.auth.uid in resource.data.participantUids` / parent conversation `participantUids`). Even Super Admins and Moderators CANNOT browse private passenger-driver conversations directly.
19. **Moderated Chat Report Isolation**: Only when a participant explicitly files a report into `/chat_reports/{reportId}` does the reported message excerpt become accessible to `isSuperAdmin()` or active moderators with `review_reports`. Non-participants cannot create reports on a conversation they are not part of.
20. **Honest Delivery/Read Receipts**: Only the message `recipientUid` can mark a chat message as `delivered` or `read`; senders cannot forge read receipts on their own outbound messages.
21. **Bounded Media Payloads**: Compressed image and WebM/Opus audio attachments in messages are capped at `<= 300,000` characters (`data:image/...` or `data:audio/...`) to guarantee document integrity and prevent Denial-of-Wallet storage abuse.
22. **Staff-Gated Broadcasts**: Only `isSuperAdmin()` or active moderators with `send_notifications` may create `isBroadcast == true` or `type == 'admin_broadcast'` notifications. Regular users can only read notifications addressed to them or valid broadcasts, and mark their own notifications read.
23. **Scheduled Trip Integrity & Atomic Conversion**: Approved drivers may accept open or directed `/trip_schedules/{scheduleId}` entries, and only the originating passenger can atomically convert an accepted schedule into a `/trips/{tripId}` document inside a single batch (`existsAfter` + `getAfter`).

## 8. Phase 6 Adversarial Payloads (Must Return PERMISSION_DENIED)
24. **Admin or Stranger Reading Private Chat**: `get(/conversations/u1__u2/messages/m1)` as non-participant (including admin) -> `PERMISSION_DENIED`.
25. **Sender Forging Read Receipt**: `update(/conversations/c1/messages/m1, { status: 'read' })` as `senderUid` -> `PERMISSION_DENIED`.
26. **Non-Staff Sending Global Broadcast**: `set(/notifications/n1, { isBroadcast: true, type: 'admin_broadcast' })` as passenger or driver -> `PERMISSION_DENIED`.
27. **Unapproved Driver Accepting Open Schedule**: `update(/trip_schedules/s1, { status: 'driver_accepted', driverUid: 'unapproved' })` -> `PERMISSION_DENIED`.
28. **Stranger Filing Fake Chat Report**: `create(/chat_reports/r1, { conversationId: 'u1__u2', reporterUid: 'attacker' })` -> `PERMISSION_DENIED`.
29. **Reading Another User's Device Token**: `get(/device_tokens/victimUid)` as non-owner non-admin -> `PERMISSION_DENIED`.

---

## 9. Phase 7 Security Invariants (Ratings, Complaints & Analytics)
24. **One Rating Per Completed Trip**: `/ratings/{ratingId}` requires `ratingId == incoming().tripId`, verifies `/trips/{tripId}` exists with `status == 'completed'` and `passengerUid == request.auth.uid`, and forbids any update/delete by regular users (immutable rating once submitted).
25. **Atomic Driver Rating Aggregate Integrity**: When a passenger submits a rating, the `writeBatch` MUST atomically update `/drivers/{driverId}` (`ratingCount == existing.ratingCount + 1`, `lastRatedTripId == tripId`, and average bounded within `+/- 0.1` of exact math). Drivers or passengers cannot directly alter `ratingAvg` or `ratingCount` outside this batch (`existsAfter` + `getAfter`).
26. **Reporter-Isolated Complaints**: `/complaints/{complaintId}` contains `reporterPhone` and sensitive incident descriptions. Only the originating `reporterUid` and authorized staff (`isSuperAdmin() || hasModPermission('review_complaints') || hasModPermission('view_reports')`) can read complaints. Third parties and drivers cannot read complaints filed against them to protect reporter safety.
27. **Staff-Gated Resolution**: Only `isSuperAdmin()` or active moderators with `review_complaints` can change complaint status (`under_review`, `resolved`, `rejected`), priority, or `resolutionNote`.

## 10. Phase 7 Adversarial Payloads (Must Return PERMISSION_DENIED)
30. **Duplicate or Uncompleted Trip Rating**: `set(/ratings/activeTripId, { ... })` where `trips/activeTripId.status != 'completed'` -> `PERMISSION_DENIED`.
31. **Passenger Rating Someone Else's Trip**: `set(/ratings/otherUserTripId, { passengerUid: 'attacker' })` -> `PERMISSION_DENIED`.
32. **Driver Rating Tampering Without Atomic Rating Doc**: `update(/drivers/d1, { ratingAvg: 5, ratingCount: 100 })` -> `PERMISSION_DENIED`.
33. **Third-Party Reading Another User's Complaint**: `get(/complaints/c1)` as non-reporter non-staff -> `PERMISSION_DENIED`.
34. **Reporter Self-Resolving Own Complaint**: `update(/complaints/c1, { status: 'resolved', resolutionNote: 'approved' })` as reporter -> `PERMISSION_DENIED`.

