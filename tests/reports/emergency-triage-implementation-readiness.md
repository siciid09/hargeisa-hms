# Emergency/Triage Implementation Readiness Verification

**Verification date:** 2026-09-30  
**Mode:** Repository inspection plus attempted read-only database catalog verification. No tests were run.  
**Source documents:** `tests/reports/emergency-triage-readiness-audit.md` and `tests/reports/emergency-triage-workflow-contract.md`  
**Decision scope:** Technical readiness only. Clinical decision remains pending.

## 1. Executive Summary

**Final classification: BLOCKED — TECHNICAL PREREQUISITE(S).**

The codebase has reusable PostgreSQL transaction, row-locking, audit, correction-history, permission, and disposable-test patterns. The shared `transaction(callback)` helper and `writeAuditEvent(client, event)` can put Emergency/Triage writes and audit rows in one transaction. Billing, Procurement, Laboratory, Radiology, Nursing, Admissions, Transfers, Discharges, and Bed Assignments demonstrate parts of the desired design.

The repository is not ready for a safe Emergency/Triage migration implementation yet:

- There is no full, versioned base-schema migration or clean replay process. The checked-in migration inventory has 24 files while the last read-only schema inventory records 199 live `hms` tables. The existing replica fixture explicitly says it is not a full schema baseline.
- The current Emergency/Triage records have no controlled lifecycle, disposition, finalization, correction/reassessment history, actor attribution, version/concurrency guard, idempotency, or enforceable patient/encounter/tenant consistency. Their DELETE handlers physically remove rows.
- The patient domain can register and search patients and store identifiers, but it has no explicit provisional/unknown identity state and no patient merge/reconciliation workflow. A `merged_into_patient_id` column alone is not a merge operation.
- `AuthContext` provides the authenticated Supabase user and organization, not an app-user/staff identity. Reusable actor resolvers exist, but the helper does not check `staff.employment_status`; current Emergency/Triage services discard the authenticated actor and accept client-selected assessor/lead staff IDs.
- Admissions, Transfers, Discharges, and Bed Assignments open their own transactions rather than accepting the caller’s transaction client. Referrals use individual `query()` calls and have no shared transaction or audit-writer call. Emergency cannot treat those operations as one atomic workflow today.
- The current Emergency/Triage integration test infrastructure is not a complete replay of the live HMS schema. A disposable project reset/fixture pattern exists, but must be paired with an accurate schema baseline before Emergency DDL can be meaningfully tested.
- The requested fresh read-only PostgreSQL catalog check did not connect: the sandbox returned `EACCES`/`AggregateError` before authentication or SQL. Live schema, permission grants, and migration metadata were therefore not reverified in this turn. The report distinguishes these from the last read-only snapshot.

The workflow contract’s triage vocabulary, terminal disposition requirements, unknown-patient policy, correction/retention policy, and role matrix remain owner decisions. **Technical verification only; clinical decision remains pending.**

## 2. Verification Scope

Inspected the source documents, patient/auth/audit/database modules, Emergency/Triage controllers/services/repositories/routes, migration directory and package configuration, integration domains, permission constants, and test fixtures/conventions. No source, database, migration, UI, navigation, or permission changes were made. No tests or build/check commands were run.

### Database evidence limitation

The configured main-project URL was read in memory only. A one-time metadata-only query was attempted with TLS certificate verification and `BEGIN TRANSACTION READ ONLY`; the connection failed at the network layer with `EACCES`/`AggregateError`. No SQL statement ran, and no credentials or URL were printed. This is **NOT VERIFIED in this turn**, not a PostgreSQL authentication failure.

The last recorded catalog snapshot is `tests/reports/hms-domain-architecture-audit.json` (`auditDate: 2026-09-30`, project ref `urcwaqwiqsoiomqovxrf`). It reports 199 `hms` tables and records the schemas, columns, constraints, and indexes cited below. Those are **last-snapshot facts**, not a fresh live query in this turn. The completed Emergency audit also records its own read-only schema inspection. Current permission grants below are likewise from that completed audit snapshot and were not re-read live here.

## 3. Patient Identity Findings

**Overall: FOUNDATION ONLY.** Patient registration, scoped search, identifiers, and demographic correction exist. Provisional identity, duplicate review, and merge/reconciliation do not.

| Requirement | Finding and evidence |
|---|---|
| Patient table/schema | Last catalog snapshot: `hms.patients` has `id`, `organization_id`, `medical_record_number`, `first_name`, optional demographic fields, `status`, `merged_into_patient_id`, `metadata`, `created_at`, and `updated_at`. `hms.patient_identifiers` stores patient ID, identifier type/value, issuer, validity dates, primary/active flags. See `tests/reports/hms-domain-architecture-audit.json` → `database.schemaCatalog.columns/constraints/indexes`. Fresh live verification was blocked as stated in section 2. |
| Required patient fields | `src/modules/patients/patient.validation.ts` defines `CreatePatientManagementSchema` from `PatientManagementWriteSchema`; `first_name` is required and non-empty. `patient.service.ts:19-26` generates an ordinary organization MRN through `hms.number_sequences`; other management demographics are optional. No registration field distinguishes a temporary identity. |
| Unknown/unidentified patient | **MISSING.** No `is_unknown`, provisional/identity status, temporary-MRN type, or unidentified-patient workflow appears in patient validation, service, repository, API, or the audited schema. The registration flow always emits an ordinary MRN and active patient. Although optional demographics allow blanks, a required `first_name` plus no provisional marker cannot safely represent unknown identity. A literal placeholder could technically pass validation, but it would not carry safe identity semantics. |
| Alias/MRN/external identifier | MRN is generated by `PatientService.registerPatient` via `generateSequenceNumber(..., 'MRN', client)` (`patient.service.ts:19-26`; `patient.repository.ts:44-56`). Identifier storage/API exists (`patient-identifier.service.ts`; `GET/POST /api/v1/patients/[patientId]/identifiers`). No alias or provisional identifier policy was found. |
| Patient search | `GET /api/v1/patients` and `GET /api/v1/patients/search` call `patientController.searchPatients`. `patient.repository.ts` searches same-organization MRN, first/middle/last/preferred name, and active contact values; it does not search `patient_identifiers`. Search is a lookup foundation, not duplicate detection. |
| Duplicate detection | **MISSING.** No duplicate scoring, registration block/warning, candidate-match workflow, or duplicate review service/API was found. |
| Patient merge/reconciliation | **MISSING.** `merged_into_patient_id` exists in `PatientSchema` and the database snapshot, but `patient.service.ts` only initializes it to null; no merge function, route, transactional reference migration, alias resolution, cycle check, or merge audit workflow was found. The field is not exposed through the management update allowlist. |
| Patient creation and correction | Creation is `POST /api/v1/patients`; `PatientService.registerPatient` writes MRN, patient, optional contacts/address/related person, and audit log in one transaction. Demographic correction is `PATCH /api/v1/patients/[patientId]`; `updatePatient` stores old/new values in the same transaction. This is partial identity correction, not identity reconciliation. Identifier service only adds/lists identifiers; no identifier correction/deactivation endpoint was found in this service. |
| Permissions | `src/lib/permission-codes.ts` has only `patients.read/create/update/delete`. No separate identity-verify, duplicate-review, or patient-merge permission was found. The last permission snapshot likewise contains no identity-merge code. |
| Audit/history | Registration and demographic update insert `hms.audit_logs` old/new values through `PatientRepository.writePatientAuditLog` inside the patient transaction (`patient.repository.ts:119-127`; `patient.service.ts:19-95, 134-161`). This records actor app-user, organization, action, patient, old/new values and DB-default timestamp. No merge/reconciliation history exists. |

