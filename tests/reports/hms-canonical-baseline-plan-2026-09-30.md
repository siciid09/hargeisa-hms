# HMS Canonical Baseline & Adoption Plan

**Draft status: DRAFT ONLY — NOT IMPLEMENTED**

This report proposes a canonical HMS schema baseline and safe adoption model from repository evidence. It does not assert that a baseline is executable, created, replayed, adopted, or verified.

## 1. Executive Summary

The workspace has a fresh, checksummed catalog capture of the HMS schema at 2026-09-30T15:56:27.050Z. The captured live HMS state contains 199 ordinary tables, 3,004 columns, 1,250 constraints, 518 indexes, 42 functions, 104 non-internal triggers, 3 sequences, 1 view, and no HMS RLS-enabled tables or policies.

No source here is a complete executable baseline. The 2026-09-27 backup is historical and omits 23 tables that were later created by the migration set. The 24 migration files are deltas against a pre-existing HMS schema, not an empty-database bootstrap. The 41-table replica is synthetic and partial. No migration runner, ledger, Supabase project configuration, or Git metadata was found.

**Engineering recommendation, not an executed fact:** use a current-state hybrid baseline at an explicit cutoff, preserve the 24 existing migrations unchanged as historical evidence, and establish a reviewed adoption boundary so existing databases do not replay them. New environments should provision managed Supabase prerequisites separately, apply the approved HMS baseline, then only post-cutoff migrations and approved non-operational seed data. Prove this in a separate full-schema disposable environment before any adoption or production deployment.

The current Emergency/Triage table definitions belong in the future baseline because they exist in both the captured live schema and historical backup. They must not be recreated by a separate Emergency/Triage migration. Their history before the backup is unknown; the old planning contract is explicitly unapproved.

## 2. Evidence Reviewed

Read and compared:

- tests/reports/hms-live-schema-capture-2026-09-30.md and .json.
- tests/reports/hms-schema-reconciliation-2026-09-30.md and .json.
- tests/reports/hms-migration-baseline-readiness.md.
- tests/reports/emergency-triage-readiness-audit.md.
- tests/reports/emergency-triage-implementation-readiness.md.
- tests/reports/emergency-triage-workflow-contract.md.
- All 24 SQL files under database/migrations.
- production-backup-2026-09-27 roles.sql, schema.sql, data.sql and SHA256SUMS.txt. Data row contents were not read.
- tests/fixtures/main-system-replica.sql and the database-oriented test harnesses.
- package.json, README.md, CLAUDE.md, AGENTS.md, root PostgreSQL helper scripts, and repository file/config inventory.

Relevant workspace findings:

- package.json has build, start, lint, and module-specific test commands; no migration command or general database bootstrap command was found.
- No supabase/config.toml, scripts/, database/scripts/, tests/scripts/, or .github/ directory was found.
- tests/main-system-replica.integration.mjs and tests/laboratory-database.integration.mjs require TEST_DATABASE_URL, TEST_DATABASE_ALLOW_RESET=1, verify the expected disposable project and strict TLS, then drop/rebuild only hms. They are destructive test harnesses for that guarded disposable target and a focused fixture, not a full baseline installer. They were not run.
- Root .verify-hargeisa-pharmacy.cjs and .verify-lab-live.cjs are ad hoc PostgreSQL helpers, not a migration runner. The pharmacy helper contains write-related SQL tokens; neither helper is used or executed in this planning phase.

### Evidence precedence and discrepancies

| Evidence | Finding | Treatment |
|---|---|---|
| Fresh Phase 1 catalog capture | Identity, strict TLS and BEGIN READ ONLY passed; rollback passed. | Authoritative for captured HMS schema at its timestamp. Phase 3 made no database connection. |
| Earlier readiness reports | Record EACCES failures before a successful capture. | They correctly describe earlier attempts; later Phase 1 supersedes them for schema-state evidence. |
| Older Emergency/Triage audit and contract | Report one row in each table. | Historical aggregate only. The later catalog-only capture did not query table rows; current row counts are UNKNOWN here. |
| Emergency implementation-readiness report | Its fresh catalog attempt failed before SQL. | Superseded for schema shape by later Phase 1 capture; its repository, API and workflow risks remain planning evidence. |
| Live capture file size | Current file length is 6,446,770 bytes; SHA-256 is 462364891f099fc736464c13f195ba51870cec650211b9d62cb4539159f348f8. | Hash matches the requested digest. Phase 1 Markdown and Phase 2 JSON report 6,446,510 bytes. This metadata discrepancy is recorded, not repaired. |
| Git status | No .git directory exists in this workspace. | File presence is verified; tracked/committed status and history are UNKNOWN. |
| Proposed Emergency/Triage contract | Marked planning proposal, not approved. | Do not treat proposed workflow vocabulary, roles, or schema as a decision. |

## 3. Current Database State

The authoritative captured HMS state is PostgreSQL 17.6, database postgres, project ref urcwaqwiqsoiomqovxrf, capture time 2026-09-30T15:56:27.050Z, with catalog queries executed inside BEGIN READ ONLY and rolled back.

