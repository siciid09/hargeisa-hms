# HMS Phase 3 Approved Decision Record

## 1. Status

**APPROVED_FOR_PHASE_4_GATE.** Phase 3 human approval is complete. Phase 4 is eligible to begin its own safety gate; execution has **NOT STARTED**.

Classification counts remain A = 0, B = 1, C = 16, D = 1 as historical classifications. Current outcomes: 16 approved, D14 standardized, D18 deferred as a documented limitation, and zero pending Phase 3 decisions. D18 is non-blocking when carried forward; SHA-256 is the artifact identity.

**This approval does not authorize production writes, use of an unverified disposable database, baseline creation/replay, or migration execution.** Phase 4-specific safety checks remain required.

## 2. Safety Boundary

This task updated only Phase 3 decision/checklist reports. Database connections = 0; SQL executions = 0; database writes = 0; migrations executed = 0; baseline created/replayed = false/false; source changes = 0; migration changes = 0; Emergency/Triage changes = 0; UI changes = 0; navigation changes = 0. All 24 historical migration files were checked against their recorded SHA-256 values before and after these report updates and remain unchanged.

### Recorded Human Approval

Approval source: explicit project-owner decisions supplied for this checkpoint. Authority: **Mubarik / project owner**. Recorded: 2026-10-01.

- D1-D9: **APPROVED**.
- D10: **APPROVED** - selected option: **HMS-owned migration ledger table**. Its design requires review before implementation; no ledger was created.
- D11-D13: **APPROVED**.
- D14: **STANDARDIZED** - existing Emergency/Triage definitions once and unchanged; no workflow redesign.
- D15-D16: **APPROVED**.
- D17: **APPROVED** - authority: **Mubarik / project owner**.
- D18: **DEFERRED_DOCUMENTED_LIMITATION**. Digest matches; provenance of differing byte sizes is unestablished. Carry this limitation forward and use SHA-256 as artifact identity.

## 3. Source Reports

- `tests/reports/hms-canonical-baseline-plan-2026-09-30.md`
- `tests/reports/hms-canonical-baseline-plan-2026-09-30.json`
- `tests/reports/hms-migration-baseline-readiness.md`
- `tests/reports/hms-schema-reconciliation-2026-09-30.md`
- `tests/reports/hms-schema-reconciliation-2026-09-30.json`
- `tests/reports/emergency-triage-implementation-readiness.md`
- `tests/reports/emergency-triage-workflow-contract.md`
- `tests/reports/hms-domain-architecture-audit.md`
- `tests/reports/hms-domain-architecture-audit.json`
- `tests/reports/hms-live-schema-capture-2026-09-30.md`
- `tests/reports/hms-live-schema-capture-2026-09-30.json`
- `tests/reports/hms-canonical-baseline-execution-2026-09-30.md`
- `tests/reports/hms-canonical-baseline-execution-2026-09-30.json`

All 24 migrations were inspected and hashed from local bytes; none was executed or changed. No `hms-phase4-*` report exists; the Phase 4 blocked-run report pair was reviewed.

## 4. Current HMS Reference

- Main project `urcwaqwiqsoiomqovxrf`, database `postgres` (prior authorized capture).
- Capture `2026-09-30T15:56:27.050Z`; SHA-256 `462364891f099fc736464c13f195ba51870cec650211b9d62cb4539159f348f8`.
- HMS: 199 tables, 3,004 columns, 1,250 constraints, 518 indexes, 42 functions, 104 triggers, 3 sequences, 1 view, 0 RLS-enabled tables, 0 policies.
- The 2026-09-27 backup has 176 HMS tables; migrations add 23 permanent tables and are deltas, not a bootstrap.
- No migration runner or ledger implementation, complete baseline, full-schema replay, or current disposable target is verified. Ledger ownership is approved as HMS-owned; implementation remains unstarted. Git history remains unverified.
- RLS was recorded disabled in the reference capture. The project owner approved preserving that target; this records a policy decision and does not change database security settings.

## 5. Decision Register

### D1 — Canonical application schema boundary

- Classification: **C — HUMAN APPROVAL REQUIRED**
- Current Phase 3 status: **APPROVED**
- Recorded approval authority: **Mubarik / project owner**
- Evidence: Phase 1 inventories hms but not public objects; Phase 3 lists public ownership pending; the historical backup spans nine schemas.
- Objectively established: The live object inventory is HMS-scoped; required public app objects are unknown.
- Standardizable without additional approval: **No**
- Recommended value: Candidate hms only; exclude public unless current inventory identifies named app objects and the scope is approved.
- Explicit human approval still required: **No - approved by Mubarik / project owner.**
- Risk if guessed: Required public objects could be omitted, or provider/application objects replayed under wrong ownership.

