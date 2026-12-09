# YATRA Firestore Security Specification

## 1. Data Invariants
1. **Default-Deny Catch-All**: Every path not explicitly matched is rejected (`allow read, write: if false;`).
2. **Verified Identity & Path-UID Binding**: Standard reads and writes require `request.auth != null` and `request.auth.token.email_verified == true`. User documents `/users/{userId}` require `userId == request.auth.uid` and `incoming().uid == userId`.
3. **PII Isolation**: Email, phone, and address labels live strictly in `/users/{userId}/private/info` and are readable/writable only by the owning user (`userId == request.auth.uid`) or a verified Admin.
4. **Master Gate & Relational Integrity**: Subcollections `/users/{userId}/savedRides/{rideId}` and `/users/{userId}/feedback/{feedbackId}` require parent `/users/{userId}` existence (`exists(...)`), valid path IDs (`^[a-zA-Z0-9_\-]+$`, max 128 chars), and `ownerId == request.auth.uid`. Feedback creation also verifies the referenced `savedRides/{rideId}` exists.
5. **Immutable Identity & Server Timestamps**: `uid`, `ownerId`, and `createdAt` cannot change after creation; `createdAt` (on create) and `updatedAt` (on create/update) must equal `request.time`.
6. **Terminal State Locking**: Once a `savedRides` document reaches `COMPLETED` or `CANCELLED`, non-admin users cannot alter its status, fare, or route; non-admins may only set `rating` / `feedbackTag` on a `COMPLETED` ride or advance active status via allowlisted `affectedKeys().hasOnly(...)` action branches.
7. **Admin Privilege Boundary**: Non-admins cannot create, update, or delete `/admins/{adminId}` or `/fareTemplates/{fareId}`. Only verified admins (in `/admins/{uid}` or verified runtime bootstrap email `nimaimana645@gmail.com`) may modify `/fareTemplates/{fareId}` or manage `/admins/{adminId}`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Profile Create**: Anonymous client attempts `create` on `/users/attacker` -> `PERMISSION_DENIED`.
2. **Shadow Field Injection on User Create**: Authenticated user creates `/users/{uid}` with extra field `isAdmin: true` -> `PERMISSION_DENIED` (`hasOnly` rejects).
3. **Cross-User PII Read**: Authenticated Rider A attempts `get` on `/users/userB/private/info` -> `PERMISSION_DENIED`.
4. **Email Spoofing Without Verification**: Client has `email == "nimaimana645@gmail.com"` with `email_verified: false` attempting write to `/fareTemplates/active` -> `PERMISSION_DENIED`.
5. **OwnerId Spoofing on Ride Receipt**: Rider A creates `/users/userA/savedRides/ride1` with `ownerId: "userB"` -> `PERMISSION_DENIED`.
6. **Orphaned Feedback Without Ride**: Rider A creates `/users/userA/feedback/fb1` referencing non-existent `rideId: "fakeRide"` -> `PERMISSION_DENIED` (`exists(...)` fails).
7. **ID Poisoning / Resource Exhaustion**: Client attempts `create` on `/users/{uid}/savedRides/{150-char-invalid-id!}` -> `PERMISSION_DENIED` (`isValidId` fails).
8. **String Size Overflow**: Client submits `pickupLabel` with 500 characters (`> 140`) -> `PERMISSION_DENIED`.
9. **Terminal State Tampering**: Rider attempts to change `fare` or revert `status` from `COMPLETED` to `PENDING_DRIVER` on `/users/{uid}/savedRides/ride1` -> `PERMISSION_DENIED`.
10. **Client-Spoofed Timestamp**: Client submits `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> `PERMISSION_DENIED`.
11. **Privilege Escalation via Admins Collection**: Non-admin authenticated user attempts `create` on `/admins/{uid}` with `{ role: "admin" }` -> `PERMISSION_DENIED`.
12. **Blanket Collection Listing**: Non-admin user runs `list` on `/users` or `/admins` or unowned `/users/{otherUid}/savedRides` -> `PERMISSION_DENIED`.