| Object | Captured count |
|---|---:|
| HMS ordinary tables | 199 |
| Columns | 3,004 |
| Primary keys | 199 |
| Foreign keys | 783 |
| Unique constraints | 86 |
| Check constraints | 182 |
| Exclusion constraints | 0 |
| Constraints total | 1,250 |
| Indexes | 518 |
| Sequences | 3 |
| Functions / procedures | 42 / 0 |
| Non-internal triggers | 104 |
| Views / materialized views | 1 / 0 |
| HMS custom / enum types | 0 / 0 |
| RLS-enabled HMS tables / policies | 0 / 0 |
| Installed extensions in the captured project | 5 |

Captured extensions and versions are pg_stat_statements 1.11, pgcrypto 1.3, plpgsql 1.0, supabase_vault 0.3.1, and uuid-ossp 1.1. This capture targeted hms; it is not a fresh inventory of every current Supabase-managed schema or policy.

The 2026-09-27 backup has 176 HMS tables. The 23 extra live tables correspond to the 23 tables created by the existing migrations. All 176 backup HMS table names remain in live. The migrations add 178 columns to existing tables; comparison finds 173 net-added columns in the 176 common tables and 13 changed column properties. Live has 393 more constraints and 143 more indexes than the backup; the migration objects account for the reconciled additions.

The two Emergency/Triage tables already exist in the live capture and backup, match structurally in the comparison, and do not appear in the 24 migrations. Their current row counts are not established by the latest catalog capture.

## 4. Baseline Scope Proposal

The following is a proposed separation, not an approved scope decision.

| Category | Proposed classification | Evidence / boundary |
|---|---|---|
| hms schema and HMS-owned structures | A — Must be included | The captured HMS application schema: tables, columns, defaults, constraints, indexes, sequences, routines, triggers, views, ownership-neutral comments and captured RLS state. The current HMS custom-type count is zero. |
| auth, storage, realtime, extensions, graphql, graphql_public, pgbouncer, vault | B — Managed/external prerequisites | These schemas occur in the historical whole-project dump, but the live capture is HMS-scoped. Provision through the supported Supabase environment; do not replay their dump DDL as HMS application DDL. Exact current managed-schema state is unknown. |
| public schema | D — Human decision | The connection reported current_schema=public, while the baseline target is hms. It was not captured as an application schema. Decide whether any application-owned public objects exist before setting scope. |
| Tables, constraints, indexes, functions, triggers, views, sequences in hms | A — Must be included | Reproduce the captured definitions and dependency relationships; exclude sequence runtime values and table rows. |
| Procedures and custom types in hms | A if present; currently none | Capture requires zero procedures and zero standalone HMS types to match this snapshot. |
| Extensions | B plus D | Record exact prerequisite names/versions. Platform/provider owns installation unless the platform owner explicitly approves application ownership. Do not issue CREATE EXTENSION by assumption. |
| PostgreSQL roles and memberships from roles.sql | B/C — Managed or environment-specific | Server roles, passwords, memberships and ownership vary by environment. roles.sql is not an HMS application-role seed file. Keep it outside the HMS baseline. |
| hms.roles, hms.permissions, hms.role_permissions table definitions | A — Must be included | These are HMS schema objects. |
| hms.roles, hms.permissions, hms.role_permissions rows | D — Human decision | Migrations contain catalog and assignment INSERTs. Catalog definitions may be versioned seed data; organization roles, user assignments and grants can be environment-specific. Phase 1 did not read these rows. |
| Seed/reference data | D — Human decision | Select only deterministic, approved, non-sensitive code/catalog rows. The contents of reference tables were not inspected. |
| Audit tables | A schema; operational rows excluded | Include audit_logs and any other audit infrastructure definitions and required functions/triggers. Never copy audit event rows into a schema baseline. |
| Application configuration | A schema; environment values C/D | Include table definitions such as system_settings if in scope. Exclude production URLs, secrets, organization-specific settings and sequence state. |
| RLS state | A as an explicit captured security property; D for policy | Current hms state is RLS disabled and zero policies. Record this fact in the fingerprint and obtain an explicit security-owner decision before treating it as the approved target. |
| Storage policies, auth configuration and Supabase API settings | B/E — Managed; current state unknown | Not captured by the HMS catalog artifact. Do not invent or clone them. Obtain provider/environment inventory if they are needed by the replay. |
| organizations, facilities, departments, staff, app_users and user_roles data | C — Environment-specific | Keep schema in baseline; use synthetic test rows in isolated fixtures only. Do not copy production identities or organization assignments. |
| Patient, encounter, clinical, billing, inventory, audit and other operational rows | C — Operational data | Never put in canonical DDL, seed packs, or baseline replay. |
| Backup data.sql and test fixture INSERT rows | C — Data artifacts | The backup has 214 COPY sections and may contain sensitive/operational values; content was not inspected. The baseline must not include it. Fixture data is synthetic and belongs only to test setup. |