### D2 — Which Supabase schemas remain managed

- Classification: **C — HUMAN APPROVAL REQUIRED**
- Current Phase 3 status: **APPROVED**
- Recorded approval authority: **Mubarik / project owner**
- Evidence: Historical dump includes auth, storage, realtime, extensions, graphql, graphql_public, pgbouncer, vault, and hms; current provider state is unknown.
- Objectively established: The historical dump is not an approved replay boundary.
- Standardizable without additional approval: **No**
- Recommended value: Candidate: provider/platform provisions managed schemas and state; baseline hms only.
- Explicit human approval still required: **No - approved by Mubarik / project owner.**
- Risk if guessed: Replayed managed DDL could conflict with Supabase or omit prerequisites.

### D3 — Who provisions extensions

- Classification: **C — HUMAN APPROVAL REQUIRED**
- Current Phase 3 status: **APPROVED**
- Recorded approval authority: **Mubarik / project owner**
- Evidence: Five versions were captured: pg_stat_statements 1.11, pgcrypto 1.3, plpgsql 1.0, supabase_vault 0.3.1, uuid-ossp 1.1; ownership is undecided.
- Objectively established: Versions are known; provisioning owner is not.
- Standardizable without additional approval: **No**
- Recommended value: Candidate: platform provisions prerequisites; no blind CREATE EXTENSION in the baseline.
- Explicit human approval still required: **No - approved by Mubarik / project owner.**
- Risk if guessed: Unauthorized privilege, provider conflict, or unavailable extension could block replay.

### D4 — How PostgreSQL roles and grants are handled

- Classification: **C — HUMAN APPROVAL REQUIRED**
- Current Phase 3 status: **APPROVED**
- Recorded approval authority: **Mubarik / project owner**
- Evidence: Live capture has 13,500 privilege rows; backup has 328 whole-project GRANT statements; Phase 3 requires a logical app grant allowlist and excludes global roles/passwords.
- Objectively established: Exact application grant set is not established.
- Standardizable without additional approval: **No**
- Recommended value: Candidate: platform owns global roles; use a separate approved logical app-grant allowlist; never replay production role/password dumps.
- Explicit human approval still required: **No - approved by Mubarik / project owner.**
- Risk if guessed: Over-granting, lockout, privilege escalation, or environment-specific owner errors.

### D5 — Which HMS RBAC rows are deterministic seeds

- Classification: **C — HUMAN APPROVAL REQUIRED**
- Current Phase 3 status: **APPROVED**
- Recorded approval authority: **Mubarik / project owner**
- Evidence: Migrations insert permission/role rows; live capture is schema-only and Phase 3 says RBAC row contents were not captured.
- Objectively established: RBAC schema exists; canonical seed contents are unknown.
- Standardizable without additional approval: **No**
- Recommended value: Candidate: separately version only explicitly approved deterministic permission catalogs/global templates.
- Explicit human approval still required: **No - approved by Mubarik / project owner.**
- Risk if guessed: Fresh deployments could gain unintended privileges or authorization mismatches.

### D6 — Are organization role assignments seeded

- Classification: **C — HUMAN APPROVAL REQUIRED**
- Current Phase 3 status: **APPROVED**
- Recorded approval authority: **Mubarik / project owner**
- Evidence: Phase 3 treats user_roles and tenant role assignments as environment-specific and outside the baseline; live rows were not captured.
- Objectively established: Production assignments must not be copied as production data.
- Standardizable without additional approval: **No**
- Recommended value: Candidate: no production tenant assignments; synthetic test assignments only unless separately approved.
- Explicit human approval still required: **No - approved by Mubarik / project owner.**
- Risk if guessed: Unintended or cross-tenant user access.

### D7 — Is disabled HMS RLS the approved target

- Classification: **C — HUMAN APPROVAL REQUIRED**
- Current Phase 3 status: **APPROVED**
- Recorded approval authority: **Mubarik / project owner**
- Evidence: Capture has 0 RLS tables/policies. Domain audit notes application-layer scope and a stated architecture decision not to add RLS; Phase 3 still marks D7 approved; no setting changed without formal security approval.
- Objectively established: Current state/context is known, but canonical security approval is not established.
- Standardizable without additional approval: **No**
- Recommended value: Do not change RLS or invent policies; preserve state in a future baseline only after explicit security-owner approval.
- Explicit human approval still required: **No - approved by Mubarik / project owner.**
- Risk if guessed: An unreviewed tenant-security posture could be formalized or policies could break access.

