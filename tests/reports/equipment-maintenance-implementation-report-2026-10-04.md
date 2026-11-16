# Equipment / Maintenance V1 implementation report

**Date:** 2026-10-05  
**Final status:** `BLOCKED`

## Scope and repository findings

Equipment and Asset Maintenance code, direct pages, and an initial additive workflow migration already existed in the current repository. The prior `equipment-maintenance-readiness-audit-2026-10-04.md` says implementation was absent; that finding is stale against the source currently present. This report reflects the inspected source after the changes listed below.

The work stayed within Equipment / Maintenance and its tests. The existing baseline, migration runner, 20261005 Equipment / Maintenance migration, Emergency/Triage migrations, navigation, and other HMS domains were not edited. The existing direct pages remain `/equipment` and `/asset-maintenance`.

## Changes made

- Added `database/migrations/20261006_equipment_maintenance_verification_rework.sql`. It extends the existing maintenance workflow constraint with `returned_for_rework`, creates append-only technician assignment and verification decision history tables, adds tenant-scoped foreign keys and history indexes, and replaces the equipment maintenance history guard to permit only the explicit verification/rework transitions while retaining completion fields.
- Updated the Equipment / Maintenance rules, validation, service, and UI. Work-order technician changes now use an explicit version-checked `assign` action and are recorded in assignment history. Verification requires a decision and evidence; a failed verification requires a reason, records the decision, and moves the work order to `returned_for_rework`. Only the assigned technician can start, complete, abort, or resume rework. An assigned technician cannot verify their own work.
- Return to service now requires the exact latest successful verification for the same equipment and facility. The verification reference is included in the audit event. A prior successful verification is rejected if a later verification decision exists.
- Idempotent replay is bound to the same server-derived staff identity. Mutations require exactly one active same-organization staff mapping, and the existing supplied-client audit writer remains in the mutation transaction.
- Added asset type, criticality, and location filters and facility summary counts derived from persisted data. The UI now exposes transfer targets across facilities with server-side facility/department/location validation, dashboard cards, explicit assignment and verification history, and the returned-for-rework action.
- PM intervals, inspections, and calibration requirements display `NOT_CONFIGURED` until a local configuration is entered. No interval, calibration tolerance, inspection checklist, pass/fail rule, or automatic clinical block was introduced.
- Extended focused rule/API checks and the clean-install integration test’s schema assertions for the new append-only history and rework guards.

### Equipment lifecycle

The existing explicit asset lifecycle remains in place: legacy reconciliation, registration, commissioning, activation, out-of-service decisions, maintenance, return review, return to service, decommissioning, and disposal. Maintenance start moves equipment to `under_maintenance`; successful verification moves it to `return_review`; only the evidence-backed return action with its exact verification reference moves it back to `in_service`. Fault reporting does not automatically change equipment state.

### Maintenance lifecycle

The workflow remains action-based rather than allowing generic status edits: `reported → triaged → authorized → scheduled/in_progress → work_completed → verified/closed`. Verification can instead return work to `returned_for_rework`, which can be reassigned and resumed. Reject, cancel, and abort remain separate explicit actions. Detail PATCH accepts work-order fields only; it does not accept a status or technician assignment.

### API and security

Existing route handlers cover equipment registration, search, detail, updates, and actions at `/api/v1/assets`; work-order report, search, detail, updates, and actions at `/api/v1/asset-maintenance`; and PM plans, technician lookup, inspection records, and inspection requirements. Route authorization continues to use the existing permission codes and facility/department context. Service queries scope records by organization; writes validate facility/department/location relationships, and technician assignments require active same-organization staff assigned to the asset’s facility and department.

Commands use idempotency keys, request hashes, expected versions, row locks, and the existing audit writer with the same transaction client. Verification decisions and assignment changes are retained in append-only relations. The migration does not modify Medical Gas specialist tables or its migration. Source review shows the shared equipment tables remain additive; the full clean-install replay required to prove cross-domain compatibility could not run in this environment.

Vendor/supplier references remain compatible with the existing supplier model. The implementation does not define procurement approval, finance posting, vendor qualification, PM schedules, or calibration policy beyond the explicit configuration fields already present.

## Files changed

- `database/migrations/20261006_equipment_maintenance_verification_rework.sql` (new)
- `src/modules/equipment-maintenance/equipment-maintenance.rules.mjs`
- `src/modules/equipment-maintenance/equipment-maintenance.rules.d.mts`
- `src/modules/equipment-maintenance/equipment-maintenance.validation.ts`
- `src/modules/equipment-maintenance/equipment-maintenance.service.ts`
- `src/components/modules/equipment-maintenance/equipment-workspace.tsx`
- `tests/equipment-maintenance-rules.test.mjs`
- `tests/equipment-maintenance-api.test.mjs`
- `tests/hms-clean-install.integration.test.mjs`

No baseline, runner, Emergency/Triage migration, navigation, or other-domain source file was changed. No migration was executed.

## Verification results

| Check | Result |
|---|---|
| `npm.cmd run test:equipment-maintenance` | Passed: 13 tests, 0 failures |
| ESLint on changed Equipment / Maintenance and integration-test files | Passed |
| `node node_modules/typescript/bin/tsc --noEmit` | Passed |
| `npm.cmd run build` | Passed; production build and Next.js type checking completed |
| `npm.cmd run lint` | Failed: 15 repository-wide errors and 57 warnings. Reported errors are outside the changed Equipment / Maintenance files, including existing ICU hook lint findings and an ICU `prefer-const` finding. The scoped lint command above passes. |
| `npm.cmd run test:db-migrations` | 19 passed, 1 failed, 1 skipped. The failure is the existing Dietary migration checksum assertion in `tests/hms-migration-runner.test.mjs:48`: expected `047483104d0a088793fe47ece9051ebdb45aa278005e55bb1ea21ed263a2c272`, discovered `3b42f0fcd4a69f375accc6d7c79f366d4ddf35aef41a8e28d6ad1f3428d9cce0`. The loopback database integration case skipped because `HMS_MIGRATION_TEST_DATABASE_URL` is unset. |
| `npm.cmd run test:db-clean-install` | Skipped: `HMS_MIGRATION_TEST_PROVISIONING_URL` is unset; the helper reports that no database was created. |

## Safety and close requirements

- Remote database connections, writes, and migrations: **0**.
- Local database writes and migrations: **0**.
- Source/migration file changes: local repository changes only; the new migration has **not** been applied.
- The clean-install replay and the new database-level trigger assertions have not been executed against PostgreSQL. The database-specific verification remains the main blocker.
- Repository-wide lint and the unrelated Dietary checksum assertion also need resolution or an approved test isolation process before declaring the requested close gate passed.

**Recommended owner decision:** keep this additive implementation for review, resolve the unrelated Dietary checksum/test-suite failure through its owning domain, configure the approved loopback disposable PostgreSQL provisioner, then rerun the full clean-install replay and database-level workflow checks. Do not use a remote or production target for this validation.
