# PostgreSQL Verification: Four Implemented Domains

**Verification date:** 2026-10-05  
**Database target:** local PostgreSQL 17, `127.0.0.1:5433`, through the existing disposable database helper.  
**Remote or production database activity:** none.

Git status could not be collected because this workspace has no Git worktree metadata. The file list below records changes made during this verification; it cannot describe unrelated pre-existing workspace changes.

## Medical Gas

**Implementation status before verification:** Implemented; the 2026-10-04 verification report was blocked because no disposable PostgreSQL target was available.

**Tests run:**

- `npm.cmd run test:medical-gas` — final result **10 passed, 0 failed, 0 skipped**. It includes rules, API/source checks, and the PostgreSQL-backed Medical Gas workflow test.
- Scoped ESLint over Medical Gas modules, API, page/workspace, legacy cylinder controllers, and tests — **pass, 0 findings**.
- Final `npm.cmd run test:db-clean-install` — **1 passed, 0 failed, 0 skipped**.

**Database verification:** The Medical Gas integration test replayed the pinned schema and all discovered migrations on its run-owned loopback PostgreSQL database, then exercised the service against synthetic tenant/facility data. It passed tenant and facility rejection, server-derived staff attribution, idempotency replay and changed-payload conflict, expected-version rejection, audit and action history, concurrent cylinder movement, canonical `unverified` cylinder state, movement/location constraints, finalized inspection immutability, and amendment creation. A failed inspection left the explicitly recorded system state unchanged. The clean-install replay confirmed the Medical Gas migration ledger entry and six Medical Gas permission rows; the overall grant count remained the eight Administrator Emergency/Triage grants.

**Failure and correction:** The first database run failed at an assertion expecting `active` after the test had explicitly transitioned the same system to `out_of_service`. The service finalizes an inspection without changing system state. I corrected the test to snapshot the explicit state before finalization and assert that it is unchanged afterward. The rerun passed. No Medical Gas application code or migration changed.

**Final status: `READY_TO_CLOSE`**

## Equipment / Maintenance

**Implementation status before verification:** Implemented; its 2026-10-05 report was blocked on disposable PostgreSQL verification.

**Tests run:**

- `npm.cmd run test:equipment-maintenance` — **13 passed, 0 failed, 0 skipped**.
- Scoped ESLint over assets, asset maintenance, equipment maintenance, their routes/pages/components, and focused tests — **pass, 0 findings**.
- Final `npm.cmd run test:db-clean-install` — **1 passed, 0 failed, 0 skipped**.

**Database verification:** No standalone Equipment service/database integration test exists in the repository. The clean-install replay applied migrations `20261005_equipment_maintenance_workflow.sql` and `20261006_equipment_maintenance_verification_rework.sql`; it checked the additive asset and maintenance columns, lifecycle/history guards, assignment and verification history tables and immutable triggers, the four exact Equipment permissions, and the migration ledger. The clean-install permission total is 114 and remains unchanged. Its eight role grants are the existing Administrator Emergency/Triage grants, so Equipment permissions are catalogued without grants. These are migration/schema checks; they do not execute Equipment service commands against PostgreSQL.

The focused tests cover lifecycle rules and source/API contracts for scope, actor derivation, idempotency, latest-successful-verification requirements, append-only history, and unconfigured PM/inspection policy. They are not a substitute for database-backed execution of authorization, technician work, verification, return-to-service, or concurrency flows.

**Failures/fixes:** No Equipment defect was observed. No Equipment source or migration changed. The missing PostgreSQL-backed service-workflow coverage prevents full verification of the requested behavior.

**Final status: `IMPLEMENTED / VERIFICATION BLOCKED`**

## Staff Scheduling / Attendance

**Implementation status before verification:** Implemented; its 2026-10-04 report was blocked because clean-install PostgreSQL replay was unavailable.

**Tests run:**

- `npm.cmd run test:staff-scheduling` — **52 passed, 0 failed, 0 skipped**. This command includes the PostgreSQL clean-install replay.
- Scoped ESLint over Staff Scheduling, Attendance, Leave Requests, their routes/pages/components, permission codes, and focused tests — **pass, 0 findings**.
- Final `npm.cmd run test:db-clean-install` — **1 passed, 0 failed, 0 skipped**.

