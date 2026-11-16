# ICU / Critical Care Disposable Migration Replay

**Final status: REQUIRES_DDL_REVIEW**

This task stopped before migration creation or database writes. The disposable target was reached read-only, but it does not represent the pinned migration baseline, and the architecture decision record still marks the relevant project/security and clinical decisions as pending. No DDL was guessed and no runner guard was bypassed.

## 1. Scope and safety

Only local repository files and the explicitly named loopback database were inspected. The database connection used explicit settings `127.0.0.1:5433`, database `hms_baseline_replay`, user `postgres`, SSL disabled for loopback, and a read-only transaction. Verified server identity: PostgreSQL 17.11; server address `127.0.0.1/32`; `transaction_read_only=on`; rollback completed.

The remote Supabase project was not contacted. No migration, schema, data, permission, navigation, source, or Emergency/Triage change was made. No migration was created, so there is no new filename checksum to report. The proposed candidate name `20261002_icu_critical_care_integrity.sql` is not reserved or present.

## 2. Disposable target versus pinned baseline

The local target currently has:

| Check | Result |
|---|---|
| Database / user / endpoint | `hms_baseline_replay` / `postgres` / loopback port 5433 |
| PostgreSQL | 17.11 |
| Read-only verification | Passed; transaction rolled back |
| HMS ordinary tables / views | 202 / 1 |
| ICU relations present | 15 |
| `hms.schema_migrations` | Absent |
| Current HMS application-schema fingerprint | `d45d52a6bca845d3d763c01d86f5c9c49d1e3bdd84d474f8bbe9a3a6053faa42` |
| Pinned approved baseline fingerprint | `d8381c8f9f615e466bc91f2cae5ebfb99bab3dbab3f2027fee7451d9d665dd92` |

The pinned baseline is the pre-Emergency/Triage-workflow catalog. The local database has the post-Emergency/Triage-workflow schema fingerprint and three more HMS tables than the pinned baseline, but no ledger. Recreating the pinned baseline and bringing it to the current pre-ICU shape would require handling the existing Emergency/Triage forward migrations. This task forbids Emergency/Triage changes, so the current local state cannot be reset and reproduced from the pinned baseline within this task's boundary.

The migration runner's `local-test` resolver accepts only database names beginning `hms_migration_runner_test_`; this target is named `hms_baseline_replay`. The development resolver is tied to the guarded configured project. The migration runner was not modified, and its safety checks were not bypassed to run against this target.

## 3. Architecture and DDL review

The named source `tests/reports/icu-critical-care-architecture-decision-record-2026-10-02.md` states **PROPOSED DECISIONS PENDING HUMAN APPROVAL** and **Implementation authorized: NO**. It marks all project/security/database decisions A–F pending and all clinical decisions A–O as requiring clinical approval. The task makes several additions conditional on an approved architecture decision, but no approval record resolving those conditions is present.

The following is the exact object inventory that needs review; it is not approved SQL and was not written:

1. Seven exact parent unique keys: `facilities(id, organization_id)`, `patients(id, organization_id)`, `encounters(id, patient_id, facility_id)`, `admissions(id, patient_id, encounter_id)`, `staff(id, organization_id)`, `icu_units(id, facility_id)`, and `icu_stays(id, patient_id)`.
2. Composite FKs for stay-to-encounter/patient/facility, stay-to-admission/patient/encounter, stay-to-unit/facility, and child-row-to-stay/patient relationships where both sides contain the columns. Join-only facility/organization, staff/stay, ICU-bed/physical-bed/ward, and ventilator/current-bed relationships need approved trigger or service enforcement; ordinary FKs alone cannot enforce them.
3. Partial unique indexes for one open bed assignment per ICU bed, one open bed assignment per stay, and one open ventilator assignment per ventilator. Bed occupancy is Clinical Decision I and remains pending.
4. `hms.icu_action_requests` only if the proposed ICU-owned idempotency design is approved, with organization, authenticated app-user actor, operation, idempotency key, request hash, outcome/resource reference, and timestamps under a unique scoped key.
5. `hms.icu_stay_staff_assignments` only if the proposed time-bounded care-team history is approved. Its role, actor fields, same-organization checks, active-assignment uniqueness, and interval behavior require review; care-team roles and eligibility are explicitly pending clinical/security approval.

No lifecycle/status checks, monitoring thresholds, alerts, permission grants, RLS, generic unit model, duplicate physical-bed model, or Emergency/Triage changes were designed or added.

## 4. Why replay and synthetic tests did not run

- Creating the seven parent keys and tenant constraints would implement Project/Security Decision B, which is still pending in the architecture record.
- The requested occupancy indexes encode Clinical Decision I; ventilator rules and care-team assignment rules are also pending clinical decisions M and N.
- The two support relations are explicitly conditional on approval, and the source approval record does not approve them.
- The specified local target is not at the pinned baseline and has no ledger. The safe runner cannot treat it as a baseline-adopted target as-is. Rebuilding the pinned baseline while leaving Emergency/Triage untouched is not possible from the inspected current target state under the task constraints.

Consequently, there is no replay #1 or #2, no synthetic constraint/idempotency/staff test, no locking measurement, and no rollback test. No test data was inserted, even temporarily.

## 5. Required actions before retrying

1. Record approvals for the specific project/security and clinical decisions that determine the tenant constraints, occupancy invariants, support tables, care-team roles, and unit/bed ownership. The existing architecture record alone is not an approval.
2. Select and authorize a disposable target whose baseline and migration ledger can be verified by the existing runner without changing the runner or bypassing target guards. Reconcile how the target reaches the approved pre-ICU schema while respecting the prohibition on Emergency/Triage changes.
3. Review the complete trigger/FK/index DDL, including parent-side change guards, trigger ordering, lock behavior, and recovery steps.
4. After those points are resolved, create one forward migration, run two disposable replays, execute synthetic acceptance/rejection cases in rollback-scoped transactions, measure disposable lock behavior, and prove rollback.

## 6. Safety counters

- Remote database writes: **0**
- Remote migrations executed: **0**
- Remote permission changes: **0**
- Remote source changes: **0**
- Remote navigation changes: **0**
- Remote Emergency/Triage changes: **0**
- Local database writes: **0**
- Local migrations executed: **0**
- Migration files created or modified: **0**
- Tests, synthetic inserts, or disposable replays run: **0**

**REQUIRES_DDL_REVIEW**