### D8 — Which baseline cutoff is authoritative

- Classification: **C — HUMAN APPROVAL REQUIRED**
- Current Phase 3 status: **APPROVED**
- Recorded approval authority: **Mubarik / project owner**
- Evidence: The 2026-09-30T15:56:27.050Z capture/hash are fixed evidence; Phase 3 says later state is unknown and cutoff remains pending.
- Objectively established: Capture time/hash are known; their adoption as cutoff is not.
- Standardizable without additional approval: **No**
- Approved value: Use the 2026-09-30 reference capture at 2026-09-30T15:56:27.050Z with SHA-256 462364891f099fc736464c13f195ba51870cec650211b9d62cb4539159f348f8 as the candidate baseline cutoff.
- Explicit human approval still required: **No - approved by Mubarik / project owner.**
- Risk if guessed: Omitted/duplicated objects or incorrect migration boundary.

### D9 — How the 24 historical migrations are treated

- Classification: **C — HUMAN APPROVAL REQUIRED**
- Current Phase 3 status: **APPROVED**
- Recorded approval authority: **Mubarik / project owner**
- Evidence: They are deltas, not bootstrap; 23 permanent tables occur in live but not the old backup. No runner, ledger, Git/deployment history, or applied status is verified. Phase 3 calls preserve/adopt a recommendation.
- Objectively established: Do not treat the files as an empty-database bootstrap; individual applied status is unknown.
- Standardizable without additional approval: **No**
- Approved value: Preserve all 24 existing migration files byte-for-byte as historical forward deltas; do not replay them as a bootstrap or mark them applied merely because their objects exist.
- Explicit human approval still required: **No - approved by Mubarik / project owner.**
- Risk if guessed: Historical effects could run twice or be falsely recorded as applied.

### D10 — Where the migration/adoption ledger is stored

- Classification: **C — HUMAN APPROVAL REQUIRED**
- Current Phase 3 status: **APPROVED**
- Selected option: **HMS-owned migration ledger table**
- Recorded approval authority: **Mubarik / project owner**
- Evidence: No runner/ledger exists; Phase 3 leaves HMS-owned versus external storage undecided.
- Objectively established: No ledger has been implemented; ownership is unknown.
- Standardizable without additional approval: **No**
- Approved value: HMS-owned migration ledger table. Its design must be reviewed before implementation; no ledger is created in this task.
- Explicit human approval still required: **No - approved by Mubarik / project owner.**
- Risk if guessed: Migration state could be unavailable or controlled by the wrong principal.

### D11 — What version/checksum policy is used

- Classification: **C — HUMAN APPROVAL REQUIRED**
- Current Phase 3 status: **APPROVED**
- Recorded approval authority: **Mubarik / project owner**
- Evidence: No runner/policy exists. Phase 3 proposes monotonic versions, deterministic order, SHA-256 exact bytes, and checksum mismatch blocking.
- Objectively established: These are proposals, not approved policy.
- Standardizable without additional approval: **No**
- Recommended value: Candidate: monotonic versions and SHA-256 over exact committed bytes with deterministic ordering and immutable applied checksums.
- Explicit human approval still required: **No - approved by Mubarik / project owner.**
- Risk if guessed: Ordering conflicts or undetected file changes could diverge deployments.

### D12 — Which disposable replay environment is authorized

- Classification: **C — HUMAN APPROVAL REQUIRED**
- Current Phase 3 status: **APPROVED**
- Recorded approval authority: **Mubarik / project owner**
- Evidence: Phase 4 found no TEST_DATABASE_URL. Older harnesses use a partial fixture and do not authorize full-schema reset; the user says not to treat the old candidate as approved.
- Objectively established: A new separate target must be selected and verified; none is approved now.
- Standardizable without additional approval: **No**
- Approved policy: Use a brand-new isolated disposable PostgreSQL/Supabase environment. Do not reuse kncrcyvzyqyzgcsdaoeh; verify the new target and reset boundary before any future operation.
- Explicit human approval still required: **No - approved by Mubarik / project owner.**
- Risk if guessed: Reset could destroy production or operational data.

### D13 — What production verification gate is required

- Classification: **C — HUMAN APPROVAL REQUIRED**
- Current Phase 3 status: **APPROVED**
- Recorded approval authority: **Mubarik / project owner**
- Evidence: Phase 1 recorded strict TLS, identity verification, BEGIN READ ONLY and schema capture; Phase 3 read-only/DBA/combined options remain pending.
- Objectively established: Prior capture succeeded; future production gate is undecided.
- Standardizable without additional approval: **No**
- Recommended value: Candidate: strict-TLS identity, read-only schema/seed fingerprint, and independent database/platform review before adoption.
- Explicit human approval still required: **No - approved by Mubarik / project owner.**
- Risk if guessed: Production adoption without adequate independent review.

