# Staff Scheduling / Attendance V1 Implementation Report

**Final status: BLOCKED**

The bounded V1 implementation is present and its focused, TypeScript, scoped lint, and production build checks pass. Closeout is blocked because a PostgreSQL-backed clean install and service/database integration could not run in this environment. The repository-wide migration suite also has an unrelated pinned Dietary checksum failure.

## 1. Files changed

Added:

- `database/migrations/20261007_staff_scheduling_attendance_workflow.sql`
- `src/modules/staff-scheduling/staff-scheduling.controller.ts`
- `src/modules/staff-scheduling/staff-scheduling.service.ts`
- `src/modules/staff-scheduling/staff-scheduling.rules.mjs`
- `src/modules/staff-scheduling/staff-scheduling.rules.d.mts`
- `src/components/modules/staff-scheduling/staff-scheduling-workspace.tsx`
- Direct pages: `src/app/(hospital)/staff-scheduling/page.tsx`, `attendance/page.tsx`, `leave-requests/page.tsx`
- Six versioned API route handlers under `src/app/api/v1/staff-scheduling`, `attendance`, and `leave-requests`
- `tests/staff-scheduling-rules.test.mjs`
- `tests/staff-scheduling-api.test.mjs`

Modified:

- `src/lib/permission-codes.ts`
- `package.json`
- `tests/hms-clean-install.integration.test.mjs`
- `tests/hms-migration-runner.test.mjs`

The checkout has no `.git` directory, so a Git diff could not be used to distinguish changes already present before this continuation. The list above is the Staff Scheduling implementation and its migration-test support. Navigation/sidebar files were not changed.

## 2. Tables changed/created

The migration extends existing `hms.staff_shifts`, `hms.attendance`, and `hms.leave_requests`; it does not create duplicate staff, user, department, facility, shift, attendance, or leave masters. It creates:

- `hms.staff_scheduling_action_requests`
- `hms.staff_scheduling_history`
- `hms.staff_attendance_events`
- `hms.attendance_correction_requests`
- `hms.leave_request_history`

Tenant/scope foreign keys, actor-to-staff/user references, state/version/date checks, schedule lookup indexes, legacy-safe attendance uniqueness, idempotency indexes, and history/correction queue indexes are included. Nine triggers protect action-request completion, terminal workflow rows, correction decisions, and append-only event/history records.

## 3. Migration

Migration: `20261007_staff_scheduling_attendance_workflow.sql`. It is additive and transactional. Existing rows are retained with `legacy_review` workflow state; the migration does not fabricate actors or timestamps, seed shift labels, templates, leave types, or role grants, or delete records.

The legacy attendance uniqueness on `(staff_id, attendance_date)` is replaced by a partial legacy uniqueness index for records without a `shift_id` and a per-shift uniqueness index for new linked attendance. This permits multiple non-overlapping same-day shifts without deleting/relinking old rows. PostgreSQL did not execute the migration here, so the database effects remain unverified.

## 4. Permissions

Fifteen catalog permissions are registered:

- `staff_scheduling.read`, `.create`, `.assign`, `.update`, `.cancel`
- `attendance.read`, `.clock`, `.correction_request`, `.correction_review`
- `leave_requests.read`, `.create`, `.review`, `.approve`, `.reject`, `.cancel`

The migration adds no `role_permissions` or `user_roles` grants. Administrators must assign grants at the intended facility/department scope.

## 5. APIs and routes

- Scheduling: `GET/POST /api/v1/staff-scheduling`, `GET /context`, `GET /assignees`, `GET /{id}`, and explicit `POST /{id}/reschedule|reassign|cancel|missed`.
- Attendance: `GET /api/v1/attendance`, `GET /shifts`, `GET /corrections`, `GET /{id}`, `POST /clock-in|clock-out`, `POST /{id}/correction-request`, and `POST /corrections/{id}/review`.
- Leave: `GET/POST /api/v1/leave-requests`, `GET /{id}`, and explicit `POST /{id}/review|approve|reject|cancel`.

Writes use explicit actions; the route handlers expose no generic `PATCH` or `DELETE` mutation. Organization and actor identity come from authenticated server context.

## 6. UI routes

Direct routes are `/staff-scheduling`, `/attendance`, and `/leave-requests`. They provide a facility-scoped roster with day/week date filters, department/staff/status/shift-label filters, create/reassign/reschedule/cancel/missed controls, own-shift clocking, attendance corrections/review, leave request/review actions, and selected-record workflow/audit history. These routes do not add sidebar navigation.

## 7. Scheduling model and lifecycle

Shifts reuse `staff_shifts`, require an active staff member and active assignment in the selected organization/facility/department for the scheduled interval, and store the organization timezone and local start date. Overnight shifts are supported. Roster date filtering uses interval overlap so an overnight shift appears on every day it spans. Shift labels remain local free text because no approved catalog was found; recurring templates were not added.

Lifecycle: `scheduled` → `in_progress` → `completed`; a scheduled shift may instead be `cancelled` or explicitly `missed`. Reassignment and rescheduling are allowed only while scheduled. Existing `status` and new `workflow_status` remain aligned. Overlaps are detected; a write with a conflict requires an explicit confirmation that is recorded. There is no automatic absence/missed marking.