## 5. Object Ownership Model

| Owner | Owns | Future authoritative location (proposal only) |
|---|---|---|
| HMS application/database owners | Current hms DDL, application-owned routines/triggers, approved application grants and schema fingerprint | A version-controlled database baseline artifact and ordered forward migrations under database/. Proposed paths only; none created. |
| Application feature teams | Forward schema changes after the baseline cutoff, including permission-catalog changes approved for the feature | Immutable, ordered files under database/migrations/. Existing files stay unchanged. |
| Security/RBAC owner | Permission vocabulary, global/system role templates, organization-specific assignment policy, grant allowlist | Separate approved seed/change artifacts, not mixed with clinical operational data. |
| Platform/Supabase owner | auth/storage/realtime/provider schemas, platform extensions, service roles, provider policies/configuration | Supabase project provisioning or provider-managed configuration. Not copied into HMS-owned baseline without approval. |
| Test engineering | Synthetic fixture data and isolated reset/test harness | tests/fixtures and guarded integration harnesses. Never production patient rows. |
| Production operations | Live clinical/administrative/audit data and environment-specific configuration | Production database and approved backup system only. Not source-controlled baseline content. |
| Deployment owner | Baseline adoption record, ordered migration ledger, checksums and deployment evidence | A reviewed migration runner/ledger design; implementation and storage location remain undecided. |

No owner or source-of-truth decision is made by this draft.

## 6. Baseline Strategy Comparison

No strategy is scored or ranked.

| Strategy | Meaning and requirements | Advantages | Disadvantages / risks | Existing databases and old migrations | Managed schemas, seeds, Emergency/Triage | Disposable testability |
|---|---|---|---|---|---|---|
| A. Full current baseline plus forward migrations | Produce executable DDL for all current HMS objects, then future versioned deltas. Requires a dependency-ordered schema-only export, scope decisions, seed separation and full replay. | A clean environment has a direct bootstrap path; schema target is explicit. | Current catalog JSON is not executable DDL. The stale backup cannot substitute. Provider dependencies and current grants need normalization and review. | Requires a verified adoption marker so current databases do not recreate existing tables. The 24 files are not an empty-database history. | Include existing Emergency/Triage structures once in the baseline; do not add them again. Managed schemas and environment seed rows need separate treatment. | Yes, after an approved executable artifact and isolated full schema exist. Not performed. |
| B. Rebuild the historical database from the 24 migrations | Treat the migration directory as a full chronological bootstrap. Requires all original base DDL and exact historical order. | A complete event history would be auditable if it existed. | It does not: files create 23 tables and depend on dozens of pre-existing tables. Reconstructing absent history would invent migration intent. | Existing DB state and actual deployment history are unverified; rerunning deltas is unsafe. | Emergency/Triage base definitions are not in these migrations. Managed schema and seed history also absent. | Not from the current migration set alone. |
| C. Current baseline plus preserve historical migrations and define an adoption boundary | Baseline at an approved current cutoff; keep all 24 files byte-for-byte; fresh databases start at the baseline; existing databases receive a compatibility-checked adoption marker; future migrations start after cutoff. | Matches observed deployment shape without fabricating missing history; supports clean installs and existing deployments as separate flows. | Requires a real schema export, immutable source history, migration ledger/adoption tooling, seed policy and replay proof. A schema match alone does not prove prior RBAC seed outcomes. | Old files are not replayed on baseline-starting databases. Adoption requires fingerprint and seed compatibility checks; unknown deployment histories block automatic marking. | Managed objects stay provider-owned. Emergency/Triage is represented once in baseline and its historic origin recorded as unknown/out-of-band. | Yes, after approved full replay is built. Not performed. |
| D. Schema dump as an automated upgrade path | Repeatedly import pg_dump output or compare live to dump without a formal baseline/adoption/version model. | A dump can preserve detailed DDL and be generated reproducibly. | A dump alone does not separate managed objects, operational data, environment roles, reference seeds or adoption history. It does not resolve drift or migration ordering. | Existing databases still need adoption and future changes still need ordered migrations. | Risk of replaying provider-managed schemas and roles. Emergency/Triage could be duplicated without compatibility checks. | Possible only after scope and ownership design; current 2026-09-27 dump is stale. |

**Engineering recommendation:** Strategy C is the most technically supportable direction from available evidence. This is a recommendation for approval, not an adopted decision or successful replay.

## 7. Proposed Canonical Baseline Architecture

The eventual baseline should be an immutable, versioned HMS-only schema snapshot for a named PostgreSQL/Supabase compatibility target and an explicit cutoff. It should be produced from reviewed executable DDL, not by translating the catalog JSON manually and not by replaying the 2026-09-27 backup as current.

It must reproduce all captured HMS schema properties: the hms schema; 199 tables and 3,004 columns; types, nullability, defaults, identity/generated expressions and comments; 1,250 constraints; all 518 indexes; 3 owned sequences; 42 functions; 104 non-internal triggers; 1 view; extension prerequisites; grants selected as application-owned; and the explicit RLS/policy state. Current procedures, HMS custom types and policies are absent and should remain absent in a matching baseline unless approved future migrations change them.

