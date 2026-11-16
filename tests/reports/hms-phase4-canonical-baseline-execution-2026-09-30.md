# HMS Phase 4 Canonical Baseline Execution — 2026-09-30 Reference Cutoff

**Result: PHASE 4 PARTIALLY BLOCKED — NO VERIFIED LOCAL DISPOSABLE POSTGRESQL REPLAY TARGET**

**Execution date:** 2026-10-01  
**Project:** D:ackupwebhargeisa-hospital  
**Approved reference:** HMS test/development Supabase project urcwaqwiqsoiomqovxrf; database postgres.

## Outcome

The approved Phase 3 decisions and all 24 historical migration hashes verify. Static reference metadata supports a reference-only hms-schema-fingerprint/v1 and schema relationship review. Phase 4 cannot produce an executable current-state baseline or perform either replay here: no local disposable PostgreSQL target or pg_dump is available, the historical SQL dump is stale, and the full live artifact is catalog JSON rather than executable DDL.

The current Supabase reference was not contacted during this run. No database connection, SQL, write, migration, reset, restore, baseline creation, or ledger creation occurred. This is a partial block, not a failed database operation and not Phase 4 completion.

## Gate Results

| Gate | Result | Evidence |
|---|---|---|
| 4.0 Approval verification | PASS | Phase 3 decision record and checklist both say APPROVED_FOR_PHASE_4_GATE; D1–D13 and D15–D17 approved, D14 standardized, D18 deferred/documented. |
| 4.1 Migration immutability | PASS | 24/24 current SHA-256 values match the approved Phase 3 manifest. Full file/hash table follows. |
| 4.2 Source provenance | GIT_PROVENANCE_UNAVAILABLE | No .git; branch, remote and working-tree status cannot be established. Git was not initialized. |
| 4.3 Current reference protection | PASS | No database connection or target use. Project urcwaqwiqsoiomqovxrf was excluded from all replay/write operations. |
| 4.4 Local disposable PostgreSQL | BLOCKED | No local server/client installation or verified local database was found. Docker CLI is absent; WSL distribution listing and local listener inspection were not available. No service, container, or database was started or created. |
| 4.8 Baseline source | BLOCKED | No executable schema artifact for the approved current cutoff is available locally, and no safe fresh dump was obtained. |
| 4.9 Baseline creation | NOT PERFORMED | Creating DDL from catalog JSON by hand is prohibited; the 2026-09-27 dump is missing 23 current tables. |
| 4.10 Seeds | SAFE EXCLUSION | No operational data, RBAC assignments or unreviewed seeds were copied or created. |
| 4.11 Historical migrations | STATIC RECONCILIATION | Preserve all 24 as historical forward deltas; do not run them as a baseline bootstrap. Applied history remains unknown. |
| 4.12 Ledger design | DESIGN RECORDED | HMS-owned ledger is the approved direction; no ledger was created. |
| 4.13 First local replay | BLOCKED | No verified local disposable target or executable baseline. |
| 4.14 Structural replay comparison | BLOCKED | No replay catalog exists to compare. |
| 4.15 Fingerprint | REFERENCE ONLY | Reference fingerprint was computed from the verified capture JSON. Baseline/replay fingerprint and comparison are blocked. |
| 4.16 Tenant/integrity checks | STATIC ONLY | Twelve required architecture tables and 25 associated FKs were inspected in the captured metadata. No row-level or tenant-isolation test ran. |
| 4.17 Second replay | BLOCKED | No first replay or resettable local target. |
| 4.18 Historical reconciliation | PARTIAL STATIC | Per-file object lists are in the JSON companion. Current reference reconciliation uses the completed Phase 2 report; no migration was executed or marked applied. |
| 4.19 Application checks | PARTIAL | Lint, no-emit typecheck and 84 local/static tests passed. Build and database integration tests were not run. |

## Approval and Provenance

The approved decision record is tests/reports/hms-phase3-approved-decision-record-2026-09-30.json; the checklist is tests/reports/hms-phase3-human-approval-checklist-2026-09-30.json. Their final status permits Phase 4 safety gating. D18 remains a documented limitation and does not block this run by itself.

