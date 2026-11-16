# ICU / Critical Care RBAC Clean-Install Path Review

**Final status: `REQUIRES_MIGRATION_ARCHITECTURE_DECISION`**

The repository defines an evidence-backed adoption path for the Emergency/Triage Administrator RBAC migration on a database where its effects already exist. It does not define a clean-install path that produces those effects on a fresh baseline. The distinction is material: the migration requires existing permission catalog rows and active Administrator role rows, and the schema-only baseline artifact supplies neither. The current runner also blocks later migrations while the RBAC file is marked adoption-required.

This review is file-only. No database connection, SQL, migration, source edit, runner edit, baseline edit, permission change, or Emergency/Triage change occurred.

## 1. Repository facts

### Pinned baseline and candidate metadata

`database/hms-migration-baseline.json` pins:

- Baseline version `20260930`, cutoff `20260929`, and fingerprint `d8381c8f9f615e466bc91f2cae5ebfb99bab3dbab3f2027fee7451d9d665dd92`.
- The schema-capture JSON and 24 historical migration hashes. The historical migrations are represented by the baseline; this review does not propose replaying them individually.
- `20261001_emergency_triage_admin_rbac.sql` as a post-baseline adoption candidate, checksum `c22c245af71ccf76699f91972d7a33af09bb62c161521f4f5fec3bfda6028520`, because it was “previously applied out of band.” Its evidence reference is `tests/reports/emergency-triage-admin-rbac-final-result.md`, with a pinned SHA-256 in the baseline manifest.
- No clean-install seed artifact or fresh-database RBAC execution mode.

The executable schema artifact `tests/artifacts/hms-reference-2026-10-01-schema.sql` has SHA-256 `DBACFF624428B4FC5500E00749CF803235D872711E2114D422843EA9414342D5`. Prior replay reports show its schema fingerprint matches the pinned pre-Emergency/Triage baseline after the documented canonicalization. The baseline manifest pins the capture JSON/fingerprint rather than directly pinning this SQL artifact. The artifact has no top-level RBAC seed statements. Its `INSERT INTO hms.procurement_document_counters` text is part of a stored function body and does not run when the function is defined.

### What the RBAC migration changes

`database/migrations/20261001_emergency_triage_admin_rbac.sql`:

- Starts a transaction and takes locks on `hms.role_permissions` and `hms.user_roles`.
- Creates two transaction-local temporary snapshot tables, both dropped at commit. These are not persistent schema objects.
- Requires exactly the eight expected Emergency/Triage permission catalog entries with the expected module names; it does not create permission catalog rows.
- Requires at least one active role with code `admin` and name `Administrator`; it does not create or modify role rows.
- Rejects conflicting active `admin` roles and duplicate role-permission pairs.
- Inserts missing `(role_id, permission_id)` pairs for every active matching Administrator role, using `ON CONFLICT DO NOTHING`.
- Verifies the permission grants exist, the complete role-permission delta contains only the approved grants, and the `user_roles` snapshot is unchanged.
- Does not create persistent tables, columns, constraints, indexes, functions, or triggers; does not change organizations, user-role assignments, clinical rows, workflow definitions, or RLS.

Thus its persistent effect is **RBAC seed/authorization data in `hms.role_permissions`**. The permission catalog rows and Administrator role rows are prerequisites, not effects of this migration. It is not a schema migration in the sense of adding persistent database objects.

## 2. The eight grant effects

For each active role matching `code='admin'`, `name='Administrator'`, the migration ensures these eight `hms.role_permissions` pairs exist:

| Permission code | Effect |
|---|---|
| `emergency_events.read` | Assign to matching active Administrator role |
| `emergency_events.create` | Assign to matching active Administrator role |
| `emergency_events.update` | Assign to matching active Administrator role |
| `emergency_events.delete` | Assign to matching active Administrator role |
| `triage_assessments.read` | Assign to matching active Administrator role |
| `triage_assessments.create` | Assign to matching active Administrator role |
| `triage_assessments.update` | Assign to matching active Administrator role |
| `triage_assessments.delete` | Assign to matching active Administrator role |