The baseline should not contain table data. Keep deterministic reference/catalog data in a separately reviewable seed layer. Keep application permission codes separate from organization-specific role assignments. Keep auth user rows, user_roles, organizations and facility configuration, sequence values, clinical/financial/audit rows and production secrets outside the baseline.

The report does not prescribe a file path as authoritative yet. Candidate future layout, subject to approval: one baseline SQL artifact plus a manifest/fingerprint under database/baseline; forward migrations under database/migrations; explicitly approved non-sensitive seeds under database/seeds; synthetic rows under tests/fixtures. These are proposals, not created files.

## 8. DDL Dependency Order

Derive a dependency graph from captured constraints, sequence ownership/defaults, routine dependencies, trigger-function references and view dependencies. The current capture includes FK, sequence ownership, view/routine dependency links, but dynamic SQL may hide dependencies; the final order must be verified by executable replay.

Proposed build stages:

1. Provision the target PostgreSQL/Supabase environment and its managed schemas, roles and extensions through the platform-approved process. Confirm prerequisites and versions; do not recreate provider-owned objects from the HMS dump.
2. Create the hms schema and any approved application-owned schema-level grants.
3. Create prerequisites required by column defaults. The three captured sequences are owned by audit_logs.id, integration_messages.id and login_events.id; sequence/default/ownership order must follow the captured definitions.
4. Create all HMS base relations and columns. Build tables before adding inter-table foreign keys so circular or mutually dependent relationships can be declared after both endpoints exist.
5. Add primary, unique and check constraints at the appropriate table stage; add foreign keys after all referenced relations and keys exist. Validate actual dependency cycles and deferrability from the capture.
6. Create standalone and partial indexes after their tables and expressions/functions exist. Do not duplicate indexes created by primary/unique constraints.
7. Create routines in dependency order using captured signatures, security mode, language and configuration. Resolve cycles or dynamic SQL dependencies explicitly.
8. Create triggers after their tables and functions exist, preserving event/timing/enabled state.
9. Create views after referenced relations and callable routines.
10. Apply only approved deterministic reference/permission seed data. Apply organization-specific settings and role/user assignments through separately governed environment setup.
11. Apply application-owned grants only after the target roles exist; leave platform role/ACL setup to provisioning.
12. Capture the result and compare it to the target fingerprint.

HMS currently has zero standalone custom types and zero procedures, so no such creation stage is needed for a matching baseline. This order is a design outline, not a generated script; exact ordering and provider prerequisites remain to be tested.

## 9. Schema vs Reference Data vs Operational Data

| Class | Examples in this workspace | Baseline treatment |
|---|---|---|
| Schema / DDL | HMS tables, columns, constraints, indexes, sequences, functions, triggers, view, RLS flags | Include approved HMS definitions only. |
| Reference/configuration data | Permission catalog rows in migration INSERTs; candidate standardized codes/catalog rows; role templates | Separate from DDL. Approve exactly which rows are deterministic and cross-environment. No current row-level verification was performed. |
| Environment bootstrap/configuration | Organizations, facilities, departments, app_users, user_roles, system_settings values, PostgreSQL server roles, grants tied to deployment identities | Provision separately per environment. Never copy production secrets or identity assignments. |
| Synthetic test data | The 41-table replica fixture and its synthetic INSERTs | Keep isolated to test fixtures and guarded disposable setup. |
| Operational data | Patients, encounters, clinical records, imaging/lab results, admissions, financial/inventory activity, audit events, sequence current values | Exclude from baseline and reference seeds. |
| Historical backup data | data.sql, a logical data dump with 214 COPY sections | Treat as potentially sensitive operational data. Its row contents and real/synthetic classification were not inspected. Do not include it in baseline or copy its patient rows. |
| Global PostgreSQL role dump | roles.sql | Keep outside HMS baseline; review and provision environment roles separately. |

The 2026-09-27 data dump is not proof of a safe synthetic seed set. No real patient record is copied or described in this plan.

## 10. Emergency/Triage Baseline Treatment

hms.emergency_events and hms.triage_assessments belong in the proposed current HMS baseline as existing structures: they are present in the live catalog and backup, match in the Phase 2 structural comparison, and are not created or altered by the 24 migrations.

For an existing database, verify both structures against the approved fingerprint and record adoption; do not run CREATE TABLE for them. For a fresh database, the baseline creates each once. No separate create migration should be added merely to fill a historical migration gap.

Their pre-backup origin is UNKNOWN/out-of-band in the workspace. Record that provenance as unknown rather than inventing an initial migration. After baseline adoption, any future Emergency/Triage changes must be reviewed forward migrations with an approved workflow contract, legacy-data preservation/backfill plan and disposable upgrade test. Do not add workflow columns or alter either table during this phase.

