# ICU / Critical Care — Final DDL, Lock, Recovery, and Disposable Target Review

**Review result: DDL DESIGN REVIEWED; DISPOSABLE MIGRATION PREPARATION BLOCKED.** The current user instruction authorizes ICU implementation and disposable replay, with production excluded. Project/security/database decisions A–F and clinical decisions A–O are recorded approved. This review does not authorize a production migration.

## 1. Scope and evidence

Reviewed the approved architecture decision record, persistence specification, technical pre-migration validation, legacy-data mapping audit, pinned schema capture/artifact, migration runner, clean-install seed manifest, clean-install integration test, disposable PostgreSQL helper, and existing ICU modules/routes. The review stayed local and read-only. The 2026-10-02 technical snapshot reported all 15 ICU/ventilator tables empty and the legacy scan reported zero generic ICU candidates; these are time-bounded findings, not a fresh current-database scan.

No database connection or SQL was made. No source, migration, permission, RLS, navigation, Emergency/Triage, baseline, runner, or fingerprint change was made.

## 2. Exact additive DDL scope reviewed

The proposed single migration is `database/migrations/20261002_icu_critical_care_integrity.sql`. It must remain transactional under the existing migration runner and must not include seed rows, permission grants, historical-data backfill, RLS changes, or changes to shared clinical ownership.

### Existing keys to reuse

The pinned catalog already has usable unique keys for `facilities(organization_id,id)`, `patients(organization_id,id)`, and `departments(facility_id,id)`. These can be referenced in matching column order. The old validation's “exact key missing” entries used the reverse order for some candidates; they do not imply that those exact ordered indexes must be duplicated.

### Supporting unique keys to add

Add only missing, non-null-compatible supporting keys for:

- `encounters(id,patient_id,facility_id)`
- `admissions(id,patient_id,encounter_id)`
- `staff(organization_id,id)`
- `icu_units(facility_id,id)`
- `icu_stays(id,patient_id)`
- `locations(facility_id,id)` where used to bind an ICU unit location
- `wards(facility_id,id)` where used by the physical-bed consistency guard
- `assets(facility_id,id)` where used to bind a ventilator to an asset

Before creating these unique indexes, the migration must perform an explicit duplicate-tuple preflight and fail with a named constraint error if any duplicate exists. The existing technical report's zero-duplicate result is evidence from its capture only.

### Composite FKs and joined consistency guards

Add composite FKs for stay-to-encounter `(encounter_id,patient_id,facility_id)`, stay-to-admission `(admission_id,patient_id,encounter_id)`, stay-to-unit `(facility_id,icu_unit_id)`, and child-to-stay/patient `(icu_stay_id,patient_id)` for ICU clinical children that store both values, including ventilator assignments.

Use narrowly scoped constraint triggers plus service validation for consistency PostgreSQL cannot express through the stored column pairs: stay facility versus patient organization and staff organization; ICU unit department/location versus facility where a direct composite FK cannot be used; ICU overlay unit versus physical bed's ward-derived facility; bed assignment versus stay/unit/bed; ventilator/asset versus stay facility; and later updates to joined parent location/organization data that could invalidate an ICU relationship. Parent-change guards must be included where needed so a valid ICU row cannot become invalid after its referenced shared row moves.

Triggers must take the relevant referenced rows in a documented stable table/id order and must reject incompatible parent moves rather than rewriting clinical history. Every service mutation repeats the same tenant and relationship checks in its transaction. No `organization_id` copy is added to ICU children solely for convenience.

### Workflow and history objects

- Add `icu_stays.version integer NOT NULL DEFAULT 1` with a positive-value check for compare-and-swap.
- Add the approved lifecycle check for `planned`, `awaiting_admission`, `admitted`, `active`, `discharge_pending`, `transferred`, `discharged`, `deceased`, and `cancelled`; terminal states are not reopened. If enforcing one current stay per patient, the partial unique predicate is exactly the live states `admitted`, `active`, and `discharge_pending`; planned/awaiting stays do not occupy the active slot.
- Add partial unique indexes `icu_bed_assignments_one_open_per_bed_uq` on `(icu_bed_id) WHERE released_at IS NULL`, `icu_bed_assignments_one_open_per_stay_uq` on `(icu_stay_id) WHERE released_at IS NULL`, and `ventilator_assignments_one_open_per_ventilator_uq` on `(ventilator_id) WHERE released_at IS NULL`.
- Add append-only correction links and nonempty reasons on correction-capable finalized ICU record types. Assessments need explicit draft/finalized status and finalization time; finalized rows are immutable, and a correction is a new linked row.
- Add `icu_action_requests` scoped by organization, authenticated app user, operation, and idempotency key; store a SHA-256 request hash and a minimal replay result/resource reference, not clinical request payloads. Same key/hash replays the prior result; same key/different hash conflicts.
- Add time-bounded `icu_stay_staff_assignments`, with staff eligibility/organization checks, actor attribution, interval validation, and duplicate-active-assignment protection. Do not invent role strings: assignment availability must remain gated on an explicitly configured/approved clinical role vocabulary.