The SQL operates on all qualifying active Administrator roles, if there is more than one. The pinned result report records one Hargeisa active Administrator role and eight newly assigned pairs. It also records a separate Test Hospital B Administrator’s pre-existing eight grants as unchanged.

## 3. Existing-database adoption behavior

The runner’s behavior and the pinned evidence are designed for an already-modified database:

1. The baseline manifest labels the RBAC file `adoption-required` because it was previously applied out of band.
2. `adopt` records that historical effect in `hms.schema_migrations`; it does not execute the SQL.
3. Adoption requires the exact pinned evidence reference, an explicit version confirmation, and a fresh read-only postcondition attestation.
4. `applyMigrations` stops when any adoption-required candidate remains unresolved. This prevents applying later SQL while migration history is ambiguous.

The runner-design report describes adoption as a way to record already-applied effects and explicitly distinguishes adoption from migration execution. The current architecture therefore defines the existing-database adoption path. It does not explicitly declare that the whole migration system supports only existing databases, but the RBAC candidate’s configured behavior has no clean-install counterpart.

## 4. Evidence for an already-applied database

The hash-pinned `tests/reports/emergency-triage-admin-rbac-final-result.md` is repository evidence for the configured HMS project as of its 2026-10-01 report:

- It records that the Hargeisa Administrator initially lacked all eight grants and received exactly those eight.
- It reports all eight present after migration, no duplicate pairs, and a complete role-permission delta matching only the reviewed grants.
- It reports the `user_roles` fingerprint unchanged and Test Hospital B’s pre-existing eight grants unchanged.
- It records strict-TLS identity verification and the target project reference.

This is approved evidence for the prior application event and is checksum-pinned by the baseline manifest. It is not a fresh postcondition query performed by this review, and it is not proof that a newly replayed empty database contains those grant rows.

The migration-runner integration test does not close that gap. It uses a synthetic baseline and synthetic candidate metadata, directly sets `postconditionVerified: true` for the runner-function test, verifies ledger/adoption mechanics, and asserts that the Emergency/Triage table is still absent. It does not execute the actual RBAC migration or construct and verify its eight role-permission effects.

## 5. Fresh-install requirements and current gap

A fresh baseline replay creates the HMS schema objects, but not operational or RBAC seed rows. For the RBAC SQL to pass its own preconditions, a clean-install procedure must already establish:

1. The eight canonical `hms.permissions` catalog rows with exact codes and module values.
2. At least one active `hms.roles` row with code `admin` and name `Administrator`.
3. Any other base rows needed by those tables’ constraints, without copying production tenant/user assignments.

The migration itself can then ensure the eight role-permission pairs and assert that no other role-permission or `user_roles` state changed. However, no approved seed bundle/procedure for the prerequisite permission and role rows was found in the reviewed files.

Even if those prerequisite rows were supplied, the current runner discovers this migration as adoption-required and does not offer a clean-install override. `adopt` asserts an already-applied result; `migrate` refuses to proceed until the candidate is adopted. The following workflow migration is pending but remains blocked behind that state.

Therefore, a clean schema replay cannot reach the requested current pre-ICU state through the repository’s present runner and artifacts alone. Applying SQL manually, fabricating postcondition evidence, changing the adoption classification, or adding the grants to the baseline would violate the stated architectural constraints and is not recommended here.

## 6. Answers to the review questions