**Implementation implication:** No new patient system is needed. If unknown identities are approved for the first release, the existing Patients domain needs an additive, explicit provisional identity representation plus a safe registration/search/reconciliation workflow. If the owner defers unknown patients, Emergency intake must require an identified existing/new patient registered through Patients. Do not infer a merge from `merged_into_patient_id` alone.

## 4. User → Staff → Organization Findings

### Relationship verified in source and last catalog snapshot

```text
Supabase Auth JWT `sub`
  -> hms.app_users.auth_user_id
  -> hms.app_users.id
  -> hms.staff.user_id
  -> hms.staff.organization_id
  -> hms.organizations.id
```

- `src/lib/auth.ts:6-13, 43-82` verifies the JWT, then joins `app_users` to `staff`, `user_roles`, `roles`, and `organizations`. It requires an active app user, active user-role link, active role, and matching role/staff organization (or global role). Organization is derived from `staff.organization_id`; a matching `X-Organization-Id` can narrow it. Body/JWT metadata is not authoritative.
- The last catalog snapshot has `app_users.auth_user_id` nullable and unique, `app_users.status` default `active`; `staff.user_id` nullable, FK to `app_users`, and unique (`staff_user_id_key`); `staff.organization_id` non-null FK to `organizations`; `staff.employment_status` text default `active`. Therefore a linked app user has at most one staff record in that snapshot. A staff record may be unlinked because `staff.user_id` is nullable.
- `staff` has `employment_status`, professional title, license number/expiry, and department assignments; role permissions live in `user_roles -> roles -> role_permissions`, not in a staff qualification table. The audit did not find a structured Emergency clinician credential/qualification model.
- `getAuthContext()` returns `{ userId, organizationId, organizationName, role, roleName }`; `userId` is the Supabase Auth subject. It does not return `app_users.id` or `staff.id`.
- `src/modules/audit/audit.writer.ts:51-61` has `resolveActorStaffId(organizationId, authUserId)`; `writeAuditEvent` resolves the HMS app-user actor by Auth ID and same-organization staff. The uniqueness key makes the staff link unambiguous in the last snapshot. However, these resolvers do not require `staff.employment_status = 'active'`; `auth.ts` also does not filter staff employment status.
- Current Emergency/Triage controllers pass only `auth.organizationId` to their services. The services accept client payload `leadStaffId` and `assessedByStaffId`, then verify only that the referenced staff belongs to the organization. The authenticated actor is not passed into the domain write. See `emergency-event.service.ts:83-93, 227-237` and `triage-assessment.service.ts:83-93, 223-233`.

| Identity concept | Current support |
|---|---|
| Authenticated actor | Verified Auth ID is available in `AuthContext.userId`. |
| HMS app user | Resolved in auth/audit queries through `app_users.auth_user_id`; no app-user ID in `AuthContext`. |
| Staff performer / triage assessor | Resolvable by existing helper but not present in `AuthContext`; Emergency/Triage currently trusts a client-supplied same-org staff ID. Active employment is not checked by shared resolver. |
| Assigned lead/provider | `lead_staff_id` is an existing Emergency assignment; a client may select it, and the service checks organization only. It does not prove who performed the action or validate qualifications. |
| Supervisor | No Emergency/Triage supervisor field or supervision workflow found. Existing staff titles/licenses are not a supervisor relation. |

**Readiness:** The 1:1 staff link and transaction-aware audit actor resolution are useful foundations. Before Emergency backend work, resolve actor within the action transaction, require the chosen current/active staff policy, keep authenticated actor distinct from assignment, and never accept actor/assessor IDs as authoritative client fields.

## 5. Audit Writer Findings

**Shared implementation:** `src/modules/audit/audit.writer.ts`.

`AuditWriteInput` accepts `organizationId`, `authUserId`, `action`, `entityType`, `entityId`, optional patient/encounter IDs, `oldValues`, `newValues`, `reason`, and `requestId`. `writeAuditEvent(client, event)` first resolves `hms.app_users.id` from authenticated user ID plus same-organization `hms.staff`, then inserts `hms.audit_logs` fields: organization, user, patient, encounter, action, entity type/id, old/new JSON, reason, and request ID. `occurred_at` is supplied by its database default (`now()`); there is no caller timestamp field.

| Capability | Finding |
|---|---|
| Actor/organization/action/resource | **SUPPORTED** by input and insert. Actor is an HMS app-user ID derived from Auth ID; organization is caller-supplied context, checked against a linked same-org staff row. |
| Before/after/reason | **SUPPORTED, optional.** `oldValues` and `newValues` are generic JSON; `reason` is optional. The writer does not validate clinical snapshot completeness or redact before inserting. Avoid putting unnecessary clinical narrative/PHI in generic audit JSON. |
| Timestamp | **SUPPORTED through DB default**, not caller-supplied. |
| Existing transaction/client | **SUPPORTED.** `writeAuditEvent` requires and uses a caller-provided `pg.PoolClient`; it does not acquire another connection. |
| Atomic with domain mutation | **YES if the caller invokes it on the same transaction client before commit.** `src/lib/database.ts:48-67` supplies `transaction(callback)` with BEGIN/COMMIT/ROLLBACK. |
| Separate audit transaction | `recordAuditEvent(event)` at `audit.writer.ts:64-66` opens a new transaction. Calling that after a business commit is not atomic with the original write. |
| Existing consumers | Admissions (`admission.repository.ts`), Beds (`bed-assignment.repository.ts`), Transfers/handovers, Discharges, Laboratory (`laboratory-workflow/workflow.service.ts`), Imaging (`imaging-workflow.service.ts`), Nursing (`nursing-records.service.ts`), Billing, and Procurement call the writer from transaction code. |
| Tests | No isolated `audit.writer` unit suite was found. Module tests assert audit insertion/use: `tests/laboratory-workflow.test.mjs`, `tests/radiology-workflow.test.mjs`, Laboratory integration suites, Billing/Expenses/Procurement DB suites. These are indirect coverage. |

