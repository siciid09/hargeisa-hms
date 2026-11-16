# Emergency / ER / Triage Implementation-Readiness Audit

**Project:** `D:\backup\web\hargeisa-hospital`  
**Audit date:** 2026-09-30  
**Database target:** main Supabase project `urcwaqwiqsoiomqovxrf`, database `postgres`  
**Mode:** read-only repository review and read-only database catalog/aggregate inspection  
**Patient data:** no patient values or identifiers were read into this report.

## 1. Executive Summary

Emergency/Triage has real database tables, REST handlers, controllers, services, repositories, validation, and eight database permission codes. Each table currently has one row. The APIs use authenticated organization context and their read/update/delete queries scope through `emergency_events/triage_assessments → encounters → facilities → organizations`; related patient and staff IDs are separately checked against the authenticated organization. The repository does not contain an Emergency/Triage workspace or Emergency-named test suite.

The backend is **not ready for a production-quality Emergency workspace**. The schema is a small event/assessment record, not a complete emergency visit workflow: there is no formal status/disposition state machine, acuity values are unrestricted nullable text, no revision history, no audit-log writer calls, no creator/updater actor columns, no RLS, no cross-parent tenant constraints, and no indexes on the foreign-key/search/order fields. API changes are hard deletes, mutable in place, and validation/write checks are not wrapped in one transaction. Two nested POST routes also ignore the parent ID in the URL. The triage controller bypasses the canonical permission-code union via a cast, and its strings differ from `PERMISSIONS.TRIAGE`.

**Overall classification: D — REQUIRES DATABASE MODEL CHANGES FIRST.** A thin read/create UI can be built over the current tables, but a safe and auditable ER workflow needs a defined persisted lifecycle, disposition/identity policy, history, and referential/tenant integrity before it is exposed. Backend authorization, transaction, route-binding, audit, and test gaps must also be addressed before UI rollout.

The strongest immediate safeguards already present are parameterized SQL, Zod input validation, server-derived organization context, explicit CRUD permission guards, organization checks for patient/encounter/staff references, and paginated reads capped at 100 rows. Static review found no stable-path direct cross-organization read or write bypass in the Emergency/Triage repository queries. The main tenant risk is that the application checks and the later write are separate pool queries, while the database has no RLS or cross-parent organization guard; the request path and client-selected staff attribution also have correctness risks.

## 2. Current Emergency Architecture

| Layer | Current implementation |
|---|---|
| Database | `hms.emergency_events`, `hms.triage_assessments`; one row in each |
| API | Four route files under `src/app/api/v1`; no Emergency page/collection root route |
| Backend | Separate `src/modules/emergency-events` and `src/modules/triage-assessments` controller/service/repository/mapper/types/validation layers |
| Authorization | `requirePermission` on every handler; organization comes from authenticated context |
| UI | No ER/Emergency/Triage workspace or patient-chart integration found. “Emergency Contact” UI is only the patient's contact relationship. |
| Navigation | No Emergency/Triage entry found in `src/components/shell/navigation-config.ts`; no change made |
| Tests | No Emergency/Triage tests, fixtures, mocks, or dedicated docs found. Generic security tests exist but do not name these routes. |
| Migration source | No Emergency/Triage migration file or SQL seed was found under `database/migrations` |

Repository layering follows the normal module pattern. The implementation is isolated: searches show no calls from Emergency/Triage to admissions, nursing, observation, Laboratory, Imaging, pharmacy, billing, referrals, or bed services. Existing records are linked to encounters/patients, but that is not workflow integration.

## 3. Database Inventory

The live `hms` catalog was inspected read-only; complete Emergency/Triage columns, types, nullability, defaults, constraints, indexes, triggers, function names, and table metadata are in the JSON companion under `database.emergencySchema`. Current row counts are `emergency_events = 1` and `triage_assessments = 1`. No row values are included.

### `hms.emergency_events`

| Column | Type | Nullability/default | Meaning/relationship |
|---|---|---|---|
| `id` | uuid | NOT NULL; `gen_random_uuid()` | Primary key |
| `encounter_id` | uuid | NOT NULL | FK to `hms.encounters(id)` |
| `patient_id` | uuid | NOT NULL | FK to `hms.patients(id)` |
| `event_type` | text | NOT NULL | Required event label; unconstrained database text |
| `severity` | text | nullable | Optional free text |
| `started_at` | timestamptz | NOT NULL; `now()` | Start timestamp |
| `ended_at` | timestamptz | nullable | May be used as an implicit open/closed marker |
| `lead_staff_id` | uuid | nullable | FK to `hms.staff(id)`; API validates staff organization |
| `summary` | text | nullable | Free text |
| `outcome` | text | nullable | Free text; not a controlled disposition |
| `metadata` | jsonb | NOT NULL; `{}` | Unstructured extension field |

Constraints are the primary key and three independent FKs (`encounter_id`, `patient_id`, `lead_staff_id`). No CHECK, UNIQUE, composite patient/encounter, same-organization, or status constraint exists. The only index is the primary-key index. No Emergency-specific trigger or function exists. No direct `organization_id`, `facility_id`, `department_id`, `location_id`, `admission_id`, `created_by`, `updated_by`, `created_at`, or `updated_at` column exists.

### `hms.triage_assessments`