The workspace has no .git directory. Git commands report: fatal: not a git repository (or any of the parent directories): .git. No history, branch, remote, or pre-existing dirty state is claimed. This run did not initialize Git.

## Local Replay Availability

Read-only environment inspection found:

- psql, createdb, pg_dump, pg_restore, postgres, and pg_ctl are not on PATH.
- C:Program FilesPostgreSQL is absent; no visible PostgreSQL Windows service or process was found.
- Docker CLI is absent.
- WSL is present, but wsl --list --quiet did not return a verifiable distribution list.
- Get-NetTCPConnection for a listener on port 5432 returned Access denied; local listener state is unknown.
- No local/test/disposable database URL key was present in process, user or machine environment variables, or project .env.local.
- The local Supabase CLI package exists, but its --version/db dump --help invocation failed before useful CLI output because it attempted a telemetry temp-file write under the user profile and received EPERM. No database connection or dump was attempted.

No package, PostgreSQL service, Docker container, WSL distribution or database was installed, started, created, reset or restored.

## Baseline Source Assessment

| Artifact | Evidence | Decision |
|---|---|---|
| 2026-09-30 live capture JSON | 6,446,770 bytes; SHA-256 462364891f099fc736464c13f195ba51870cec650211b9d62cb4539159f348f8 matches the approved digest; records 199 HMS tables and full catalog metadata. | Useful verified catalog reference, but not dependency-ordered executable DDL. |
| 2026-09-27 schema.sql | 679,189 bytes; SHA-256 71c4fa10a21737db5e2092925df163113269bee96a9c1eaf571a85ca28e9aec3; 176 HMS tables. | Not a current baseline; 23 tables in the current reference are absent. |
| tests/fixtures/main-system-replica.sql | 41 synthetic tables. | Focused fixture, not a full baseline. |

No current executable baseline was fabricated. No fresh read-only schema dump was attempted because pg_dump is unavailable and the installed CLI could not run in this execution context. A safe dump must use the approved current reference, strict TLS verification, verified identity and schema-only scope.

## Reference Fingerprint

- Format: hms-schema-fingerprint/v1.
- Reference SHA-256: 2682f4ac69176466fef9bd13be9c155d65da80122465184ae661428a82074250.
- Input: local Phase 1 capture JSON with SHA-256 462364891f099fc736464c13f195ba51870cec650211b9d62cb4539159f348f8, captured 2026-09-30T15:56:27.050Z.
- Canonical input size: 2,163,201 UTF-8 bytes.
- Included counts: 199 tables, 3,004 columns, 1,250 constraints, 518 indexes, 3 sequence definitions, 42 routines, 104 triggers, 1 view, 0 custom types and 0 policies.
- Canonicalization: recursively lexically sorted object keys; object collections sorted by qualified identity; SQL line endings normalized to LF and terminal whitespace removed.
- Excluded: owners, ACLs/grants, OIDs, estimates, capture timestamps, current sequence values, extensions/provider implementation, operational rows, secrets and ledger rows.

This is a reference-only digest. No baseline or replay fingerprint exists; equality is not claimed. Grants remain a separate policy-controlled concern.

## Static HMS Integrity Review

All 12 requested tables exist in the captured reference: organizations, facilities, departments, app_users, staff, roles, permissions, role_permissions, patients, encounters, admissions, and audit_logs. The capture records 25 foreign-key constraints across those tables, including facility-to-organization, staff-to-organization/user, role-permission links, patient-to-organization, encounter-to-patient/facility, admission-to-encounter/patient, and audit-log references.

hms.emergency_events remains present with 11 columns; hms.triage_assessments remains present with 12 columns. Their definitions were not modified. No operational Emergency/Triage rows were read or copied. The capture has 0 RLS-enabled HMS tables and 0 policies. Static FK presence does not prove tenant isolation or application authorization behavior.

## Historical Migration Manifest and Reconciliation

Every file remains classified HISTORICAL_FORWARD_DELTA. The manifest records order, exact size, current SHA-256, approved SHA-256, table creation/alteration lists and HMS table references. The Phase 2 reconciliation records all 23 migration-created permanent tables present in the captured reference and no migration-only tables. That object-level evidence does not prove which deployment executed each file or authorize replay.

