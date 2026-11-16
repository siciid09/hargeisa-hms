# Housekeeping V1 Implementation Report — 2026-10-04

## 1. Final status

**BLOCKED.** The bounded Housekeeping implementation and focused checks are in place, but the required repository verification is not green: TypeScript and production build fail in the unrelated Equipment Maintenance domain, and the full clean-install replay stops in the pre-existing Staff Scheduling migration before it reaches Housekeeping.

## 2. Files changed

- `database/migrations/20261008_housekeeping_workflow.sql`
- `package.json`
- `src/lib/permission-codes.ts`
- `src/modules/housekeeping/housekeeping.rules.mjs`
- `src/modules/housekeeping/housekeeping.rules.d.mts`
- `src/modules/housekeeping/housekeeping.validation.ts`
- `src/modules/housekeeping/housekeeping.service.ts`
- `src/modules/housekeeping/housekeeping.controller.ts`
- `src/app/(hospital)/housekeeping/page.tsx`
- `src/components/modules/housekeeping/housekeeping-workspace.tsx`
- `src/components/modules/housekeeping/housekeeping-workspace.module.css`
- `src/app/api/v1/housekeeping/route.ts`
- `src/app/api/v1/housekeeping/options/route.ts`
- `src/app/api/v1/housekeeping/assignees/route.ts`
- `src/app/api/v1/housekeeping/[taskId]/route.ts`
- `src/app/api/v1/housekeeping/[taskId]/schedule/route.ts`
- `src/app/api/v1/housekeeping/[taskId]/assign/route.ts`
- `src/app/api/v1/housekeeping/[taskId]/reassign/route.ts`
- `src/app/api/v1/housekeeping/[taskId]/start/route.ts`
- `src/app/api/v1/housekeeping/[taskId]/complete/route.ts`
- `src/app/api/v1/housekeeping/[taskId]/verify/route.ts`
- `src/app/api/v1/housekeeping/[taskId]/rework/route.ts`
- `src/app/api/v1/housekeeping/[taskId]/cancel/route.ts`
- `tests/housekeeping-rules.test.mjs`
- `tests/housekeeping-validation.test.mjs`
- `tests/housekeeping-api.test.mjs`
- `tests/housekeeping-migration.integration.test.mjs`
- `tests/hms-clean-install.integration.test.mjs`
- `tests/hms-migration-runner.test.mjs`
- `tests/reports/housekeeping-implementation-report-2026-10-04.md`

## 3. Database objects added or changed

The additive transactional migration adds `hms.housekeeping_tasks`, `hms.housekeeping_task_events`, and `hms.housekeeping_action_requests`, with five queue/history indexes, organization/facility/department/location/actor foreign keys, lifecycle and append-only triggers, and an invariant requiring one event for every task version. No existing table data is rewritten. The existing facilities, departments, and locations remain canonical; no room, bed, patient, admission, or generic work-order table was added.

## 4. APIs added

- `GET, POST /api/v1/housekeeping`
- `GET /api/v1/housekeeping/options`
- `GET /api/v1/housekeeping/assignees`
- `GET /api/v1/housekeeping/[taskId]`
- Explicit `POST` actions at `/schedule`, `/assign`, `/reassign`, `/start`, `/complete`, `/verify`, `/rework`, and `/cancel` under a task id.

There is no generic status patch or delete endpoint.

## 5. Permissions added

`housekeeping.read`, `housekeeping.create`, `housekeeping.schedule`, `housekeeping.assign`, `housekeeping.execute`, `housekeeping.verify`, and `housekeeping.cancel` are added to the permission catalog. The migration grants none of them to roles.

## 6. UI routes and components

The direct `/housekeeping` route renders a responsive operations workspace with authorized task queue, filters, scoped metrics, task detail/history, request form, scheduling, assignment/reassignment, execution, optional verification, rework, cancellation, and loading/empty/error states.

## 7. Lifecycle model

Supported transitions are `requested → scheduled → assigned → in_progress → completed → verified`, with `completed → returned_for_rework → assigned/in_progress` and cancellation from `requested`, `scheduled`, or `assigned`. `verified` and `cancelled` are terminal. Scheduling and assignment can update already scheduled/assigned work while preserving a new versioned event. There are no unsupported accepted/triaged/rejected/closed states.

## 8. Security model

Controllers use the existing authenticated context and `requirePermission`. Read queries independently filter by active role permission and facility/department scope; mutation queries also constrain organization and task identity. RLS remains disabled. Client bodies reject organization and actor identity fields.