| Column | Type | Nullability/default | Meaning/relationship |
|---|---|---|---|
| `id` | uuid | NOT NULL; `gen_random_uuid()` | Primary key |
| `patient_id` | uuid | NOT NULL | FK to `hms.patients(id)` |
| `encounter_id` | uuid | NOT NULL | FK to `hms.encounters(id)` |
| `triage_level` | text | nullable | No acuity scale/check constraint |
| `chief_complaint` | text | nullable | Free text |
| `arrival_mode` | text | nullable | Free text |
| `assessed_by_staff_id` | uuid | nullable | FK to `hms.staff(id)`; supplied by request and only org-validated |
| `assessed_at` | timestamptz | NOT NULL; `now()` | Assessment timestamp |
| `pain_score` | numeric | nullable | No range check |
| `consciousness_level` | text | nullable | Free text |
| `notes` | text | nullable | Free text |
| `metadata` | jsonb | NOT NULL; `{}` | Unstructured extension field |

Constraints are the primary key and three independent FKs (`patient_id`, `encounter_id`, `assessed_by_staff_id`). No CHECK, UNIQUE, composite patient/encounter, same-organization, status/finalization, or revision constraint exists. The only index is the primary-key index. No Triage-specific trigger or function exists. No direct organization/facility/admission/location, creator/updater, or update timestamp is stored.

### Scope and related records

- Both records require an encounter and patient. The organization is inherited at query time through `encounters.facility_id → facilities.organization_id`; neither Emergency table stores `organization_id` or `facility_id`.
- The two patient FKs and encounter FKs are independent. The database does not guarantee that a record’s patient is the same patient attached to its encounter, or that its staff belongs to the encounter’s organization.
- Emergency/Triage has no direct admission FK. The existing `admissions.encounter_id` is unique, so an admission can be associated through the encounter. Transfers, discharges, bed assignments, departments, and locations are separate existing domains.
- The tables have no direct relation to `observations`, allergies, conditions, clinical notes, medication orders, lab orders, imaging orders, nursing tasks, billing, or referrals.
- Hargeisa has no `hms` RLS policies: the `hms` schema currently has zero RLS-enabled tables and zero policies. Tenant checks are application-layer only.
- Current safe data summary: one emergency event and one triage assessment. Aggregate field-presence counts found the existing event has severity, outcome and a lead staff reference but no ended timestamp; the assessment fields observed in the aggregate were populated. No status values exist to count.

## 4. API Inventory

| Method | Route | Handler | Permission |
|---|---|---|---|
| GET | `/api/v1/encounters/[encounterId]/emergency-events` | `searchEmergencyEventsHandler` | `emergency_events.read` |
| POST | `/api/v1/encounters/[encounterId]/emergency-events` | `createEmergencyEventHandler` | `emergency_events.create` |
| GET | `/api/v1/emergency-events/[emergencyEventId]` | `getEmergencyEventHandler` | `emergency_events.read` |
| PATCH | `/api/v1/emergency-events/[emergencyEventId]` | `updateEmergencyEventHandler` | `emergency_events.update` |
| DELETE | `/api/v1/emergency-events/[emergencyEventId]` | `deleteEmergencyEventHandler` | `emergency_events.delete` |
| GET | `/api/v1/patients/[patientId]/triage-assessments` | `searchTriageAssessmentsHandler` | `triage_assessments.read` |
| POST | `/api/v1/patients/[patientId]/triage-assessments` | `createTriageAssessmentHandler` | `triage_assessments.create` |
| GET | `/api/v1/triage-assessments/[triageAssessmentId]` | `getTriageAssessmentHandler` | `triage_assessments.read` |
| PATCH | `/api/v1/triage-assessments/[triageAssessmentId]` | `updateTriageAssessmentHandler` | `triage_assessments.update` |
| DELETE | `/api/v1/triage-assessments/[triageAssessmentId]` | `deleteTriageAssessmentHandler` | `triage_assessments.delete` |

No root Emergency list endpoint exists. The nested collection GETs bind/check the parent ID. The nested POSTs do not: the encounter route calls `createEmergencyEventHandler(req)` without its `encounterId`; the patient route calls `createTriageAssessmentHandler(req)` without its `patientId`. The body can therefore name another same-organization encounter/patient than the URL. Service checks still validate that body IDs exist in the authenticated organization and match each other, so this is a route-binding defect, not a statically confirmed cross-organization bypass.

## 5. Service / Repository Inventory

Each domain has six files:

- `src/modules/emergency-events/emergency-event.controller.ts`
- `src/modules/emergency-events/emergency-event.service.ts`
- `src/modules/emergency-events/emergency-event.repository.ts`
- `src/modules/emergency-events/emergency-event.validation.ts`
- `src/modules/emergency-events/emergency-event.mapper.ts`
- `src/modules/emergency-events/emergency-event.types.ts`
- `src/modules/triage-assessments/triage-assessment.controller.ts`
- `src/modules/triage-assessments/triage-assessment.service.ts`
- `src/modules/triage-assessments/triage-assessment.repository.ts`
- `src/modules/triage-assessments/triage-assessment.validation.ts`
- `src/modules/triage-assessments/triage-assessment.mapper.ts`
- `src/modules/triage-assessments/triage-assessment.types.ts`

Repositories use parameterized SQL and explicit selected columns. Search endpoints accept page and limit, default to 20 and cap at 100, filter and paginate in SQL, sort newest first, and use a window count. Dynamic WHERE fragments are chosen from fixed source strings; values are parameterized. Update columns are mapped through fixed field maps. No Emergency/Triage query uses `SELECT *` or interpolates a user-controlled SQL identifier.

