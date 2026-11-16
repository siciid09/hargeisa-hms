# ICU / Critical Care Technical Pre-Migration Validation

**Final status: TECHNICAL_GATE_PASSED**

This is a technical pre-migration result only. It supports proceeding to a separately approved disposable migration/replay review. It does not approve clinical or project/security decisions, authorize implementation, authorize production changes, or authorize route cutover.

## 1. Scope and safety

The live checks targeted Supabase project `urcwaqwiqsoiomqovxrf`, database `postgres`, user `postgres`, PostgreSQL 17.6 on port 5432. The migration runner verified Node TLS encryption, certificate authorization, CA trust, and hostname verification. Its identity check ran in `READ ONLY` and rolled back. All custom database inspections also ran in `BEGIN TRANSACTION READ ONLY`; the runner `status` command used its read-only ledger path and rolled back.

Seven remote sessions completed, including one identity-only session that stopped after a local version-string guard rejected the valid `PostgreSQL 17.6` display format. That session rolled back without further query or change. An initial sandbox-blocked socket attempt did not establish a database session. No DDL/DML or advisory lock was issued.

The organization inventory returned three organizations: Hargeisa Group Hospital (2 facilities), Test Hospital (1), and Test Hospital B (1). No patient names, clinical values, or patient/record identifiers were selected for reporting.

## 2. Current ICU database structure

The live catalog contains all 15 requested ICU/ventilator tables and 227 columns. Constraints are present and validated:

| Constraint type | Count |
|---|---:|
| Primary keys | 15 |
| Foreign keys | 52 |
| Unique constraints | 4 |
| Check constraints | 5 |
| **Total** | **76** |

All 52 foreign keys are single-column references; no composite foreign key exists on these ICU tables. The current unique constraints are:

- `icu_beds(icu_unit_id, bed_number)`
- `icu_stays(facility_id, stay_number)`
- `icu_units(facility_id, code)`
- `ventilators(facility_id, equipment_code)`

The five checks enforce nonnegative ICU unit capacity and fluid amount, discharge time not earlier than admission time, and release time not earlier than assignment time for bed and ventilator assignments.

There are 27 indexes: the 15 primary-key indexes, the four unique indexes above, and eight secondary indexes for assessment/event/monitoring timelines, stay lookup, ventilator assignment lookup, and ventilator setting history. There is no partial unique index enforcing one open ICU bed assignment per bed or per stay, and none enforcing one open assignment per ventilator.

Four enabled `BEFORE UPDATE` triggers call `hms.set_updated_at()` on `icu_beds`, `icu_stays`, `icu_units`, and `ventilators`. The other eleven tables have no `updated_at` trigger. No current ICU trigger enforces joined organization/facility consistency or immutable workflow history.

## 3. Proposed parent keys

The exact supporting unique keys needed by the proposed composite foreign keys were checked in the live catalogs. None currently exists. Every requested key column is non-null, and the duplicate-tuple scan returned zero groups for all seven candidates. Since each tuple includes the table's primary-key `id`, the current data cannot contain duplicate tuples; a matching unique constraint/index is still required before PostgreSQL can use that exact composite FK target.

| Required parent key | Exact unique key exists | Duplicate tuples | Technical action if approved |
|---|---:|---:|---|
| `facilities(id, organization_id)` | No | 0 | Add an exact unique key |
| `patients(id, organization_id)` | No | 0 | Add an exact unique key |
| `encounters(id, patient_id, facility_id)` | No | 0 | Add an exact unique key |
| `admissions(id, patient_id, encounter_id)` | No | 0 | Add an exact unique key |
| `staff(id, organization_id)` | No | 0 | Add an exact unique key |
| `icu_units(id, facility_id)` | No | 0 | Add an exact unique key |
| `icu_stays(id, patient_id)` | No | 0 | Add an exact unique key |

The existing single-column FKs prove referenced-row existence but do not prove the patient, encounter, admission, facility, unit, bed, staff, or organization relationships agree. Joined relationships such as physical bed → ward → facility require service checks and/or carefully scoped constraint triggers; ordinary FKs cannot enforce a join across those tables.