**Conclusion:** Emergency can use the shared writer atomically without changing it: its Emergency transaction must pass the same `PoolClient` to the domain repository and `writeAuditEvent`. If the future action needs immutable clinical snapshots beyond the audit event, add only a domain-specific triage revision/history ledger; do not replace or duplicate the shared generic audit system.

## 6. Migration Baseline Findings

| Question | Verified finding |
|---|---|
| Migration mechanism | Repository convention is raw PostgreSQL SQL under `database/migrations/`, dated `YYYYMMDD_<workflow>.sql`; workflow and RBAC scripts are often separate. No migration command exists in `package.json`; no `supabase/config.toml` or checked-in migration runner was found. `supabase` is a dev dependency, but that alone does not configure/apply migrations. The exact production application/runbook mechanism is **not codified in this repository**. |
| Inventory | The last architecture snapshot says 24 checked-in migration files vs 199 live `hms` base tables. Current directory includes Pharmacy, Laboratory, Nursing, Radiology, Billing, Expenses, Insurance, Procurement, Supplier, and RBAC scripts. No `emergency` or `triage` migration exists. |
| Full initial schema / replay | **MISSING.** `tests/fixtures/main-system-replica.sql:287-291` explicitly states the repository has no canonical base-schema migration and that the fixture is a focused application replica, not a full production schema dump. No complete clean-database replay process was found. |
| Relevant migrations | `20260926_laboratory_workflow.sql`, `20260928_nursing_workflow.sql`, `20260928_radiology_workflow.sql`, `20260929_billing_workflow.sql`, `20260929_expenses_workflow.sql`, `20260929_insurance_workflow.sql`, and `20260929_insurance_guards.sql` reference/extend patients, encounters, facilities, staff, or audit logs. None establishes the whole base schema. |
| Migration application behavior | Migration files contain their own PostgreSQL DDL and transaction boundaries. Tests read migration files and execute them in a database harness; there is no checked-in production deploy script, version table/runner, or ordering lock in `package.json`/README. Whether the live project has a migration tracking relation was **not freshly queried** because DB access failed. |
| Backup/schema dump | `production-backup-2026-09-27/` contains `roles.sql`, `schema.sql`, `data.sql`, and `SHA256SUMS.txt`; prior backup reports record structural validation. The schema dump is a dated operational backup, not a current, version-controlled baseline. It predates the 2026-09-28/29 workflow migrations and must not be assumed to represent the current schema. This report did not read backup data contents. |
| Disposable setup | `tests/main-system-replica.integration.mjs` and `tests/laboratory-database.integration.mjs` require `TEST_DATABASE_URL`, require `TEST_DATABASE_ALLOW_RESET=1`, verify a dedicated disposable project identity, and use a PEM CA with `rejectUnauthorized: true`. They execute fixtures/migrations only when explicitly run. The source-derived replica fixture is partial, so it is not sufficient by itself to prove replay from the whole live HMS baseline. |

### Exact baseline prerequisite

Before new Emergency/Triage DDL is implemented or tested, establish a reproducible schema baseline from a **fresh, read-only-verified current schema** (schema-only; no patient data): record project identity/date/PostgreSQL version and checksum; include all schemas, extensions/types, functions, triggers, constraints, indexes, and cross-module objects required by the app; reconcile it with the ordered 24 migration files; and document how a clean disposable database is created and how applied migration versions are recorded. Then test the proposed Emergency migration against that exact baseline plus synthetic fixtures. The 2026-09-27 backup and partial fixture are not substitutes for this baseline.

## 7. Admissions / Beds / Transfers / Discharge / Referrals Findings

All route success/error responses follow the shared controller pattern (`successResponse` for returned domain data; `errorResponse` preserves `AppError` status/code and turns unknown errors into a generic 500). These operations are not all composable into an Emergency caller transaction.

| Domain | Owner tables, routes, service/repository | Encounter and completion/failure | Transaction, audit, idempotency, repeat-call behavior |
|---|---|---|---|
| Admissions | `hms.admissions`; `/api/v1/admissions`, `/api/v1/admissions/[admissionId]`, `/api/v1/encounters/[encounterId]/admissions`; `src/modules/admissions/admission.{controller,service,repository}.ts`. | `createAdmission` accepts existing `encounterId` and `patientId`, locks/scopes encounter, verifies patient match, creates row and returns it. Failure is an error response; missing/out-of-org encounter or mismatch fails. | `admission.repository.ts:110-184` opens its own transaction, locks encounter `FOR UPDATE`, resolves staff, inserts, and calls shared audit writer. Unique `admissions.encounter_id` prevents a second admission for the same encounter, but no idempotency key/return-existing behavior was found. It does not accept a caller’s `PoolClient`; repeated request is a conflict/error, not an idempotent success. |
| Beds | `hms.beds`, `hms.bed_assignments`; `/api/v1/beds`, `/api/v1/admissions/[admissionId]/bed-assignments`, `/api/v1/bed-assignments/[bedAssignmentId]`; `src/modules/bed-assignments/bed-assignment.{controller,service,repository}.ts`. | Assignment is requested by existing admission and bed; repository checks organization/facility and returns saved assignment. Failure returns scoped validation/not-found/conflict. | Create/update open their own transactions, lock admission/bed/current assignment, and call `writeAuditEvent` (`bed-assignment.repository.ts:277-392`). No client-supplied transaction parameter or request idempotency key was found. Existing assignment constraints can reject conflicts but do not make a repeated request return the same result. |
| Transfers | `hms.patient_transfers`, `hms.transfer_handovers`; `/api/v1/encounters/[encounterId]/transfers`, `/api/v1/patient-transfers`, `/api/v1/patient-transfers/[transferId]`, and handover routes; `src/modules/patient-transfers/` and `src/modules/transfer-handovers/`. | Transfer creation accepts existing encounter, patient, and facility fields; workflow status/accepted/departed/arrived/completed/cancelled fields exist. Handover is a separate record. Success is returned transfer/handover row; errors use common response handling. | `patient-transfer.repository.ts:291-434, 931-1040` and `transfer-handover.repository.ts:85-169` use internal transactions, locks on state changes, and audit. Transfer number is unique per facility; no idempotency key was found, so a replay can create a second numbered transfer. Repositories do not accept an Emergency-owned client. |
| Discharge | `hms.discharges` plus `hms.admissions`; `/api/v1/discharges`, `/api/v1/discharges/[dischargeId]`, `/api/v1/admissions/[admissionId]/discharge`; `src/modules/discharges/discharge.{controller,service,repository}.ts`. | Discharge is tied to an existing admission/patient/encounter. `createDischarge` inserts the discharge and updates admission within its transaction. Success returns the discharge resource; invalid/missing state/IDs returns an error. | `discharge.repository.ts:202-449` locks admission, inserts and updates, then audits on the same client. `discharges_admission_id` is unique, so only one row per admission; no idempotency-key replay behavior. Repository opens its own transaction; not caller-composable. DELETE exists and uses SQL DELETE. |
| Referrals | `hms.referrals`; `/api/v1/referrals`, `/api/v1/referrals/[referralId]`, `/api/v1/patients/[patientId]/referrals`; `src/modules/referrals/referral.{controller,service,repository}.ts`. | Optional existing encounter and service request are checked against patient/org; success returns a referral; invalid references return validation/not-found errors. Status is updated by the referral workflow. | `createReferral` uses `query()` for one INSERT (`referral.repository.ts:197-263`); the service performs related checks in earlier separate queries. No `transaction`, `PoolClient`, shared audit writer, immutable history, or idempotency key was found. No unique idempotency constraint is present in the last schema snapshot. Repeated POST can create duplicate referrals. |