Service code validates related patient, encounter, encounter/patient equality, and assigned staff membership before create/update. Reads, updates, and deletes scope through the encounter’s facility organization. However, each repository call uses the shared `query()` helper, which acquires/releases a pool connection per statement. Related-record checks and the later INSERT/UPDATE are not one transaction; a parent relationship can change between check and write. There is no idempotency key or duplicate submission guard.

## 6. Permission Inventory

### Database catalog and current role grants

The main database currently contains these eight Emergency/Triage permission codes:

- `emergency_events.read`
- `emergency_events.create`
- `emergency_events.update`
- `emergency_events.delete`
- `triage_assessments.read`
- `triage_assessments.create`
- `triage_assessments.update`
- `triage_assessments.delete`

Read-only role-permission inspection found all eight assigned to **Test Hospital B’s `b-admin` role** and zero assigned to any Hargeisa role. The Test Hospital organization has no roles. The permission catalog is global (no organization column); assignments attach to roles, and roles are organization-scoped. No role assignment or permission was changed.

### Source/catalog drift

`src/lib/permission-codes.ts:213-223` defines `PERMISSIONS.TRIAGE` as `triage.read`, `triage.create`, `triage.update` (and has no DELETE constant). The actual database catalog contains `triage_assessments.*` codes and no `triage.*` codes. The triage controller hard-codes `triage_assessments.*` and casts arbitrary strings to `RequiredPermission` in a helper, bypassing the canonical `PermissionCode` type. Current controller strings match the database, but constants, type checking, and catalog are inconsistent. Emergency controller strings match `PERMISSIONS.EMERGENCY_EVENTS`.

## 7. Organization Isolation Analysis

### Protections present

- `src/lib/auth.ts` verifies the bearer JWT, resolves the active user/role from database assignments, derives `organizationId` from `staff.organization_id`, and only accepts `X-Organization-Id` when it matches a real UUID and an active organization assignment. JWT metadata and request-body organization IDs are not authoritative.
- Every Emergency/Triage controller requires a permission before calling a service. The service receives `auth.organizationId`; it does not receive an organization ID from the body.
- Direct patient checks use `patients.id = $id AND organization_id = $authOrg`.
- Encounter checks join `encounters → facilities` and require `facilities.organization_id = $authOrg`.
- Encounter/patient checks require both the encounter ID and patient ID plus facility organization.
- Staff checks require `staff.id = $id AND staff.organization_id = $authOrg`.
- Individual event/assessment reads, updates and deletes join to the encounter/facility and filter by authenticated organization. Collection queries filter by facility organization in SQL before returning results.
- SQL values are parameterized; dynamic conditions use constant clauses.

### Findings and limits

Static review found no ordinary cross-organization ID-only lookup in these repositories. A foreign-organization patient, encounter, or staff ID submitted through create/update should fail the service checks; a foreign-organization event/assessment ID should return not found because the scoped query returns no row. Wrong patient/encounter pairings are checked in service code.

Tenant safety is not database-enforced: there is no RLS, organization column, composite same-patient/encounter FK, or trigger on these tables. The check-then-write flow spans independent pool queries. A concurrent change to an encounter’s facility/patient or related staff’s organization between validation and INSERT/UPDATE is not protected by a shared transaction or database guard. This is a race/hardening risk; no exploit or concurrent write was attempted.

`POST /encounters/[encounterId]/emergency-events` and `POST /patients/[patientId]/triage-assessments` ignore the path parent for creation. This permits an authorized same-organization caller to submit the wrong parent relative to the URL; service-level checks keep the record within the caller’s organization, but the route contract is not enforced.

No authenticated cross-organization runtime request was performed. Static query analysis is not a runtime penetration test.

## 8. Authentication / Authorization Analysis

All GET, POST, PATCH and DELETE handlers call `requirePermission`; reads and mutations do not bypass permission checks. Authentication derives the actor’s organization from active app-user/staff/role assignments. Authorization checks `hms.role_permissions` for the requested code, active role/user-role assignments, organization match, and any requested facility/department scope. There is no generic Administrator bypass in `checkPermissionService`; an Administrator must hold the explicit code.

`getAuthContext` exposes the Supabase auth user ID, organization and role metadata, not the current HMS staff ID. Emergency/Triage controllers then pass only `auth.organizationId` to their services and discard authenticated user identity for the domain write. `leadStaffId` and `assessedByStaffId` are request fields. Services verify only that the selected staff record belongs to the organization; they do not verify that it is the authenticated actor or that the person holds an emergency/triage clinical role. Thus a permitted user can attribute the lead/assessor field to another staff member in the same organization. This is attribution spoofing, though it does not let the caller impersonate that person for authentication or permission checks.

Create handlers parse JSON before calling `requirePermission`; they perform no database access before authorization. Malformed unauthenticated JSON may fail parsing before returning 401/403, but no data is queried. Other reads/mutations authorize before service calls. An unauthorized request can’t reach repository logic through these handlers.

## 9. Emergency Workflow Analysis

Labels use exactly the requested meanings: EXISTS, PARTIAL, MISSING, SHOULD REUSE EXISTING DOMAIN, REQUIRES NEW DOMAIN MODEL.

