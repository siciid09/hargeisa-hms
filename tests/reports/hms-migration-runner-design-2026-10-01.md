# HMS Migration Runner and Ledger Design

**Status: PASS WITH LIMITATION — MIGRATION RUNNER + LEDGER READY FOR REVIEW**  
**Date:** 2026-10-01  
**Scope:** Implement the HMS migration runner, baseline/adoption representation and local PostgreSQL tests. This did not apply any project migration to Supabase.

## Current problem

The application expects the Emergency/Triage workflow schema, but the configured HMS database was previously reported as missing workflow columns and support tables. The existing `20261001_emergency_triage_workflow.sql` is recorded as applied only to the disposable local replay. The separate Administrator RBAC migration was previously reported as applied to the configured HMS database. Those prior findings were not rechecked against Supabase in this task.

There are 26 migration files in the workspace: 24 approved historical migrations through 2026-09-29, followed by the two 2026-10-01 Emergency/Triage migrations. The historical set is represented by the current 2026-09-30 schema baseline; it must not be replayed against that schema or falsely entered as 24 individually executed migrations.

## Ledger design

The runner bootstraps one HMS-owned table, `hms.schema_migrations`, only during explicit baseline adoption. `status` and `dry-run` do not create it. The table contains:

| Column | Definition |
|---|---|
| `id` | `bigint GENERATED ALWAYS AS IDENTITY`, primary key |
| `version` | `text`, unique; the complete filename stem so same-day migrations remain distinct |
| `migration_name` | `text`, unique |
| `checksum` | `char(64)`, checked lowercase SHA-256 |
| `record_type` | `text`, `baseline` or `migration` |
| `applied_at` | `timestamptz`, defaults to `clock_timestamp()` |
| `execution_time_ms` | nonnegative `bigint` |
| `applied_by` | PostgreSQL `name`, defaults to `current_user` |
| `status` | `baseline`, `applied` or `adopted`, constrained by record type |
| `details` | `jsonb`, used for baseline manifest and adoption evidence |

The table also has unique keys for version and migration name, checks for checksum/status/record-type/timing, and a partial unique index that permits one baseline row. Before using an existing relation, the runner verifies its column types, validated constraints, baseline index, and that RLS and policies are absent. It never accesses the Supabase service ledgers under `auth`, `realtime` or `storage`.

## Baseline and adoption

`database/hms-migration-baseline.json` identifies baseline `20260930` with cutoff `20260929`. It pins the approved Phase 3 manifest, the 24 historical migration hashes, the schema capture digest, and the `hms-schema-fingerprint/v1` reference digest. The runner checks those files and hashes before commands proceed.

Adoption writes one row with `record_type='baseline'` and `status='baseline'`. Its details contain the cutoff, historical-manifest digest, schema-capture digest, target project reference and fingerprint assertion. It does not claim that any of the 24 historical files were executed. Adoption requires explicit flags for the baseline version, a separately completed read-only schema comparison and the expected fingerprint.

The Administrator RBAC migration is listed as a post-baseline adoption candidate, backed by the hash-pinned report `tests/reports/emergency-triage-admin-rbac-final-result.md`. Its adoption records `status='adopted'`; it does not execute the migration SQL. The runner requires the exact evidence path, a fresh read-only postcondition attestation and an explicit version confirmation.

**Review limitation:** the runner does not calculate the complete live HMS catalog fingerprint. `--schema-fingerprint` and `--confirm-schema-preflight=YES` are operator attestations that the live schema was independently compared with the approved reference. The RBAC postcondition is also confirmed by an operator; the runner pins the prior report but does not independently query the role-permission result. Do not use either adoption command against Supabase until those checks and this design have been reviewed.

## Runner behavior and safety

- Full filename stems are unique versions. Files sort deterministically by version and filename.
- SHA-256 is computed from exact file bytes. A changed/missing historical file, unmanifested pre-baseline file, changed applied migration, unknown ledger entry or checksum mismatch stops the command before SQL execution.
- The runner parses each migration’s outer `BEGIN;` and `COMMIT;` wrappers and removes only those boundaries. A SQL lexer preserves semicolons inside comments, standard and escape strings, identifiers and dollar-quoted routine bodies. All 26 current files passed this check; none was modified.
- A PostgreSQL session advisory lock covers ledger inspection and all migration transactions. Each migration body and its success row execute in one transaction. SQL or ledger-insert failure rolls back both; later migrations do not run.
- `status` and `dry-run` use read-only transactions and do not take a write lock, create a ledger, or apply SQL.
- Development mode requires an explicit target, matching Supabase HTTPS project reference, matching database username suffix and expected project reference. TLS uses `rejectUnauthorized: true` and hostname verification; URL `sslmode` overrides are rejected. Configured production Supabase and PostgreSQL URLs are both parsed and must identify the same project before the runner will reject a production target.
- Local integration mode accepts loopback PostgreSQL only and requires a database name beginning `hms_migration_runner_test_`.
- Output contains safe identity fields and migration names/checksums only. No connection string, credential, token or CA contents are printed.

## Commands