**Emergency orchestration conclusion:** Core modules are callable as APIs/services but most create their own transactions. Referral lacks transactional validation/write. A single atomic Emergency disposition spanning these modules is not currently available. Before exposing final dispositions, either refactor an owning service to accept a shared transaction client when it is an in-process same-database operation, or use an idempotent outbox/pending-confirmation workflow. Do not directly mutate their tables from Emergency.

## 8. Observations / Vitals Findings

- Last schema snapshot: `hms.observations` has required `patient_id`, nullable `encounter_id`, code/name/category, typed value columns, unit/reference range/interpretation, status, `observed_at` default `now()`, nullable `recorded_by` staff, and metadata. It has independent patient/encounter/staff FKs; no composite patient/encounter constraint.
- APIs: `GET/POST /api/v1/patients/[patientId]/observations`; `GET/PATCH/DELETE /api/v1/observations/[observationId]`; correction-specific Nursing routes also exist under `/api/v1/nursing/observations/.../corrections`.
- Backend owner: `src/modules/observations/observation.{controller,service,repository,validation}.ts`. The service validates patient organization, encounter/patient equality, requested-service scope, and staff organization before repository operations. These are separate queries, not one transaction. `recordedBy` is accepted from payload and only checked for same-org staff; it is not the authenticated actor.
- Search filters by patient, encounter, requested service, code/name/category/status, recorder/time and text. SQL scopes through `patients.organization_id` and orders `observed_at DESC, id DESC` (`observation.repository.ts` search query). This is a reusable encounter/patient observation list, not a canonical “latest vitals” API: there is no query selecting the newest value per vital-sign concept or requiring a vital category.
- `src/components/modules/clinical-patient-record.tsx` has an Observations section using `/api/v1/patients/[patientId]/observations`; `src/components/modules/patient-profile.tsx` loads observations and shows recent records. These are reusable display foundations, not a triage-specific vitals snapshot.
- No direct Emergency/Triage-to-observations integration exists. Triage can read existing observations through the scoped API, but the API currently allows a nullable encounter and the service—not the database—checks patient/encounter pairing.

**Readiness:** Reuse Observations; do not duplicate vitals columns. If Emergency only reads vitals, no vitals schema duplication is required. If it records them, first correct actor attribution and transaction/scope behavior in the owning Observations workflow. A latest-per-vital query is a non-blocking implementation item unless the approved triage workflow requires it.

## 9. Emergency/Triage Contract Gap Verification

Current source facts are consistent with the completed audit; live table metadata is from the last catalog snapshot, not refreshed in this turn.

| Contract requirement | Current Emergency | Current Triage |
|---|---|---|
| State/disposition/closure | `emergency_events` has `started_at`, nullable `ended_at`, and free-text `outcome`; no workflow status, controlled disposition, terminal-state guard, or audited close. | No assessment status/finalization field. A row is simply present. |
| Cancellation/void/correction | No cancellation/void endpoint or retained correction path. PATCH mutates a row; DELETE SQL physically deletes. | No draft/finalized/void/reassessment/correction workflow. PATCH mutates; DELETE SQL physically deletes. |
| Assignment | `lead_staff_id` is an optional same-org staff reference accepted from client. No team/qualification or assignment history. | No assessor workflow beyond optional `assessed_by_staff_id`, accepted from client and org-checked. |
| Actor, created/updated-by | Controller receives `AuthContext` but passes organization only; no event creator/updater columns or actor history. | Same; no actor/creator/updater fields. `assessed_by_staff_id` is not server-derived. |
| Version/concurrency | No version/CAS field or transaction; service checks and writes use separate pool queries. | Same; no revision sequence/version/transaction. |
| Idempotency | No idempotency key/dedup constraint. | No idempotency key/dedup constraint. Multiple rows are structurally possible, but there is no reassessment chain. |
| History/audit | No Emergency call to shared audit writer; no event history. | No triage audit/history/version table or audit-writer call. |
| Route parent binding | POST `/api/v1/encounters/[encounterId]/emergency-events` calls create handler without enforcing URL encounter against body. | POST `/api/v1/patients/[patientId]/triage-assessments` calls create handler without binding URL patient to body. Service pair/org checks do not fix same-org route mismatch. |
| Permission vocabulary | Controller code matches `emergency_events.*` constants/catalog. Existing catalog has CRUD permissions. | Controller uses `triage_assessments.*` literals through a type cast; shared constant says `triage.*`; catalog uses `triage_assessments.*`. Delete exists in catalog/source handler but not the shared Triage constant. |

Relevant source: `src/modules/emergency-events/emergency-event.{controller,service,repository,validation}.ts`; `src/modules/triage-assessments/triage-assessment.{controller,service,repository,validation}.ts`; nested routes `src/app/api/v1/encounters/[encounterId]/emergency-events/route.ts` and `src/app/api/v1/patients/[patientId]/triage-assessments/route.ts`.