| Capability | Finding |
|---|---|
| Arrival/registration | MISSING — no ER arrival/intake workflow or queue |
| Emergency event creation | PARTIAL — API creates an event only when patient and encounter already exist |
| Walk-in patient | MISSING in Emergency; SHOULD REUSE EXISTING DOMAIN for ordinary patient registration and encounter creation |
| Existing patient lookup | SHOULD REUSE EXISTING DOMAIN — patient/clinical search exists; not connected to Emergency |
| Unknown/unidentified patient | MISSING — both API and tables require patient and encounter UUIDs; no unidentified-patient workflow/flag is present |
| Triage | PARTIAL — CRUD record API; no workflow states, UI, or history |
| Acuity/priority | PARTIAL — nullable free-text severity/triage_level, no defined scale/validation |
| Vital signs | SHOULD REUSE EXISTING DOMAIN — `observations`; no direct triage measurements or Emergency integration |
| Chief complaint | EXISTS as optional triage text |
| Initial assessment | PARTIAL — optional `notes` and fields; no structured assessment protocol/state |
| Allergy/condition visibility | SHOULD REUSE EXISTING DOMAIN — existing allergies/conditions and patient chart; no Emergency query |
| Immediate interventions | MISSING in Emergency; future workflow may use existing orders/clinical notes/nursing after model/policy design |
| Provider assignment | PARTIAL — `lead_staff_id` references generic staff, not provider eligibility/assignment workflow |
| Emergency encounter | SHOULD REUSE EXISTING DOMAIN — encounter is required and must be created elsewhere first |
| Observation/monitoring | SHOULD REUSE EXISTING DOMAIN — observations and nursing; no ER monitoring queue or service call |
| Orders | SHOULD REUSE EXISTING DOMAIN — no Emergency order model found |
| Laboratory orders | SHOULD REUSE EXISTING DOMAIN — Laboratory APIs; Emergency does not invoke them |
| Radiology orders | SHOULD REUSE EXISTING DOMAIN — Imaging APIs; Emergency does not invoke them |
| Medication/pharmacy | SHOULD REUSE EXISTING DOMAIN — medication request/dispense APIs; Emergency does not invoke them |
| Nursing workflow | SHOULD REUSE EXISTING DOMAIN — Nursing workspace/services; no Emergency integration |
| Bed assignment | SHOULD REUSE EXISTING DOMAIN — wards/rooms/beds/bed assignments; no Emergency integration |
| Admission | SHOULD REUSE EXISTING DOMAIN — Admission API links by encounter; no Emergency service call |
| Transfer | SHOULD REUSE EXISTING DOMAIN — transfer workflow; no Emergency service call |
| Discharge | SHOULD REUSE EXISTING DOMAIN — encounter/admission discharge disposition; Emergency has no dedicated flow |
| Referral | SHOULD REUSE EXISTING DOMAIN — existing referral domain; no Emergency integration |
| Left without being seen / against advice | MISSING as a controlled disposition. `outcome` free text is not a workflow |
| Death/deceased | SHOULD REUSE EXISTING DOMAIN for patient deceased state; Emergency has no event/disposition workflow |
| Emergency event closure | PARTIAL — optional `ended_at`/`outcome` can be patched; no explicit terminal state, guard or audit |
| Audit trail | MISSING — neither module writes audit events or keeps revisions |

## 10. Triage Workflow Analysis

`triage_assessments` stores patient, encounter, free-text triage level, chief complaint, arrival mode, staff reference, assessed time, numeric pain score, free-text consciousness level, notes, and metadata. The service supports create/list/get/update/delete; the list is filterable and paginated.

- There is no triage status, acuity scale, finalization/lock, reassessment event type, revision/version table, correction reason, or history API.
- Multiple assessment rows per encounter are structurally allowed because there is no unique constraint. This can represent reassessments only as separate creates; the API also permits mutating or hard-deleting any existing assessment, so it is not an append-only history.
- `pain_score` accepts any finite number in Zod and the database has no range CHECK. Text acuity/arrival/consciousness values are optional and unconstrained beyond length in request validation.
- `assessed_by_staff_id` can be selected/changed by the client to any existing staff member in the same organization. The current authenticated user is not derived into it.
- `assessed_at` defaults to now in the database and the service also supplies now on create if omitted; update allows changing it without history or lock.
- The service checks patient and encounter organization and that the encounter belongs to the patient. The database only has independent FKs, so direct SQL and check/write races can violate the pairing.
- The patient-scoped GET checks that an optional query patient matches the route. Its POST handler ignores the route patient ID and trusts a separately validated body patient ID.
- Compared with Nursing, there are no revision ledgers or transactional correction workflows; compared with Laboratory/Radiology, there is no status workflow, immutable result/report version history, or mature workflow test suite.

## 11. State Machine

No explicit Emergency or Triage status column or permitted transition table exists in the database or source.

| Entity | Current observable state | Operations | Forbidden/invalid transitions enforced today |
|---|---|---|---|
| Emergency event | `started_at`; `ended_at IS NULL` can be interpreted as open, otherwise ended; `outcome` is free text | Create, arbitrary partial update, hard delete | None as a formal state machine. API checks start ≤ end only when both values are present in the same payload; DB has no CHECK. |
| Triage assessment | No state field; row is simply present | Create, arbitrary partial update, hard delete | No finalization, lock, correction, or transition constraints |

The time validation has concrete gaps. Create allows `endedAt` while `startedAt` is omitted; the repository then defaults `started_at` to `now()`, which can make the saved end precede the start. Update compares only the two values supplied in that PATCH, not the merged existing/new pair, so updating one side can produce `started_at > ended_at`. Database constraints do not catch either case.

## 12. Patient / Encounter Integration