| Question | Finding |
|---|---|
| A. What does the RBAC migration create/change? | Two temporary transaction-scoped snapshot tables; persistently, only missing `hms.role_permissions` pairs for the eight codes and matching active Administrator roles. It does not add persistent schema objects or create permission/role rows. |
| B. Which eight effects? | The four `emergency_events.{read,create,update,delete}` and four `triage_assessments.{read,create,update,delete}` assignments listed above. |
| C. What data category? | `role_permissions` authorization/seed rows. Permission rows and role rows are prerequisites. No persistent schema change. |
| D. Why adoption candidate? | The baseline manifest records the effects as previously applied out of band. Adoption records history without re-executing or duplicating the effect on an existing database. |
| E. Is applied-state evidence present? | Yes: a hash-pinned report records the prior configured-HMS application and its postconditions. It is time-bounded evidence, not a fresh check or clean-install fixture. |
| F. Can clean install safely receive these effects without changing the migration file? | The SQL is designed to ensure the grant rows when prerequisites exist, but no approved clean-install procedure currently supplies those prerequisites or lets the runner execute this adoption-required file. So this is not currently supported end-to-end. |
| G. Smallest existing repository-supported mechanism? | None. Runner adoption is the existing-database path; the test harness tests generic adoption mechanics, not clean RBAC installation. There is no approved seed artifact, fresh-install mode, or DB provisioner in the reviewed repository. |
| H. What decision is required? | The project, database, and security owners must approve separate semantics for existing-database adoption versus clean install, including the source and scope of prerequisite non-sensitive permission/role seed rows and how the exact checksum-pinned RBAC effect is recorded/applied on a fresh target. Preserve current adoption behavior for already-applied databases unless those owners explicitly decide otherwise. |

## 7. Provisioning decision

The current `local-test` runner target accepts only a pre-created loopback database named with the `hms_migration_runner_test_` prefix. The integration test asserts that the supplied database is empty, then creates fixtures and writes test data; it neither creates nor drops the database. Prior runner-design reports document a temporary database created and removed outside the checked-in integration-test code, but do not provide an approved reusable provisioning procedure.

| Option | Repository evidence / tradeoff |
|---|---|
| External developer prerequisite | Matches current runner/test boundary and keeps database-admin credentials out of the migration runner. Prior tests used externally provisioned temporary DBs, but their exact provisioning procedure is not documented here. |
| Repository provisioning script | No such script exists. A script could make provisioning repeatable, but would hold or invoke database-create/drop authority and needs strict local-only identity, prefix, emptiness, and exact-target teardown guards. |
| Test-harness helper | No helper exists. It could coordinate create → verify → test → drop as a separate test concern, but must be reviewed for concurrent test safety and failure cleanup. |
| Add provisioning to migration runner | Not supported by current design and would mix database lifecycle privileges with schema migration privileges. This review does not recommend expanding the runner’s scope. |

**Recommendation for owner decision:** keep database creation/reset outside the migration runner. For repeatable team/CI tests, decide whether an isolated test-harness provisioner or a documented platform-provided ephemeral PostgreSQL prerequisite owns create/verify/drop. In either case use a separate local-only provisioning credential, exact prefixed target, identity/empty checks, and teardown limited to the exact created test database. This is a design recommendation only; no provisioner is authorized or created here.

## 8. Required architecture decision before implementation

Record an explicit owner-approved clean-install policy that answers:

1. Does a fresh install execute the exact existing RBAC migration bytes after approved prerequisite catalog/role seeding, while an existing database continues to adopt the previously applied effect?
2. What reviewed, non-sensitive seed source establishes the canonical permission catalog and an Administrator role for a synthetic test organization, without replaying historical migrations or copying production tenant/user rows?
3. How should the migration ledger distinguish the fresh execution from existing-database adoption while preserving checksum and history integrity?
4. Who approves and operates the disposable database lifecycle mechanism, and what local-only credential/cleanup guards are required?

Until this decision exists, there is no safe, repository-defined route from pinned baseline to baseline + RBAC + Emergency/Triage workflow on a fresh disposable database. No ICU replay should rely on an assumed clean-install state.

## 9. Safety counters

| Counter | Value |
|---|---:|
| `REMOTE_DATABASE_WRITES` | 0 |
| `REMOTE_MIGRATIONS` | 0 |
| `LOCAL_DATABASE_WRITES` | 0 |
| `LOCAL_MIGRATIONS` | 0 |
| `SOURCE_CHANGES` | 0 |
| `RUNNER_CHANGES` | 0 |
| `BASELINE_CHANGES` | 0 |
| `EMERGENCY_TRIAGE_MIGRATION_CHANGES` | 0 |
| `ICU_IMPLEMENTATION_CHANGES` | 0 |
| Database connections / SQL statements in this review | 0 / 0 |

Reports created: this Markdown report and `icu-critical-care-rbac-clean-install-review-2026-10-02.json` only.

**`REQUIRES_MIGRATION_ARCHITECTURE_DECISION`**