## 10. Cross-Tenant / Relational Integrity Findings

### Existing relationship protections

The last catalog snapshot records:

- `patients.organization_id -> organizations.id`.
- `facilities.organization_id -> organizations.id`.
- `encounters.patient_id -> patients.id` and `encounters.facility_id -> facilities.id`.
- `staff.organization_id -> organizations.id`; `staff.user_id -> app_users.id`.
- `emergency_events.encounter_id -> encounters.id`, `patient_id -> patients.id`, `lead_staff_id -> staff.id` as **three independent FKs**.
- `triage_assessments.patient_id -> patients.id`, `encounter_id -> encounters.id`, `assessed_by_staff_id -> staff.id` as **three independent FKs**.
- There is no `triage_assessments.emergency_event_id`, no Emergency/Triage organization field, and no RLS policies on the `hms` tables in the last audit snapshot.

| Invariant | Database now | Application now |
|---|---|---|
| Patient exists in its organization | Patient has FK to organization. | Patient lookup filters `organization_id`. |
| Encounter references a patient and facility | Independent FKs exist. | Service validates encounter/facility org and patient match. |
| Facility belongs to organization | Facility FK to organization exists. | Scope derives through encounter facility. |
| Staff belongs to organization | Staff FK to organization exists. | Emergency/Triage checks referenced staff by org. |
| Emergency event patient equals encounter patient | **Not enforced** by current FK set. | Service checks before create/update, in a separate query from the write. |
| Triage patient equals encounter patient | **Not enforced** by current FK set. | Service checks before create/update, in a separate query from the write. |
| Triage event matches patient + encounter | **Not representable/enforced** today; there is no event FK. | No event link check. |
| Assigned/assessor staff belongs to episode organization | **Not enforced** by FK; FK checks staff existence only. | Same-org precheck exists, but separate from write. |
| Authenticated actor staff belongs to organization | No actor column/DB rule. | Auth derives organization via staff; audit resolver checks linked staff in requested org. Current Emergency/Triage write does not record actor. |

### Composite-key feasibility

- A patient/encounter composite FK is feasible after a parent unique key on `encounters(id, patient_id)` is added. The current encounter keys are primary key `(id)` and unique `(facility_id, encounter_number)`; no `(id, patient_id)` key is present in the last snapshot. Child keys could then be `(encounter_id, patient_id)` for Emergency and Triage.
- To tie triage to a specific Emergency episode and ensure all three values agree, add `emergency_event_id` and a unique parent key on `emergency_events(id, patient_id, encounter_id)`, then a triage composite FK `(emergency_event_id, patient_id, encounter_id)`. Legacy rows need nullable event linkage until an exact relationship is known; do not guess if multiple events share an encounter.
- The last snapshot contains unique keys/indexes for `patients(organization_id,id)` and `facilities(organization_id,id)` (Billing/Expenses/Procurement names), but `encounters` has no `organization_id`. Enforcing that a patient and facility have the same organization through declarative FKs would require an organization key at the encounter relationship, e.g. a minimal `encounters.organization_id` plus unique/composite keys and FKs to patient/facility organization pairs. The alternative is a scoped database guard trigger. Do not add `organization_id` to every Emergency/Triage row by default; choose and validate one enforceable approach.
- Same-org staff references likewise need either a denormalized organization key plus a suitable unique staff key/FK or a trigger that derives the episode organization through encounter→facility and checks staff. Actor identity must additionally be validated against the authenticated request in the application transaction; PostgreSQL cannot infer a verified HTTP actor without an explicit trusted context.
- No RLS should be added; the existing project intentionally uses application-layer authorization. Preserve scoped repositories and add transactional/database invariants as approved.

## 11. Transaction / Concurrency Findings

- `src/lib/database.ts:48-67` exports `transaction<T>((client: PoolClient) => Promise<T>)`, which acquires one pool connection and commits/rolls back. Existing repositories can use its client; `PatientRepository` explicitly accepts optional `PoolClient` (`patient.repository.ts:33-40`).
- Emergency/Triage repositories call the global `query()` helper per statement. They do not accept a `PoolClient`, and services perform scope checks then write using separate queries. They currently cannot atomically validate parent/staff scope, write workflow/history, and audit.
- The audit writer is transaction-compatible as described in section 5.
- Mature transaction examples: Billing `src/modules/billing/billing.service.ts:135` passes one client through helpers and audit; Procurement `src/modules/procurement/procurement.service.ts:40-46` does the same. Admission/Bed/Transfer/Discharge repositories start their own transaction instead of accepting a caller's client. Referrals have no multi-statement transaction.
- PostgreSQL `FOR UPDATE` is used in admissions, bed assignments, transfer/discharge, laboratory, imaging, nursing, billing, and procurement. Examples include `admission.repository.ts:115-125`, `bed-assignment.repository.ts:277-360`, `patient-transfer.repository.ts:931-1002`, `discharge.repository.ts:207-279`, and Billing/Procurement service lock queries.
- Version/history patterns exist: Radiology adds `current_version` and `imaging_report_versions`; Nursing has revision tables with `version_number`, prior state, reason, actor, and a unique record/version key (`database/migrations/20260928_radiology_workflow.sql`, `20260928_nursing_workflow.sql`). They are not a general optimistic concurrency token. No Emergency/Triage version/CAS or `expectedVersion` comparison exists. The reviewed concurrency pattern is predominantly row locks plus conditional status checks.
- Idempotency exists in Billing: `billing.service.ts` validates `Idempotency-Key`, checks keys, and stores `idempotency_key` for charges/invoices/payments/etc.; Billing migration has matching unique indexes. No Emergency/Triage idempotency implementation was found. Other domains use unique business numbers/relationships, which reject or fail duplicates but do not necessarily return the original operation.
- Concurrency tests exist in `tests/expenses-database.integration.test.mjs` and `tests/laboratory-application.integration.mjs` for competing row-lock/workflow actions. None covers Emergency/Triage.

**Conclusion:** No new transaction framework is needed. Emergency/Triage repositories/services must be refactored to accept one `PoolClient`; use row locks or a deliberately designed version/CAS check; use a unique idempotency key for retriable submissions; and write audit/history on the same client. Cross-module workflows still need client-injection or outbox/pending confirmation because existing owners control their own transaction boundaries.

## 12. Mature Module Patterns

