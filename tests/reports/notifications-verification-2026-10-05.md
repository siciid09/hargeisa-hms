# Notifications V1 Verification — 2026-10-05

## Executive status

**IMPLEMENTED / VERIFICATION BLOCKED** — Notifications V1 is implemented. Focused tests, the real local PostgreSQL 17 workflow, clean-install replay, TypeScript, and scoped ESLint pass. The final production build is blocked by a missing stylesheet imported by the unrelated Provider Directory module.

Database verification used only the existing disposable provisioner at `127.0.0.1:5433`. Both verification databases were created for their individual runs and removed by the helper. Remote database writes and remote migrations: **0**.

## Existing foundation discovered

The pinned schema artifact already defines `hms.notifications`; this implementation extends that relation instead of creating a second notification system. The legacy table contains an organization, optional recipient account and department, optional patient and encounter references, type, title/body, priority, channel, delivery status and timestamps, legacy reference fields, metadata, and creation time. It already has a recipient/status/created-time index and foreign keys to organizations, app users, departments, patients, and encounters.

The legacy table did not have facility scope, recipient staff linkage, source-domain references, in-app action paths, expiry, actor fields, a V1 read lifecycle, or creation idempotency. Repository inspection found no service, repository, controller, API route, application writer, or other consumer of `hms.notifications`. Existing Laboratory/Imaging critical-result notification documentation is owned by those workflows and does not write to this table. No notification-specific view, trigger, function, or prior migration was found.

The existing `/notifications` page routed to the Settings notification-preferences panel, which had no connected preference workflow. The existing permission-code constants already included `notifications.read`, `notifications.create`, and `notifications.update` (as well as unused `delete` and `send` codes); the baseline/catalog had no Notifications entries.

Reusable repository patterns include authenticated organization resolution through `app_users` and `staff`, shared RBAC checks with facility/department scope, the shared PostgreSQL pool and transaction helper, `writeAuditEvent(client, event)` for same-transaction audit records, and domain action-request idempotency patterns. These patterns are used directly; no second database client, generic notification engine, or RLS policy was added.

## Architecture decision

The existing relation is the canonical V1 storage. Migration `20261009_notifications_workflow.sql` adds the V1 recipient, scope, source, action, expiry, actor, timestamp, and version fields; tenant and lifecycle checks; inbox indexes; and `hms.notifications_action_requests` for retry-safe creation. Legacy delivery/reference columns and rows are retained. The table default is now `unread` for new V1 rows; existing delivery states are not rewritten. `NOT VALID` checks/FKs preserve existing rows while enforcing V1 rules on subsequent writes.

V1 supports only `unread → read`. Notification content and recipients are immutable after creation, deletion is rejected, expiry excludes a record from active inbox reads without deleting it, and read timestamps are generated in the server transaction. No separate notification history table was needed: creation and read transitions are recorded in `hms.audit_logs` within the same transaction as the change.

Source references are optional text/type/UUID snapshots and deliberately have no cross-domain foreign keys. The source domain remains authoritative. Notifications store no patient or encounter values through the new API.

## Files changed

- `database/migrations/20261009_notifications_workflow.sql`
- `src/modules/notifications/notifications.rules.mjs`
- `src/modules/notifications/notifications.validation.ts`
- `src/modules/notifications/notifications.service.ts`
- `src/modules/notifications/notifications.controller.ts`
- `src/app/api/v1/notifications/route.ts`
- `src/app/api/v1/notifications/[notificationId]/route.ts`
- `src/app/api/v1/notifications/[notificationId]/read/route.ts`
- `src/app/api/v1/notifications/unread-count/route.ts`
- `src/components/modules/notifications/notifications-workspace.tsx`
- `src/components/modules/notifications/notifications-workspace.module.css`
- `src/app/(hospital)/notifications/page.tsx`
- `tests/notifications-rules.test.mjs`
- `tests/notifications-validation.test.mjs`
- `tests/notifications-database.integration.test.mjs`
- `tests/hms-clean-install.integration.test.mjs`
- `package.json`
- `tests/reports/notifications-verification-2026-10-05.md`

Navigation configuration, the baseline artifact/fingerprint, migration runner, unrelated domain code, and RLS were not changed.

## Database migration and permissions

The additive migration uses `BEGIN`/`COMMIT` and is discovered/applied by the existing runner. It adds the `notifications_action_requests` table, inbox/history/source/expiry indexes, recipient/account and facility/department composite relationships, validation constraints, immutable-content/read-transition trigger, and atomic-completion guard for creation idempotency.

The migration catalogs exactly three permissions: `notifications.read`, `notifications.create`, and `notifications.update`. It does **not** grant them to any existing role. Clean-install verification confirms the existing eight Emergency/Triage grants remain the only seeded role grants and no Notifications permission is granted automatically. A project owner/security administrator must assign permissions through the existing RBAC process before users can access the API.

## API and service

Implemented routes:

- `GET /api/v1/notifications` — bounded, paginated current-account history, optional unread/read filtering, and unread count.
- `GET /api/v1/notifications/:notificationId` — recipient-only detail.
- `POST /api/v1/notifications/:notificationId/read` — explicit unread-to-read action.
- `GET /api/v1/notifications/unread-count` — authorized unread count.
- `POST /api/v1/notifications` — permissioned creation requiring an `Idempotency-Key`.

Every route uses the shared authenticated context/RBAC service. The authenticated organization and actor come from server-side account/staff lookup. A creation request may name a recipient account, but the service resolves its active same-organization staff record and rejects recipients outside that organization. Department-targeted notifications require the recipient to have an active assignment to that department. Facility/department permissions are checked against each record’s stored scope. Reads and counts include only the current recipient and authorized scope groups; another account receives no notification record. Request validation rejects client-supplied organization, actor, recipient-staff, or lifecycle fields.

Creation hashes a normalized canonical payload and stores the original result under a unique organization/actor/operation/key tuple. The pending request, notification insert, audit event, and completed idempotency outcome commit together. A reused key with a different payload conflicts; concurrent identical requests return the one original notification. Repeating a read action returns the existing read state without changing its server timestamp or writing a second audit event.

No mark-unread, delete, push, SMS, email, WebSocket, or external delivery route was added.

## UI

The existing `/notifications` route now renders a dedicated responsive in-app center without changing global navigation or shell design. It shows unread/read distinction, category, priority, creation time, optional source context/action link, mark-read action, bounded loading, empty, loading, error, and load-more states. Read entries remain in history.

## Focused tests

`npm.cmd run test:notifications` — **passed, 8/8**. Coverage includes lifecycle direction, expiration behavior, canonical request normalization, input whitelisting, safe action paths, paired source/action fields, department-scope validation, pagination bounds, identifiers, and idempotency-key validation.

The PostgreSQL integration also exercises the real authorization service and service layer: scoped permission allow/deny, foreign organization/facility denial, department membership, recipient isolation, concurrent idempotency, payload conflict, one-way read, server read time, database constraints, immutable notification content, and audit actor/history.

## PostgreSQL workflow verification

`npm.cmd run test:notifications-db` — **passed** on PostgreSQL 17 at `127.0.0.1:5433`. The integration test replayed the pinned baseline and all discovered migrations into a fresh disposable database, then invoked the production notification service and RBAC service against synthetic organization, facility, department, account, and staff records. The disposable database was cleaned by the existing helper.

## TypeScript, ESLint, build, and clean install

- `npx.cmd tsc --noEmit` — **passed**.
- Scoped ESLint on Notifications sources/routes/UI and the changed integration tests — **passed with no warnings or errors**.
- `npm.cmd run build` — the final run **failed outside Notifications** because `src/components/modules/provider-directory.tsx` imports the missing `src/components/modules/provider-directory.module.css`. An earlier build passed before the final unread-filter query adjustment; the current tree cannot be declared build-verified while this unrelated module import remains unresolved. `/notifications` and the Notifications API routes were included in that earlier build.
- `npm.cmd run test:db-clean-install` — **passed**. The pinned baseline and all discovered migrations replayed, including `20261009_notifications_workflow.sql`; the final migration ledger contains 15 entries. The expected clean-install permission catalog is 117 rows, with three Notifications catalog entries and no Notifications role grants.

## Security, idempotency, and audit verification

- Authenticated account and active staff mapping determine the actor and organization.
- Recipient account must be active and linked to active staff in the authenticated organization.
- Facility must be active in the organization; department must be active in that facility; a department recipient must have an active assignment there.
- Composite foreign keys enforce recipient/actor staff-account organization consistency and facility/department scope consistency for new writes.
- API reads require the exact recipient account plus shared RBAC permission for the stored facility/department scope.
- Idempotency mismatch and simultaneous duplicate requests were verified against PostgreSQL; one notification and one creation audit entry resulted.
- The server set `read_at`; repeated read returned the same timestamp, while direct content update and invalid priority/recipient constraints were rejected.
- Audit rows recorded the server-resolved creator and recipient actors in the same transaction as each state change.
- RLS remains unchanged and disabled; API authorization is enforced through the repository’s shared authorization service.

## Database activity and limitations

Remote database writes: **0**. Remote migrations: **0**. PostgreSQL schema/data writes occurred only in fresh disposable databases verified at loopback port 5433; both were removed by the provisioner. No production or Supabase database was contacted.

No existing application domain currently emits records into `hms.notifications`; authorized internal workflows can use the new service/API, but source-domain producer integrations remain a later domain-owned task. Permission catalog entries are not role grants, so access stays denied until an owner assigns appropriate scope grants. Expired records are hidden from active inbox reads and retained; no retention period or cleanup job was invented. External delivery channels are out of scope.

## Final status

**IMPLEMENTED / VERIFICATION BLOCKED** — Notifications implementation, database verification, clean install, focused tests, TypeScript, and scoped ESLint passed. The final production build remains blocked by the missing Provider Directory stylesheet above. Permission assignment remains an owner-controlled RBAC rollout decision; no role access was granted by this migration.
