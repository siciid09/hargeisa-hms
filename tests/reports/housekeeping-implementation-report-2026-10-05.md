# Housekeeping V1 Implementation and Verification — 2026-10-05

**Final status: `READY_TO_CLOSE`**

## Existing implementation and scope

Housekeeping V1 was already implemented before this verification run. It uses existing organization, facility, department, location, staff, authenticated actor, RBAC, transaction, and audit models. It adds only Housekeeping-owned tasks, append-only task events, and action-request idempotency through `20261008_housekeeping_workflow.sql`; it does not create a second location/room, staff, or generic work-order model.

Direct route: `/housekeeping`. APIs include list/create, options, assignees, detail, and explicit schedule, assign, reassign, start, complete, verify, rework, and cancel commands. The UI provides a scoped queue, filters, task details/history, request, assignment, scheduling, lifecycle actions, and verification.

Task type and verification policies remain `NOT_CONFIGURED`. The workflow does not assign infection-control classifications, chemical/PPE/contact-time rules, clinical priorities, or automatic bed/admission state changes.

## Security and workflow

Reads and writes are organization/facility/department/location scoped. Actor and requester identity are derived from authenticated server context. Mutations use expected versions, row locking, idempotency keys, append-only version history, and same-transaction audit events. Assignees must be active staff with the required scoped assignment and permission.

## Verification this run

- `npm.cmd run test:housekeeping`: **18 passed, 0 failed, 0 skipped**. Includes rules, validation, API/source checks, and pinned-baseline Housekeeping migration integration.
- `npm.cmd run test:housekeeping-db`: **1 passed, 0 failed, 0 skipped**. PostgreSQL 17 service test covered scoped creation, actor, idempotency, cross-facility denial, schedule/assignment/execution, stale version, rework, verification, cancellation, events, and audit.
- Combined clean install: **passed**; the Housekeeping migration was applied and checked in the full chain.
- TypeScript: **passed**. Scoped ESLint: **passed**. Production build: **passed**.

The database tests used the repository’s loopback-only disposable helper at `127.0.0.1:5433`; each run-owned database was removed by the helper. No remote database was contacted. No source or migration change was needed in this run; this report records the verification.