Emergency and Triage do not create duplicate patient or encounter tables. Both records directly reference existing patients and encounters; the service requires these records to exist in the authenticated organization and requires the encounter’s patient to match. Encounters require a patient and facility; `appointment_id` is nullable, so the core encounter model can represent an unscheduled encounter, but Emergency does not create it or bind its route ID on POST.

Emergency records do not link directly to appointments, admissions, transfers, discharge records, clinical notes, observations, nursing tasks, or bed assignments. These remain reusable existing domains but disconnected from the Emergency service. The encounter can have an admission through the existing unique `admissions.encounter_id`; transfer and discharge flow remains in its own modules.

An unidentified patient is not supported by the Emergency API: required `patientId`/`encounterId` UUIDs and patient table requirements force a prior patient record. If the hospital needs unknown identities, define a safe temporary-identity/merge policy in the existing patient domain rather than creating a parallel patient table.

## 13. Clinical Integration

| Existing module | Link currently present | Emergency initiation/integration |
|---|---|---|
| Laboratory | Shared patient/encounter concepts | No Emergency service call, direct FK, event, or UI integration |
| Radiology | Shared patient/encounter concepts | No Emergency service call, direct FK, event, or UI integration |
| Pharmacy/medication requests | Shared patient/encounter concepts | No Emergency service call or order linkage |
| Nursing | Shared patient/encounter concepts | No task/assessment invocation or ER queue |
| Billing | Existing encounter and finance domains | No Emergency billing call or event integration |
| Admissions | `admissions.encounter_id` can associate one admission with an encounter | Emergency does not create an admission or disposition |
| Beds/wards | Existing facility/ward/room/bed/assignment records | No Emergency bed availability or assignment call |
| Providers/staff | `lead_staff_id` references generic staff; triage assessor references staff | No provider qualification/role assignment workflow; staff ID can be chosen by caller |

The existing APIs are suitable integration targets after Emergency intake/disposition is defined; this audit found no hidden cross-module call that should be mistaken for current integration.

## 14. Auditability

Neither Emergency nor Triage controller/service imports or calls `src/modules/audit/audit.writer.ts` or another audit writer. No audit event is emitted for create, update, triage/reassessment, disposition, close, cancellation, or delete. The tables have no creator/updater actor IDs or `updated_at` fields. There are no triage revisions or Emergency event versions. DELETE routes execute physical `DELETE` statements.

This is materially behind mature patterns in Laboratory, Imaging, Nursing, Billing and Procurement, which use the shared actor-attributed writer in their workflows; Laboratory/Imaging/Nursing also have explicit version/revision structures for relevant records. The Emergency assigned-staff fields are not audit actors.

## 15. UI Readiness

No `/emergency` or `/triage` hospital page, Emergency workspace, queue component, patient chart integration, navigation item, or Emergency-specific dashboard was found. `navigation-config.ts` contains no Emergency/Triage route. Existing UI that could be composed around (not duplicated) includes:

- Patients: `src/components/modules/patient-management.tsx`, `patient-profile.tsx`, and patient pages.
- Patient chart/search: `clinical-patient-search.tsx`, `clinical-patient-record.tsx`, `/clinical/[patientId]`.
- Appointments/provider availability: `appointments-workspace.tsx` and current provider records.
- Admissions/discharge/bed workflow: `admissions-workspace.tsx`, `admission-detail.tsx`, and existing admission/bed APIs.
- Nursing: `nursing/nursing-workspace.tsx`.
- Laboratory: `laboratory-workspace.tsx` and `laboratory/*` components/API helper.
- Radiology: `radiology/radiology-workspace.tsx` and `patient-radiology-history.tsx`.
- Billing and pharmacy components if authorized and needed; do not duplicate their orders or ledgers.
- Shared shell context: `src/components/shell/hospital-shell.tsx`.

This is a proposed composition inventory only. No page, component, route or navigation change was made.

## 16. Proposed Emergency Workspace Architecture

After the backend and schema gates, a future `/emergency` route can host:

**Main workspace:** active/open emergency encounter queue, arrival/registration status, waiting for triage, acuity-sorted triage, assigned provider/team, pending disposition, admission/transfer/bed state, and a recent closed list. These require explicit persisted state and validated acuity/disposition values first; do not derive a clinical queue from arbitrary text.

**Patient/encounter workspace:** select/create through existing Patients and Encounters flows; view the existing patient chart, allergies, conditions, vitals/observations and notes; record triage and revisions; invoke existing nursing, Laboratory, Imaging and medication APIs; then reuse existing admission, bed, transfer, referral and discharge workflows. Link all child work to the same authorized patient/encounter. Avoid new patient, vitals, order, nursing, admission, bed or billing systems.

**Reuse boundaries:** shared auth/shell and permission context; patient/chart components; appointment/provider search only where operationally useful; existing observation/nursing, Lab/Imaging/Pharmacy, admission/bed/transfer/discharge modules. Emergency should orchestrate existing APIs; it should not directly mutate their tables or copy their forms/data models.

Navigation remains frozen. `/emergency` is a proposed future route only.

## 17. Role / Permission Model

### Existing roles

- Hargeisa Group Hospital: Administrator (`admin`), Billing Officer, Cashier, Senior Doctor (`doctor`), Finance Manager, Laboratory Technician, Laboratory Verifier, Nurse.
- Test Hospital B: Org B Administrator (`b-admin`).
- Test Hospital: no role rows were observed.
- No Emergency Physician or Triage Nurse role exists in the current role inventory; do not assume one exists.

### Current Emergency/Triage grants