**Database verification:** The disposable PostgreSQL replay applied `20261007_staff_scheduling_attendance_workflow.sql` and checked the migration ledger, scheduling/attendance/leave constraints and indexes, nine workflow/history guards, the 15 permission catalog entries, and the absence of role grants. Existing records are retained by the migration's `legacy_review` behavior. No standalone PostgreSQL service-workflow test exists: the 52 focused checks exercise rules and source/API contracts, not live scheduling, clocking, correction, leave, retry, or concurrent service commands.

**Failures/fixes:** No Staff Scheduling defect was observed. No Staff Scheduling source or migration changed. Because the requested workflow commands were not exercised against PostgreSQL, the domain is not ready to close.

**Final status: `IMPLEMENTED / VERIFICATION BLOCKED`**

## Housekeeping

**Implementation status before verification:** Implemented; its 2026-10-04 report was blocked by preceding migration/environment verification issues.

**Tests run:**

- `npm.cmd run test:housekeeping` — **18 passed, 0 failed, 0 skipped**, including the Housekeeping PostgreSQL migration integration test.
- Scoped ESLint over Housekeeping modules, API, page/workspace, and focused tests — **pass, 0 findings**.
- Final `npm.cmd run test:db-clean-install` — **1 passed, 0 failed, 0 skipped**.

**Database verification:** The standalone disposable PostgreSQL test applied the Housekeeping migration to its documented pinned-baseline prerequisites. It checked the task, event, and action-request schema, constraints, lifecycle/append-only/idempotency triggers, seven Housekeeping permissions, and zero role grants. The final full clean-install also applied the Housekeeping migration and verified its ledger entry and schema guards. `NOT_CONFIGURED` verification and task-type policy remain intact. The focused service/API checks are source-contract checks; there is no PostgreSQL-backed test executing task create, schedule, assign, execute, verify, rework, cancellation, actor attribution, idempotent replay, or concurrent lifecycle commands.

**Failures/fixes:** No Housekeeping defect was observed. No Housekeeping source or migration changed. The missing PostgreSQL-backed service-workflow coverage prevents full verification of the requested behavior.

**Final status: `IMPLEMENTED / VERIFICATION BLOCKED`**

## Shared final checks

- `npm.cmd run test:db-clean-install` with the loopback provisioner — **1 passed, 0 failed, 0 skipped**. It replayed the pinned baseline and all discovered HMS migrations, including the four domains above.
- TypeScript, `node node_modules/typescript/bin/tsc --noEmit` — **pass**.
- Production build, `npm.cmd run build` — **pass** on Next.js 16.3.5; compilation, TypeScript, and all 174 static-page generation tasks completed.
- Scoped ESLint — **pass** for Medical Gas, Equipment / Maintenance, Staff Scheduling / Attendance, and Housekeeping. Repository-wide lint was not run.
- Migration-runner suite, using its package-defined `node --test` file list and an outer run-owned loopback disposable database — **20 passed, 1 failed, 0 skipped**. The PostgreSQL runner integration passed and the disposable database was cleaned. The only failure is the known unrelated Dietary checksum assertion: pinned `047483104d0a088793fe47ece9051ebdb45aa278005e55bb1ea21ed263a2c272`, current Dietary file `3b42f0fcd4a69f375accc6d7c79f366d4ddf35aef41a8e28d6ad1f3428d9cce0`. The migration transaction-wrapper check for all 36 SQL files passed. No Dietary or migration-runner changes were made.

The Medical Gas, Housekeeping, clean-install, and migration-runner integration tests used the local run-owned disposable database helper and completed cleanup. The Staff Scheduling command's included clean-install test also passed its cleanup assertion. All database connections in this run were to the explicitly configured loopback PostgreSQL target; no remote or production database was contacted or changed.

## Files changed

Changed during this verification:

- `tests/medical-gas-database.integration.test.mjs` — corrected the contradictory pre/post-inspection state assertion described above.
- `tests/reports/postgresql-blocked-domains-verification-2026-10-05.md` — this report.

The Equipment permission-catalog repair in `tests/hms-clean-install.integration.test.mjs` was already present before this verification run and was not modified during it. No migration, application source, permission definition, role grant, UI, navigation, migration runner, or database provisioner file was modified.