### D14 — How Emergency/Triage are represented

- Classification: **B — SAFE STANDARDIZATION**
- Current Phase 3 status: **STANDARDIZED**
- Evidence: Both tables exist live and in backup; compared column properties/constraints match; none of the 24 migrations creates/alters them. Provenance unknown; workflow redesign not approved.
- Objectively established: They are existing HMS structures; this phase adds no workflow schema.
- Standardizable without additional approval: **Yes, as standardization only**
- Recommended value: If HMS baseline is separately approved, represent existing definitions once and unchanged; no separate invented historical migration.
- Explicit human approval still required: **No for this narrow standardization**
- Risk if guessed: Treating this as permission for workflow changes would change clinical behavior and fabricate history.

### D15 — What data may be seeded

- Classification: **C — HUMAN APPROVAL REQUIRED**
- Current Phase 3 status: **APPROVED**
- Recorded approval authority: **Mubarik / project owner**
- Evidence: Backup data.sql has 214 COPY sections with uninspected row contents; Phase 3 excludes operational data but leaves seed policy pending.
- Objectively established: Operational rows are excluded; non-sensitive deterministic seeds remain undecided.
- Standardizable without additional approval: **No**
- Recommended value: Candidate: no operational data; only separately reviewed/approved non-sensitive reference seeds; never restore data.sql.
- Explicit human approval still required: **No - approved by Mubarik / project owner.**
- Risk if guessed: Sensitive or production data could enter source control or a disposable environment.

### D16 — What rollback/recovery standard applies

- Classification: **C — HUMAN APPROVAL REQUIRED**
- Current Phase 3 status: **APPROVED**
- Recorded approval authority: **Mubarik / project owner**
- Evidence: Phase 3 proposes transaction rollback, forward repair, separate restore/PITR; no recovery procedure has been proven.
- Objectively established: Proposal exists; rollback policy is unapproved/unrehearsed.
- Standardizable without additional approval: **No**
- Recommended value: Candidate: immutable baseline; forward/compensating change by default; explicit approval for destructive changes; verified separate-target snapshot/PITR recovery.
- Explicit human approval still required: **No - approved by Mubarik / project owner.**
- Risk if guessed: Unsafe rollback could cause irreversible clinical-data loss.

### D17 — Who approves baseline and adoption

- Classification: **C — HUMAN APPROVAL REQUIRED**
- Current Phase 3 status: **APPROVED**
- Recorded approval authority: **Mubarik / project owner**
- Evidence: No named approver or approval record exists; Phase 3 proposes database/platform and application/security owners or formal governance.
- Objectively established: Approval authority is unidentified.
- Standardizable without additional approval: **No**
- Approved value: Project authority for this Phase 3 decision record is Mubarik / project owner. No additional people or teams are designated.
- Explicit human approval still required: **No - approved by Mubarik / project owner.**
- Risk if guessed: An unauthorized party could approve production adoption.

### D18 — How the capture byte-size discrepancy is resolved

- Classification: **D — UNKNOWN / INSUFFICIENT EVIDENCE**
- Current Phase 3 status: **DEFERRED_DOCUMENTED_LIMITATION**
- Evidence: Phase 3 reports 6,446,770 current bytes versus 6,446,510 prior bytes; expected SHA-256 matches; no provenance explains the difference.
- Objectively established: Measurements and matching digest are known; cause/authoritative size are not.
- Standardizable without additional approval: **No**
- Recommended value: Defer as a documented limitation. Retain both measurements; use the matching SHA-256 as artifact identity. Do not guess provenance or change historical metadata.
- Explicit human approval still required: **Undetermined pending evidence**
- Risk if guessed: Guessing could weaken auditability or conceal artifact version differences.

## 6. Decisions Already Established

The prior evidence classification remains A = 0, B = 1, C = 16, D = 1. The 16 C decisions have now been explicitly approved by **Mubarik / project owner**. D14 remains the narrow safe standardization. D18 remains unresolved as evidence and is deferred as a documented limitation, not treated as resolved.

## 7. Safe Standardizations

- **D14 only:** if HMS baseline scope is separately approved, represent the existing Emergency/Triage definitions once and unchanged. This avoids duplicate/invented history; it does not approve baseline creation or workflow redesign.
- `hms-schema-fingerprint/v1` with canonical JSON/SHA-256 is a **PROPOSED STANDARD**, not an approved/calculated fingerprint.

