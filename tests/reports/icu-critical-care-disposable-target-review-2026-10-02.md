# ICU / Critical Care Disposable Target Review

**Final status: `DISPOSABLE_TARGET_BLOCKED`**

Repository inspection found a compatible *connection guard* for a pre-created loopback database, but no repository-supported database creation/reset procedure. It also found that a fresh baseline replay cannot advance through the approved Emergency/Triage RBAC migration using the current runner: the runner marks it adoption-required and blocks migration execution until its already-applied postcondition is present and attested. No database commands were run.

## 1. Scope and safety

This review inspected local source, manifests, tests, package scripts, and prior reports only. It made no database connections and ran no SQL, DDL, DML, migration, baseline adoption, reset, or replay. It did not inspect `.env.local` or read a database URL. The only files created were this report and its JSON companion.

The user-provided current-target facts are treated as prior evidence, not reverified in this task:

| Item | Recorded value |
|---|---|
| Current local database | `hms_baseline_replay`, PostgreSQL 17.11 |
| Current application-schema fingerprint | `d45d52a6bca845d3d763c01d86f5c9c49d1e3bdd84d474f8bbe9a3a6053faa42` |
| Pinned baseline fingerprint | `d8381c8f9f615e466bc91f2cae5ebfb99bab3dbab3f2027fee7451d9d665dd92` |
| `hms.schema_migrations` on current local target | Absent |
| Local migrations/writes during the prior ICU attempt | 0 / 0 |
| Remote connection during the prior ICU attempt | 0 |

The current local target is therefore not a baseline-adopted runner target, and this task did not try to make it one.

## 2. Current runner behavior

Inspected `scripts/hms-migration-runner.mjs`, `package.json`, and both migration-runner tests.

- `--target=local-test` requires `HMS_MIGRATION_TEST_DATABASE_URL`, PostgreSQL on a loopback hostname, and a database name beginning `hms_migration_runner_test_`. It then connects to that database and verifies database identity, port, and loopback address.
- This is a connection allowlist. The runner has no `create database`, `drop database`, or reset command.
- `status` and `dry-run` are read-only. `adopt-baseline`, `adopt`, and `migrate` write to the selected database.
- Baseline adoption computes the database fingerprint, requires the exact pinned fingerprint, then creates the HMS ledger and records one baseline marker. It does not replay the baseline schema.
- The pinned baseline is version `20260930`, cutoff `20260929`. The 24 historical deltas are represented by the baseline and are not individually replayed.
- The baseline manifest lists `20261001_emergency_triage_admin_rbac.sql` as an out-of-band adoption candidate. With no ledger, the runner reports it as `adoption-required`; `applyMigrations` refuses to proceed while an adoption-required item exists.
- `adopt` does not execute candidate SQL. It requires the pinned evidence report, explicit confirmation, and a fresh postcondition attestation.
- `20261001_emergency_triage_workflow.sql` is a normal pending forward migration and can be applied transactionally by the runner after baseline adoption and after any adoption-required candidate is resolved.
- The runner integration test is not a provisioning harness. It expects its supplied database to contain zero non-system relations, then writes synthetic objects and rows to that database. It does not create or drop the database.

`package.json` provides `db:migrate:*` and `test:db-migrations` commands, but no disposable database create/reset/replay command. Repository search found no `createdb`/`dropdb` helper or script that provisions a runner test database.

## 3. Baseline behavior and available schema artifact

`database/hms-migration-baseline.json` pins the 2026-09-30 schema-capture JSON and fingerprint `d8381c8f…`; it does not itself contain executable DDL or a database provisioning procedure. It separately pins the post-baseline RBAC migration as an adoption candidate.

An existing executable artifact is present at `tests/artifacts/hms-reference-2026-10-01-schema.sql`. Its SHA-256 is `DBACFF624428B4FC5500E00749CF803235D872711E2114D422843EA9414342D5`. Prior reports record a local replay of this artifact matching the approved pre-Emergency/Triage fingerprint. The artifact is not referenced or hash-pinned directly by `database/hms-migration-baseline.json`; that manifest pins the capture JSON and expected fingerprint instead.

The artifact has no top-level data-copy section for RBAC rows. Its textual `INSERT INTO hms.procurement_document_counters` occurrence is inside a function body, so defining the function does not execute that insert. Consequently a fresh schema replay does not establish the Administrator role-permission postcondition needed to adopt the RBAC candidate.

## 4. Available disposable-target mechanisms

| Mechanism | What it supports | Does it create/reset a database? | Suitable for this target? |
|---|---|---:|---|
| Runner `local-test` target | Connects only to loopback DBs with the required prefix and checks endpoint identity | No | Only after a separate approved provisioner creates the target |
| Migration-runner integration test | Tests runner behavior against a supplied, empty database using a synthetic baseline | No; it asserts the DB is empty and then writes fixtures | No; it neither replays the HMS baseline nor provisions a DB |
| `tests/artifacts/hms-reference-2026-10-01-schema.sql` | Existing executable schema artifact whose earlier replay was fingerprinted against the pinned baseline | No | Potential schema input, but not a provisioning mechanism and not directly hash-pinned in the baseline manifest |
| Prior temporary integration-test run | Prior design report records a temporary prefixed DB was externally created and removed | Not by the checked-in harness; the provisioning command/process is not supplied | Evidence of a previous external operation, not a reusable repository-supported procedure |
| Current `hms_baseline_replay` | Local database at the post-Emergency/Triage fingerprint, without a ledger | No | No; its fingerprint differs from the pinned pre-Emergency/Triage baseline |