| Order | File | SHA-256 | Bytes | Permanent tables created | HMS tables altered |
|---:|---|---|---:|---|---|
| 1 | 20260925_pharmacy_inventory.sql | a342e672dda83db0161f4b34de0b6e3f4d6d5a21b706a3731d8b4e9180928fe7 | 10198 |  | inventory_items, inventory_locations, stock_balances, stock_transactions, stock_requisitions, stock_requisition_items |
| 2 | 20260926_laboratory_workflow.sql | f9d71fbd9d049948866414620d71b2fc259eecceec199247d02b433b6f8ab12b | 17982 | lab_order_items, lab_result_versions | lab_order_items, lab_orders, specimens, lab_results |
| 3 | 20260927_laboratory_rbac_assignments.sql | 18c0576c36d6e646a85f3da04586f8be6e51447a72ce2b4ecc59bcb64a48974f | 7770 |  |  |
| 4 | 20260928_nursing_rbac_assignments.sql | 8af5a8631c39da228d92f6ed9b05836c0fa078766ce3111b7bd01e64c54c427c | 14553 |  |  |
| 5 | 20260928_nursing_rbac_catalog.sql | c54ff286438cfff9d7e5ca7d2b258d98135559fa22e46a0d831b9dc894b88c43 | 4365 |  |  |
| 6 | 20260928_nursing_workflow.sql | 19ed69d27918a66c1dc788272ba66c2ad954151a69c292cb661a4249b429a63b | 31533 | nursing_assessment_revisions, nursing_task_events, nursing_observation_revisions, care_plan_revisions, care_plan_goal_revisions, care_plan_interventions, medication_administration_revisions, nursing_fluid_entries, nursing_fluid_entry_revisions, nursing_wound_records, nursing_wound_revisions | nursing_assessments, nursing_tasks, care_plans, care_plan_goals, clinical_handovers, medication_administrations |
| 7 | 20260928_radiology_admin_rbac.sql | d349dc966584cf45d83c1f8b90b608991c0ce087130d10ce07674b2d3bc9eb15 | 3604 |  |  |
| 8 | 20260928_radiology_workflow.sql | 85889a730ce9ba4ae6983dce2ead0ff044bb59ae7e71b952825169ff010b7ad7 | 36518 | imaging_report_versions, imaging_critical_events | imaging_orders, imaging_studies, imaging_reports |
| 9 | 20260929_billing_invoice_refund_workflow.sql | 6f176c4de2fe48a81738354a24e57cfd041db63bd203ce23b3ca25bd30d23675 | 3172 |  |  |
| 10 | 20260929_billing_invoice_updated_at.sql | d26c718cdefbc82d5022f75c35cddb83e7e5de4fbc09b28606a7423dbb768382 | 784 |  | invoices |
| 11 | 20260929_billing_rbac.sql | 963fadc26e03dbe15dedfb8f23b7213aef80ea2b98d4bc3fc6c79546512309d8 | 13095 |  |  |
| 12 | 20260929_billing_refund_allocation.sql | 814e69adb84317c45a85ae4ba8692d7083e5e6bb5f2c2bbb5d72db638ce16ee8 | 1280 |  | refunds |
| 13 | 20260929_billing_workflow.sql | 74777de10eaef623286e5103b7daa4c79979183bb2fe3355fe49527072f81107 | 50674 | billing_number_sequences, billing_discounts | price_lists, price_list_items, patient_accounts, encounter_charges, invoices, invoice_items, payments, payment_allocations, refunds, charge_catalog, claims, expenses, billing_discounts |
| 14 | 20260929_expenses_created_at_fix.sql | 4faa92f225ee1ee2b9b3860c71ff46a0533c8dcaff2312de14e0c1ebcea71e9a | 1217 |  | expenses |
| 15 | 20260929_expenses_rbac.sql | d8dd8a4fd7fe39abd79d8c581f479dd78ff03fa36a033629bf1b3481b2fce47a | 9463 |  |  |
| 16 | 20260929_expenses_workflow.sql | bc4ef6a93fe38392d58eb9d8f2cfeca0ea6ddfd0ca0c5a6a501dd785e5ce26f1 | 18231 | expense_number_sequences, expense_events | expenses |
| 17 | 20260929_insurance_guards.sql | fe0bab84320a8c1c13893025c60a646b64a3e3b614628cdf91b1cf3d5ff18e26 | 13862 |  |  |
| 18 | 20260929_insurance_rbac.sql | 888016d8208bdbc140f77ebd2080b2caa53a0746c98fa5ec4394ec3ff91e562b | 10732 |  |  |
| 19 | 20260929_insurance_workflow.sql | 342484ef61195474ac75e5b46c31b6dc7c0f4151e463121d6a6e59ca90617d36 | 17748 | insurance_number_sequences, insurance_eligibility_checks, insurance_claim_items | payers, patient_coverages, claims |
| 20 | 20260929_procurement_rbac.sql | 2e0021569c74e0901c6af4094da464ac7728f2b958b8a0d09f2bccafede1af2a | 9935 |  |  |
| 21 | 20260929_procurement_workflow.sql | b83b2738505c72b20d9ab4e48b856ff2bb4d130c3d08d5d7a1c4605e2be56ef1 | 37236 | procurement_document_counters | purchase_orders, purchase_order_items, goods_receipts, goods_receipt_items |
| 22 | 20260929_suppliers_goods_receipt_scope_fix.sql | e688f980660e5ac62d5ad07af7168d70906d0cb701823a0bd4d8e5742f11b68e | 2733 |  |  |
| 23 | 20260929_suppliers_rbac.sql | b73bbc8224a4dc867ceaa16501cd891cd88f8f2749b2cb30d868616e13dc2a6a | 8172 |  |  |
| 24 | 20260929_suppliers_workflow.sql | 0e421259cd801003641326ad0769d2b8817d18ceaf2fac648d50e01e254f8f3b | 11491 |  | suppliers, purchase_orders |