| Module | Exact reusable path | Verified pattern | Reuse boundary |
|---|---|---|---|
| Laboratory | `src/modules/laboratory-workflow/workflow.service.ts`; `src/modules/laboratory-workflow/transitions.ts`; `src/modules/lab-results/lab-result.repository.ts`; `tests/laboratory-workflow.test.mjs` | Transaction-scoped workflow transitions, scoped row locks, explicit permission actions, shared audit events, report/result version history, and workflow tests. | Reuse as a state-machine/service and permission example; not as Emergency clinical semantics. |
| Radiology | `src/modules/imaging-workflow/imaging-workflow.service.ts`; `database/migrations/20260928_radiology_workflow.sql`; `tests/radiology-workflow.test.mjs` | `PoolClient` workflow operations, `FOR UPDATE`, organization guard, audit writer, `current_version`, immutable imaging report versions and reasoned corrections. | Reuse for versioned clinical correction and transaction design. |
| Nursing | `src/modules/nursing/nursing-records.service.ts`; `nursing-workflow.service.ts`; `nursing-ledger.service.ts`; `database/migrations/20260928_nursing_workflow.sql`; `tests/nursing-workflow.test.mjs` | Reasoned corrections, prior-state revision ledgers, actor user/staff attribution, task/action events, row locks, audit writes, controlled finalization. | Closest correction/void/append-only clinical history model; confirm Emergency-specific retention with owner. |
| Billing | `src/modules/billing/billing.service.ts`; `tests/billing-database.integration.test.mjs` | Transaction wrapper resolves actor, validates references, locks rows, writes audit, applies idempotency keys, maps domain failures to conflicts. | Reuse for transactional idempotency and shared-client service structure. |
| Procurement | `src/modules/procurement/procurement.service.ts`; `tests/procurement-database.integration.test.mjs` | Transaction wrapper, actor resolution, cross-organization reference checks, row locks on purchase orders/receipts/items, shared audit. | Reuse for multi-row consistency and tenant-checked references. |
| API/authorization | `src/lib/authorization.ts`; `src/lib/response.ts`; `src/modules/admissions/admission.controller.ts`; Laboratory/Imaging correction/verify routes | Auth context → explicit `requirePermission` → validation → service → `successResponse`/`errorResponse`; scoped not-found avoids unscoped ID disclosure. | Reuse shared auth/error behavior; Emergency must fix its parent binding and Triage code drift. |

## 13. Permission Findings

- Canonical source constants are `src/lib/permission-codes.ts`; `PermissionCode`/required-permission types are in `src/lib/authorization.types.ts`; database permission records are `hms.permissions`, and role grants are `hms.role_permissions`.
- Source constants define `emergency_events.read/create/update/delete` correctly. `PERMISSIONS.TRIAGE` defines `triage.read/create/update`; it has no delete entry. The Triage controller uses hard-coded `triage_assessments.*` strings through a cast. The last audited database catalog uses `triage_assessments.read/create/update/delete`, not `triage.*`.
- The last read-only DB audit recorded exactly four Emergency and four `triage_assessments` CRUD codes. It recorded all eight assigned to Test Hospital B `b-admin` and none to Hargeisa roles. **Current role grants are not freshly verified** in this turn because the database connection failed.
- Action-specific codes exist elsewhere: `nursing_notes.finalize`, multiple Nursing `.correct` codes, `imaging_reports.correct`, `lab_results.correct`, billing invoice/charge `.void` and `.correct` codes, plus other module-specific permissions. No Emergency/Triage `.disposition`, `.close`, `.reassess`, `.finalize`, `.correct`, or `.void` code was found in the current constants/catalog snapshot.
- No code or grant should be added before the role/action matrix is approved. Future code changes must align the triage constant, permission union, controller, database catalog and tests. Keep catalog seeding separate from role grants; do not automatically grant Administrator or another role.

## 14. API/Auth Patterns

### Established behavior

1. `getAuthContext()` in `src/lib/auth.ts` validates the bearer JWT using Supabase JWKS, resolves active HMS user/role assignments, and derives organization from linked staff. It does not trust request-body organization fields.
2. `requirePermission()` in `src/lib/authorization.ts:52-82` calls the shared auth context and authorization service; denied requests throw `ForbiddenError` (403) before controller service calls in the reviewed mature handlers.
3. Controllers parse request inputs with Zod/domain schemas, call services, and return `successResponse`. `errorResponse` maps `AppError` statuses; unknown errors are generic 500. Scoped repositories/services commonly return `NotFoundError` (404) for resources outside caller scope and `ValidationError` (400) or `ConflictError` (409) for invalid transitions.
4. Transactions are created in domain/service/repository code, not in the App Router file. Audit writes receive the same `PoolClient` in mature transactional handlers.

### Examples to follow

- `src/modules/admissions/admission.controller.ts` with `src/app/api/v1/encounters/[encounterId]/admissions/route.ts`: explicit permission, validated body, service call, shared error envelope. Admission service checks route/body encounter relationship.
- `src/modules/imaging-workflow/imaging-workflow.controller.ts` and `src/app/api/v1/imaging-reports/[imagingReportId]/correct/route.ts`: explicit correction permission and reasoned correction service with version history.
- `src/modules/laboratory-workflow/workflow.controller.ts` and `src/app/api/v1/lab-results/[labResultId]/[action]/route.ts`: named workflow action and explicit permission, scoped workflow transition.
- `src/modules/nursing/nursing.controller.ts` and `/api/v1/nursing/assessments/[assessmentId]/corrections`: correction-specific permission, validation, actor/reason history.

**Emergency-specific gaps:** Nested POST route IDs are not bound to body parent IDs. Triage permission strings bypass the shared type. Controllers currently pass only organization to services; they must pass authenticated actor context for server-derived action/assessor attribution. Preserve the project's 403-for-missing-permission and scoped 404 behavior.

## 15. Test Infrastructure