- Hargeisa: none of the eight Emergency/Triage codes are granted to any role. With current `requirePermission` behavior, Hargeisa users are expected to receive 403 on these handlers; this expectation is inferred from role grant data and static code, not a runtime request.
- Test Hospital B: `b-admin` has all four `emergency_events.*` and all four `triage_assessments.*` codes.
- No Administrator override exists; grants are explicit.

### Future least-privilege boundaries

First reconcile the `TRIAGE` constant and controller/catalog names. Decide which existing roles, if any, receive read, arrival/event create/update, triage create/reassess, clinician disposition, and administrative correction permissions. Do not grant clinical delete merely because a `delete` code exists; record corrections/voids with reason and history instead. If role distinctions are required, create them only through an approved organization-scoped RBAC design. Laboratory/Radiology/Nursing roles are not automatically Emergency roles.

## 18. Cross-Organization Test Plan

This plan was **not executed**. It separates source-level assertions, database integration and authenticated runtime checks.

| Test layer | Safe future coverage |
|---|---|
| Static/unit | Assert every repository read/update/delete is parent-org-scoped; body `organizationId`/`facilityId` is never authoritative; path encounter/patient must equal body reference; encounter/patient pair must match; actor fields derive from authenticated staff; every route has the intended permission; time and triage bounds/transitions are rejected; SQL fields remain whitelist/parameterized. |
| Database integration | In a disposable isolated database, verify FKs and tenant guards reject an event/assessment whose patient, encounter, or staff belong to different organizations; test indexes, revision/audit writes, transaction rollback and simultaneous duplicate submits using synthetic non-PHI fixtures. Never run these writes on the main project. |
| Authenticated runtime | With two dedicated synthetic users from Org A/B, test own-org GET/list/create/update/close and cross-org event/assessment IDs, wrong patient/encounter/facility IDs, unauthorized role, forged actor IDs, malformed/absent/expired bearer token, and wrong `X-Organization-Id`. Expect no cross-org data in success or error bodies. Test role permissions after explicit approval only. |
| Browser/UI | Log in as permitted synthetic clinical and read-only roles for both orgs; verify list/detail/triage/disposition actions and that switching org changes scope. Do not claim this audit performed browser verification. |

Never use actual patient rows as cross-org test fixtures. Prepare/deploy fixtures only in a disposable environment and clean them there.

## 19. Data Safety Analysis

| Property | Static finding |
|---|---|
| Atomicity | A single SQL statement is atomic, but service scope checks and the subsequent write use separate `query()` calls/connections; the full create/update is not transactional. |
| Idempotency | No request/idempotency key or deduplication constraint; repeated POST can create duplicate events and triage rows. |
| State guards | No state machine; patch can rewrite assessment/event fields. |
| Cross-tenant references | API services check organization and patient/encounter match; database FKs do not enforce same-organization/same-patient pairing. Check/write race remains. |
| Actor spoofing | Authenticated actor is used for authorization, but client-supplied `leadStaffId`/`assessedByStaffId` can name another same-org staff member. |
| Deletion | Both DELETE endpoints physically delete clinical records; no audit/version preservation. |
| SQL injection | No issue found in inspected repository SQL: values parameterized and dynamic field/condition names source-whitelisted. |
| Concurrent changes | No `FOR UPDATE`, optimistic version token, transaction, or uniqueness/idempotency guard. Concurrent edits can overwrite each other. |
| Validation | Zod validates UUIDs, text lengths and timestamps; no pain-score range/controlled acuity values; event time cross-field update checks are incomplete. Database lacks matching CHECKs. |

No concurrent test or write was performed.

## 20. Migration Readiness

**Is the schema sufficient?** It is sufficient for a basic list and CRUD prototype of encounters already registered as Emergency events and triage assessments. It is not sufficient for a production-quality ER workspace with explicit queues, disposition, reassessment history, correction audit, unidentified-patient policy and enforceable relationship integrity.

**Migration likely required before production-quality UI:** yes. No current Emergency/Triage migration is in `database/migrations`, despite the objects existing in the live schema. Proposed schema work must be specified and reviewed before implementation; no SQL was drafted or applied in this audit.

Potential migration design items, subject to approved workflow semantics:

1. Persist controlled Emergency lifecycle/closure/disposition data rather than infer state from free-text outcome and nullable end time; coordinate encounter admission/discharge status instead of duplicating them.
2. Persist a defined triage acuity/assessment state, correction/reassessment history or version ledger, correction reason, and server-derived actor attribution. Existing `audit_logs` may record action history; decide whether a dedicated triage revision table is needed for reconstructing prior clinical values.
3. Add database-level integrity for patient↔encounter and organization consistency (composite constraints where the current parent schema permits them, otherwise a scoped trigger/guard), including lead/assessor staff ownership.
4. Add indexes for encounter joins and common queue ordering/filtering, at minimum evaluate `(encounter_id, started_at)` for emergency events and `(encounter_id, assessed_at)` for triage; add patient/acuity/status indexes only after the chosen query model is fixed.
5. Define unidentified-patient handling in the existing patient identity model if required; do not create a second patient table.

Do not add duplicate `organization_id` blindly: current scope is inherited from encounter→facility. The design must keep it consistent and enforceable. A full declarative baseline schema is absent from the repository, so migration baseline/replay strategy must also be addressed before relying on a new migration in clean environments.

## 21. Test Coverage

