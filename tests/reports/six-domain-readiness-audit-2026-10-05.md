# Six-Domain Readiness Audit — 2026-10-05

## Scope and method

Read-only repository audit of Housekeeping, Staff Scheduling / Attendance, Equipment / Maintenance, Infection Control, Notifications, and Support. Reviewed the pinned schema artifact, domain migrations, application route files, API handlers, permission definitions, service/controller modules, workspaces, focused tests, and the existing dated domain reports. No application/database command was run for the Infection Control remote reconciliation; no database was modified during this audit.

The repository has domain migrations through `20261010_support_helpdesk_workflow.sql`. Existing 2026-10-04/05 readiness and implementation reports contain some stale verification statuses; the current focused and loopback PostgreSQL tests are being rerun before closeout. The checked-in pinned schema is not treated as live database evidence.

## 1. Housekeeping

| Audit item | Finding |
| --- | --- |
| A. Existing tables | The reference artifact has canonical `hms.facilities`, `hms.departments`, `hms.locations`, staff/user, patient/admission, audit, and asset relations. It has no Housekeeping task master. |
| B. Migrations | `20261008_housekeeping_workflow.sql` adds domain-owned `housekeeping_tasks`, `housekeeping_task_events`, and `housekeeping_action_requests`; it references existing facility, department, location, actor, and organization models. |
| C. APIs/routes | Direct page `/housekeeping`; `GET/POST /api/v1/housekeeping`, options/assignee/detail reads, and explicit schedule/assign/reassign/start/complete/verify/rework/cancel commands. |
| D. Permissions | Seven Housekeeping catalog permissions; migration does not grant role access. |
| E. UI | Responsive task list/detail, filters, create/request, scheduling, assignment, lifecycle actions, verification, and history. |
| F. Tests | Rules, validation, API/source-contract, migration integration, and a PostgreSQL service workflow test are present. |
| G. Shared models | Existing staff, facilities, departments, locations, audit writer, authentication/RBAC, and PostgreSQL transaction helpers. No duplicate room/location, staff, or generic work-order model. |
| H. Partial implementation | Bounded operational lifecycle is already implemented; infection-control classifications and cleaning protocols are explicitly unconfigured. |
| I. Missing | No confirmed functional gap from repository review; current focused and database workflow tests will be rerun. |
| J. Local policy | Task-type catalog and verification policy remain `NOT_CONFIGURED`; no clinical cleaning rules are inferred. |
| K. Proceed | Yes, verify existing implementation without expanding local-policy scope. |

## 2. Staff Scheduling / Attendance

| Audit item | Finding |
| --- | --- |
| A. Existing tables | The reference artifact contains canonical `hms.staff`, `hms.app_users`, `hms.departments`, `hms.facilities`, `hms.staff_shifts`, `hms.attendance`, and `hms.leave_requests`. |
| B. Migrations | `20261007_staff_scheduling_attendance_workflow.sql` extends these canonical relations and adds action-request/history/attendance-event/correction history structures. No second employee model is present. |
| C. APIs/routes | Direct routes `/staff-scheduling`, `/attendance`, `/leave-requests`; explicit scheduling, clock, correction, and leave endpoints under the corresponding API namespaces. |
| D. Permissions | Separate `staff_scheduling.*`, `attendance.*`, and `leave_requests.*` catalog capabilities; no role grants are added by the migration. |
| E. UI | Roster, shift creation/reassignment/rescheduling, attendance clocking and correction review, leave request/review, and record history. |
| F. Tests | Rules/API source-contract tests, clean-install replay, and a PostgreSQL-backed scheduling/attendance/leave service workflow test. |
| G. Shared models | Existing staff/app-user, department, facility, audit, authentication, RBAC, and transaction infrastructure. |
| H. Partial implementation | V1 workflow already exists; shifts preserve local timezone, support overnight spans, overlap handling, server clock times, correction history, and leave review. |
| I. Missing | No confirmed functional gap from repository review; focused and database tests will be rerun. |
| J. Local policy | No HR entitlement, payroll/overtime law, disciplinary classification, biometric/GPS behavior, or legal leave balance is inferred. Shift labels remain local free text. |
| K. Proceed | Yes, verify existing implementation within its policy-neutral boundary. |

## 3. Equipment / Maintenance

| Audit item | Finding |
| --- | --- |
| A. Existing tables | The artifact contains canonical `hms.assets` and `hms.asset_maintenance`, plus shared facilities, departments, locations, suppliers, audit, users, and staff. |
| B. Migrations | `20261005_equipment_maintenance_workflow.sql` and `20261006_equipment_maintenance_verification_rework.sql` extend the canonical asset/maintenance domain and add maintenance-specific history/verification relations. |
| C. APIs/routes | Direct pages `/equipment` and `/asset-maintenance`; asset registration/search/detail/action APIs and explicit maintenance work-order, plan, inspection, technician, and action APIs. |
| D. Permissions | Existing asset/maintenance catalog codes control reads and actions; the migration does not grant roles. |
| E. UI | Asset register, scoped filters/summaries, maintenance reporting, triage/authorization/assignment/execution, verification/rework, return-to-service, and history. |
| F. Tests | Rules/API source-contract tests, migration/clean-install assertions, and a PostgreSQL-backed maintenance service workflow test. |
| G. Shared models | Existing asset, supplier, inventory/procurement, Medical Gas, ICU, facility/department/location, staff, and audit models remain canonical; no second asset master is present. |
| H. Partial implementation | Explicit versioned workflows and independent verification are implemented; equipment lifecycle is kept distinct from maintenance records. |
| I. Missing | No confirmed functional gap from repository review; focused and database tests will be rerun. |
| J. Local policy | PM intervals, calibration/inspection standards, technical thresholds, vendor, finance, and clinical-blocking rules remain unconfigured or out of scope. |
| K. Proceed | Yes, verify the existing implementation and preserve those boundaries. |