## 4. Current data compatibility

All 15 ICU/ventilator tables currently contain zero rows. Therefore, ICU-specific relationship anomaly checks returned zero for:

- duplicate open assignments per ICU bed, per stay, or per ventilator;
- stay/patient/encounter/admission identity mismatches;
- stay/unit/facility, unit/department/location/facility, and ICU-bed/physical-bed/facility mismatches;
- bed-assignment versus stay bed/unit/facility mismatches;
- ventilator assignment patient/stay/facility and current-bed/unit compatibility mismatches;
- patient mismatches across ICU child rows;
- ICU staff actor versus stay-facility organization mismatches.

These ICU anomaly results are vacuously zero because the dedicated tables are empty; they are not evidence that populated workflows have already been exercised. The wider staff-to-department/facility organization mismatch scan returned zero, as did null organization checks for facilities, patients, and staff.

Because ICU rows are empty, there is no current data conflict with the proposed active-assignment unique indexes or ICU relationship constraints. The candidate parent tuples were also verified duplicate-free. The disposable replay must still create the proposed constraints and prove their behavior with synthetic data.

## 5. Bed and ventilator integrity

`hms.icu_beds.bed_id` optionally links ICU capability to shared physical `hms.beds`; physical bed facility is reached through `hms.wards`. `hms.icu_bed_assignments` links a stay and an ICU bed. The current data contains no rows in any of these tables, so the proposed rules are conflict-free against current ICU data:

- one open assignment per ICU bed;
- one open assignment per ICU stay;
- compatible ICU unit, physical bed, ward, and facility;
- assignment and current stay-bed/unit pointers remain consistent.

Ventilator assignments also contain zero rows. No current row conflicts exist for one open assignment per ventilator, assignment patient matching stay patient, or ventilator/stay/current-bed facility compatibility. The future migration should encode the approved uniqueness rules with partial unique indexes and joined-resource checks; it should not create duplicate physical beds.

## 6. Authenticated actor integrity

Catalog uniqueness is favorable: `app_users.auth_user_id` has a unique index and `staff.user_id` has a unique index. Among seven auth-linked app users in the current aggregate:

- two map to exactly one staff row;
- five have no staff row;
- zero have duplicate app-user mappings, duplicate same-organization staff mappings, or staff mappings across multiple organizations.

There are currently zero active user/organization/permission assignments for `icu_%` permission codes, so there is no assigned ICU actor population to validate end-to-end yet. A missing staff mapping must cause an ICU mutation to be denied; non-staff identities must not be treated as clinical actors. Do not grant permissions as part of this work. The existing unique indexes plus organization scoping allow a unique same-organization staff identity when a mapping exists, but disposable application tests must exercise that rule after authorized test identities and permissions are provisioned.

## 7. Audit writer

`src/modules/audit/audit.writer.ts` exports `writeAuditEvent(client, event)`. It performs actor lookup and inserts `hms.audit_logs` using the same supplied `PoolClient`, so it can be atomic with an ICU mutation when the caller invokes it before committing its transaction. Audit failure then causes the caller's transaction to fail.

`recordAuditEvent(event)` opens a separate transaction and must not be used where audit and ICU mutation need to commit atomically. `resolveActorStaffId()` uses the shared query pool rather than a caller's transaction client; ICU mutation code must not assume it participates in the mutation transaction. The audit writer's actor lookup is organization-scoped and `LIMIT 1`; the current unique identity indexes and aggregate results avoid ambiguity for mapped users, while API/service validation must reject users without a same-organization staff mapping.

## 8. Idempotency and stay-specific staff history

Repository search found no general shared HMS idempotency service, common idempotency table, or reusable request-outcome store. Billing stores idempotency keys on billing-domain rows; Emergency uses its own `hms.emergency_action_requests` mechanism. Those do not provide a shared ICU command service. The proposed minimal ICU-owned `hms.icu_action_requests` relation remains technically necessary unless a separately reviewed shared facility is established; its approval remains pending.