The package scripts are:

```text
npm run db:migrate:status
npm run db:migrate:dry-run
npm run db:migrate
npm run db:migrate:adopt-baseline
npm run db:migrate:adopt
npm run test:db-migrations
```

For a configured development target, pass the target and expected reference explicitly, for example:

```text
npm run db:migrate:status -- --target=development --expected-project-ref=<approved-ref>
npm run db:migrate:dry-run -- --target=development --expected-project-ref=<approved-ref>
```

Write commands require separate explicit confirmation flags. Baseline adoption additionally requires `--confirm-schema-preflight=YES` and the pinned fingerprint. RBAC adoption additionally requires `--confirm-postcondition=YES` and the pinned report. Migration execution requires `--confirm-apply=YES`.

## Test results

The 12 unit tests passed. The PostgreSQL integration test passed against a newly created temporary loopback PostgreSQL 17.11 database. It tested ledger creation and shape, successful recording, already-applied detection, checksum mismatch, failed SQL rollback, rollback when ledger insertion fails, advisory-lock serialization, status and dry-run zero writes, baseline/adoption semantics and service-ledger isolation. The temporary database was dropped after the test. A read-only postcheck found zero remaining temporary runner-test databases and confirmed the existing `hms_baseline_replay` database still has no HMS migration ledger.

The project command `npm.cmd run test:db-migrations` passed 12 tests and skipped the integration test because `HMS_MIGRATION_TEST_DATABASE_URL` was not set for that invocation. The integration case was run separately with the required local-only test target and passed. Targeted ESLint passed with zero warnings/errors. Node syntax checks passed. TypeScript and Next build were not run because no TypeScript or application/Next.js files changed.

The integration test placed sentinel rows in local test-database tables named `auth.schema_migrations`, `realtime.schema_migrations` and `storage.migrations` and verified they were unchanged. No Supabase service table was contacted.

## Migration status and next deployment sequence

This task did not connect to the configured Supabase database. Its ledger and current status therefore remain **NOT VERIFIED remotely**. Based on the checked-in manifest and prior reports, after reviewed baseline adoption and RBAC adoption, `20261001_emergency_triage_workflow.sql` should be the pending workflow migration.

The later controlled sequence is:

1. Recheck target identity and compare the current schema read-only with the approved baseline fingerprint.
2. Review this ledger shape and explicitly record the single baseline marker.
3. Recheck the Emergency Administrator role-permission postcondition read-only and explicitly adopt the already-applied RBAC migration using its pinned report.
4. Run `db:migrate:dry-run` and confirm the workflow migration is the only pending SQL migration.
5. Only after separate approval, run `db:migrate` with the expected target and `--confirm-apply=YES`; then perform read-only postflight.

**No step above was run against Supabase here. The Emergency/Triage workflow migration remains unexecuted against the configured HMS database.** No Emergency/Triage schema or data, RBAC, RLS, patient data, navigation, environment configuration or unrelated module was changed.

## Final continuation verification

The final source review found that the production guard previously trusted `PRODUCTION_SUPABASE_URL` without comparing a simultaneously configured `PRODUCTION_DATABASE_URL`. The guard now derives both project references and refuses mismatched production configuration; a unit regression test covers that case.

On the final code:

- `node --test tests/hms-migration-runner.test.mjs tests/hms-migration-runner.integration.test.mjs`: **13 passed, 0 failed, 0 skipped**. The integration case used a fresh loopback PostgreSQL 17.11 database and removed it afterward.
- Read-only local postflight confirmed zero remaining `hms_migration_runner_test_*` databases and no `hms.schema_migrations` ledger in `hms_baseline_replay`.
- Full `npm.cmd run lint`: exit 0, **0 errors and 52 warnings** across the repository. Targeted ESLint on the runner and its tests after the final code edit: **0 warnings and 0 errors**.
- Node syntax checks on the runner and both tests passed.
- TypeScript and Next.js build were not run because the final task changes are JavaScript, test, package-script and report files; no TypeScript or application page code changed.
- No Supabase connection was opened, and no remote schema, data, permissions, RLS, or migration state was changed.

## Files changed

- Added `scripts/hms-migration-runner.mjs`.
- Added `database/hms-migration-baseline.json`.
- Added `tests/hms-migration-runner.test.mjs`.
- Added `tests/hms-migration-runner.integration.test.mjs`.
- Added package scripts in `package.json`.
- Added this Markdown report and `hms-migration-runner-design-2026-10-01.json`.

The workspace has no `.git` directory, so Git status and a pre-change diff are unavailable. No existing migration SQL file was changed.

## Final result

**PASS WITH LIMITATION — MIGRATION RUNNER + LEDGER READY FOR REVIEW.** The runner and local verification are implemented, including the final production-URL consistency guard. It is ready for review and disposable local use. Remote baseline/adoption/apply use remains uncleared: the runner does not compute the live schema fingerprint or independently query the RBAC adoption postcondition, and the configured Supabase ledger state was not queried. The Emergency/Triage migration was not applied, so Emergency/Triage is not fixed by this task.