## 4. Infection Control

| Audit item | Finding |
| --- | --- |
| A. Existing tables | The pinned artifact contains related source-domain records and generic incident/public-report structures, but no canonical Infection Control case or surveillance model. The artifact is not live-database evidence. |
| B. Migrations | No Infection Control migration or canonical IPC table was found. |
| C. APIs/routes | No Infection Control application page, service, controller, API, or route exists. Related ICU, anesthesia, pre-op, newborn, laboratory, and patient APIs retain their source ownership. |
| D. Permissions | Three `infection_prevention.*` constants exist but have no IPC route use or migration/catalog/grant evidence. Constants do not prove live grants. |
| E. UI | No IPC queue, case detail, surveillance view, report, or history workspace exists. |
| F. Tests | No Infection Control workflow test suite exists. |
| G. Shared models | Infection-related fields exist in ICU, anesthesia, pre-op, and newborn workflows. Lab, clinical notes, incidents, and Housekeeping have separate owners; no approved cross-domain mapping exists. |
| H. Partial implementation | Only scattered source-domain fields and generic incident/public-report structures; these do not implement IPC. |
| I. Missing | Canonical record ownership/model, clinical definitions, access boundaries, reporting/notification behavior, retention/correction, and history requirements are unresolved. |
| J. Local policy | Clinical and hospital-governance decisions are required. Existing live-database reconciliation also stopped before connection because the configured Supabase project could not be classified as non-production. |
| K. Proceed | No domain implementation is safe yet. Preserve the existing hold; record the blocker and continue independent domains. |

## 5. Notifications

| Audit item | Finding |
| --- | --- |
| A. Existing tables | The reference artifact contains canonical `hms.notifications`; it already has recipient/account and source-domain context fields but lacked the V1 in-app recipient/read/idempotency details. |
| B. Migrations | `20261009_notifications_workflow.sql` extends the existing relation and adds notification action-request idempotency; it does not create a second generic notification engine. |
| C. APIs/routes | `/notifications`; list/detail/create, unread count, and explicit mark-read API routes. |
| D. Permissions | `notifications.read/create/update` are catalogued; migration does not grant them to roles. |
| E. UI | In-app inbox with read/unread, filters, safe optional source links, and loading/error/empty states. |
| F. Tests | Rules, validation, PostgreSQL service/RBAC workflow, clean-install assertions, and API tests. |
| G. Shared models | Existing notification table, app users/staff, organizations/facilities/departments, audit writer, auth/RBAC, and transaction helpers. |
| H. Partial implementation | In-app create/list/read is implemented; external channels and source-event integrations are absent by design. |
| I. Missing | No verified implementation gap; current domain, DB, clean-install, and build checks will be rerun. No automatic clinical event producer is assumed. |
| J. Local policy | Delivery channels, retention, clinical triggers, and role assignments are not inferred. |
| K. Proceed | Yes, verify existing in-app-only V1. |

## 6. Support

| Audit item | Finding |
| --- | --- |
| A. Existing tables | The pinned artifact and existing migrations provide shared user/staff/facility/department/audit models; the Support migration owns separate ticket, event, and action-request tables rather than reusing clinical incident ownership. |
| B. Migrations | `20261010_support_helpdesk_workflow.sql` adds Support-specific tenant-scoped ticket/history/idempotency relations. |
| C. APIs/routes | Direct `/support`; list/create, detail/history, options/assignee, and explicit lifecycle action endpoints. |
| D. Permissions | Support read/create/update/assign/resolve/close/manage catalog capabilities; no automatic role grants. |
| E. UI | Internal ticket list, create, filters, details, assignment, lifecycle actions, resolution, and history. |
| F. Tests | Rules, validation, API/source-contract, PostgreSQL workflow, and clean-install verification tests. |
| G. Shared models | Canonical users/staff, organizations/facilities/departments, shared audit, authentication/RBAC, and transaction helpers. Support remains separate from clinical incidents, QPS, IPC, and Housekeeping. |
| H. Partial implementation | Bounded internal helpdesk workflow is present; no generic workflow engine or SLA escalation is added. |
| I. Missing | No verified implementation gap; focused and database checks will be rerun. |
| J. Local policy | SLA and escalation rules are not configured or invented; requester visibility and support ownership remain bounded to the implemented support workflow. |
| K. Proceed | Yes, verify existing implementation. |

## Audit disposition

Five domain implementations can proceed to focused verification. Infection Control is the sole domain-level blocker: repository evidence does not select a safe canonical model or define the clinical/local-policy decisions needed to implement one, and the separately documented target-classification gate prevents live reconciliation. No Infection Control implementation, migration, permission grant, or navigation change is made. Other domains will be verified sequentially; completion status will be based on actual focused and PostgreSQL test runs, not this audit alone.
