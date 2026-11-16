# Notifications V1 Implementation and Verification — 2026-10-05

**Final status: `READY_TO_CLOSE`**

## Existing implementation and scope

Notifications V1 was already implemented before this verification run by extending the existing canonical `hms.notifications` relation. Migration `20261009_notifications_workflow.sql` adds scoped in-app recipient/read fields and retry-safe create requests; it does not add a second notification system.

Direct page: `/notifications`. APIs provide scoped list/detail/create, unread count, and the explicit unread-to-read action. The UI provides read/unread history, optional safe source context, and loading/empty/error states. Notification content and recipient are immutable after creation. No SMS, email, push, WebSocket, mark-unread, or delete behavior is introduced. No source workflow is automatically wired to emit a notification; producers remain explicit domain work.

## Security and workflow

Recipient, organization, facility/department scope, and actor are checked against authenticated app-user/staff context. Users cannot read another recipient’s notification. Creation requires idempotency; concurrent retry and payload mismatch behavior are enforced. Creation/read and audit rows share the transaction. Read time is server-generated. The migration catalogs `notifications.read/create/update` but adds no role grants.

## Verification this run

- `npm.cmd run test:notifications`: **8 passed, 0 failed, 0 skipped**.
- `npm.cmd run test:notifications-db`: **1 passed, 0 failed, 0 skipped**. PostgreSQL 17 test covered organization/facility scope, recipient authorization, idempotency/concurrent duplicate protection, immutable content, one-way read state, server time, constraints, and audit.
- Combined clean install: **passed**; migration ledger/schema and the absence of automatic Notifications role grants were checked.
- TypeScript: **passed**. Scoped ESLint: **passed**. Production build: **passed**.

The database tests used the repository’s loopback-only disposable helper at `127.0.0.1:5433`; each run-owned database was removed by the helper. No remote database was contacted. No source or migration change was needed in this run; this report records the verification.
