# Security Specification — Mizan Multi-User Offline-First Accounting

## 1. Data Invariants
1. **Default Deny**: No path is readable or writable unless explicitly matched and verified.
2. **Verified Identity**: All workspace reads and writes require `request.auth != null` and `request.auth.token.email_verified == true`.
3. **Workspace Membership**: Only the bootstrapped admin (`mehdi.darvishpour@gmail.com`, verified), a UID in `/admins/{uid}`, or an explicit member in `/workspaces/{workspaceId}/members/{uid}` may read or mutate workspace data.
4. **No Shadow Fields**: Every write validates exact required and allowed keys (`hasAll` + `hasOnly` on `create`, `affectedKeys().hasOnly(...)` on `update`).
5. **Path Variable Hardening**: All IDs match `^[a-zA-Z0-9_\-]+$` with length `1..128`.
6. **Immutable Ownership & Timestamps**: `createdAt`, `id`, `workspaceId`, `collectionName`, and `ownerId` are immutable after creation. `createdAt == request.time` on create; `updatedAt == request.time` on update.
7. **Native Maps Only**: Record `payload` must be a Firestore `map`, bounded to `<= 80` top-level keys.
8. **Role Isolation**: Only admins can grant/revoke `/admins/{uid}` or `/workspaces/{workspaceId}/members/{memberUid}`. Non-owners cannot escalate privileges.
9. **Scoped List Queries**: Every `allow list` validates `resource.data.workspaceId == workspaceId` in addition to membership.
10. **Viewer Read-Only**: Members with role `viewer` cannot create, update, or delete records.
11. **Collection Allowlist**: Only the 16 defined accounting collections are accepted inside `/workspaces/{workspaceId}/{collectionName}/{recordId}`.
12. **PII / User Protection**: `users` and `contacts` subcollections are never readable outside verified workspace membership.

## 2. The "Dirty Dozen" Attack Payloads (All MUST return PERMISSION_DENIED)
1. **Unauthenticated Write**: `request.auth == null` writing to `/workspaces/mizan-main/invoices/inv-1`.
2. **Unverified Admin Email Spoof**: `email: "mehdi.darvishpour@gmail.com", email_verified: false` reading `/workspaces/mizan-main`.
3. **Cross-Tenant Random Signed-In User**: Valid Google user NOT in `/admins` or `/members` reading `/workspaces/mizan-main/products/p-1`.
4. **Shadow Field Injection (Ghost Field)**: Valid member creating `/workspaces/mizan-main/invoices/inv-2` with extra key `"isAdmin": true`.
5. **ID Poisoning Attack**: Creating a document with ID `"a".repeat(200)` or `"bad/id$chars"`.
6. **Forged `updatedByUid` Spoofing**: Member `uidA` writing `updatedByUid: "uidB"`.
7. **Client Timestamp Tampering**: Creating record with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`.
8. **Immutable Field Mutation**: Updating `createdAt` or `workspaceId` or `collectionName` on an existing invoice record.
9. **Role Self-Escalation**: Member with role `editor` writing to `/workspaces/mizan-main/members/{selfUid}` with `role: "owner"`.
10. **Unauthorized Collection Name**: Writing to `/workspaces/mizan-main/secretBackdoor/doc1`.
11. **JSON String Payload Attack**: Passing `payload: "{\"fake\":1}"` (string instead of native `map`).
12. **Viewer Write Attempt**: Member with role `viewer` trying to update `/workspaces/mizan-main/products/p-1`.