The Emergency/Triage readiness audit and workflow contract report one row in each table in their earlier read-only inspection. The newer Phase 1 artifact is schema-only and does not reconfirm row counts, so current row counts are UNKNOWN here. The workflow contract is marked not approved; clinical semantics remain human decisions.

## 11. Historical Migration Adoption Plan

### Baseline and migration boundary

A baseline version identifies a named, immutable starting schema snapshot and its fingerprint, target PostgreSQL/platform compatibility, scope, seed manifest and cutoff. It is not a claim that every historical file was run in one known order.

Preserve the 24 current migration files byte-for-byte. Record their SHA-256 values in a future reviewed historical manifest. Do not rewrite or reorder them. The files are incomplete as a bootstrap and must not be applied to a new database that already starts from the current baseline.

The baseline manifest should list which schema effects are represented and which seed effects require separate handling. Existing evidence does not prove current permission/role row contents or historical deployment order. Do not mark all 24 individually as applied solely because table objects exist. A baseline adoption marker is distinct from a verified record that every historical DML seed ran.

Fresh environments start from the baseline and then apply only migrations with versions greater than the approved cutoff. Existing environments are fingerprint-checked and adopted only after explicit authorization. Unknown or mismatching environments stop for reconciliation.

### Future ledger and runner requirements

No ledger or runner is implemented. A future approved runner should maintain an ordered version, description, checksum, applied timestamp, runner version, baseline identity and execution outcome. The storage location (an HMS-owned ledger relation versus an external deployment ledger) requires approval. If database-resident, the ledger's own schema is part of baseline infrastructure while its rows are excluded from the HMS application fingerprint.

Ordering must be monotonic and deterministic, with duplicate versions and gaps rejected. Serialize deployments using a database lock or equivalent single-deployer control. Apply transactional migrations atomically and record the ledger row in the same transaction. For commands PostgreSQL cannot run transactionally, use an explicitly designed resumable protocol and a separate status marker; do not silently retry.

If a developer creates a database manually, it is not adopted by convention. It must match the baseline fingerprint, meet managed prerequisites, and receive a recorded adoption decision. Checksum mismatch, unknown migration state, or schema drift blocks deployment. The existing source lacks a mechanism for any of this today.

## 12. Existing Database Adoption Flow

Proposed flow; no steps were performed:

1. Freeze schema changes and select a controlled maintenance window.
2. Read-only verify project ref, database, user, TLS and target environment. Stop on identity mismatch.
3. Capture catalog metadata and compute the versioned schema fingerprint without reading patient rows.
4. Verify the approved HMS scope, required extension versions, managed-schema compatibility and selected grant/RBAC seed fingerprints.
5. Compare with the approved baseline. Any unexplained difference blocks adoption; do not repair or normalize production automatically.
6. Verify migration deployment evidence if available. If absent, record that history is unknown; do not fabricate individual historical applied records.
7. Obtain database/platform-owner approval and record a baseline adoption marker through a later reviewed, narrowly scoped adoption operation.
8. Verify marker, fingerprint and audit/deployment evidence read-only.
9. Permit only future migrations above the cutoff.

The adoption marker is a future write requiring separate authorization. It is not part of this draft.

## 13. Fresh Database Replay Flow

Proposed flow; no replay was performed:

1. Provision an isolated disposable HMS environment, never the production project.
2. Match PostgreSQL 17.6 where available and provision Supabase-managed prerequisites through the supported platform path.
3. Verify required extensions and managed-schema contracts; fail if versions or required functions differ.
4. Apply the approved HMS baseline to the empty HMS namespace.
5. Apply only approved post-cutoff migrations in strict version order with checksum and ledger checks.
6. Apply curated non-sensitive reference seeds. Generate synthetic organizations/users/roles and clinical fixtures separately.
7. Capture schema metadata and calculate the same fingerprint as the Phase 1 reference.
8. Compare all included HMS structures and the separately approved security/seed manifests.
9. Run application and cross-organization tests against synthetic data.
10. Archive command versions, target identity, logs without secrets, fingerprints and results.

Never restore production data.sql into this replay target as a shortcut.

## 14. Schema Fingerprint Design

Design a versioned canonical serialization, for example an object schema named hms-schema-fingerprint/v1, serialized as UTF-8 JSON with stable key order and sorted object arrays, then SHA-256 hashed.

Include:
- relation kind and qualified name;
- ordered column position/name, type and type schema, length/precision, nullability, default, identity/generated properties and generation expression;
- primary, foreign, unique, check and exclusion definitions, referenced columns/actions, validation and deferrability;
- index uniqueness, access method, ordered keys/includes, expressions and predicates;
- sequence type, bounds, increment, cache, cycle, ownership and default linkage, but not current sequence value;
- routine signature, return type, language, volatility, strictness, security mode, parallel mode, configuration and normalized definition;
- trigger definition, timing, events, orientation, enabled state, called function and deferrability;
- view definitions and dependency links;
- schema/table/column/routine/type ACLs through a separate policy-controlled grant component;
- per-table RLS enabled/forced state and policy definitions;
- required extension names/versions in a separate prerequisite component;
- a separate approved permission/reference-seed fingerprint.