The companion JSON contains the full per-file static manifest and the limits on attribution. Historical files are not bootstrap migrations; no file was replayed, renamed, reordered, changed or marked applied.

## Ledger and Seed Boundaries

Approved D10 direction: an HMS-owned ledger, designed but not implemented here. Proposed fields are version, migration_name, sha256, applied_at, applied_by, baseline_version, and execution_status. Future implementation requires review and must distinguish the baseline boundary from migrations actually executed. Historical files must not be marked applied solely because their objects appear in the reference schema.

No seed file was created. Operational data, production assignments and data.sql rows remain excluded. Seed contents were not inspected or invented.

## Local Application Checks

- Lint: npm.cmd run lint -- --no-cache exited 0 with 0 errors and 52 warnings. The initial npm run attempt was blocked by Windows PowerShell execution policy on npm.ps1; retrying npm.cmd did not change policy.
- Typecheck: node_modules/.bin/tsc.cmd --noEmit --incremental false --pretty false exited 0; no emit/cache output was requested.
- Static unit tests: 84 passed, 0 failed across 11 rule/workflow/migration test files. A source scan found no database URL or direct database client references in those selected test files.
- Build: not run; with no isolated replay target, a Next build could evaluate application modules that use configured database behavior.
- Database integration tests: not run; the current Supabase reference is not a test target.

## D18 and Safety Record

D18 remains DEFERRED_DOCUMENTED_LIMITATION: the current capture is 6,446,770 bytes while an earlier report recorded 6,446,510 bytes; the approved SHA-256 matches. The digest, not the byte count, identifies the capture.

- Current Supabase connections: 0
- Current Supabase SQL statements: 0
- Current Supabase writes/migrations/resets/schema modifications: 0
- Production adoption: NOT PERFORMED
- Baseline created: NO
- Local replay target verified: NO
- Emergency/Triage modified: NO
- Historical migrations modified: NO
- Application source/UI/navigation modified: NO
- Files created by this run: only this report and its JSON companion
- Packages installed or infrastructure started: 0

## Exact Next Action

Make an approved isolated local PostgreSQL service and its client tools available through the project standard development setup, then verify its identity and empty/disposable state. Obtain a strict-TLS, read-only schema-only source from the approved current reference using trusted tooling. Do not create another Supabase project, use the current reference as a replay target, use kncrcyvzyqyzgcsdaoeh, or install/start infrastructure automatically.

**PHASE 4 PARTIALLY BLOCKED — NO VERIFIED LOCAL DISPOSABLE POSTGRESQL REPLAY TARGET**