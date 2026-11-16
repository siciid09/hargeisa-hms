# HMS Migration Runner Remote Pre-flight

**Classification: BLOCKED**  
**Date:** 2026-10-01  
**Scope:** Read-only verification of the configured HMS Supabase PostgreSQL target. No database objects or rows were changed.

## Identity and transport

- Project reference: `urcwaqwiqsoiomqovxrf`, matching the configured Supabase URL, database username suffix, and the September 30 catalog capture.
- Database/user/version: `postgres` / `postgres` / PostgreSQL 17.6.
- Direct PostgreSQL client transport: TLS 1.3; Node reported `authorized=true`, no authorization error, and issuer `Supabase Intermediate 2021 CA`. The connection used the runner's configured TLS options and the trusted CA fallback.
- `BEGIN TRANSACTION READ ONLY` returned `transaction_read_only=on`; every catalog, permission, ledger, and aggregate query was rolled back.

The runner's own `status` command exited 1 with `The development PostgreSQL connection is not using verified TLS.` Its `verifyDatabaseIdentity` check relies on `pg_stat_ssl`, which reported `false` through the Supabase pooler even while the Node TLS socket was encrypted and certificate-authorized. This fail-closed discrepancy prevents the runner's status/adoption/apply path from passing on this target and needs a separate runner fix/review.

## Schema baseline

| HMS catalog measure | Expected capture | Live pre-flight | Result |
|---|---:|---:|---|
| Ordinary tables | 199 | 199 | Match |
| Columns | 3,004 | 3,004 | Match |
| Constraints | 1,250 | 1,250 | Match |
| Indexes | 518 | 518 | Match |
| Routines | 42 | 42 | Match |
| Triggers | 104 | 104 | Match |
| Sequences | 3 | 3 | Match |
| Views | 1 | 1 | Match |
| RLS-enabled / forced tables | 0 / 0 | 0 / 0 | Match |
| RLS policies | 0 | 0 | Match |

The manifest's recorded baseline digest is `0ef4cfd2debe55353f71227e95db2ae2516869b85baed5bb5b35857c48940b5c`. **A live fingerprint was not computed and a digest match is not established.** The approved Phase 3 decision record explicitly says `hms-schema-fingerprint/v1` was proposed, not approved or calculated. The Phase 4 second replay records `0ef4…` as a recomputed capture/replay hash, but also says its temporary serializer was removed and the earlier first-replay digest (`19899931dce0fe2e2620c34a1e42db35a9fe4b5701217b2e2d74caae824ded81`) could not be reproduced. Counts matching does not substitute for the requested full fingerprint.

Evidence: [Phase 3 decision record](hms-phase3-approved-decision-record-2026-09-30.md), [Phase 4 second replay](hms-phase4-second-local-replay-2026-10-01.md), [baseline manifest](../../database/hms-migration-baseline.json), [captured schema](hms-live-schema-capture-2026-09-30.md).

The Emergency/Triage D14 catalog comparison against the captured schema matched for column properties, constraints, index definitions, trigger definitions, and RLS state. Each table retains its prior shape: `emergency_events` has 11 columns, 4 constraints and 1 index; `triage_assessments` has 12 columns, 4 constraints and 1 index; neither has a non-internal trigger or RLS policy.

## Ledger and Emergency/Triage workflow

- `hms.schema_migrations`: absent. No ledger or contents were created/read beyond the existence check.
- Support tables `triage_assessment_history`, `emergency_action_requests`, and `patient_identity_history`: all absent.
- All 22 requested new workflow/patient-identity columns: absent.
- Informational counts only: `emergency_events=1`, `triage_assessments=1`. No row values were selected.
- Therefore the specified Emergency/Triage workflow migration is not present in the checked objects. No migration was run.

## RBAC postcondition

- One Hargeisa Group Hospital organization and one active `admin` / `Administrator` role were found.
- All eight expected permission codes exist exactly once and each has one assignment to that Hargeisa Administrator role; zero expected codes are missing.
- Duplicate role-permission groups are zero for the eight codes and zero across the full role-permission table.
- Current recipients are the Hargeisa Administrator and the Test Hospital B `Org B Administrator`; the latter's eight assignments are recorded as pre-existing in the pinned RBAC postflight evidence. No unrelated non-Administrator role appears among recipients. The third organization, Test Hospital, has no recipient for these codes.
- Current user-role totals are five assignments, all active; four belong to the Hargeisa Administrator role, matching the prior RBAC report. The hash-pinned RBAC migration report records that its transaction verified no user-role assignment changes and no role-permission delta beyond the reviewed Hargeisa Administrator grants. A current snapshot alone cannot recreate the pre-migration state.

## Decision and safety record

**BLOCKED** because the live full-schema fingerprint cannot be compared to an approved, reproducible fingerprint: Phase 3 did not approve the fingerprint standard, and the exact Phase 4 serializer was not retained. Also, the migration runner's status command refuses this TLS-verified pooler connection because its server-side `pg_stat_ssl` check reports false. Catalog counts, D14 definitions, current RBAC assignments, ledger absence, and workflow-object absence were read-only verified.

- Remote database writes: **0**.
- Migrations, baseline adoption, RBAC adoption, DDL, RLS changes, role changes, user-role changes, and clinical data changes: **none**.
- No credentials, tokens, connection strings, patient identifiers, or clinical values are included in this report.