Normalize catalog SQL consistently: stable deparsed definitions, normalized whitespace/line endings and quoted identifier representation; exclude OIDs, planner row estimates, database addresses, capture timestamps, owners that vary by environment, secret values and data values. Do not normalize away expressions, security mode, grants, RLS, or behavioral definitions.

Use separate hashes for HMS DDL, application security/grants, reference seeds, and managed prerequisites so an environment-specific role or provider change is visible without contaminating the application DDL hash. Exclude operational rows, patient data, audit rows, current sequence counters, test rows and credentials. For grants, compare against an approved logical role/privilege allowlist rather than raw environment-specific owners. The ledger rows are excluded; the ledger table definition remains included if database-resident.

Version the serialization algorithm. A hash is an equality aid, not proof of semantic safety or provenance.

## 15. Disposable Replay Design

Test the question: can a clean, separate database be produced from the proposed baseline plus approved future migrations and yield a materially equivalent HMS schema?

- Environment: dedicated disposable Supabase/PostgreSQL target with no production credentials/data and an explicit reset guard. The existing guarded replica harness is destructive to hms and only builds 41 synthetic tables; do not treat it as full replay.
- Server/client: PostgreSQL 17.6 target where possible; record actual server/client versions. Provision managed schemas rather than restoring them from the broad backup.
- Extensions: provision and verify the five captured extensions/versions through the selected platform process; differences require review.
- Inputs: approved baseline, immutable post-cutoff migration list/checksums, approved seed manifest, synthetic fixture only.
- Comparison: use the versioned normalized fingerprint and object-level diff; capture command/options and artifact hashes.
- Allowed differences: only a reviewed allowlist for OIDs, current sequence values, environment owners/ACL principals, provider-managed schemas, generated timestamps, and synthetic data. Each exception has an owner and rationale.
- Forbidden differences: missing/extra HMS relations or columns; changed data types/defaults/nullability; missing/different constraints, indexes, routine security/body, trigger state, view logic, RLS/policies, or unapproved grants/seeds.
- Exit criteria: two clean replays succeed deterministically; fingerprints match the approved allowlist; no unexpected dependencies; app integration and isolation tests pass; independent review approves artifacts.

No replay, reset or database operation is included in Phase 3.

## 16. Migration Versioning Model

Adopt one immutable, monotonically sortable version scheme after choosing a runner. A timestamp plus descriptive slug is one candidate, but the exact format is a human/engineering decision. Each version has a unique ID, one immutable SQL artifact, owner, dependencies, transactional classification, checksum, risk label and verification/rollback notes.

Reject duplicate or out-of-order versions. Apply pending migrations in sorted version order under a single deployment lock. Baseline-starting environments ignore pre-cutoff SQL for execution and record baseline identity. Existing database adoption records the baseline marker only after compatibility review. Future migrations are appended; applied files are never edited. Corrections are new forward migrations.

## 17. Migration Checksums and Drift Detection

- Compute SHA-256 over exact committed UTF-8 migration bytes with normalized repository line endings fixed by policy.
- Store expected checksum at apply time; compare before every deployment. A changed applied file is a hard failure requiring review, never auto-accepted.
- Store the baseline SQL artifact hash, manifest hash, schema fingerprint version/hash, PostgreSQL target version and scope.
- Before migration, compare current fingerprint to the approved predecessor. Unexpected drift blocks execution.
- After migration, recapture and compare the expected post-migration fingerprint and verify ledger/checksum atomically.
- Record tool version and redacted deployment identity. Never include connection strings, keys or passwords.
- Keep provider-managed scope and role-principal mappings separate from application hash; compare them against an approved compatibility contract.
- Human-reviewed exceptions are versioned, time-bounded and documented; no blanket ignore rules.

## 18. Rollback and Failure Model

All existing migrations wrap their work in BEGIN/COMMIT, but that does not prove their deployed status or make them a complete history. Future DDL should be transactional where PostgreSQL permits. Migration and ledger updates commit atomically. Do not mix unrelated changes.

- Preflight: verify identity, expected predecessor fingerprint, managed prerequisites, backup/recovery readiness, lock availability and required data invariants.
- Failure inside a transaction: rollback automatically, record failure outside the rolled-back transaction through the runner's safe failure channel, stop; do not improvise or continue later migrations.
- Non-transactional statement: separately approved resumable protocol, idempotency checks and manual recovery instructions.
- Retry: only after classifying the failure and proving rollback or current partial state; no automatic blind retry.
- Checksum mismatch or schema drift: stop before DDL and require human reconciliation.
- Reversible additive change: only use a reviewed inverse if it preserves data and semantics. Never invent a DOWN migration that drops clinical history.
- Destructive or lossy change: explicit owner approval, verified restorable backup/PITR, restore rehearsal, pre/post counts and fingerprints, and a forward repair path. Prefer expand/migrate/contract.
- Production recovery: separate backup/restore procedure with a verified target, preferably restored to a separate project for inspection; never test restore by overwriting production.
- Postflight: verify target identity, ledger version/checksum, full schema fingerprint and approved application/data invariants.