## 8. Attendance model

Clock-in/out timestamps are written by the server for the authenticated assigned staff member only. Duplicate clock-in and invalid clock-out sequences fail. Attendance links to the exact shift, facility, organization, and staff. Local timestamps are displayed in organization timezone; API responses include actual-minus-planned start/end offsets without assigning an HR classification or threshold.

Corrections preserve requested and original timestamps, reason, requester, reviewer, version, and decision. Approval checks that the source timestamps are unchanged, then atomically updates the attendance record and writes audit/history. Closed attendance is not directly editable through the API.

## 9. Leave model

Leave requests are self-submitted and facility scoped, with requested, under-review, approved, rejected, and cancelled states. Authorized reviewers use explicit actions; rejection requires a reason, and only the requester can cancel an unreviewed request. V1 implements request/review workflow only: no entitlement, balance, payroll, or legal leave calculation.

## 10. Organization/facility/department scope

Queries carry authenticated organization scope and facility filters. Scheduling writes validate active facility and department ownership, active staff and time-bounded department assignment, and active same-facility location when provided. Attendance and correction foreign keys tie the record to the matching shift/facility/staff. Leave is restricted to the authenticated staff identity and a facility where that staff member has an active department assignment. UI-supplied scope never establishes organization ownership.

## 11. Actor attribution, idempotency, concurrency, audit/history

The actor is resolved server-side from the authenticated user and canonical `app_users`/`staff` relationship; submitted actor IDs are not accepted. Composite actor foreign keys reinforce this mapping.

Every mutating command requires an `Idempotency-Key`. The service hashes canonical payloads, serializes matching keys with a transaction advisory lock, replays the stored response for an identical request, and conflicts on a changed payload. Completion is required before commit.

Mutations require `expectedVersion` and lock the active row. Attendance correction approval locks both correction and attendance rows. Workflow history and audit writes share the business transaction. History and clock-event tables are append-only; terminal records and correction decisions have database guards.

## 12. Tests and verification

- Focused `npm run test:staff-scheduling`: **52 tests, 51 passed, 0 failed, 1 skipped**. The skipped test is PostgreSQL clean-install provisioning.
- The 51 runnable checks cover transition rules, date/time validation, overnight windows, overlap behavior, offset calculations, canonical payload ordering, route/permission wiring, organization scoping, actor derivation, idempotency/concurrency source guards, retained legacy rows, and history/status guards. API checks are static source checks, not live HTTP/database integration tests.
- Scoped ESLint on the Staff Scheduling modules, pages/routes, workspace, and permission codes: **passed, 0 errors**.
- `tsc --noEmit`: **passed, 0 TypeScript errors**.
- Production `npm run build`: **passed**; the three pages and route handlers were compiled.
- Repository-wide `npm run lint`: **15 errors, 57 warnings**. All 15 errors are outside this implementation: 14 in `src/components/modules/icu/icu-workspace.tsx` (`react-hooks/set-state-in-effect` and `react-hooks/preserve-manual-memoization`) and 1 in `src/modules/icu-workflow/icu-workflow.service.ts:1032` (`prefer-const`).

## 13. Migration/database verification

- `npm run test:db-migrations`: **21 tests, 19 passed, 1 failed, 1 skipped**. The migration-runner static test confirms all 36 migration SQL files can be wrapped in runner-owned transactions. The one failure is an unrelated stale Dietary checksum pin: expected `047483104d0a088793fe47ece9051ebdb45aa278005e55bb1ea21ed263a2c272`, current Dietary migration fingerprint `3b42f0fcd4a69f375accc6d7c79f366d4ddf35aef41a8e28d6ad1f3428d9cce0`. It was not changed.
- `npm run test:db-clean-install`: **1 test, 0 passed, 0 failed, 1 skipped** because `HMS_MIGRATION_TEST_PROVISIONING_URL` is not configured.
- `HMS_MIGRATION_TEST_DATABASE_URL` and `HMS_LOCAL_REPLAY_DATABASE_URL` are also absent; `psql` is unavailable. No database connection or migration execution was attempted.

## 14. Known limitations and deferred local policy

- No live database integration could validate SQL behavior, seeded fixtures, tenant foreign keys, triggers, API transactions, replay, or concurrent commands.
- No local shift-label catalog or template workflow was present; labels remain free text and shifts are created explicitly.
- Overlap handling records explicit scheduler confirmation; the hospital has not supplied a stricter overlap policy.
- No late/early threshold, absence rule, leave entitlement/balance, employment-law interpretation, or self-approval/separation-of-duties policy is invented. Exact timing deltas are informational only.
- Organizations using a daylight-saving timezone should decide how operators select the repeated local time during a fall-back transition; the schema stores a local time plus timezone, not an explicit offset choice.
- New permissions have no role grants until intentionally assigned.

## 15. Final status

Complete closeout requires a PostgreSQL-backed clean-install and service/database integration run. The current environment lacks the migration provisioning/database URLs and `psql`; the unrelated pinned Dietary checksum failure also prevents the repository migration suite from passing. Focused rules/source checks, TypeScript, scoped lint, and production build pass. No navigation or unrelated domain source was modified.

BLOCKED
