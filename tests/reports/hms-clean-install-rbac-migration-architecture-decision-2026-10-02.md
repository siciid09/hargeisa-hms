# HMS Clean-Install RBAC and Disposable Database Decision Record

**Status: `APPROVED_CLEAN_INSTALL_INFRASTRUCTURE_ONLY`**  
**Final status: `APPROVED_CLEAN_INSTALL_INFRASTRUCTURE_ONLY`**  
**`implementationAuthorized`: `true` — clean-install migration infrastructure only**

The Project Owner, Database Owner, and Security Owner explicitly approved all four decisions on 2026-10-02. Implementation authorization is limited to the clean-install migration infrastructure described here: runner support, clean-install prerequisite seed, local disposable-database harness, and their tests. It does not authorize production database changes, production credentials, Emergency/Triage application changes, ICU implementation, or navigation changes.

## Decision 1 — Fresh RBAC seed

**Approved by Project Owner, Database Owner, and Security Owner:** a separately versioned, deterministic, clean-install-only seed. Its purpose is to establish only the canonical permission catalog entries and one synthetic Administrator role needed before the existing RBAC migration runs. The existing `20261001_emergency_triage_admin_rbac.sql` remains responsible for ensuring the eight `role_permissions` pairs.

The seed contains:

- Eight `hms.permissions` rows with codes and modules:
  - `emergency_events.read`, `.create`, `.update`, `.delete` → module `emergency_events`.
  - `triage_assessments.read`, `.create`, `.update`, `.delete` → module `triage_assessments`.
- Non-null deterministic permission names, reviewed as part of the seed artifact; `description` may remain null.
- One synthetic role with `code='admin'`, `name='Administrator'`, and `active=true`, using a deterministic test-only identity.
- No role-permission pairs; the RBAC migration creates/ensures those.

The captured schema requires `permissions.code`, `name`, and `module`, with a unique permission code; `roles.code` and `name` are required, `active` defaults true, and `organization_id` is nullable with an FK when supplied. `role_permissions` requires valid role and permission IDs and has a composite primary key. Therefore no organization, facility, user, or `user_roles` row is required for this synthetic role when `organization_id` is null. If a future seed chooses a synthetic organization, it must be created as synthetic data and included in the reviewed seed scope.

The seed must exclude production users, organizations, `user_roles`, tenant assignments, and historical application data. Its version and exact-byte SHA-256 must be recorded; it is never part of the pinned application-schema baseline or production seed path. Clean-install-only execution must be enforced by the approved provisioning/runner path, not by a developer remembering to skip it.

## Decision 2 — Existing-database adoption versus fresh clean install

**Approved by Project Owner, Database Owner, and Security Owner:** preserve two explicitly different paths without changing the existing adoption classification.

| Path | Required behavior |
|---|---|
| Existing database | Read-only verify the eight catalog entries and exact Administrator grants; verify the pinned evidence and a fresh postcondition; record `20261001_emergency_triage_admin_rbac` as adopted. Do not execute its SQL again. |
| Fresh disposable database | Create an approved isolated target; apply the separately versioned synthetic prerequisite seed; execute the existing RBAC migration’s exact immutable bytes through an approved clean-install runner path; verify exactly the eight expected pairs for the synthetic Administrator role and no unrelated role/user-role changes; then continue to the Emergency/Triage workflow migration. |

The two paths use the same RBAC migration filename, bytes, and checksum. The fresh path does not copy the existing production role or permission rows and does not replay historical migrations. The RBAC migration remains the only operation that establishes its eight role-permission effects.

## Decision 3 — Migration ledger semantics

**Approved by Project Owner, Database Owner, and Security Owner:** represent what actually happened, using the same migration version and checksum in either target.

| Target history | RBAC ledger row |
|---|---|
| Existing database whose grants predate the runner | `record_type='migration'`, `status='adopted'`, version/name `20261001_emergency_triage_admin_rbac`, SHA-256 `c22c245af71ccf76699f91972d7a33af09bb62c161521f4f5fec3bfda6028520`, and details referencing the pinned evidence plus fresh postcondition. This records adoption and does not claim SQL execution. |
| Fresh clean install where the RBAC SQL executes | `record_type='migration'`, `status='applied'`, the same version/name and SHA-256 `c22c245af71ccf76699f91972d7a33af09bb62c161521f4f5fec3bfda6028520`, with normal runner execution metadata. This records execution and does not claim prior out-of-band application. |