Rollback and backup policy are not implemented or tested here.

## 19. CI/CD Verification Plan

Future CI should:
1. Verify migration ordering, duplicate versions and immutable checksums.
2. Provision managed prerequisites for a disposable PostgreSQL/Supabase target.
3. Build from empty state using baseline then post-cutoff migrations.
4. Compare the generated schema fingerprint to the approved baseline/expected head.
5. Verify no unapproved schema drift, RLS changes, grants or seed changes.
6. Run unit and integration tests on synthetic data, including organization isolation and Emergency/Triage legacy compatibility.
7. Reject unreviewed DROP, destructive UPDATE, table rewrite and data-loss patterns; require explicit named approval for reviewed exceptions.
8. Test transactional rollback on disposable targets and verify no migration ledger row is written for failed work.
9. Emit redacted logs and archived manifests/fingerprints.
10. Require protected deployment approval and read-only preflight before any production apply.

The current package scripts expose module-specific tests, build and lint, but no baseline replay or migration verification command. No CI workflow directory exists. CI/CD changes are not part of this phase.

## 20. Ownership and Source-of-Truth Model

Until a version-controlled canonical database repository exists, the live database is operational truth at its observation time, not an executable source of truth. The 2026-09-27 backup is a historical recovery artifact; the 24 migrations are partial forward deltas; the 41-table fixture is a focused synthetic test contract; and the JSON capture is catalog evidence.

Proposed authoritative responsibilities:
- Baseline: one reviewed, immutable current-state HMS DDL artifact plus manifest and fingerprint.
- Application migrations: immutable, ordered forward changes after the baseline cutoff.
- Seed migrations: separately reviewed, deterministic, non-sensitive catalog/reference values.
- Test fixtures: synthetic, minimal, isolated; never promoted as production schema or data.
- Supabase objects: owned/provisioned by platform tooling, not copied from HMS dumps.
- Production data: owned by operational database/backup governance, never source-controlled.
- Environment-specific configuration: environment/secret manager and deployment configuration, not baseline SQL.

Restore a proper Git checkout and verify provenance before making any artifact authoritative. The suggested future paths in §7 are proposals only.

## 21. Human Decisions Required

Every decision below is PENDING; this plan does not make it on the owners' behalf.

| ID | Question | Options to decide | Evidence | Technical consequence | Status |
|---|---|---|---|---|---|
| D1 | Is the canonical application baseline hms-only? | hms only; hms plus named application-owned public objects; broader project export | Capture targets hms; backup includes nine schemas | Defines dump filters and ownership boundary | PENDING |
| D2 | Which schemas remain Supabase-managed? | Provider-managed; explicitly imported subset; other approved split | auth/storage/realtime/provider schemas occur in historical dump; current state not captured | Determines provisioning contract and replay prerequisites | PENDING |
| D3 | Who installs and versions extensions? | Platform-only; application migrations for an approved subset | Five versions in live capture; two owners are supabase_admin | Determines baseline prerequisites and permissions | PENDING |
| D4 | How are PostgreSQL roles and grants handled? | Provider provisioning; reviewed app-role allowlist; split | Whole-project roles dump and grants exist; current logical parity is unverified | Controls ownership/ACL replay and security fingerprint | PENDING |
| D5 | Which app RBAC rows are baseline seeds? | Permission catalog only; catalog plus system role templates; separate approved seed bundle | Migration INSERTs exist; current rows were not read | Fresh app authorization and adoption compatibility depend on it | PENDING |
| D6 | Are organization-specific roles/role_permissions/user_roles seeded? | Never baseline; synthetic-only in test; approved per-environment setup | Current tenant/user assignment rows are outside schema capture | Prevents copying production assignments and cross-org data | PENDING |
| D7 | What is the approved RLS target? | Preserve disabled state; design/approve policies before baseline; another policy | Live HMS has zero RLS/policies | Baseline hash may faithfully preserve a security gap unless decision is explicit | PENDING |
| D8 | What is the baseline cutoff? | 2026-09-30 capture; later refreshed capture; other reviewed point | Phase 1 snapshot is dated 2026-09-30; state may have changed since | Determines compatibility and which future versions apply | PENDING |
| D9 | How are the 24 historical migrations treated? | Preserve and supersede in baseline; reconstruct history if external evidence appears | They are deltas, no .git/ledger/runner found | Controls fresh install and avoids re-running old DDL/DML | PENDING |
| D10 | Where does the adoption/migration ledger live? | HMS-owned table; external deployment ledger; approved existing tool | No current runner/ledger or Supabase config found | Affects write surface, lock strategy, adoption and fingerprint exclusions | PENDING |
| D11 | How are versions/checksums governed? | Timestamp IDs + SHA-256; sequence IDs + SHA-256; approved standard | No version policy exists | Controls ordering, immutable artifacts and drift response | PENDING |
| D12 | What disposable environment is authorized? | Separate Supabase project; isolated PostgreSQL with managed contracts; both | Existing reset harness targets a disposable project and drops hms; fixture partial | Must support safe full replay without production data | PENDING |
| D13 | How is production verified before future adoption/deployment? | Metadata-only fingerprint; independent DBA capture; approved combined gate | Phase 1 method succeeded; production data not needed for schema identity | Defines identity, TLS, read-only preflight and deployment authorization | PENDING |
| D14 | How are Emergency/Triage represented? | Include current structures in baseline; approved alternate baseline point | Tables exist and match live/backup; no migration origin found | Prevents duplicate creation; future changes need a forward path | PENDING |
| D15 | What seed/test-data policy applies? | Curated public/reference seed; synthetic fixtures only; explicitly approved additions | data.sql has 214 COPY sections and was not inspected | Prevents patient/operational data leakage into source or tests | PENDING |
| D16 | What rollback/recovery standard is required? | Forward repair; PITR/restore to separate target; per-migration reviewed inverse | No restore/replay proof in reviewed reports | Determines deploy gates and recovery authorization | PENDING |
| D17 | Who approves baseline and production adoption? | Named DBA/platform owner plus application/security owner; other approved governance | No owner/approval record in repository | No Phase 4 implementation/deployment without accountable sign-off | PENDING |
| D18 | How should the capture byte-size discrepancy be handled? | Correct report metadata after provenance review; retain with annotation; other | Current file is 6,446,770 bytes; two reports claim 6,446,510; digest matches | Affects artifact provenance records, not schema equality | PENDING |