## 8. Human Approval Status

No Phase 3 human approvals remain pending. D1-D13 and D15-D17 are **APPROVED** by **Mubarik / project owner**. D10 is approved specifically as an **HMS-owned migration ledger table**, whose design must be reviewed before implementation. D14 is **STANDARDIZED** and requires no approval for that narrow treatment.

Approval does not create a ledger, baseline, or adoption marker and does not execute migrations or authorize production writes. Phase 4-specific safety checks remain.

## 9. Deferred Evidence Limitation

**D18 - DEFERRED_DOCUMENTED_LIMITATION.** Current measurement: 6,446,770 bytes. Prior measurement: 6,446,510 bytes. SHA-256: 462364891f099fc736464c13f195ba51870cec650211b9d62cb4539159f348f8. The digest matches, but provenance of the differing byte-size measurements is not established. Do not guess or alter historical evidence. Carry this limitation forward and use SHA-256, not byte size, as artifact identity.

Other evidence limitations remain: Phase 1 did not inventory public objects; current provider-managed state and live RBAC seed rows were not captured.

## 10. Baseline Scope Proposal

**Policy decisions approved; baseline artifact creation and execution are not approved or performed in this task.**

| Area | Candidate treatment | State |
|---|---|---|
| HMS DDL | hms schema, captured tables/columns/defaults/generated properties, constraints, indexes, sequences, routines, triggers, views | D1/D8 approved; executable baseline not created |
| Data | Exclude operational/production rows and current sequence values; never restore data.sql | D15 approved; each seed still requires separate review/approval |
| RLS | Current 0 enabled tables/0 policies; no change or invented policy | D7 approved; no setting changed |
| Grants/RBAC | Separately approved app grants/seeds only; no global role dumps or tenant assignments | D4/D5/D6 policies approved; no grants or seeds applied |
| Public/managed | Exclude absent approved ownership; provider provisioning remains a proposal | D1/D2 approved; public inventory still required before execution |
| Extensions | Five captured versions are prerequisites; no blind CREATE EXTENSION | D3 approved; no extension action taken |
| Emergency/Triage | Existing definitions once, unchanged; no invented migration | D14 standardized only |

### Public, provider-managed schema, and extension ownership review

| Object | Evidence / current known state | Proposed owner | Approval |
|---|---|---|---|
| `public` schema | Phase 1 records `current_schema=public` but does not inventory its objects. The 2026-09-27 dump has no explicit public schema entry; that does not establish absence. | Unresolved; named application-owned public objects would need an explicit scope decision. | Required (D1). |
| `auth` | Present in the historical dump; complete current provider state was not captured. | Supabase/platform (proposal). | Required (D2). |
| `storage` | Present in the historical dump; complete current provider state was not captured. | Supabase/platform (proposal). | Required (D2). |
| `realtime` | Present in the historical dump; complete current provider state was not captured. | Supabase/platform (proposal). | Required (D2). |
| `supabase_vault` extension | Phase 1/3 records version 0.3.1; extension ownership/provisioning authority remains undecided. The historical dump also contains a `vault` schema. | Supabase/platform prerequisite (proposal); do not replay its managed schema. | Required (D2/D3). |
| `pg_stat_statements` | Captured version 1.11. | Platform prerequisite (proposal). | Required (D3). |
| `pgcrypto` | Captured version 1.3. | Platform prerequisite (proposal). | Required (D3). |
| `plpgsql` | Captured version 1.0. | Platform prerequisite (proposal). | Required (D3). |
| `uuid-ossp` | Captured version 1.1. | Platform prerequisite (proposal). | Required (D3). |

These ownership assignments are proposals, not approvals. No provider-managed DDL or extension creation is authorized by this record.

### Adoption proposal — D9/D10 pending

- Fresh environment: approved baseline, then approved post-cutoff migrations, then separately approved seeds.
- Existing environment: read-only identity/schema/seed compatibility checks, explicit approved adoption marker, then future migrations only.
- Do not mark historical migrations applied from schema appearance. No ledger has been created and production has not been adopted.

### Recovery proposal — D16 pending

Prefer forward/compensating migrations; keep the baseline immutable; require explicit approval for destructive changes; use a verified snapshot/PITR restore to a separate target where available. This policy is proposed and has not been rehearsed.

## 11. Historical Migration Manifest

The JSON companion has the full per-file manifest: filename, SHA-256, size, BEGIN/COMMIT, static counts, classification and referenced HMS tables. No per-file migration hashes were present in the earlier plan/reconciliation/readiness reports; hashes were calculated from local bytes.