The separately versioned clean-install seed must also have its exact version/checksum represented in clean-install history as its own `clean_install_seed` record with status `applied`. Later migrations retain deterministic version ordering and apply only after the seed is recorded and the RBAC row is `adopted` or `applied` as appropriate.

**Implementation requirement:** the runner retains `adoption-required` behavior for existing targets and allows this exact candidate to execute with status `applied` only when the baseline ledger contains valid provenance from the local disposable provisioner and the prerequisite seed has been applied. The existing-database adoption guard and behavior remain unchanged.

## Decision 4 — Disposable database provisioning

**Approved by Project Owner, Database Owner, and Security Owner:** keep database create/reset/drop outside `scripts/hms-migration-runner.mjs`. Use a separate local test-harness provisioner with no production database credentials.

Required guards:

- Local-only PostgreSQL; require loopback and an explicit port/identity check.
- Unique database name beginning `hms_migration_runner_test_`.
- Create only the exact target selected for that run; refuse to reuse a pre-existing database.
- Verify the exact connected database identity and zero non-system relations before installation.
- Never accept, read, or receive a production Supabase target or production database credential.
- Cleanup runs after success or failure and may drop only the exact database this provisioner created, after reconnecting and verifying its loopback endpoint and exact name. No wildcard/prefix-wide drop.
- The migration runner receives only the target connection needed to migrate the already-provisioned database; database-admin provisioning credentials remain separate.

At approval time, the repository runner validated a pre-created prefixed loopback target, and its integration test expected an empty database without creating or dropping one. This authorization permits a separate test harness to own disposable-database lifecycle while the runner continues to migrate only the verified target.

## Owner approval table

All three owner approvals are recorded below. The implementation authorization scope is limited to clean-install migration infrastructure; it excludes production changes, Emergency/Triage application changes, ICU implementation, and navigation.

| Decision | Project Owner | Database Owner | Security Owner | Remaining approval required | Implementation authorization |
|---|---|---|---|---|
| 1. Fresh RBAC seed | `APPROVED` | `APPROVED` | `APPROVED` | None within the approved clean-install scope. | Yes, clean-install infrastructure only |
| 2. Existing vs fresh semantics | `APPROVED` | `APPROVED` | `APPROVED` | None within the approved clean-install scope. | Yes, clean-install infrastructure only |
| 3. Ledger semantics | `APPROVED` | `APPROVED` | `APPROVED` | None within the approved clean-install scope. | Yes, clean-install infrastructure only |
| 4. Disposable provisioning | `APPROVED` | `APPROVED` | `APPROVED` | None within the approved clean-install scope. | Yes, clean-install infrastructure only |

Approval basis: explicit approval by the authorized Project Owner, Database Owner, and Security Owner in the user instruction dated 2026-10-02.

## Basis and limits

This record follows the cited clean-install review, disposable-target review, ICU architecture decision record, Phase 3 decision record, and Phase 3 approval checklist. All three owner approvals cover the four decisions recorded here. The Phase 3 historical migration set remains represented by the pinned baseline and is not replayed individually. This record does not authorize production changes, Emergency/Triage application changes, or ICU implementation.

## Safety at approval recording

The following counters describe the approval-record update before implementation began; the later implementation and disposable replay are reported separately.

| Counter | Value |
|---|---:|
| Database connections | 0 |
| SQL statements | 0 |
| Database writes | 0 |
| Migrations executed | 0 |
| Source changes | 0 |
| Runner changes | 0 |
| Baseline changes | 0 |
| Emergency/Triage changes | 0 |
| ICU changes | 0 |

Only the two requested Markdown and JSON decision-record files were modified; no other files were created.

**`APPROVED_CLEAN_INSTALL_INFRASTRUCTURE_ONLY`**