No alert thresholds, monitoring cadence values, fluid conversion factors, drug protocols, staffing ratios, or other unapproved clinical values are embedded. ICU monitoring and fluid rows remain the only ICU sources for their ICU-specific events; shared HMS domains remain authoritative for shared concepts.

## 3. Lock and concurrency review

The runner applies a migration and its ledger result in one transaction while holding its advisory lock. The migration must use ordinary `CREATE INDEX` and must not use `CREATE INDEX CONCURRENTLY`, which is incompatible with that transaction model.

Regular `CREATE INDEX` takes a `SHARE` table lock and blocks writes while it scans/builds the index. Adding a foreign key takes `SHARE ROW EXCLUSIVE` locks on both the referencing and referenced tables. `NOT VALID` followed by `VALIDATE CONSTRAINT` can defer the data scan, but validation still scans and takes `SHARE UPDATE EXCLUSIVE` on the altered table plus `ROW SHARE` on the referenced table. Most other `ALTER TABLE` subforms require `ACCESS EXCLUSIVE`; therefore the migration must keep those statements narrow and complete quickly. Locks remain held until the transaction commits. These lock behaviors are documented for PostgreSQL 17 in the [ALTER TABLE reference](https://www.postgresql.org/docs/17/sql-altertable.html) and [explicit locking reference](https://www.postgresql.org/docs/17/explicit-locking.html).

The disposable schema-only install has no application rows, so key/index/FK validation should be small; it does not estimate production lock duration. A future production rollout needs a separate reviewed window and lock/statement timeout policy, and is outside this authorization. Service lock order is: stay row; resource rows (beds/devices) sorted by UUID; active assignment rows; clinical child writes; audit and idempotency outcome in the same transaction. A two-session disposable test must exercise competing placement, device assignment, and stale-version requests to detect deadlocks and verify one-winner behavior.

## 4. Transaction and recovery plan

1. Run the migration only through the established runner on a newly provisioned, prefixed loopback target after the clean-install chain and identity checks pass.
2. The migration and `applied` ledger row commit atomically. Any DDL, compatibility preflight, trigger validation, or postcondition failure rolls back the entire migration transaction; the runner stops and does not proceed to later versions.
3. On failure, preserve the error and disposable run receipt, confirm the runner reports the migration pending, then discard only the exact run-owned database through the existing provisioner. Do not retry blindly against an uncertain target.
4. After commit, use a reviewed forward repair or restore a verified snapshot to a separate target. Do not fabricate destructive DOWN SQL or restore production data into a test target.
5. Before any future cutover, repeat the aggregate legacy scan and relationship integrity scan. Any newly found legacy records stop cutover until separately mapped and preserved.

## 5. Disposable target preparation

The repository already has `tests/helpers/hms-disposable-postgres.mjs` and `npm run test:db-clean-install`. The helper creates a UUID-named `hms_migration_runner_test_*` database only after verifying a PostgreSQL 17 loopback provisioning connection to database `postgres`, confirms the new target is empty, stamps a run ownership comment, and drops only that exact target. It refuses non-loopback/Supabase endpoints and pre-existing targets. The clean-install test replays the pinned schema artifact, approved seed, and the two unchanged Emergency/Triage migrations.

At this review, `HMS_MIGRATION_TEST_PROVISIONING_URL` was not configured in the process environment or as a safe loopback setting in `.env.local`. `docker`, `initdb`, `pg_ctl`, `psql`, `createdb`, and `pg_isready` are unavailable in this environment. No database was created or contacted. The old `hms_baseline_replay` target is not reused. **Disposable migration preparation cannot begin until a local PostgreSQL 17 provisioning service and its dedicated local-only provisioning URL are available.** Do not put production credentials in that setting.

Once available, the repository-supported sequence is:

1. Set `HMS_MIGRATION_TEST_PROVISIONING_URL` locally to a loopback PostgreSQL 17 admin URL whose database path is `postgres` and whose `sslmode` is `disable`; do not send its credential value in chat.
2. Run `npm run test:db-clean-install` twice after the ICU migration and clean-install assertions are added. Each invocation must create its own UUID-prefixed DB, replay the full pinned baseline + clean seed + existing Emergency/Triage migrations + ICU migration, verify schema fingerprint/ledger/integrity/synthetic cases, and remove only its own DB.
3. Compare both final fingerprints and all structural/behavioral assertions. A failed replay blocks implementation release; no production target is used.

## 6. Status and safety counters

DDL/lock/recovery review: **COMPLETE**. Disposable target readiness: **BLOCKED BY MISSING LOCAL POSTGRESQL PROVISIONER**. Migration created/executed: **0 / 0**. Source changes: **0**. Remote database connections/writes/migrations: **0 / 0 / 0**. Permissions, RLS, navigation, Emergency/Triage, baseline, runner, and fingerprint infrastructure remain unchanged. ICU implementation files remain unchanged.

**Next required prerequisite:** make the approved local PostgreSQL 17 provisioning service available and configure only the dedicated loopback provisioning URL; then the ICU migration and implementation can be built and proven through two disposable clean-install replays.