- Files: 24; BEGIN/COMMIT in all: true; permanent CREATE TABLE: 23; temporary staging tables: 15.
- Source keyword counts: CREATE TABLE 38; ALTER TABLE 341; CREATE INDEX 109; functions/procedures 42.
- Triggers: 35 direct source statements + 30 dynamic instances; 45 source keyword occurrences include routine templates.
- INSERT INTO occurrences: 40; DROP object occurrences: 26. Phase 2 separately identifies 9 permission-catalog, 16 role_permission and 3 role inserts; no DROP TABLE/COLUMN, DELETE or TRUNCATE was found.

Counts exclude SQL comments but include routine/dynamic source and temporary staging; they are not execution counts. HMS references combine captured table names and Phase 2 create/alter inventory. Applied status is unverified; all files are classified HISTORICAL_FORWARD_DELTA.

| Migration | SHA-256 | BEGIN/COMMIT | Tables perm/temp | ALTER* | INDEX | Routines | Triggers direct/dynamic | INSERT* | DROP* | HMS tables touched/referenced |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| 20260925_pharmacy_inventory.sql | `a342e672dda83db0161f4b34de0b6e3f4d6d5a21b706a3731d8b4e9180928fe7` | yes/yes | 0/0 | 15 | 0 | 0 | 0/0 | 2 | 1 | inventory_items, inventory_locations, organizations, permissions, role_permissions, roles, stock_balances, stock_requisition_items, stock_requisitions, stock_transactions |
| 20260926_laboratory_workflow.sql | `f9d71fbd9d049948866414620d71b2fc259eecceec199247d02b433b6f8ab12b` | yes/yes | 2/0 | 15 | 12 | 1 | 1/0 | 2 | 1 | lab_order_items, lab_orders, lab_result_versions, lab_results, lab_test_catalog, organizations, patients, permissions, specimens, staff |
| 20260927_laboratory_rbac_assignments.sql | `18c0576c36d6e646a85f3da04586f8be6e51447a72ce2b4ecc59bcb64a48974f` | yes/yes | 0/0 | 0 | 0 | 0 | 0/0 | 2 | 0 | organizations, permissions, role_permissions, roles |
| 20260928_nursing_rbac_assignments.sql | `8af5a8631c39da228d92f6ed9b05836c0fa078766ce3111b7bd01e64c54c427c` | yes/yes | 0/2 | 0 | 0 | 0 | 0/0 | 4 | 0 | organizations, permissions, role_permissions, roles, user_roles |
| 20260928_nursing_rbac_catalog.sql | `c54ff286438cfff9d7e5ca7d2b258d98135559fa22e46a0d831b9dc894b88c43` | yes/yes | 0/0 | 0 | 0 | 0 | 0/0 | 1 | 0 | permissions |
| 20260928_nursing_workflow.sql | `19ed69d27918a66c1dc788272ba66c2ad954151a69c292cb661a4249b429a63b` | yes/yes | 11/0 | 25 | 12 | 5 | 2/23 | 0 | 0 | admissions, app_users, bed_assignments, care_plan_goal_revisions, care_plan_goals, care_plan_interventions, care_plan_revisions, care_plans, clinical_handovers, encounters, facilities, medication_administration_revisions, medication_administrations, medication_requests, medications, nursing_assessment_revisions, nursing_assessments, nursing_fluid_entries, nursing_fluid_entry_revisions, nursing_observation_revisions, nursing_task_events, nursing_tasks, nursing_wound_records, nursing_wound_revisions, observations, organizations, patients, service_requests, staff |
| 20260928_radiology_admin_rbac.sql | `d349dc966584cf45d83c1f8b90b608991c0ce087130d10ce07674b2d3bc9eb15` | yes/yes | 0/0 | 0 | 0 | 0 | 0/0 | 1 | 0 | organizations, permissions, role_permissions, roles |
| 20260928_radiology_workflow.sql | `85889a730ce9ba4ae6983dce2ead0ff044bb59ae7e71b952825169ff010b7ad7` | yes/yes | 2/0 | 20 | 8 | 5 | 0/7 | 1 | 0 | app_users, encounters, facilities, imaging_critical_events, imaging_orders, imaging_report_versions, imaging_reports, imaging_studies, organizations, patients, permissions, service_requests, staff |
| 20260929_billing_invoice_refund_workflow.sql | `6f176c4de2fe48a81738354a24e57cfd041db63bd203ce23b3ca25bd30d23675` | yes/yes | 0/0 | 0 | 0 | 1 | 0/0 | 0 | 0 | invoices, organizations |
| 20260929_billing_invoice_updated_at.sql | `d26c718cdefbc82d5022f75c35cddb83e7e5de4fbc09b28606a7423dbb768382` | yes/yes | 0/0 | 1 | 0 | 0 | 0/0 | 0 | 0 | invoices, organizations |
| 20260929_billing_rbac.sql | `963fadc26e03dbe15dedfb8f23b7213aef80ea2b98d4bc3fc6c79546512309d8` | yes/yes | 0/4 | 0 | 0 | 0 | 0/0 | 8 | 0 | organizations, permissions, role_permissions, roles, user_roles |
| 20260929_billing_refund_allocation.sql | `814e69adb84317c45a85ae4ba8692d7083e5e6bb5f2c2bbb5d72db638ce16ee8` | yes/yes | 0/0 | 3 | 1 | 0 | 0/0 | 0 | 0 | invoices, organizations, refunds |
| 20260929_billing_workflow.sql | `74777de10eaef623286e5103b7daa4c79979183bb2fe3355fe49527072f81107` | yes/yes | 2/0 | 140 | 26 | 11 | 11/0 | 0 | 11 | admissions, app_users, billing_discounts, billing_number_sequences, charge_catalog, claims, encounter_charges, expenses, facilities, invoice_items, invoices, organizations, patient_accounts, patient_coverages, patients, payers, payment_allocations, payments, price_list_items, price_lists, refunds, staff |
| 20260929_expenses_created_at_fix.sql | `4faa92f225ee1ee2b9b3860c71ff46a0533c8dcaff2312de14e0c1ebcea71e9a` | yes/yes | 0/0 | 1 | 0 | 0 | 0/0 | 0 | 0 | expenses, organizations |
| 20260929_expenses_rbac.sql | `d8dd8a4fd7fe39abd79d8c581f479dd78ff03fa36a033629bf1b3481b2fce47a` | yes/yes | 0/4 | 0 | 0 | 0 | 0/0 | 6 | 0 | organizations, permissions, role_permissions, roles, user_roles |
| 20260929_expenses_workflow.sql | `bc4ef6a93fe38392d58eb9d8f2cfeca0ea6ddfd0ca0c5a6a501dd785e5ce26f1` | yes/yes | 2/0 | 32 | 11 | 2 | 2/0 | 0 | 2 | app_users, departments, expense_events, expense_number_sequences, expenses, facilities, organizations, suppliers |
| 20260929_insurance_guards.sql | `fe0bab84320a8c1c13893025c60a646b64a3e3b614628cdf91b1cf3d5ff18e26` | yes/yes | 0/0 | 0 | 0 | 6 | 5/0 | 0 | 0 | app_users, claims, insurance_claim_items, insurance_eligibility_checks, patient_coverages, payers, staff |
| 20260929_insurance_rbac.sql | `888016d8208bdbc140f77ebd2080b2caa53a0746c98fa5ec4394ec3ff91e562b` | yes/yes | 0/5 | 0 | 0 | 0 | 0/0 | 5 | 0 | organizations, permissions, role_permissions, roles, user_roles |
| 20260929_insurance_workflow.sql | `342484ef61195474ac75e5b46c31b6dc7c0f4151e463121d6a6e59ca90617d36` | yes/yes | 3/0 | 20 | 20 | 0 | 3/0 | 0 | 0 | app_users, claims, encounter_charges, insurance_claim_items, insurance_eligibility_checks, insurance_number_sequences, invoice_items, invoices, organizations, patient_coverages, patients, payers |
| 20260929_procurement_rbac.sql | `2e0021569c74e0901c6af4094da464ac7728f2b958b8a0d09f2bccafede1af2a` | yes/yes | 0/0 | 0 | 0 | 0 | 0/0 | 3 | 0 | organizations, permissions, role_permissions, roles, user_roles |
| 20260929_procurement_workflow.sql | `b83b2738505c72b20d9ab4e48b856ff2bb4d130c3d08d5d7a1c4605e2be56ef1` | yes/yes | 1/0 | 56 | 15 | 7 | 7/0 | 1 | 7 | app_users, departments, facilities, goods_receipt_items, goods_receipts, inventory_batches, inventory_items, inventory_locations, organizations, procurement_document_counters, purchase_order_items, purchase_orders, stock_balances, stock_transactions, suppliers |
| 20260929_suppliers_goods_receipt_scope_fix.sql | `e688f980660e5ac62d5ad07af7168d70906d0cb701823a0bd4d8e5742f11b68e` | yes/yes | 0/0 | 0 | 0 | 1 | 0/0 | 0 | 0 | facilities, goods_receipts, inventory_locations, organizations, purchase_orders, suppliers |
| 20260929_suppliers_rbac.sql | `b73bbc8224a4dc867ceaa16501cd891cd88f8f2749b2cb30d868616e13dc2a6a` | yes/yes | 0/0 | 0 | 0 | 0 | 0/0 | 4 | 0 | organizations, permissions, role_permissions, roles, suppliers, user_roles |
| 20260929_suppliers_workflow.sql | `0e421259cd801003641326ad0769d2b8817d18ceaf2fac648d50e01e254f8f3b` | yes/yes | 0/0 | 13 | 4 | 3 | 4/0 | 0 | 4 | app_users, expenses, facilities, goods_receipts, inventory_batches, inventory_items, inventory_locations, organizations, purchase_orders, suppliers |