- Test runner is Node’s built-in `node:test` with `node:assert/strict` (`package.json` scripts). Static/unit suites include `tests/laboratory-workflow.test.mjs`, `tests/radiology-workflow.test.mjs`, and `tests/nursing-workflow.test.mjs`.
- Database integration suites use `pg` and TLS with an explicit CA. The safest existing disposable pattern is `tests/main-system-replica.integration.mjs` plus `tests/fixtures/main-system-replica.sql`: it requires `TEST_DATABASE_URL`, a dedicated disposable project identity, and `TEST_DATABASE_ALLOW_RESET=1`, and resets only the test `hms` schema. `tests/laboratory-database.integration.mjs` has a similar isolated test-project guard and CA verification.
- The replica fixture comments explicitly state it is not a full production schema. It creates a source-derived focused schema and synthetic application data; it cannot currently prove a clean replay of the 199-table live HMS baseline.
- Cross-organization database test patterns exist in Laboratory, Procurement, Suppliers, and security integration tests. They use organization-scoped query/guard assertions, but there is no shared Emergency fixture/factory or reusable authenticated two-organization Emergency user helper.
- `tests/phase6-authenticated-security.integration.cjs` and its reports provide an authenticated HTTP security-test precedent, but it is not Emergency/Triage coverage. DB fixtures can create synthetic `app_users`, staff and roles; no dedicated Emergency user/token factory exists.
- Row-lock/concurrency coverage exists in Expenses and Laboratory DB integration tests. Module tests assert audit writer use, but no isolated audit-writer test was found.
- `package.json` has no Emergency/Triage test script or dedicated Emergency/Triage test files. No tests were executed in this readiness verification. Do not point write-enabled integration tests at the main project; the implementation gate must target a disposable full-schema database.

## 16. Blockers

Each item below belongs to exactly one implementation stage category. “Requires schema change” and “requires human approval” are stated separately.

### BLOCKER — MUST FIX BEFORE MIGRATION

| Issue / evidence | Why it blocks | Recommended resolution | Schema change? | Human approval? |
|---|---|---|---|---|
| No reproducible full-schema baseline: 24 repository migrations vs 199 live `hms` tables; no initial schema or runner; replica fixture says partial. | Cannot prove new DDL applies to the exact schema or replay cleanly. | Capture and checksum a fresh schema-only baseline after read access is restored; reconcile existing migrations; define ordered replay and migration tracking/deployment method; use a full-schema disposable copy. | Baseline/migration infrastructure, yes; Emergency DDL not yet. | Platform/DB owner approval of baseline/deployment process. |
| Fresh live catalog could not be read in this turn (`EACCES` before SQL); prior snapshot is dated 2026-09-30. | Exact current columns/constraints/grants/drift must be known before migration preflight and production application. | Restore authorized read-only connectivity and re-run identity plus metadata-only catalog inspection; no patient rows required. | No. | No clinical approval; environment access required. |
| Patient/encounter and organization relationships are only independent FKs; no Emergency/Triage composite guards. No current `encounters(id,patient_id)` unique key. | Contract requires database-level invariant protection and eliminating the check-then-write gap. | Preflight legacy pairs; add reviewed same-patient key/FKs and either scoped trigger guards or a justified minimal organization-key design; validate before enabling new writers. | Yes. | Technical/DB review; human approval if denormalizing organization. |
| No versioned Emergency/Triage migration exists and repo baseline is incomplete. | Workflow status/history/backfill design cannot be safely tested or replayed from current tracked DDL. | Design only after baseline and approved contract decisions; keep additive, preserve legacy values, use `legacy_unclassified` rather than inference. | Yes. | Clinical-owner decisions in section 18. |
| Unknown-patient support is unresolved, while patient creation requires `first_name`, issues normal MRN, and has no provisional state/merge operation. | If included in the first release, migration/API must represent unknown identity safely in the existing Patients domain. | Owner must approve support or explicitly defer it. If approved, define additive provisional identity and audited patient-domain reconciliation before Emergency DDL/API depends on it. | Yes if supported. | Yes—patient identity/data-governance owner. |
| Disposable schema fixture is partial. | Migration constraints/backfill cannot be reliably tested against current production shape using the existing fixture alone. | Create or restore a full current schema-only replica in the disposable project and add synthetic records/edge cases there. | Test-only schema setup. | Platform owner for disposable environment; no clinical choice. |

### BLOCKER — MUST FIX BEFORE BACKEND

| Issue / evidence | Why it blocks | Recommended resolution | Schema change? | Human approval? |
|---|---|---|---|---|
| Emergency/Triage services use independent pool queries; no transaction client, row lock, actor history, state/version/history/idempotency; DELETE physically deletes (`emergency-event.repository.ts`, `triage-assessment.repository.ts`). | Backend would retain races, lost updates and clinical-history loss, contrary to contract. | Refactor commands to accept shared `PoolClient`; lock episode/assessment; enforce approved transitions; append history/audit; replace clinical DELETE with reasoned void/correction; add version/idempotency protections. | Yes for state/history/version/idempotency. | State/retention policy approval. |
| Auth context has Auth ID/org but no staff ID; shared actor resolver does not require active employment; Emergency discards actor and trusts client assessor ID. | Clinical actor/assessor attribution cannot meet contract safely. | Resolve app-user/staff within the same transaction, enforce approved `employment_status`/eligibility, store authenticated actor separately from assignment, and reject actor spoof fields. | Likely actor/history columns or ledger. | Security/clinical role policy approval. |
| Triage permission constant/catalog drift and type cast; route POSTs ignore parent IDs. | The API can authorize against noncanonical typing and accept a same-org parent that differs from URL. | Align constants/types/controller/catalog to `triage_assessments.*`; remove cast; bind URL parent as authoritative, reject mismatch, test 403/404/400 behavior. | No DDL for route fix; catalog DDL only if separately approved new codes. | Permission matrix approval for any finer-grained codes. |
| Patient unknown/merge path missing, if it is in scope. | Emergency must not fabricate demographics or invent a merge over linked clinical records. | Reuse Patients registration and add its approved provisional identity/reconciliation workflow before Emergency invokes it. | Yes if unknown is approved. | Yes—patient identity owner. |

### BLOCKER — MUST FIX BEFORE UI

| Issue / evidence | Why it blocks UI actions | Recommended resolution | Schema change? | Human approval? |
|---|---|---|---|---|
| Last DB snapshot shows no Hargeisa Emergency/Triage grants; `requirePermission` is explicit. | A Hargeisa user will not reach the workspace APIs without approved grants; UI cannot be authenticated/verified. Current grant state was not refreshed live here. | Recheck live catalog/grants after connectivity is restored; approve a least-privilege matrix; then separately apply and verify organization-scoped grants. Do not auto-grant. | Permission catalog/grant DDL may be needed. | Yes—security/clinical owners. |
| Admissions/Transfers/Discharges/Bed Assignments own internal transactions; Referral is nontransactional and lacks audit/idempotency. | Exposing terminal disposition actions could mark a visit complete while the owning module failed or could duplicate referrals/transfers on retry. | Before exposing each action, provide same-client service composition or idempotent outbox/pending confirmation with owner acknowledgement and error/retry handling. Keep actions hidden until verified. | Possibly outbox/idempotency schema. | Domain-owner confirmation of success semantics. |
| No Emergency/Triage page/workspace exists. | This is the intended UI deliverable, not an upstream architecture failure. | Build only after migration/backend/auth tests pass; keep navigation frozen as instructed. | No. | Navigation release separately required. |