## 22. Risks and Mitigations

| Risk | Mitigation proposal |
|---|---|
| Stale backup is mistaken for current schema | Baseline from a newly approved executable schema-only export and compare to the capture; do not replay old schema.sql as current. |
| Historical DDL/DML is replayed on an already-upgraded database | Explicit cutoff, ledger/adoption gate, fingerprint compatibility and no blind replay of the 24 files. |
| Historical migration seed effects are assumed present | Separate schema verification from seed/RBAC fingerprints; block adoption if required catalog rows are not verified. |
| Managed Supabase objects are recreated or overwritten | Provider-owned boundary and separate provisioning; no global roles dump or managed schema replay by default. |
| Sensitive operational data enters version control | No data.sql, patient, audit, tenant or production configuration rows in baseline; synthetic-only test fixture. |
| Existing Emergency/Triage tables are duplicated or altered without approval | Include once in baseline; adoption compares instead of CREATE; preserve unknown provenance; require approved future migration. |
| No Git history obscures source provenance | Restore proper versioned checkout, immutable hashes and independent review before authoring. |
| Current zero-RLS state is copied without security decision | Require explicit security-owner approval; fingerprint RLS state and policies. |
| Focused fixture produces false replay confidence | Build and replay the full approved schema in a separate disposable environment. |
| Function dynamic dependencies are missed | Use catalog dependency graph plus source review, then replay and fail on unresolved references. |

## 23. Phase 4 Entry Criteria

Phase 4 planning/implementation must remain blocked until:
1. A proper version-controlled checkout and authoritative ownership/provenance are verified.
2. Human decisions D1–D18 are resolved or explicitly deferred with named approvers and consequences.
3. A fresh approved schema export and full dependency/managed-object boundary are reviewed.
4. An executable baseline artifact, manifest, version/cutoff and adoption design are drafted and independently reviewed.
5. Seed/reference and environment/operational data are separated, with RBAC state policy explicit.
6. Emergency/Triage treatment is explicitly accepted without inventing historical origin or workflow semantics.
7. A separate full-schema disposable environment is available and authorized.
8. Baseline plus post-cutoff migrations replay cleanly at the agreed PostgreSQL/Supabase compatibility level.
9. Schema, security, seed and migration checksums/fingerprints match an approved allowlist.
10. Failure, rollback, backup/recovery, manual database and drift procedures are reviewed.
11. CI verification and protected deployment approval are designed.
12. An accountable database/platform owner and application/security reviewer approve the gate.

This report meets none of the executable baseline/replay/adoption claims by itself.

## 24. Explicit Non-Actions in Phase 3

- No database connection, SQL, DDL, DML, grant, migration, restore, reset or replay.
- No baseline, ledger, runner, migration metadata or seed artifact created.
- No existing migration, report, source, fixture, test, UI or navigation file edited.
- No production or disposable database modified.
- No Emergency/Triage implementation or workflow change.
- No secrets or patient data read from data.sql or environment configuration.
- Only the two new planning reports are created.

## 25. Conclusion

Phase 3 produced a draft canonical baseline and adoption architecture only. It did not create, replay, adopt, or verify a baseline. Strategy C is an engineering recommendation subject to the pending decisions and replay gates above. Do not proceed to Phase 4 until those approvals and entry criteria are met.