Repository search found no Emergency/Triage test file, test fixture, mock, or seed. `tests/phase6-authenticated-security.integration.cjs` exists as a general security suite but does not mention these routes or tables. The only test match for the word “Emergency” outside the two implementation modules is patient emergency-contact UI coverage; it is not an ER test.

Missing named coverage: unit validation/state tests; controller/API authorization tests for each method; database FKs/tenant tests; audit and revision tests; cross-organization tests; concurrency/idempotency tests; browser/UI tests. Mature nearby suites include `tests/laboratory-workflow.test.mjs`, `tests/radiology-workflow.test.mjs`, `tests/nursing-workflow.test.mjs`, billing/procurement database and rules tests. None were executed in this audit.

## 22. Comparison With Mature HMS Modules

| Pattern | Emergency/Triage now | Mature-module pattern to reuse |
|---|---|---|
| Auth | Uses `requirePermission`; passes authenticated organization | Keep server-derived organization and standard auth guard |
| Permission typing | Raw strings and cast; Triage codes drift from shared constants | Import canonical `PERMISSIONS`; avoid type escape casts; keep source/catalog/migrations aligned |
| Organization scoping | Good SQL joins/filters; no RLS or DB guard; precheck/write separate | Scoped repositories plus single transaction and DB invariants where required |
| Validation | Zod; weak free-text state/acuity and no pain range; partial timestamp check | Workflow-specific schemas/rules with allowed transitions and invariant checks |
| Transactions | None across validation/mutation/audit | `transaction(client)` patterns in Billing/Procurement and transactional nursing operations |
| Actor attribution | Client-selectable staff references; no creator/updater | Shared audit writer actor resolution; Nursing records server-derived app user/staff IDs |
| Audit/history | None | Shared `audit.writer.ts`; Lab/Imaging versions and Nursing revision ledgers |
| Pagination | Page/limit defaults and max 100 | Retain; fix empty-page total if needed and add queue indexes |
| Error handling | Shared `successResponse` / `errorResponse`; scoped not-found results | Retain consistent response envelope and avoid existence leakage |
| Tests | None dedicated | Add domain rule, API, DB and cross-org suites modeled on Lab/Radiology/Nursing/Billing/Procurement |

## 23. Hard-Coded Business Data Findings

No hard-coded facility, department, ward, unit, staff name, organization UUID, patient ID, or currency was found in Emergency/Triage source. Permission strings and length limits are authorization/validation constants, not hospital-specific data.

The Emergency/Triage acuity-like fields (`severity`, `triageLevel`, `arrivalMode`, `consciousnessLevel`) are not hard-coded lists; they are nullable/free-text values. This avoids embedded hospital names but creates inconsistent acuity and arrival categories. Define an approved clinical taxonomy/configuration before queue logic or reporting depends on them.

## 24. Duplication Audit

No duplicate patient, encounter, appointment, admission, transfer, discharge, bed, ward, department, facility, observation, clinical-note, nursing-task, medication, Lab-order, Imaging-order, billing, payment, audit or permission table was found in Emergency/Triage. It references existing patients and encounters and generic staff. Its two tables are distinct event/triage records, not duplicates of those core domains.

Keep those concepts in their current modules. Emergency should orchestrate via existing APIs and stable encounter IDs; it should not directly recreate vitals, order, admission, bed, payment or audit ledgers.

## 25. Performance / Query Audit

- No `SELECT *`; selected columns are explicit.
- Lists are filtered by organization in SQL and capped at 100. This avoids unbounded collection reads.
- No returned-row N+1 query was found. Searches may issue up to three related-ID prechecks and then one list query, a fixed number independent of page size.
- Both tables have only a primary-key index. The repositories join/filter/order by `encounter_id`, `patient_id`, `started_at`/`assessed_at`, event type/severity, triage level, arrival mode and assessor. The foreign-key columns have no indexes. Queue/list joins and sorting may degrade as rows grow.
- `q` uses leading-wildcard `ILIKE` on free text without a trigram index; it can require a scan. Consider only after query design and expected scale are agreed.
- `COUNT(*) OVER()` returns total only when the requested page has at least one row; a page offset beyond the last row reports total 0 even if earlier pages contain records.
- Search prechecks validate scope before the list query, but no EXPLAIN/ANALYZE or production query plan was run. Current table row counts are one each, so no current latency conclusion is possible.

## 26. Missing Capabilities

Missing before a production-quality Emergency workspace: arrival/registration and ER queue; safe unknown-patient policy; controlled acuity and triage transitions; reassessment/version history; disposition/left-without-being-seen workflow; provider/team assignment rules; triage vital/observation integration; clinical order orchestration; admission/transfer/bed/discharge integration; actor-attributed audit; prohibition/retention policy for deletion; transactional scope checks; database relationship/tenant constraints; query indexes; Hargeisa role grants; canonical permission consistency; route parent binding; Emergency/Triage tests; UI and navigation decision.

Existing schemas/services for core modules mean most are integration gaps, not requests for duplicate domain models.

## 27. Risks

1. **Clinical record integrity:** hard deletes and in-place edits can erase/change triage and Emergency facts without history.
2. **Tenant enforcement:** no RLS and no DB-level same-organization/patient relationship constraint; check-then-write races remain.
3. **Attribution:** client can select another same-organization staff ID as assessor/lead; no immutable actual actor recorded.
4. **Authorization drift:** Triage constants, controller strings, and catalog names differ; type casts hide the mismatch. Hargeisa has no current grants; Test Hospital B administrator has all Emergency/Triage CRUD grants, including delete.
5. **Route integrity:** nested POST path IDs are ignored, allowing same-org mismatched parent submissions.
6. **Workflow/data quality:** no acuity scale or status machine; incomplete timestamp validation; no pain-score bounds.
7. **Reproducibility/performance:** Emergency schema has no checked-in migration; hot join/sort columns have no indexes.