### NON-BLOCKING — CAN BE HANDLED DURING IMPLEMENTATION

| Issue / evidence | Handling |
|---|---|
| Patient search does not search `patient_identifiers`; it searches MRN, names and contacts. | Add identifier matching only if approved identity workflow requires it; not a duplicate-detection/merge substitute. |
| Observation list has no canonical latest-per-vital query. | Triage can initially query the existing encounter/patient observation list sorted by time. Add a focused latest-vitals projection if the approved assessment workflow needs it. |
| External-domain services are not currently Emergency-composable. | This is a phase-specific blocker only for the disposition action that depends on that domain; a base episode/triage backend may proceed without exposing the unintegrated action. |

### NO ACTION — ALREADY SUPPORTED

| Finding | Safe reuse |
|---|---|
| `transaction(callback)` and `PoolClient` exist. | Reuse; no new transaction framework is required. |
| `writeAuditEvent(client, event)` accepts the caller transaction client and captures actor/org/action/old/new/reason/request ID. | Use the same client; do not change the writer merely to support Emergency. |
| Auth derives organization from verified user/staff/role assignments; patient/encounter queries are scoped. | Preserve application-layer auth and add atomic/DB relationship protection; do not add RLS. |
| Mature state, correction, revision, row-lock, and idempotency patterns exist in Laboratory, Radiology, Nursing, Billing and Procurement. | Reuse patterns; do not copy their module data model or clinical semantics. |
| Patients, encounters, observations, nursing, lab, imaging, pharmacy, admissions, beds, transfers, discharge, referrals and billing already exist. | Orchestrate through their owning domains; do not duplicate their records. |

## 17. Recommended Implementation Order

1. **Restore read-only catalog verification.** Confirm the main project and capture current table/column/constraint/index/function/trigger/permission metadata without patient rows. Resolve the current `EACCES` from an approved environment before relying on the old snapshot.
2. **Establish the migration baseline and disposable replica.** Produce a fresh schema-only snapshot/hash, reconcile all 24 SQL migrations, and document an ordered apply/version record and clean setup. Build an isolated full-schema test target; do not use the partial replica as a full baseline.
3. **Obtain the decisions that affect schema.** Approve or defer unknown patients; approve triage codes/scale, state/disposition transitions, assessor/on-behalf model, history/void policy, and action-to-role permissions. Technical verification only; clinical decision remains pending.
4. **Preflight legacy relationships.** Against the verified schema, check counts only for mismatched patient/encounter/facility/staff relations and timestamps. No automatic repair. Select composite FK/trigger design and document zero-violation precondition.
5. **Design and test additive schema migration.** State/history/revision, actor, version/idempotency, relation guards, and queue indexes; backfill only nonclinical bookkeeping and `legacy_unclassified`; verify upgrade/rollback behavior in the full-schema disposable DB.
6. **Implement transactional Emergency/Triage backend.** Use the existing `transaction()` helper, injected `PoolClient`, row locking/version conflicts, server-derived actor, current staff eligibility check, audit/history in same commit, controlled transitions, and retained correction/void.
7. **Correct API contracts and permission typing.** Bind nested parents; align Triage constants/catalog/types; keep explicit `requirePermission`, scoped 404, and standardized errors. Add no grants as part of backend implementation.
8. **Add tests before UI.** Unit/service/API/migration/history/actor/idempotency/transition tests; database and authenticated cross-organization tests with synthetic users and two synthetic organizations on the disposable full-schema project. Never run write-enabled suites on the main project.
9. **Define integration acknowledgement before exposing terminal actions.** Coordinate Admissions, Beds, Transfers, Discharges and Referrals; implement shared-client or outbox/pending semantics per owner; prove retries do not duplicate actions.
10. **Build the Emergency workspace.** Reuse Patients/chart/Observations/Nursing/Lab/Imaging/Pharmacy/Admissions components and APIs. Keep navigation/sidebar unchanged until the navigation freeze is released.
11. **Authenticated/browser verification.** Verify both synthetic organizations, least-privilege roles, patient identity cases, corrected audit/history, disposition and failure/retry paths; then separately request any production rollout decision.

## 18. Human Approval Still Required

- Exact acuity vocabulary/scale, display labels/order, pain scale, arrival mode/consciousness codes, required fields, and reassessment expectations.
- Allowed workflow transitions and requirements for LWBS, LAMA, deceased, cancellation, reopen, and each terminal disposition.
- Whether unknown patients are in first-release scope; temporary identity, MRN/alias, match evidence, merge authority, and reconciliation review.
- Which triage values may be corrected/voided, who may do so, retention, and visibility of prior versions.
- The authenticated actor versus on-behalf performer policy, eligible staff/qualifications, lead assignment and supervisor rules.
- Emergency/Triage permission granularity and approved organization-role mapping. No grants are implied by this report.
- Admissions/Transfer/Discharge/Bed/Referral owners’ acknowledgement and retry/rollback semantics.
- Navigation freeze release before any sidebar entry is added.

## 19. Final Readiness Classification

## BLOCKED — TECHNICAL PREREQUISITE(S)

The current architecture has strong reusable primitives, but it is **not ready for migration implementation or Emergency/Triage backend implementation**. The checked-in source lacks a complete replayable HMS base schema; its only replica fixture is explicitly partial; the current live catalog could not be queried in this turn; Emergency/Triage lacks transactional state/history/actor/tenant enforcement; and the current patient model has no approved provisional identity or merge path. The current related-domain transaction boundaries also prevent atomic disposition orchestration.

Migration design can proceed only as a review artifact once clinical decisions and the exact baseline are resolved. No clinical choices have been approved here. **Technical verification only; clinical decision remains pending.**

SOURCE FILES CHANGED:
Only the final report

DATABASE WRITES:
0

MIGRATIONS CREATED:
0

MIGRATIONS EXECUTED:
0

API CHANGES:
0

UI CHANGES:
0

NAVIGATION CHANGES:
0

PERMISSION CHANGES:
0

TESTS ADDED:
0

DEPENDENCIES CHANGED:
0

DATABASE RESET:
0

DATABASE RESTORE:
0

SECRETS CHANGED:
0