## 12. Emergency/Triage Baseline Treatment

`hms.emergency_events` and `hms.triage_assessments` exist live and in backup. Their compared column properties and constraints match; the 24 migrations neither create nor alter them. Their prior origin remains unknown. If HMS baseline scope is separately approved, represent their current definitions once and unchanged. No workflow redesign, migration, permission, UI or navigation change is approved or made.

## 13. Fingerprint Standard

**PROPOSED STANDARD — NOT APPROVED OR IMPLEMENTED:** `hms-schema-fingerprint/v1`; UTF-8 canonical JSON, stable keys/order, normalized definitions, SHA-256. Include HMS tables/columns/types/defaults, constraints/indexes, sequence definitions/ownership, routines, triggers, views, and RLS state/policies. Exclude OIDs, timestamps, current sequence values, unapproved environment-owner differences, operational rows, secrets and ledger rows. No database fingerprint was generated.

## 14. Disposable Environment Requirements

- Identify and explicitly authorize a new separate environment; the old candidate is not approved for reuse.
- Configure a dedicated connection variable and trusted CA securely; require strict certificate verification.
- Verify identity, compatible PostgreSQL version, empty/non-production state, and hms-only reset boundary before any destructive action.
- Independently verify and approve the target. No target was provisioned, configured or contacted in this phase.

