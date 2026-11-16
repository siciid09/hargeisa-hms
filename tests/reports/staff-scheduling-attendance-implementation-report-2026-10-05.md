# Staff Scheduling / Attendance V1 Implementation and Verification — 2026-10-05

**Final status: `READY_TO_CLOSE`**

## Existing implementation and scope

The bounded Staff Scheduling / Attendance V1 was already implemented before this verification run. It reuses canonical staff, app-user, facility, department, `staff_shifts`, `attendance`, and `leave_requests` relations. Migration `20261007_staff_scheduling_attendance_workflow.sql` adds workflow/history/action-request structures and constraints without creating another staff model.

Direct pages: `/staff-scheduling`, `/attendance`, `/leave-requests`. APIs provide scoped shift list/create/detail and explicit reschedule/reassign/cancel/missed actions; attendance reads, shift context, server clock-in/out, correction requests/review; and leave list/create/detail/review/approve/reject/cancel.

The UI supports shift creation and management, overlap confirmation, attendance clocking and correction review, leave workflow, and record history. It does not assume biometric/GPS hardware, payroll, overtime law, disciplinary policy, or legal leave balances. Shift labels remain free text; no HR policy was invented.

## Security and workflow

Organization/facility/department ownership is validated against canonical records. Authenticated server context determines the actor. Mutations use idempotency keys, expected versions/row locks, transaction-bound audit and history, and server clock timestamps. Overnight shifts are represented and filtered by their full local-time interval and stored timezone; overlap handling requires explicit confirmation.

## Verification this run

- `npm.cmd run test:staff-scheduling`: **52 passed, 0 failed, 0 skipped**. Includes the clean-install migration replay and rules/API checks for timezone, overnight shifts, overlaps, clocking, correction and leave transitions, actor/security contracts, idempotency, concurrency, and history.
- `npm.cmd run test:staff-scheduling-db`: **1 passed, 0 failed, 0 skipped**. PostgreSQL 17 workflow test exercised scoped shift management, overlap confirmation, concurrency/version conflicts, server clocking, correction approval, leave transitions, audit, and append-only history.
- Combined clean install: **passed**; the Staff Scheduling migration, permission catalog, and schema guards were verified.
- TypeScript: **passed**. Scoped ESLint: **passed**. Production build: **passed**.

The database tests used the repository’s loopback-only disposable helper at `127.0.0.1:5433`; each run-owned database was removed by the helper. No remote database was contacted. No source or migration change was needed in this run; this report records the verification.
