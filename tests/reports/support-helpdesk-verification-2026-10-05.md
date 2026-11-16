# HMS Support / Helpdesk V1 Verification

**Date:** 2026-10-05  
**Disposition:** `READY_TO_CLOSE`  
**Ready to close:** Yes. All focused, build, and local PostgreSQL verification gates passed.

## Scope and ownership

This change adds an internal Support ticket workflow at `/support` and the matching `/api/v1/support` API. It does not replace clinical service requests, patient-safety reports, incidents, notifications, equipment maintenance, or housekeeping workflows.

Navigation, migration-runner code, the approved baseline schema, baseline fingerprints, and other domain implementations were not changed. The clean-install integration test was extended to verify the Support catalog and schema when that test can run. The working directory has no `.git` metadata, so a Git diff or status could not be used to independently enumerate changes.

## Implementation delivered

- Added the Support migration `database/migrations/20261010_support_helpdesk_workflow.sql` with separate action-request, ticket, and append-only event tables. It records tenant and facility/department scope, actor and requester identity, workflow version, lifecycle timestamps, action reasons, and idempotency state.
- Added conditional composite unique keys needed by Support's tenant and actor foreign keys. Existing equivalent keys are reused; keys missing from the captured baseline are created by this migration.
- Added lifecycle, event-history, and idempotency database guards, plus the `support.read`, `support.create`, `support.update`, `support.assign`, `support.resolve`, `support.close`, and `support.manage` permission catalog entries. No role grants are seeded.
- Added server-side Support validation, service, and controller modules. Actor identity comes from authenticated context and the staff mapping in the database. Authorization is checked against tenant, facility, and department scope. Mutations use explicit actions, expected versions, idempotency keys, transaction-bound history, and audit events.
- Added list/create, detail/history, options, assignee, and explicit lifecycle API routes. No generic ticket `PATCH` route was added.
- Wired `/support` to a ticket workspace with creation, filtering, ticket detail, available workflow actions, assignment, reason/resolution input, and history.
- Added focused rule, validation, API, and PostgreSQL integration tests. The database test covers tenant/scope isolation, identity derivation, permissions, idempotent replay and mismatch, concurrent retries and transitions, stale versions, workflow history, audit writes, append-only enforcement, and cancellation.

## Verification results

| Gate | Result | Evidence |
|---|---|---|
| Support rules, validation, and API tests | **Passed** | 9 tests passed, 0 failed. |
| Scoped ESLint | **Passed** | No findings for Support modules, routes, workspace, permission codes, and related tests. |
| TypeScript | **Passed** | `npx.cmd tsc --noEmit` exited successfully. |
| Production build | **Passed** | `npm.cmd run build` compiled, type-checked, and generated all 179 static pages; Support API routes were included. |
| Support PostgreSQL integration | **Passed** | 1 test passed on PostgreSQL 17 at `127.0.0.1:5433`; 0 failed or skipped. The workflow, scope isolation, idempotency, concurrency, audit, history, and cancellation checks passed. |
| Clean-install database replay | **Passed** | `npm.cmd run test:db-clean-install`: 1 test passed, 0 failed or skipped. All discovered migrations replayed; the Support migration ledger and schema checks passed. |

Both database gates used the supplied test-only URL for `postgresql://postgres@127.0.0.1:5433/postgres?sslmode=disable`, scoped to each command and not saved in `.env.local`. The disposable-database helper verified the server address, port, PostgreSQL 17 version, and local loopback identity; it refuses remote and Supabase provisioning targets. Both tests passed their assertions that the exact run-owned disposable database was removed. No remote/Supabase database was contacted, and no application database was used.

## Close criteria

The source, API, workspace, focused tests, type check, lint, production build, Support integration, and full clean-install replay are complete. No remaining Support closeout gate is blocked.
