# HMS Migration Runner Hardening — 2026-10-01

**Final classification: BLOCKED.** TLS verification and the repository-owned fingerprint implementation are hardened and regression-tested. The reference capture now has an explicit reproducible digest, but the existing local replay has additional and changed schema objects, so reference/replay equivalence is not established. No Supabase connection was made after implementation.

## Changes

- `scripts/hms-migration-runner.mjs` now checks node-postgres’s live TLS socket (`encrypted`, `authorized`, authorization error, peer certificate), requires the strict TLS options, configured hostname, and a readable trusted CA, and no longer treats `pg_stat_ssl` as authoritative. It validates that the Supabase HTTPS URL, database URL, and expected project reference identify the same project; rejects TLS override settings; and retains production-target and loopback-only guards.
- `scripts/hms-schema-fingerprint.mjs` defines `hms-schema-fingerprint/v1`, canonical JSON with explicit nulls, stable record/key ordering, UTF-8 SHA-256, a catalog-only HMS schema collector, a capture fingerprint function, and a local replay comparison CLI. It covers relations/tables, columns, constraints, indexes, sequences, routines, triggers, views/materialized views, and RLS policies. It excludes OIDs, owners, ACLs, estimates, sequence values, application rows, and schemas outside `hms`.
- The migration runner recomputes the pinned capture digest when reading the baseline and computes the live HMS fingerprint inside `BEGIN TRANSACTION READ ONLY` before baseline adoption. The shared module is exported for authenticated read-only preflight callers; it was not used to reconnect to Supabase in this task.
- The old manifest hash could not be recreated because its temporary serializer was not retained. The manifest now pins the digest of the approved capture and a SHA-256-pinned reconciliation record. The local replay mismatch remains explicit and is not treated as an accepted baseline.

## Fingerprint Reconciliation

| Source | Database/version | SHA-256 | Result |
|---|---|---|---|
| Pinned 2026-09-30 capture | Captured HMS schema | `d8381c8f9f615e466bc91f2cae5ebfb99bab3dbab3f2027fee7451d9d665dd92` | Recalculated reproducibly; stored in baseline manifest |
| Existing local replay | `hms_baseline_replay`, PostgreSQL 17.11, `127.0.0.1:5433` | `d45d52a6bca845d3d763c01d86f5c9c49d1e3bdd84d474f8bbe9a3a6053faa42` | Does not match reference |

Two separate read-only runs returned the same reference and replay digests. Matched constraints, indexes, routines, triggers, and views canonicalize equally across the captured PostgreSQL 17.6 metadata and replay PostgreSQL 17.11 metadata.

The local replay has three tables absent from the capture: `emergency_action_requests`, `patient_identity_history`, and `triage_assessment_history`. It has 66 extra columns, 58 extra constraints, 18 extra indexes, 5 extra routines, and 10 extra triggers. `patients.medical_record_number` and `patients.first_name` are nullable in the replay but `NOT NULL` in the capture. These schema differences block equivalence. No table/data repair or replay reset was attempted.

The detailed baseline change rationale and evidence are in [the pinned reconciliation report](hms-schema-fingerprint-reconciliation-2026-10-01.md) and its JSON companion.

## Verification

| Check | Result |
|---|---|
| Runner unit and CLI test command | **PASS** — 14 passed, 0 failed |
| Runner database integration test | **NOT RUN** — skipped because `HMS_MIGRATION_TEST_DATABASE_URL` is unset. Running it would create `hms.schema_migrations`, prohibited by this task. |
| Fingerprint tests | **PASS** — 7 passed, 0 failed; includes repeatability, record ordering, OID/owner/sequence-value/row exclusion, structural changes, RLS/policy changes, and PostgreSQL deparser normalization. |
| Targeted ESLint | **PASS** — 0 errors, 0 warnings |
| Full ESLint | **PASS WITH WARNINGS** — 0 errors, 52 existing warnings outside this change |
| TypeScript/build | **NOT RUN** — this change is limited to JavaScript migration scripts/tests and reports; neither check was requested for this task. |
| Post-change Supabase TLS smoke test | **NOT RUN** — explicitly not permitted after implementation. Socket and configuration behavior passed the regression tests. |
| Local replay comparison | **BLOCKED** — deterministic hashes differ, with the schema differences listed above. |

TLS tests cover an encrypted, authorized client socket even without `pg_stat_ssl=true`; encrypted but unauthorized sockets; authorization errors; missing peer certificates; insecure target options; missing CA; production-project mismatch; production database URL mismatch; Supabase/database URL mismatch; and loopback restrictions. No live Supabase TLS connection was opened after the code change.

## Safety Record

- Supabase connections after implementation: **0**.
- Remote writes: **0**.
- Supabase migrations executed: **0**.
- Remote `hms.schema_migrations` created: **false**.
- Baseline adoption or migration execution: **none**.
- Emergency/Triage schema changed by this task: **false**.
- Local replay schema/data changed by this task: **false**.
- Clinical/application rows queried: **none**. Local verification queried PostgreSQL catalogs in read-only transactions and rolled them back.

## Files Changed

- `scripts/hms-migration-runner.mjs`
- `scripts/hms-schema-fingerprint.mjs`
- `tests/hms-migration-runner.test.mjs`
- `tests/hms-migration-runner.integration.test.mjs`
- `tests/hms-schema-fingerprint.test.mjs`
- `database/hms-migration-baseline.json`
- `tests/reports/hms-schema-fingerprint-reconciliation-2026-10-01.md`
- `tests/reports/hms-schema-fingerprint-reconciliation-2026-10-01.json`
- `tests/reports/hms-migration-runner-hardening-2026-10-01.md`
- `tests/reports/hms-migration-runner-hardening-2026-10-01.json`

**Remaining blocker:** investigate why the preserved local replay contains the three additional Emergency/Triage tables and associated DDL and why two patient columns have different nullability. This report does not authorize changing that schema or using the hardened runner against Supabase.