## 5. Findings for the requested questions

### A. Can a fresh runner-approved target be created from the pinned baseline?

**Not using an existing repository-supported creation/reset mechanism.** The runner can safely connect to a correctly named, independently provisioned loopback database, and the existing schema artifact can be fingerprint-checked before baseline adoption. But neither the runner nor the integration test creates that database. The only recorded fresh-database creation was an external operation whose exact approved command/procedure is not in the repository.

The current database cannot substitute: its `d45d52a6…` fingerprint is the post-Emergency/Triage state, not the pinned `d8381c8f…` baseline, and the ledger is absent.

### B. Can the two Emergency/Triage migrations be applied/adopted there with the current runner?

**Not from a fresh schema replay using the checked-in runner path.** The RBAC file is specifically classified as out-of-band/adoption-required. Its adoption path records evidence only; it will not execute the eight Administrator grants. A fresh schema-only baseline lacks those row effects, so its postcondition is not established. Conversely, the runner refuses to apply pending SQL while this adoption-required candidate remains unresolved. The workflow migration is runner-applicable only after that candidate is resolved.

This means the manifest currently expresses an existing-database adoption path, not a clean-baseline bootstrap path for the RBAC effect. Applying the RBAC SQL directly outside the runner or bypassing candidate handling would not be a repository-supported safe procedure and was not attempted.

### C. Could the resulting target be used for a later ICU replay?

The runner can apply a future ICU migration transactionally once a target has a matching baseline marker and all prior migration states are valid. That prerequisite state cannot currently be produced from a fresh baseline through the repository-supported runner path because database provisioning is external and the RBAC candidate blocks fresh application. No ICU migration file exists in the reviewed repository state.

### D. Exact safe command sequence

**No exact repository-supported command sequence exists today.** The first missing step is approved creation/reset of a uniquely named `hms_migration_runner_test_*` database. Even if such a database were supplied, the fresh-install RBAC state needs an approved path that is consistent with the runner’s adoption-candidate rule. `status`/`dry-run` cannot solve these gaps; they are read-only and do not create schema or ledger state.

After those gaps are addressed by an authorized repository/process owner, the required sequence would be: provision an empty isolated loopback database under the required prefix; replay the existing approved schema artifact; verify identity and fingerprint equals the pinned baseline; adopt the baseline marker; resolve RBAC using an explicitly approved fresh-install procedure; verify clean runner status; apply the existing Emergency/Triage workflow migration through the runner; then verify the resulting pre-ICU fingerprint and ledger. This is a dependency outline, not an executable or authorized command sequence.

### E. Can existing Emergency/Triage state remain untouched?

The remote project, current `hms_baseline_replay`, and both migration files can remain untouched. Reaching the requested current pre-ICU schema in a *new disposable copy* necessarily entails applying the existing workflow migration to that disposable copy; it does not require editing the migration or changing an existing database. This task made no such copy or change.

## 6. Exact missing repository-supported mechanisms

1. A reviewed provisioning/reset procedure that creates and later removes only a uniquely named loopback `hms_migration_runner_test_*` database, verifies it is empty and never targets another database. No such checked-in script exists; the test harness accepts an already provisioned URL.
2. A clean-install path for `20261001_emergency_triage_admin_rbac.sql`. The current manifest and runner intentionally require prior out-of-band effects plus postcondition evidence before adoption, while the clean baseline has no RBAC row effects and the runner blocks applying the candidate. This requires an approved policy/procedure decision; no runner or baseline change is authorized by this task.
3. The eventual ICU migration and its pending architecture/DDL review. This is a later prerequisite to ICU replay, not a target-provisioning operation.

## 7. Safety counters

| Counter | Value |
|---|---:|
| `REMOTE_DATABASE_WRITES` | 0 |
| `REMOTE_MIGRATIONS_EXECUTED` | 0 |
| `REMOTE_SOURCE_CHANGES` | 0 |
| `REMOTE_PERMISSION_CHANGES` | 0 |
| `REMOTE_NAVIGATION_CHANGES` | 0 |
| `REMOTE_EMERGENCY_TRIAGE_CHANGES` | 0 |
| `LOCAL_DATABASE_WRITES` | 0 |
| `LOCAL_MIGRATIONS_EXECUTED` | 0 |
| `MIGRATION_FILES_CREATED` | 0 |
| `MIGRATION_FILES_MODIFIED` | 0 |
| `RUNNER_MODIFIED` | 0 |
| `BASELINE_MODIFIED` | 0 |

Reports created: this Markdown file and `icu-critical-care-disposable-target-review-2026-10-02.json` only.

**`DISPOSABLE_TARGET_BLOCKED`**
