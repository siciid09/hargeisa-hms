# PostgreSQL Workflow Verification — Equipment, Staff Scheduling, Housekeeping

Date: 2026-10-05

All three requested service workflows ran against PostgreSQL 17 in uniquely named local disposable databases. The test helper confirmed loopback identity and removed each database after the test. Each test built from the pinned baseline, applied the discovered forward migrations, and used only synthetic organization, facility, department, user, staff, asset, shift, and task records.

## 1. Equipment / Maintenance

**Files changed**

- `tests/equipment-maintenance-database.integration.test.mjs` — new PostgreSQL service workflow test.
- `src/modules/equipment-maintenance/equipment-maintenance.service.ts` — audit history reads now use the schema's `occurred_at` column, exposed as `created_at` in the existing response shape.
- `package.json` — added `test:equipment-maintenance-db`.

**PostgreSQL workflow test:** `npm.cmd run test:equipment-maintenance-db` — **passed, 1/1**.

**Scenarios executed:**

- Registered synthetic equipment and confirmed a same-key retry returns the same asset; changed payload under that key was rejected.
- Verified server-derived creator identity and organization, facility, and department scope.
- Activated the asset through commissioning, created a maintenance work order, and verified idempotent replay, key mismatch rejection, and cross-organization denial.
- Triaged, authorized, assigned to an active department technician, started and completed work; rejected a stale version and prevented the assigned technician from verifying their own work.
- Recorded a returned-for-rework decision, rejected return to service before successful verification, performed rework, and recorded a distinct successful verification.
- Confirmed append-only assignment and verification records, persisted audit/action history, then returned the asset to service using the latest successful verification reference.
- Exercised `getWorkOrder` and `getEquipment` audit-history reads against the real schema.

**Focused tests:** `npm.cmd run test:equipment-maintenance` — **passed, 13/13**.  
**TypeScript:** `npx.cmd tsc --noEmit` — **passed**.  
**Scoped ESLint:** **passed, no errors or warnings**.  
**Final clean-install replay:** **passed**.  
**Implementation defect:** confirmed and fixed the two Equipment read queries that referenced nonexistent `audit_logs.created_at`; the schema provides `occurred_at`.

**Final status: READY_TO_CLOSE**

## 2. Staff Scheduling / Attendance

**Files changed**

- `tests/staff-scheduling-database.integration.test.mjs` — new PostgreSQL service workflow test.
- `src/modules/staff-scheduling/staff-scheduling.service.ts` — create-shift and create-leave scope checks now run before inserting a facility-scoped idempotency row for a new request.
- `database/migrations/20261007_staff_scheduling_attendance_workflow.sql` — attendance-only finalized-record guard is nested under the attendance table check.
- `package.json` — added `test:staff-scheduling-db`.

**PostgreSQL workflow test:** `npm.cmd run test:staff-scheduling-db` — **passed, 1/1**.

**Scenarios executed:**

- Created a synthetic shift, confirmed server-derived manager attribution, idempotent replay, key mismatch rejection, and organization/facility/staff scope enforcement.
- Rejected an unconfirmed overlap, accepted an explicitly confirmed overlap, and exercised cancellation and missed-shift states.
- Rescheduled and reassigned the main shift; raced two updates at one expected version and confirmed exactly one succeeded while the stale request conflicted.
- Clocked in and out as the assigned worker; confirmed clock-in replay, idempotency-key mismatch rejection, and server-derived attendance staff identity.
- Requested and approved an attendance correction, then tested leave request replay/mismatch, review, approval, rejection, and requester cancellation.
- Verified append-only scheduling history and attendance events, persisted audit attribution, and completed action-request records.

**Focused tests:** `npm.cmd run test:staff-scheduling` — **passed, 52/52**, including its clean-install case.  
**TypeScript:** `npx.cmd tsc --noEmit` — **passed**.  
**Scoped ESLint:** **passed, no errors or warnings**.  
**Final clean-install replay:** **passed**.  
**Implementation defects:** the live workflow exposed (1) cross-facility shift and leave creates reaching a foreign-key error before domain scope validation, and (2) a shared PostgreSQL trigger evaluating attendance-only `NEW` fields during a `staff_shifts` update. The service now validates facility scope before creating new idempotency rows, and the related pre-release Staff Scheduling migration nests its attendance-only guard. No runner, baseline, or unrelated migration was changed.

**Final status: READY_TO_CLOSE**

## 3. Housekeeping

**Files changed**

- `tests/housekeeping-database.integration.test.mjs` — new PostgreSQL service workflow test.
- `package.json` — added `test:housekeeping-db`.

**PostgreSQL workflow test:** `npm.cmd run test:housekeeping-db` — **passed, 1/1**.

**Scenarios executed:**

- Created a task through the existing input parser and real service; verified server-derived requester identity, scope, same-key replay, key mismatch rejection, and cross-facility denial.
- Scheduled, assigned, reassigned, started, and completed work; rejected a stale expected version.
- Returned completed work for rework, reassigned it, executed it again, and verified it.
- Cancelled a separate unstarted task.
- Confirmed append-only task events, audit actors, and completed idempotency action records.

The test creates a synthetic role assignment and `housekeeping.execute` permission grant **inside the disposable database only**, because the existing service requires that permission for assignee eligibility. No persistent or production role grants were added. Existing task-type and verification policies remain `NOT_CONFIGURED`.

**Focused tests:** `npm.cmd run test:housekeeping` — **passed, 18/18**.  
**TypeScript:** `npx.cmd tsc --noEmit` — **passed**.  
**Scoped ESLint:** **passed, no errors or warnings**.  
**Final clean-install replay:** **passed**.  
**Implementation defect:** none found.

**Final status: READY_TO_CLOSE**

## Shared Verification

- **PostgreSQL:** major version **17**, asserted from the local server identity in each workflow test.
- **Target:** `127.0.0.1:5433`; each test used a `hms_migration_runner_test_*` database created by the repository disposable helper. All three reported successful cleanup.
- **Remote database activity:** 0 connections, 0 writes, 0 migrations. The only database changes were synthetic setup/workflow rows and migration replay in local disposable databases, which were removed afterward.
- **TypeScript:** `npx.cmd tsc --noEmit` — passed.
- **Scoped ESLint:** Equipment/Maintenance, Staff Scheduling, Housekeeping, and the three new integration tests — passed with no errors or warnings.
- **Final clean install:** `npm.cmd run test:db-clean-install` — **passed, 1/1**, replaying the pinned baseline and all discovered migrations.
- **Migration runner suite:** `npm.cmd run test:db-migrations` — **19 passed, 1 failed, 1 skipped**. The existing unrelated Dietary checksum assertion remains stale: expected `047483104d0a088793fe47ece9051ebdb45aa278005e55bb1ea21ed263a2c272`, discovered `3b42f0fcd4a69f375accc6d7c79f366d4ddf35aef41a8e28d6ad1f3428d9cce0`. Its optional runner database test skipped because `HMS_MIGRATION_TEST_DATABASE_URL` was not configured. The transaction-wrapper check passed for all 36 migration SQL files. Dietary and migration-runner files were not changed.
- **Other unrelated failures:** none encountered in the requested domain checks. The unrelated ICU lint issues were not run or changed.
- The workspace has no Git metadata; this file list reflects the files written for this task.