No shared stay-specific staff assignment/history relation was found. `staff_department_assignments` and `staff_shifts` describe department/shift links, not assignment to an ICU stay. `icu_stays.attending_staff_id` and `admitting_staff_id` are single current fields, not time-bounded care-team history. The proposed `hms.icu_stay_staff_assignments` remains necessary for that history unless a reviewed equivalent is approved.

## 9. Fresh legacy ICU scan

The bounded aggregate scan used the wrapper-specific metadata/category/classification markers from the existing ICU modules and repeated the previous mapping audit's supplemental checks. It found zero candidates:

| Generic table | Strict ICU marker count | Union of strict and supplemental candidates |
|---|---:|---:|
| `hms.admissions` | 0 | 0 |
| `hms.beds` | 0 | 0 |
| `hms.observations` | 0 | 0 |
| `hms.care_plans` | 0 | 0 |

No legacy mapping or preservation work is indicated by this snapshot. This is time-bounded evidence; repeat the scan immediately before any future API cutover. No existing records were reclassified, updated, or deleted.

## 10. Migration runner, sequencing, and recovery

The current `db:migrate:status` command succeeded against the guarded project. It confirmed the `20260930` baseline (cutoff `20260929`), 24 historical migrations preserved as baseline history, and a present ledger. The two post-baseline migrations are clean: `20261001_emergency_triage_admin_rbac.sql` is recorded as adopted and `20261001_emergency_triage_workflow.sql` as applied. No ICU migration is present or pending.

The runner discovers forward files by `YYYYMMDD_name.sql`, hashes exact file bytes with SHA-256, rejects altered historical files and duplicate versions, holds its advisory migration lock during application, and runs each migration plus its ledger row in one transaction. A failure rolls back that migration and stops later migrations. This supports one new additive ICU forward migration without changing the baseline, runner, fingerprint, or historical files.

The migration must follow parent-key prerequisites → ICU composite FKs and approved consistency triggers → active-assignment unique indexes/checks → approved support relations. Keep DDL transaction-compatible: `CREATE INDEX CONCURRENTLY` cannot run inside the runner's transaction. Ordinary unique-index/constraint creation can scan and lock existing parent tables; assess table size and lock duration in the disposable environment. If production lock limits require concurrent index construction, that operation needs a separately reviewed protocol rather than being placed in the runner's atomic migration.

Rollback before commit is transactional. After a migration commits, the runner does not fabricate or execute a destructive down migration; use a reviewed forward repair or restore/PITR to a separate target. A migration-specific recovery plan and two deterministic disposable replays remain required before any remote cutover.

## 11. Blockers and actions before migration

No data conflict blocks entry to a disposable replay. Before writing or applying a migration:

1. Obtain the project/security/database and clinical approvals already listed in the architecture decision record. This technical report does not resolve them.
2. Review the exact additive DDL, including seven missing composite parent keys, tenant-consistency triggers, one-open-assignment indexes, and the minimal idempotency/care-team relations if approved.
3. In a separate disposable environment, replay the new migration twice from the approved baseline, verify transaction/ledger/checksum behavior and synthetic tenant/resource relationships, and measure locking.
4. Run repository, service, API, tenant, actor, audit/history, concurrency, idempotency, and synthetic workflow tests before any remote cutover.
5. Repeat the aggregate legacy scan immediately before cutover and stop for owner review if candidates appear.

The live actor snapshot has no active ICU permission assignments and five auth-linked app users without staff rows. This does not block a disposable schema replay; any later assigned clinical actor must have exactly one same-organization staff row, otherwise the operation must be rejected.

## 12. Safety counters

- Database writes: **0**
- Migrations created/executed: **0 / 0**
- Source changes: **0**
- Permission changes/grants: **0**
- RLS changes: **0**
- Navigation changes: **0**
- Emergency/Triage changes: **0**
- Local tests or disposable replay: **0**
- Patient identifiers or clinical values selected/reported: **No**

**TECHNICAL_GATE_PASSED** — the current data and runner checks support proceeding to an approved disposable migration/replay. This result is not implementation authorization and is not approval to change the remote database.