## 9. Organization and facility scoping

Tasks and idempotency records carry organization and facility IDs. Composite foreign keys bind facilities to organizations and departments/locations to facilities. Read SQL applies role facility/department restrictions. Assignee checks require an active staff record, an effective department assignment in the task facility, and `housekeeping.execute` within the applicable scope.

## 10. Actor attribution

The service resolves the authenticated account to an active `hms.app_users` and active `hms.staff` row in the authenticated organization. Requester, updater, verifier, history actor, and audit actor values come from that lookup; actor IDs in request bodies are rejected.

## 11. Idempotency

Create and every lifecycle command require an `Idempotency-Key`. The transaction stores a stable SHA-256 payload hash and response, serializes duplicates with a PostgreSQL transaction advisory lock, replays the stored response for the same key/payload, and conflicts on key reuse with a different payload.

## 12. Concurrency

Lifecycle mutations lock the task row, require `expectedVersion`, verify the current version, and increment it exactly once. The database trigger enforces version increments and valid transitions; stale requests return a conflict. A deferred constraint ensures the matching version event is committed with the task change.

## 13. Audit and history

Each task version has an append-only event with actor, timestamp, transition, reason/details, and assignment changes. Each command also uses the existing `writeAuditEvent` writer in the same transaction. Database guards prohibit event updates/deletes and task deletes; verified and cancelled tasks cannot be transitioned further.

## 14. Tests and exact results

- Focused Housekeeping command (rules, validation, API/security architecture, and standalone migration integration): **18 tests passed, 0 failed**. The migration test used the local loopback PostgreSQL provisioner and removed its run-owned disposable database.
- Housekeeping-scoped ESLint across source and tests: **passed, 0 findings**.
- Full clean-install replay: **failed before Housekeeping** while applying `20261007_staff_scheduling_attendance_workflow.sql`, with PostgreSQL `42P01` (`invalid reference to FROM-clause entry for table "ss"`). The standalone Housekeeping migration integration did apply the Housekeeping SQL to the pinned baseline with the composite scope keys it expects from the following schema workflow.
- Migration-runner unit suite: **15 passed, 1 failed**. The existing pinned-checksum assertion for a historical migration expected `047483…` but read `3b42f0…`.

The focused suite covers pure lifecycle transitions, bounded input validation, scoping/assignment/idempotency/audit architecture assertions, and Housekeeping migration object creation. Full service-level HTTP and concurrent database command scenarios remain unverified because the available full replay is blocked before Housekeeping by the prior migration.

## 15. TypeScript result

`next typegen` succeeded. `tsc --noEmit` failed only in the unrelated Equipment Maintenance module: missing `isAssignableWorkOrder` export and a `string | null | undefined` argument mismatch in `equipment-maintenance.service.ts`. No Housekeeping TypeScript diagnostics were reported.

## 16. Lint result

Housekeeping-scoped ESLint passed with zero findings.

## 17. Production build result

`next build` failed parsing the unrelated `src/components/modules/equipment-maintenance/equipment-workspace.tsx` at line 227 (`Expected '</', got 'ident'`). No Housekeeping file was in the reported error.

## 18. Migration verification result

The standalone Housekeeping migration integration passed against the pinned schema baseline with the composite unique indexes supplied by the subsequent scope migration; it verified all three tables, four lifecycle/idempotency triggers, seven permission catalog entries, and zero role grants. The full established clean-install chain remains blocked at the preceding Staff Scheduling migration and therefore has not verified Housekeeping in sequence.

## 19. Known limitations

- The dedicated tests do not yet exercise Housekeeping service commands end-to-end through authenticated HTTP or concurrent database calls.
- There is no patient/admission/bed association or automatic bed-readiness write; the current workflow supports facility, department, location, and general-area work only.
- Task types are a small code-bounded operational V1 list, not a locally administered catalog.

## 20. Deferred and local-policy items

Verification policy and local task-type configuration are returned/displayed as `NOT_CONFIGURED`. Verification is optional; no mandatory second-person review, response-time target, clinical severity, infection-control classification, cleaning chemical, concentration, contact time, isolation, or PPE rule is introduced. Local policy owners must define any hospital-specific requirements before those behaviors are configured.

## 21. Navigation

Navigation/sidebar configuration was not changed. The workspace is reachable directly at `/housekeeping`.