## 15. Phase 4 Entry Criteria

**Phase 3 human approval is complete; Phase 4 execution has not started.** D18 is deferred and must be carried as a documented, non-blocking limitation; SHA-256 is the artifact identity. Phase 4 may begin its own gate work, but implementation or database operations require applicable checks:

- Verify approved scope against a current read-only inventory of public objects and provider-managed prerequisites.
- Verify a brand-new isolated disposable target, not kncrcyvzyqyzgcsdaoeh: dedicated configuration, strict CA, identity, PostgreSQL compatibility, non-production/empty state, and hms-only reset boundary. No target is verified by this record.
- Restore a proper version-controlled checkout and establish historical migration provenance/status.
- Obtain an approved executable schema source; do not reconstruct DDL by hand from catalog JSON or rely solely on the stale backup.
- Review the approved HMS-owned migration ledger design before implementation; the ledger has not been created.
- Review concrete grant/seed content within approved boundaries; exclude tenant assignments and operational data.
- Preserve the approved captured RLS-disabled target; do not create policies under this decision.
- Perform two deterministic replays only in the verified disposable target, then pass structural, fingerprint, integrity, and isolation gates.
- Obtain the independent review required by D13 and separate authorization before adoption. This record does not authorize production writes or migration execution.

## 16. Explicit Prohibitions

No database connection/SQL, database creation/reset, baseline, migration execution, replay, ledger, adoption, or data operation. No source/migration modification, Emergency/Triage change, or UI/navigation change.

## 17. Final Gate Status

**APPROVED_FOR_PHASE_4_GATE**

- Phase 3 human approval: **COMPLETE**.
- D1-D13 and D15-D17: **APPROVED** by **Mubarik / project owner**.
- D10 selected option: **HMS-owned migration ledger table**; design review and later implementation remain required.
- D14: **STANDARDIZED**.
- D17 authority: **Mubarik / project owner**.
- D18: **DEFERRED_DOCUMENTED_LIMITATION**; SHA-256 matches, byte-size provenance unresolved.
- Phase 4: **ELIGIBLE TO BEGIN ITS SAFETY GATE**.
- Phase 4 execution: **NOT STARTED**.
- Production writes, unverified disposable-target use, baseline creation/replay, and migration execution: **NOT AUTHORIZED BY THIS RECORD**.
- Database connections = 0; SQL executions = 0; database writes = 0; migrations executed = 0; baseline created/replayed = false/false; source changes = 0; migration changes = 0; Emergency/Triage changes = 0; UI changes = 0; navigation changes = 0.