## 28. Readiness Classification

## D — REQUIRES DATABASE MODEL CHANGES FIRST

The existing tables can support a prototype over pre-created patient/encounter records, but not the requested production-quality operational workspace with safe triage reassessment, formal disposition/closure, unknown-patient policy, preserved corrections, actor attribution, database-enforced parent consistency, and indexed queue queries. Security/backend changes are also required. A UI-first implementation would encode implicit text/timestamp conventions and make later migration harder.

This is a static/database-structure readiness conclusion. No API exploit test, authenticated request, browser test, or write operation was performed.

## 29. Recommended Implementation Plan

### Phase 0 — Workflow and security contract

- **Files:** no source file until approved; document state/acuity/disposition, unknown-patient, reassessment, actor, retention and role rules.
- **DB objects:** choose persisted states/history/integrity strategy from existing schema.
- **APIs/permissions/audit/tests:** specify each action’s actor, permission, audit record, and expected cross-org result.
- **Dependency/risk:** required before DDL; prevent clinical semantics being guessed in UI code.

### Phase 1 — Versioned schema migration

- **Likely files:** one new reviewed SQL migration in `database/migrations/` after baseline strategy is established.
- **Objects:** explicit Emergency lifecycle/disposition, triage correction/reassessment history or equivalent, same-patient/same-organization safeguards, staff ownership guard, indexes for queue joins/order. Exact DDL follows Phase 0.
- **Permissions:** no grant changes in this phase unless separately approved.
- **Audit/tests:** DB checks for invalid cross-parent links, constraints, indexes, upgrade/replay and rollback in a disposable database.
- **Risk:** base DDL is absent from the current repo; establish migration ordering/baseline first.

### Phase 2 — Backend authorization and transactional workflow

- **Likely files:** both controllers, services, repositories, validation/types/mappers; `src/lib/permission-codes.ts`; both nested route handlers; shared audit writer integration.
- **Objects/APIs:** bind route parent IDs to payload or derive the parent; run related-record checks and mutations in one transaction; reject cross-org actor references; enforce transitions; replace hard delete with auditable correction/void policy; derive actual actor from authenticated user/staff.
- **Permissions:** reconcile `triage.*` versus `triage_assessments.*`, include delete policy or remove use, keep all assignments organization-scoped and explicit.
- **Audit:** audit create/update/reassessment/disposition/close/correction with authenticated actor and reason in same transaction.
- **Tests:** unit/service/controller and disposable DB tests, including transaction rollback and concurrency.

### Phase 3 — API/security verification

- **Files:** new Emergency/Triage API and repository tests; existing authenticated security test harness only after review.
- **Tests:** full CRUD/read role matrix, route binding, query scoping, actor spoof, facility/patient/encounter/event/assessment ID cases, unauthenticated/expired token, two-organization negative/positive cases.
- **Dependency:** phases 1–2 must land in disposable environment first.

### Phase 4 — Emergency workspace

- **Likely files:** new `/emergency` page and dedicated workspace/components; no navigation until owner releases the freeze.
- **Reuse:** shared shell, patient/chart, existing encounter, observations/nursing, Lab, Imaging, Pharmacy, admissions, beds, transfers, referrals, discharge.
- **API:** use scoped Emergency/Triage and existing module APIs; do not write other module tables directly.
- **Audit/tests:** component tests for queue sorting, permissions, empty/error states and actions.

### Phase 5 — Disposition and clinical integrations

- **APIs:** connect existing admission, bed assignment, transfer, discharge, referral, observation/nursing, Laboratory, Imaging and medication workflows via their APIs.
- **Risk:** coordinate clinical order ownership and avoid duplicate writes/independent statuses.
- **Tests:** integration around same patient/encounter, same organization, workflow transaction boundaries.

### Phase 6 — Authenticated cross-organization and browser verification

- **Environments:** disposable data and dedicated test users only.
- **Tests:** Org A/Org B cross-read/write, wrong IDs, role matrix, denied delete, audit actor/history; browser as permitted and read-only roles in both orgs.
- **Production:** no test or synthetic patient records.

## 30. Exact Next Step

Before coding, approve a one-page Emergency/Triage workflow contract defining: acuity vocabulary, event states and terminal dispositions, whether unknown patients are supported and how they merge into the existing patient model, append-only reassessment/correction history, actual actor attribution, delete/void retention, and which existing roles may perform each action. Use that contract to draft and review the first versioned schema migration and its disposable-database tests. Do not create the Emergency UI or navigation entry before the schema and backend security gates pass.

## 31. Exact Execution Report

SOURCE CHANGES: 0  
DATABASE WRITES: 0  
MIGRATIONS CHANGED: 0  
PERMISSIONS CHANGED: 0  
NAVIGATION CHANGED: 0  
UI CHANGED: 0  
DEPENDENCIES CHANGED: 0  
TESTS EXECUTED: no  
TYPECHECK EXECUTED: no  
LINT EXECUTED: no  
BUILD EXECUTED: no  
BROWSER VERIFICATION: no  
AUTHENTICATED CROSS-ORG RUNTIME: no

The only files created were the two requested audit reports. Database access was limited to read-only catalog and aggregate permission/count queries in a transaction marked READ ONLY.
