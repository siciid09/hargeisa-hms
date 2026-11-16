# HMS Migration Baseline Readiness

## 1. Executive Summary

[VERIFIED FROM REPOSITORY] The expected workspace is D:/backup/web/hargeisa-hospital. It contains 24 SQL files under database/migrations, a focused 41-table test fixture, a dated logical-backup directory, and a 2026-09-30 schema-catalog audit artifact. The workspace has no .git directory, so Git tracking and a meaningful Git status cannot be verified.

[VERIFIED FROM BACKUP FILES] The 2026-09-27 backup manifest matches roles.sql, schema.sql, and data.sql. schema.sql defines 176 hms tables. [VERIFIED FROM LIVE DATABASE — historical catalog snapshot recorded in tests/reports/hms-domain-architecture-audit.json, dated 2026-09-30] The HMS catalog snapshot records 199 base tables and the expected Emergency/Triage base tables. All 23 tables created by the 24 migration files are present in that snapshot and absent from the backup schema.

[VERIFIED FROM TEST FIXTURE] tests/fixtures/main-system-replica.sql defines 41 synthetic hms tables and explicitly says it is not a full production schema dump. It has no Emergency or Triage tables. [VERIFIED FROM REPOSITORY] No initial HMS schema migration, canonical schema bootstrap, application migration runner, or application migration ledger was found.

**Decision:** [INFERENCE] Emergency/Triage migration work remains **BLOCKED_MULTIPLE_PREREQUISITES**. The 9/27 backup is a valuable historical artifact, but it is not the schema in the 9/30 catalog snapshot; the replica is focused; and the migration files are deltas against a base schema that is not reconstructed by those files. A fresh, authorized schema-only capture, migration-history reconciliation, and a full-schema disposable replay are prerequisites.

[VERIFIED IN THIS RUN] On 2026-09-30 at approximately 15:12 UTC, one connection attempt using the configured DATABASE_URL and the bundled CA with certificate verification enabled failed with AggregateError / EACCES before PostgreSQL authentication, TLS session establishment, or SQL. The URL's project-ref guard matched urcwaqwiqsoiomqovxrf, but live server identity was NOT VERIFIED. No SQL ran and no database writes were possible. No tests, reset, restore, or migrations were performed. The historical catalog artifact remains a separate prior result.

## 2. Repository and Migration Inventory

### Safety and repository status

- [VERIFIED FROM REPOSITORY] Working directory resolves to D:/backup/web/hargeisa-hospital, the requested project path.
- [VERIFIED FROM REPOSITORY] git status --short --branch was attempted. Git returned “not a git repository” because this workspace has no .git directory. The migration files are therefore confirmed present in the workspace, but their Git-tracked/committed status and pre-existing dirty state are NOT VERIFIED.
- [VERIFIED IN THIS RUN] Repository and backup inspection was read-only. A single connection attempt was made for the authorized fresh catalog capture; it failed before SQL. No database command executed SQL and no test command was run.

### Migration inventory summary

| Item | Finding | Evidence | Confidence |
|---|---|---|---|
| Migration location/count | 24 SQL files are present in database/migrations. Git tracking is NOT VERIFIED. | [VERIFIED FROM REPOSITORY] Directory listing; no .git directory. | High for file presence; not verified for version-control status |
| Date/order | Filenames cover 2026-09-25 through 2026-09-29; same-day files sort lexically by name. | [VERIFIED FROM REPOSITORY] Filenames. | High |
| Transaction wrapper | All 24 files contain a top-level BEGIN and COMMIT. | [VERIFIED FROM REPOSITORY] Static scan of every migration. | High |
| Clean replay | Not possible from these migrations alone: the set creates 23 workflow/support tables but does not create core base tables such as organizations, patients, encounters, staff, app_users, roles, or audit_logs. | [VERIFIED FROM REPOSITORY] DDL inventory and referenced foreign-key targets. | High |
| Migration runner/tracker | No project migration runner, ordered version table, or apply command was found. Supabase CLI is a dependency, but there is no supabase/ directory or supabase/config.toml and no migration script in package.json. | [VERIFIED FROM REPOSITORY] package.json, package-lock.json, directory inventory, and repository-wide search. | High |
| Existing migration-like tables | The backup contains Supabase-managed auth.schema_migrations and realtime.schema_migrations. No HMS/application migration ledger is created by the 24 files or referenced by a repository runner. | [VERIFIED FROM BACKUP FILES] schema.sql object names; [VERIFIED FROM REPOSITORY] migration and runner search. | High for inspected sources |
| Bootstrap/docs/CI | No database/schema bootstrap SQL, restore script, scripts/ directory, supabase/ setup, .github workflow, or database setup instructions in README.md, CLAUDE.md, or AGENTS.md were found. | [VERIFIED FROM REPOSITORY] File inventory and text search. | High within the inspected workspace |
| Client versions | package-lock.json resolves supabase CLI package 2.118.0 and pg 8.23.0. | [VERIFIED FROM REPOSITORY] package.json and package-lock.json. | High |

### Migration-by-migration inventory

[VERIFIED FROM REPOSITORY] Counts below are static source counts, not execution results. “Constraints” counts ADD CONSTRAINT statements; “Indexes” counts CREATE INDEX statements. Existing inline keys and objects in the unseen base schema are not included. The files are ordered by filename.

| Migration | Date/order | Main purpose | Tables created | Tables altered | Functions | Triggers | Indexes | Constraints | Permissions/RLS | Notes |
|---|---|---|---|---|---|---|---:|---:|---|---|
| 20260925_pharmacy_inventory.sql | 2026-09-25 / 1 | Pharmacy inventory guards and quantity/balance rules. | None | inventory_items, inventory_locations, stock_balances, stock_transactions, stock_requisitions, stock_requisition_items | None | None | 0 | 12 | Inserts permission catalog and role_permissions rows; no RLS. | Drops/replaces one stock-balance constraint; depends on inventory base tables. |
| 20260926_laboratory_workflow.sql | 2026-09-26 / 2 | Laboratory order-item, result-version, and organization workflow. | lab_order_items, lab_result_versions | lab_order_items, lab_orders, specimens, lab_results | 1: enforce_lab_order_item_organization | 1: lab_order_items_organization_guard | 12 | 4 | Seeds Laboratory permission catalog only; no role grant or RLS. | Includes guarded legacy backfill and DROP TRIGGER IF EXISTS before replacement. |
| 20260927_laboratory_rbac_assignments.sql | 2026-09-27 / 3 | Organization-scoped Laboratory role creation and permission assignment. | No tables; inserts role rows. | None | None | None | 0 | 0 | Inserts role_permissions; no RLS. | Explicitly depends on the six permission catalog rows from the Laboratory workflow migration. |
| 20260928_nursing_rbac_assignments.sql | 2026-09-28 / 4 | Nursing role-permission assignments. | None | None | None | None | 0 | 0 | Inserts role_permissions only; no RLS. | Assumes canonical role and permission tables. |
| 20260928_nursing_rbac_catalog.sql | 2026-09-28 / 5 | Nursing permission catalog. | None | None | None | None | 0 | 0 | Inserts permissions only; no RLS. | Does not create the permission table or base RBAC model. |
| 20260928_nursing_workflow.sql | 2026-09-28 / 6 | Nursing workflow, revisions, correction ledger, and scoped guards. | nursing_assessment_revisions, nursing_task_events, nursing_observation_revisions, care_plan_revisions, care_plan_goal_revisions, care_plan_interventions, medication_administration_revisions, nursing_fluid_entries, nursing_fluid_entry_revisions, nursing_wound_records, nursing_wound_revisions | nursing_assessments, nursing_tasks, care_plans, care_plan_goals, clinical_handovers, medication_administrations | 5 | 2 | 12 | 9 | No permission insert or RLS statement in this file. | Depends on existing Nursing, care-plan, handover, medication, staff, and admission tables. |
| 20260928_radiology_admin_rbac.sql | 2026-09-28 / 7 | Grant implemented Imaging permissions to an existing Hargeisa admin role. | None | None | None | None | 0 | 0 | Inserts role_permissions; no RLS. | Assumes Imaging permission catalog and role rows already exist. |
| 20260928_radiology_workflow.sql | 2026-09-28 / 8 | Imaging order/study/report lifecycle and immutable report history. | imaging_report_versions, imaging_critical_events | imaging_orders, imaging_studies, imaging_reports | 5 | 0 | 8 | 7 | Seeds Imaging permission catalog; no role grants or RLS. | Guarded legacy classification/backfill; base imaging tables are not created here. |
| 20260929_billing_invoice_refund_workflow.sql | 2026-09-29 / 9 | Invoice mutation guard required for approved refund processing. | None | None | 1: billing_guard_invoice_mutation | 0 | 0 | 0 | No permission or RLS statement. | Function-level change relies on existing invoice/refund tables. |
| 20260929_billing_invoice_updated_at.sql | 2026-09-29 / 10 | Reconcile the invoice updated-at behavior. | None | invoices | 0 | 0 | 0 | 0 | No permission or RLS statement. | Follow-up assumes the pre-existing invoice table and trigger context. |
| 20260929_billing_rbac.sql | 2026-09-29 / 11 | Billing permission catalog and organization-scoped role mapping. | None | None | 0 | 0 | 0 | 0 | Inserts permissions and role_permissions; no RLS. | Base roles and RBAC tables are external prerequisites. |
| 20260929_billing_refund_allocation.sql | 2026-09-29 / 12 | Link refunds to original invoice allocation. | None | refunds | 0 | 0 | 1 | 1 | No permission or RLS statement. | Depends on existing refund/payment/invoice-allocation tables. |
| 20260929_billing_workflow.sql | 2026-09-29 / 13 | Billing lifecycle, pricing, tenant keys, history, and idempotency. | billing_number_sequences, billing_discounts | price_lists, price_list_items, patient_accounts, encounter_charges, invoices, invoice_items, payments, payment_allocations, refunds, charge_catalog, claims, expenses, billing_discounts | 11 | 11 | 26 | 57 | No permission catalog insert or RLS in this file. | Includes guarded existing-row backfills and 11 trigger replacements; depends on a broad pre-existing billing schema. |
| 20260929_expenses_created_at_fix.sql | 2026-09-29 / 14 | Add/reconcile the Expense creator timestamp required by workflow logic. | None | expenses | 0 | 0 | 0 | 0 | No permission or RLS statement. | Follow-up to the Expenses workflow migration. |
| 20260929_expenses_rbac.sql | 2026-09-29 / 15 | Expenses permission catalog and Hargeisa assignments. | None | None | 0 | 0 | 0 | 0 | Inserts permissions and role_permissions; no RLS. | No base RBAC table creation. |
| 20260929_expenses_workflow.sql | 2026-09-29 / 16 | Expenses workflow events, numbering, and state guards. | expense_number_sequences, expense_events | expenses | 2 | 2 | 11 | 15 | No permission insert or RLS in this file. | Replaces two triggers; assumes existing expenses/facilities/departments/suppliers. |
| 20260929_insurance_guards.sql | 2026-09-29 / 17 | Insurance lifecycle and immutable-history guards. | None | None | 6 | 5 | 0 | 0 | No permission or RLS statement. | Functions/triggers assume Insurance base tables. |
| 20260929_insurance_rbac.sql | 2026-09-29 / 18 | Insurance catalog permissions and Hargeisa role assignment. | None | None | 0 | 0 | 0 | 0 | Inserts permissions and role_permissions; no RLS. | No base RBAC table creation. |
| 20260929_insurance_workflow.sql | 2026-09-29 / 19 | Insurance eligibility/claim workflow and tenant keys. | insurance_number_sequences, insurance_eligibility_checks, insurance_claim_items | payers, patient_coverages, claims | 0 | 3 | 20 | 15 | No permission insert or RLS in this file. | Includes existing-row organization backfills; relies on invoices, patients, and payer/coverage tables. |
| 20260929_procurement_rbac.sql | 2026-09-29 / 20 | Procurement permission catalog and role mappings. | None | None | 0 | 0 | 0 | 0 | Inserts permissions and role_permissions; no RLS. | No base RBAC table creation. |
| 20260929_procurement_workflow.sql | 2026-09-29 / 21 | Purchase order and goods receipt workflow/numbering. | procurement_document_counters | purchase_orders, purchase_order_items, goods_receipts, goods_receipt_items | 7 | 7 | 15 | 21 | No permission insert or RLS in this file. | Includes guarded updates and seven trigger replacements; assumes existing procurement and inventory tables. |
| 20260929_suppliers_goods_receipt_scope_fix.sql | 2026-09-29 / 22 | Enforce supplier scope for goods receipts. | None | None | 1: enforce_goods_receipt_supplier_scope | 0 | 0 | 0 | No permission or RLS statement. | Function-level prerequisite for the supplier workflow guard. |
| 20260929_suppliers_rbac.sql | 2026-09-29 / 23 | Supplier permission catalog and role assignments. | None | None | 0 | 0 | 0 | 0 | Inserts permissions and role_permissions; no RLS. | No base RBAC table creation. |
| 20260929_suppliers_workflow.sql | 2026-09-29 / 24 | Supplier identity normalization and supplier-reference guards. | None | suppliers, purchase_orders | 3 | 4 | 4 | 6 | No permission or RLS statement in this file. | Replaces four triggers; depends on inventory_batches, purchase_orders, goods_receipts, and suppliers. |

[VERIFIED FROM REPOSITORY] Across the 24 SQL files the static scan found 23 CREATE TABLE statements, 42 CREATE FUNCTION/PROCEDURE statements, 35 CREATE TRIGGER statements, 109 CREATE INDEX statements, and 148 ADD CONSTRAINT statements. It found nine permission-catalog INSERT statements and 16 role_permissions INSERT statements. All 24 files wrap their work in BEGIN/COMMIT.

[VERIFIED FROM REPOSITORY] No migration creates a schema, extension, PostgreSQL type/enum, standalone sequence, view, or RLS policy; no direct SQL GRANT or REVOKE statement was found. Role/permission changes are application-level rows in hms.permissions, hms.roles, and hms.role_permissions, not PostgreSQL GRANT statements.

[INFERENCE] The backup contains extensions, types, sequences, views, functions, triggers, and PostgreSQL ACLs that are not fully explained by the 24-file delta history. Their origin cannot be attributed from this repository to manual SQL versus Supabase provisioning. The project RBAC catalog and pre-existing grants likewise have no canonical bootstrap in these migrations.

[VERIFIED FROM REPOSITORY] No DROP TABLE, DELETE FROM, or TRUNCATE statement was found. There is one DROP CONSTRAINT IF EXISTS and 25 DROP TRIGGER IF EXISTS statements in replacement/guard scripts. Several files contain UPDATE statements for guarded backfills or inside workflow routines; the 17 source occurrences include routine-body DML and are not all migration-time backfills. These are mixed DDL/data-migration files, not a purely additive history.

[VERIFIED FROM REPOSITORY] At least 37 distinct hms foreign-key target tables referenced by the migration SQL are not created by any of these 24 files. They include admissions, app_users, care_plans, charge_catalog, claims, departments, encounter_charges, encounters, expenses, facilities, goods_receipts, imaging_orders/reports/studies, inventory_items, invoices/invoice_items, lab_orders/results/catalog, medication_administrations, nursing_assessments/tasks, observations, organizations, patient_accounts/coverages, patients, payers, payments, price_lists, purchase_orders/items, specimens, staff, and suppliers. This is the migration-island pattern: feature migrations extend an existing HMS foundation that is absent from the migration history.

## 3. Production Backup Assessment

### Files, integrity, and capture age

| File | Size | SHA-256 manifest result | Evidence |
|---|---:|---|---|
| roles.sql | 5,956 bytes | PASS | [VERIFIED FROM BACKUP FILES] Local SHA256SUMS.txt comparison. |
| schema.sql | 679,189 bytes | PASS | [VERIFIED FROM BACKUP FILES] Local SHA256SUMS.txt comparison. |
| data.sql | 241,368 bytes | PASS | [VERIFIED FROM BACKUP FILES] Local SHA256SUMS.txt comparison. |
| SHA256SUMS.txt | 231 bytes | Present; all three listed hashes match. | [VERIFIED FROM BACKUP FILES] Manifest and Get-FileHash comparison. |

[VERIFIED FROM BACKUP FILES] The filesystem modification dates are 2026-09-27 for all four files. schema.sql identifies PostgreSQL 17.6 as the source server and pg_dump 17.11 as the dump client. The plain-text header does not establish the exact database snapshot timestamp; local file modification time is not a server-side capture time.

[VERIFIED FROM BACKUP FILES] schema.sql contains schema/DDL only: no COPY statements were found. data.sql is separate and contains 214 COPY headers and no INSERT statements. Its row contents were not printed. The roles-only companion is separate; a static scan found role DDL/grant statements and no PASSWORD clause, and no role names or values were reported.

### Schema contents and scope

| Object type | Finding |
|---|---|
| Schemas | 9 CREATE SCHEMA statements: auth, extensions, graphql, graphql_public, hms, pgbouncer, realtime, storage, vault. |
| Tables | 214 total: 176 hms, 27 auth, 3 realtime, 8 storage. |
| Indexes | 210 explicit CREATE INDEX statements across the dump. Constraint-backed indexes are additional to that count. |
| Constraints | Primary-key, foreign-key, unique, and check constraints are present. |
| Sequences / types | 4 sequence definitions and 15 type definitions. |
| Functions / triggers | 48 function/procedure definitions and 47 trigger definitions across the dump. |
| Views | 1 view; no materialized view definition found. |
| Extensions | 4 extension definitions. |
| Grants / RLS | 328 SQL GRANT statements, 25 ENABLE ROW LEVEL SECURITY statements, and no CREATE POLICY statement found. These counts span the dump, including Supabase-managed schemas. |

[VERIFIED FROM BACKUP FILES] The schema dump is a broad project logical-schema export, not an HMS-only file. It includes Supabase-managed schemas and owner/privilege statements. It contains the historical base definitions of hms.emergency_events, hms.triage_assessments, hms.patients, hms.encounters, hms.staff, hms.app_users, and hms.audit_logs.

[VERIFIED FROM BACKUP FILES] The dump contains 176 hms tables. [VERIFIED FROM LIVE DATABASE — historical 2026-09-30 catalog snapshot] The later catalog records 199 hms base tables. Every one of the 23 tables created by the workspace migrations is absent from schema.sql and present in that catalog snapshot. Therefore schema.sql is stale relative to that recorded live schema, regardless of the migration filename dates.

[NOT VERIFIED] The exact pg_dump command, schema-selection flags, role-dump command, and restore command are not recorded in this workspace. schema.sql has no CREATE SCHEMA public statement, while the 2026-09-30 snapshot observed a public schema and pgbouncer is present in the dump schema list. The default public schema may be omitted when it has no dumped objects; without capture flags, this difference does not by itself prove data/schema loss, but it prevents claiming a fully reconciled same-scope export.

[INFERENCE] pg_dump's section ordering appears suitable for dependency-ordered SQL replay (schemas/types/tables followed by constraints, indexes, routines/triggers, and grants). This is not a successful restore test. The dump also depends on role and Supabase-managed schema/extension conditions. No database was created or restored in this audit.

[VERIFIED FROM BACKUP FILES] SHA256SUMS.txt detects accidental changes relative to its listed hashes. It is not an independently signed provenance record; matching it does not establish who created the backup or that the capture included every intended schema.

## 4. Test Replica Assessment

[VERIFIED FROM TEST FIXTURE] tests/fixtures/main-system-replica.sql creates one schema, hms, and 41 tables. It includes organizations/facilities/departments, access tables, patients, encounters, appointments/provider schedules, clinical notes, admissions/discharges/beds, medications, suppliers/inventory, and Laboratory base tables. The fixture has 41 primary-key clauses, 8 inline UNIQUE clauses, 113 REFERENCES clauses, and no CHECK clause.

[VERIFIED FROM TEST FIXTURE] The fixture has no standalone CREATE INDEX, function, trigger, extension, type, view, RLS, or policy statement. It contains synthetic fixture INSERT statements; no fixture row contents are reproduced here. Its own comments say there is no canonical base-schema migration and that it is a focused application replica rather than a full production dump.

| Use case | Suitable? | Evidence / limit |
|---|---|---|
| Unit tests | YES, but they do not need this SQL fixture. | [VERIFIED FROM REPOSITORY] Node built-in node:test and source-level unit tests exist. |
| Repository tests | PARTIAL. | [VERIFIED FROM TEST FIXTURE] It can satisfy repository SQL contracts only for the relations/columns it defines; 41 tables do not cover the 88 HMS table names referenced in the 2026-09-26 comparison report. |
| Integration tests | PARTIAL, focused only. | [VERIFIED FROM REPOSITORY] The historical main-system-replica result says the fixture was installed as 41 tables and extended to 43 by the Laboratory workflow migration; that run passed for the focused synthetic schema and explicitly remained partial as a full replica. |
| Full HMS integration tests | NO. | [VERIFIED FROM TEST FIXTURE] It omits most live schema objects, indexes, functions, triggers, and policies. |
| Emergency/Triage security tests | NO. | [VERIFIED FROM TEST FIXTURE] hms.emergency_events and hms.triage_assessments are absent; there is no Emergency/Triage-specific fixture or test suite. |

[VERIFIED FROM REPOSITORY] The dedicated replica/Laboratory integration harnesses use TEST_DATABASE_URL, require TEST_DATABASE_ALLOW_RESET=1, check a hard-coded disposable Supabase project reference and database identity, and configure certificate verification with rejectUnauthorized true. Before test setup they drop/recreate only the hms schema on that verified disposable target. This is intentionally destructive to the disposable test schema, but it is guarded in those harnesses. No such reset was executed here.

[INFERENCE] The fixture can remain the reproducible source for its focused tests, but it cannot safely be promoted as the canonical disposable HMS integration schema without a full current baseline and all required objects.

## 5. Three-Way Schema Reconciliation

Presence means an object definition is in the migration set, backup SQL, fixture, or historical live catalog inventory. “Live snapshot” is the read-only metadata captured in tests/reports/hms-domain-architecture-audit.json on 2026-09-30; it was not refreshed in this task. Presence does not assert current row counts.

| Domain/object | Migrations | 2026-09-27 backup | Test replica | 2026-09-30 live snapshot | Gap / confidence |
|---|---|---|---|---|---|
| Organizations / facilities / departments | ALTER/workflow deltas only | Yes | Yes | Yes | [VERIFIED FROM REPOSITORY/BACKUP/TEST FIXTURE/LIVE SNAPSHOT] No base bootstrap DDL in migration history. |
| Wards / rooms / beds / bed assignments / locations | Deltas/references only | Yes | Yes | Yes | [VERIFIED FROM BACKUP/TEST FIXTURE/LIVE SNAPSHOT] Replica covers a subset of their contracts. |
| Users / staff / roles / permissions / assignments | RBAC catalog and assignment deltas | Yes | Partial | Yes | [VERIFIED FROM REPOSITORY] Core RBAC tables are assumed, not created. Fixture omits staff_department_assignments. |
| Patients / patient identifiers / contacts / addresses | Patient base DDL absent; Billing/Insurance add selected tenant keys | Yes | Partial: patients only | Yes | [VERIFIED FROM BACKUP/TEST FIXTURE/LIVE SNAPSHOT] Identifier/contact tables are absent from fixture. |
| Appointments / provider schedules | No base migration | Yes | Yes | Yes | [VERIFIED FROM BACKUP/TEST FIXTURE/LIVE SNAPSHOT] Base schema is not reconstructed by migration SQL. |
| Encounters / clinical records / conditions / allergies / consents | Deltas/reference constraints only | Yes | Partial: encounters and selected notes/contracts | Yes | [VERIFIED FROM REPOSITORY/BACKUP/TEST FIXTURE/LIVE SNAPSHOT] No complete base DDL. |
| Observations / vitals | Nursing revision extensions only; no base observations table | Yes | No | Yes | [VERIFIED FROM BACKUP/TEST FIXTURE/LIVE SNAPSHOT] Not available in the replica. |
| Admissions / beds / discharges / transfers / referrals | Feature references/foreign keys only | Yes | Partial: admissions, beds, discharges | Yes | [VERIFIED FROM BACKUP/TEST FIXTURE/LIVE SNAPSHOT] Transfer/referral objects are not in the fixture. |
| Pharmacy / medication workflows | Nursing alters medication administration history | Yes | Yes | Yes | [VERIFIED FROM REPOSITORY/BACKUP/TEST FIXTURE/LIVE SNAPSHOT] Medication base definitions remain external to migrations. |
| Pharmacy inventory | 20260925 alters existing inventory/stock tables | Yes | Yes | Yes | [VERIFIED FROM REPOSITORY/BACKUP/TEST FIXTURE/LIVE SNAPSHOT] Depends on existing base tables. |
| Laboratory | 20260926 creates order-item/version tables; 20260927 RBAC rows | Base Laboratory tables only; both created workflow tables absent | Base Laboratory tables only; migration adds two in historical test | Yes, including all 7 catalogued Laboratory tables | [VERIFIED FROM REPOSITORY/BACKUP/TEST FIXTURE/LIVE SNAPSHOT] Neither backup nor fixture alone reproduces the later workflow schema. |
| Radiology / Imaging | 20260928 workflow creates report versions and critical events | Base imaging tables; 2 workflow tables absent | No | Yes | [VERIFIED FROM REPOSITORY/BACKUP/TEST FIXTURE/LIVE SNAPSHOT] Historical backup predates those objects. |
| Nursing | 20260928 workflow creates 11 workflow/revision tables | Base Nursing tables; all 11 created tables absent | No | Yes | [VERIFIED FROM REPOSITORY/BACKUP/TEST FIXTURE/LIVE SNAPSHOT] No full Nursing baseline in fixture. |
| Billing / payments | 20260929 workflow creates billing number sequence and discounts; related RBAC/refund deltas | Base tables; 2 created tables absent | No | Yes | [VERIFIED FROM REPOSITORY/BACKUP/TEST FIXTURE/LIVE SNAPSHOT] Backup is stale for these deltas. |
| Expenses | 20260929 workflow creates expense number sequence and events | Base expenses only; 2 created tables absent | No | Yes | [VERIFIED FROM REPOSITORY/BACKUP/TEST FIXTURE/LIVE SNAPSHOT] No Expenses fixture. |
| Suppliers / procurement / goods receipts | 20260929 workflow deltas; creates procurement counter | Base tables; counter absent | Supplier table only | Yes | [VERIFIED FROM REPOSITORY/BACKUP/TEST FIXTURE/LIVE SNAPSHOT] Base procurement tables are assumed. |
| Insurance | 20260929 workflow creates sequence, eligibility, claim-item tables | Base insurance tables; 3 created tables absent | No | Yes | [VERIFIED FROM REPOSITORY/BACKUP/TEST FIXTURE/LIVE SNAPSHOT] No Insurance fixture. |
| Reports / public reports / analytics | No base report migration in the 24-file set | Report definitions/runs, public-report objects present | No | Report objects present | [VERIFIED FROM BACKUP/LIVE SNAPSHOT] No dedicated hms.analytics table family was found; this does not establish whether analytics APIs use aggregates. |
| Emergency / Triage | No base table migration | emergency_events and triage_assessments present | No | Both present | [VERIFIED FROM BACKUP/TEST FIXTURE/LIVE SNAPSHOT] Existing base tables cannot be recreated from the migration set or fixture. |
| ICU / ventilators | No migration | ICU and ventilator tables present | No | Present | [VERIFIED FROM BACKUP/TEST FIXTURE/LIVE SNAPSHOT] No corresponding fixture. |
| Blood bank | No migration | Donor/donation/unit/request/crossmatch/issue tables present | No | Present | [VERIFIED FROM BACKUP/TEST FIXTURE/LIVE SNAPSHOT] No corresponding fixture. |
| Surgery / anesthesia | No migration | 7 of 9 named audited objects present | No | 7 of those 9 present | [VERIFIED FROM BACKUP/TEST FIXTURE/LIVE SNAPSHOT] The missing pair are not inferred as absent from the broader application; no matching table object was found in these catalogs. |
| Maternity / newborn | No migration | Antenatal, labor, delivery, postpartum, newborn tables present | No | Present | [VERIFIED FROM BACKUP/TEST FIXTURE/LIVE SNAPSHOT] No corresponding fixture. |
| Ambulance | No migration | Ambulance, request, dispatch, transport, event, crew, equipment, handover, usage, check tables present | No | Present | [VERIFIED FROM BACKUP/TEST FIXTURE/LIVE SNAPSHOT] No corresponding fixture. |
| Assets / maintenance / medical gas | No migration | Assets, maintenance, gas types/cylinders/movements present | No | Present | [VERIFIED FROM BACKUP/TEST FIXTURE/LIVE SNAPSHOT] No corresponding fixture. |
| Staff scheduling / attendance / leave | No migration | Shifts, attendance, leave tables present | No | Present | [VERIFIED FROM BACKUP/TEST FIXTURE/LIVE SNAPSHOT] No corresponding fixture. |
| Quality / patient safety / incidents | No base migration | Incidents and public-report workflow tables present | No | Incident/public-report tables present | [VERIFIED FROM BACKUP/TEST FIXTURE/LIVE SNAPSHOT] No separate patient_safety table family was found. |
| Notifications / audit | No base migration; feature modules call shared audit tables | Yes | Audit logs only | Yes | [VERIFIED FROM BACKUP/TEST FIXTURE/LIVE SNAPSHOT] Notification table is absent from fixture. |
| Queues / service requests / forms / integration messages / tasks | No base migration | Present | Partial: service requests and selected contracts | Present | [VERIFIED FROM BACKUP/TEST FIXTURE/LIVE SNAPSHOT] Most operational support objects are not in fixture. |
| Dietary / infection control / housekeeping | No matching table create/reference identified in these inventories | No matching hms table | No | No matching hms table name | [VERIFIED FROM REPOSITORY/BACKUP/TEST FIXTURE/LIVE SNAPSHOT] This is an object-name finding only; it does not assert that no application pages or future plans exist. |
| Other supporting objects | No complete base migration | Forms, documents, settings, reference codes, integration endpoints/messages and number sequences present | Only a subset | Present | [VERIFIED FROM BACKUP/TEST FIXTURE/LIVE SNAPSHOT] Additional schema artifacts remain outside the migration history. |

## 6. Object-Level Gaps

### Backup versus historical live catalog

| Object | Backup schema | 2026-09-30 catalog snapshot | Finding |
|---|---|---|---|
| hms.emergency_events | 11 columns; 4 constraints; 1 index | 11 columns; 4 constraints; 1 index | [VERIFIED FROM BACKUP FILES/LIVE SNAPSHOT] Column-name sets, constraint names, and index names match in this comparison. |
| hms.triage_assessments | 12 columns; 4 constraints; 1 index | 12 columns; 4 constraints; 1 index | [VERIFIED FROM BACKUP FILES/LIVE SNAPSHOT] Column-name sets, constraint names, and index names match in this comparison. |
| hms.patients | 25 columns; 4 constraints; 3 indexes | 25 columns; 4 constraints; 4 indexes | [VERIFIED FROM BACKUP FILES/LIVE SNAPSHOT] Column-name and constraint-name sets match; live snapshot has additional patients_organization_id_id_billing_key index. |
| hms.encounters | 20 columns; 9 constraints; 3 indexes | 20 columns; 9 constraints; 3 indexes | [VERIFIED FROM BACKUP FILES/LIVE SNAPSHOT] Names/counts match in this comparison. |
| hms.staff | 23 columns; 5 constraints; 3 indexes | 23 columns; 5 constraints; 3 indexes | [VERIFIED FROM BACKUP FILES/LIVE SNAPSHOT] Names/counts match in this comparison. |
| hms.app_users | 11 columns; 3 constraints; 3 indexes | 11 columns; 3 constraints; 3 indexes | [VERIFIED FROM BACKUP FILES/LIVE SNAPSHOT] Names/counts match in this comparison. |
| hms.audit_logs | 15 columns; 5 constraints; 3 indexes | 15 columns; 5 constraints; 3 indexes | [VERIFIED FROM BACKUP FILES/LIVE SNAPSHOT] Names/counts match in this comparison. |

[VERIFIED FROM REPOSITORY/BACKUP FILES/LIVE SNAPSHOT] All 23 table names created by the 24 migrations are present in the recorded live catalog and absent from the 9/27 schema file: lab_order_items, lab_result_versions; 11 Nursing revision/event/intervention/fluid/wound tables; imaging_report_versions, imaging_critical_events; billing_number_sequences, billing_discounts; expense_number_sequences, expense_events; insurance_number_sequences, insurance_eligibility_checks, insurance_claim_items; and procurement_document_counters.

[VERIFIED FROM BACKUP FILES] The dump contains the seven Emergency/Triage prerequisite tables above. [VERIFIED FROM TEST FIXTURE] The fixture contains the five other prerequisite table definitions only as a focused subset and contains neither Emergency/Triage table. [VERIFIED FROM REPOSITORY] No migration creates any of these seven base table definitions.

[NOT VERIFIED] This object comparison checks the listed column names and key-object names/counts; it does not prove every data type/default, function body, trigger definition, ACL, or dependency across all 199 live tables is identical. A complete current catalog-to-DDL reconciliation remains outstanding.

[INFERENCE] The last live catalog artifact is substantially newer in schema content than the backup: the 23 missing migration-created tables account for the table-count delta from 176 to 199, and the live-only patient organization index is an additional object-level difference. The 9/27 backup cannot be used as the current Emergency/Triage development baseline.

## 7. Current Source of Truth Assessment

| Source | Complete? | Versioned? | Reproducible? | Freshness | Suitable as canonical baseline? | Evidence |
|---|---|---|---|---|---|---|
| Live HMS database | Operationally authoritative at the time inspected; not freshly queried today. | No repository history for its original base schema. | Not from this repository alone. | Historical catalog snapshot dated 2026-09-30; freshness after that is NOT VERIFIED. | Operational truth only after an authorized fresh read-only capture. | [VERIFIED FROM LIVE DATABASE — historical record] Audit artifact records verified project identity, database postgres, transaction_read_only=on, CA-supplied certificate verification, and 199 hms base tables. |
| database/migrations files | Incomplete delta history; 24 files do not define base HMS. | Git tracking NOT VERIFIED because .git is absent. | No clean replay from these files alone. | File names date through 2026-09-29. | No. | [VERIFIED FROM REPOSITORY] 23 new workflow tables and 37 FK targets not created in the migration set. |
| production-backup-2026-09-27/schema.sql | Broad historical project schema; 176 hms tables, not the later 199-table snapshot. | Present in workspace; Git tracking NOT VERIFIED. | Historical replay NOT TESTED; roles/extensions/Supabase environment apply. | Filesystem timestamps 2026-09-27; exact server snapshot time NOT VERIFIED. | No, not for current schema. | [VERIFIED FROM BACKUP FILES] Dump structure and hashes; [VERIFIED FROM LIVE DATABASE — historical record] later catalog count. |
| tests/fixtures/main-system-replica.sql | Focused 41-table fixture. | Present in workspace; Git tracking NOT VERIFIED. | Yes for its focused harness, not full HMS. | Source fixture present now; its historical test result is dated 2026-09-27. | No. | [VERIFIED FROM TEST FIXTURE/REPOSITORY] Fixture comments, object counts, and test result. |
| hms-domain-architecture-audit.json | Detailed metadata catalog; not full executable DDL. | Generated report file; Git tracking NOT VERIFIED. | Not replayable: it does not carry full function bodies or a bootstrap script. | Snapshot says 2026-09-30; currentness beyond it NOT VERIFIED. | No by itself; useful for reconciliation. | [VERIFIED FROM REPOSITORY] Columns/constraints/indexes/triggers/functions metadata and recorded read-only identity. |
| main-system-schema-comparison.json | Application SQL-reference/test comparison, not full production schema. | Generated report; Git tracking NOT VERIFIED. | Reproduces only its test comparison, not full database. | Captured 2026-09-26 for the disposable project. | No. | [VERIFIED FROM REPOSITORY] Report states expected names are derived from app SQL plus migrations and are not complete table definitions. |

**CURRENT SOURCE OF TRUTH:** [INFERENCE] The live HMS database is the operational source of truth for its deployed state, represented here only by the 2026-09-30 read-only catalog artifact. No source file in this workspace is a complete, current, replayable canonical schema.

**CURRENT REPRODUCIBLE BASELINE:** **NO.** [VERIFIED FROM REPOSITORY/BACKUP FILES/TEST FIXTURE] The migration set lacks core base DDL; the backup misses all 23 migration-created tables found in the later catalog snapshot; and the fixture has 41 of the broader schema's tables and omits Emergency/Triage.

## 8. Live Database Verification

[VERIFIED FROM LIVE DATABASE — historical snapshot recorded in repository] tests/reports/hms-domain-architecture-audit.json is dated 2026-09-30 and records database postgres, targetProjectVerified=true, transactionReadOnly=on, and client TLS with CA supplied and certificate verification enabled. It records 199 hms base tables, 518 indexes, 1,250 constraints, 104 non-internal triggers, 42 functions, and zero hms RLS-enabled tables/policies. This is a prior recorded result, not a connection made for this task.

[VERIFIED IN THIS RUN] A fresh connection attempt using the existing DATABASE_URL, configured CA, and rejectUnauthorized=true failed with AggregateError (three nested EACCES errors) at socket/network access before authentication, TLS session establishment, or SQL. The project-ref parsed from the URL matched the expected main project, but database identity was not verified because no server connection was established. No SQL was executed. The exact underlying reason for EACCES (for example, sandbox policy versus another local socket restriction) remains unknown. The earlier historical catalog snapshot and earlier connection failure remain independent evidence.

**Root-cause classification: EACCES BEFORE DATABASE CONNECTION; UNDERLYING CAUSE UNKNOWN.** The current failure was at socket access and is not evidence of invalid credentials, TLS certificate rejection, DNS failure, or database unavailability. The earlier successful historical snapshot does not change the result of this attempt.

[VERIFIED FROM REPOSITORY] src/lib/database.ts reads DATABASE_URL and DATABASE_CA_FILE, sets rejectUnauthorized=true, and uses the bundled .local-certs/prod-ca-2021.crt when no override is configured and the file exists. The CA file exists. .env.local defines DATABASE_URL but no DATABASE_CA_FILE, PRODUCTION_DATABASE_URL, PRODUCTION_DB_CA_FILE, PRODUCTION_SUPABASE_URL, or TEST_DATABASE_URL key. The URL and all values were kept out of output. Two root-level .verify*.cjs files contain PostgreSQL client code. Static search found no pg_dump/pg_restore, migration-apply, or reset command markers; they were not executed and are not a documented migration/restore process.

## 9. Restore and Replay Capability

| Question | Result | Evidence / limitation |
|---|---|---|
| Clean HMS DB from migrations alone? | NO. | [VERIFIED FROM REPOSITORY] Core base tables are dependencies, not created by the 24 migration files. |
| Clean current HMS DB from schema.sql alone? | NO as a proven/current process. | [VERIFIED FROM BACKUP FILES] Historical schema has 176 hms tables, not 199. schema.sql does not create the database itself, and role/provider-managed dependencies apply. No replay was run. |
| Clean historical DB from roles.sql + schema.sql + data.sql? | NOT VERIFIED. | [VERIFIED FROM BACKUP FILES] The three files are structurally present and hashes match. No restore script or successful replay report for this file set was found. |
| Recreate the test replica from a canonical source? | PARTIAL. | [VERIFIED FROM TEST FIXTURE/REPOSITORY] The 41-table fixture is source-controlled in the workspace and the focused reset harness exists; Git tracking cannot be proven without .git. |
| Run Emergency/Triage tests safely on current disposable DB? | NOT CURRENTLY. | [VERIFIED FROM TEST FIXTURE/REPOSITORY] Current fixture lacks both tables and no Emergency/Triage integration suite exists. A future full-schema disposable target is required. |
| Is there a guarded reset? | YES, only in the inspected test harnesses. | [VERIFIED FROM REPOSITORY] They require TEST_DATABASE_ALLOW_RESET=1, hard-check the disposable project reference/identity, verify TLS, and reset only hms. This is destructive to that test schema and was not run. |
| Are development/test/disposable/production targets distinct? | PARTIAL. | [VERIFIED FROM REPOSITORY] App code reads DATABASE_URL; integration harnesses use TEST_DATABASE_URL and a fixed disposable reference. The app database pool itself does not validate a project reference; .env.local currently only defines DATABASE_URL. |
| Is there application schema-version tracking? | NO in inspected sources. | [VERIFIED FROM REPOSITORY/BACKUP FILES] No application migration ledger/runner found. Supabase-managed auth/realtime migration tables are not this project's migration history. |

[NOT VERIFIED] A complete local restore/replay of the backup file set is not evidenced by the current workspace reports. The historical main-system-replica result is a focused fixture-plus-Laboratory test, not a replay of production-backup-2026-09-27/schema.sql.

## 10. Emergency/Triage Baseline Check

[VERIFIED FROM REPOSITORY/BACKUP FILES/TEST FIXTURE/LIVE SNAPSHOT] The table below compares object presence and column counts. All live entries refer to the historical 2026-09-30 catalog artifact, not a fresh query.

| Object | Migration history | 9/27 backup | 41-table test fixture | 9/30 live catalog snapshot | Can reproduce the recorded current schema from migrations alone? |
|---|---|---|---|---|---|
| hms.emergency_events | Not created | Present, 11 columns | Absent | Present, 11 columns | NO |
| hms.triage_assessments | Not created | Present, 12 columns | Absent | Present, 12 columns | NO |
| hms.patients | Base table not created; later modules add selected keys | Present, 25 columns | Present as reduced contract | Present, 25 columns | NO |
| hms.encounters | Base table not created | Present, 20 columns | Present as reduced contract | Present, 20 columns | NO |
| hms.staff | Base table not created | Present, 23 columns | Present as reduced contract | Present, 23 columns | NO |
| hms.app_users | Base table not created | Present, 11 columns | Present as reduced contract | Present, 11 columns | NO |
| hms.audit_logs | Base table not created | Present, 15 columns | Present as reduced contract | Present, 15 columns | NO |

[VERIFIED FROM BACKUP FILES/LIVE SNAPSHOT] The seven tables' column-name counts agree between the 9/27 dump and 9/30 catalog; their constraint-name sets agree in the inspected catalog comparison. Their index-name sets agree except patients has one live-only organization index. This selected match does not make the whole backup current.

[VERIFIED FROM TEST FIXTURE] Emergency and Triage tables are absent. The fixture's patients/encounters/staff/app_users/audit_logs definitions are intentionally reduced and are not the source DDL for the live tables.

[VERIFIED FROM REPOSITORY] No current migration creates or alters emergency_events or triage_assessments. Their base definitions therefore depend on undocumented/out-of-band schema history or a captured baseline; no manual replay steps are documented in this workspace.

**Required before an Emergency/Triage migration can be safely written:** [INFERENCE / RECOMMENDATION] Obtain a fresh read-only schema-only baseline for the current main HMS schema; record capture identity/date/version/hash; reconcile the full baseline with all 24 migration files, including the 23 later objects and shared dependencies; define a migration version/apply process; and test the Emergency/Triage migration against a full-schema disposable replay with synthetic cross-organization fixtures. Do not use the 41-table fixture or 9/27 schema dump as a substitute.

## 11. Candidate Baseline Strategies

| Strategy | Evidence-based prerequisites | Benefit supported by evidence | Risk / limitation | Human approval |
|---|---|---|---|---|
| A. Reconstruct a complete initial migration | Fresh schema catalog plus definition review of all tables, constraints, functions, triggers, extensions, roles, and seed data; verify SQL behavior and ownership. | Could provide a clean bootstrap if every object and invariant were reconstructed and reviewed. | [INFERENCE] 199 live hms tables and 24 partial migrations make a hand-reconstructed historical initial migration prone to semantic drift; original creation order is not captured. | DBA/platform owner must approve treating a reconstructed snapshot as baseline and deciding how existing deployments mark it applied. |
| B. Adopt 2026-09-27 schema.sql as baseline | Prove exact capture flags/scope; reconcile and forward-apply later migration objects; handle provider-managed roles/schemas/extensions. | It is a real hashed historical logical schema export with broad object coverage. | [VERIFIED FROM BACKUP/LIVE SNAPSHOT] It has 176 hms tables and misses 23 objects present in the 9/30 catalog. It is not a current baseline; no restore was verified. | DBA/platform owner must approve use of this historical point and the managed-schema/role policy. |
| C. Reconstruct all missing historical migrations from current schema | Fresh current schema plus historical backups/version records and deployment logs for every prior change. | Could explain change sequence if independent historical evidence exists. | [NOT VERIFIED] No full prior DDL history, migration ledger, or deployment logs were found. A current catalog alone cannot recover original intent/order or data backfills. | DBA/platform owner approval and historical evidence required. |
| D. Establish a canonical schema snapshot/baseline, then add forward migrations | Fresh, read-only verified snapshot; explicit schema scope; reconcile all 24 existing deltas and permissions; define versioning/baseline marking; replay into disposable full-schema environment. | [INFERENCE] Directly supported by the discovered operational schema snapshot, historical dump, and forward workflow migrations while avoiding invented historical semantics. | Not ready today: latest live state was not freshly read; backup is stale; exact base-source provenance and migration ledger are missing; managed Supabase objects need scope decisions. | DBA/platform owner must approve canonical scope, managed-schema exclusion/ownership, version tracking, and baseline adoption. |
| E. Another strategy | Requires new, specific historical or provider-supported migration evidence not found here. | None established by current repository artifacts. | [NOT VERIFIED] No alternative runner or authoritative generated DDL was found. | Depends on evidence. |

**Technically supportable direction:** [INFERENCE] Strategy D is the supportable future path because it begins with the real current schema and preserves the existing dated migrations as forward deltas. This is not permission to create a baseline or migration now. No strategy is ready to execute until the prerequisite evidence and approvals above exist.

## 12. Required Prerequisites

| Blocker | Severity | Evidence | Required action | Can Emergency migration proceed? |
|---|---|---|---|---|
| No verified Git checkout/status | Blocking for controlled source-history work | [VERIFIED FROM REPOSITORY] No .git; git status fails. | Reopen the expected project in its proper version-controlled checkout and verify tracked migration history before adding any baseline/forward migration. | NO |
| No current full canonical base schema | Blocking | [VERIFIED FROM REPOSITORY/BACKUP FILES/LIVE SNAPSHOT] 24 delta files; backup 176 hms tables; recorded live snapshot 199; no base bootstrap. | Capture a fresh schema-only catalog/dump read-only from the verified main database; record source identity, UTC time, PostgreSQL version, schema scope, command/options, and hashes. | NO |
| Historical dump scope and managed objects unresolved | Blocking | [VERIFIED FROM BACKUP FILES] Nine schemas include provider-managed objects; dump list differs from live observed schemas; no capture flags/restore procedure in repo. | Decide which Supabase-managed schemas/roles/extensions belong in a development baseline; document requirements and review ownership/ACL handling. | NO |
| Existing migration order/version process absent | Blocking | [VERIFIED FROM REPOSITORY] No runner, tracking ledger, apply docs, or standard Supabase config; files are dated deltas with dependencies. | Reconcile every file against the fresh baseline; document stable ordering, version recording, failure/rollback behavior, and how already-applied migrations are marked without rerunning them. | NO |
| No full-schema disposable replay target | Blocking | [VERIFIED FROM TEST FIXTURE] Fixture is 41 tables; no Emergency/Triage objects or full baseline. | Build/restore a separate, access-restricted disposable environment from the approved full schema baseline, then verify clean replay and synthetic isolation tests. Do not target the main HMS project. | NO |
| Emergency/Triage base DDL is not in the migration history or fixture | Blocking | [VERIFIED FROM REPOSITORY/BACKUP FILES/TEST FIXTURE/LIVE SNAPSHOT] Tables exist in backup and historical live catalog but are not created by migrations or fixture. | Include both exact base definitions and dependencies in baseline/replay validation before authoring any additive Emergency/Triage migration. | NO |
| Fresh live catalog status not obtained in this task | Blocking for a current baseline | [NOT VERIFIED] Existing artifacts are historical, and a separate report records EACCES before SQL. | Re-establish approved read-only access and capture fresh metadata only; do not change TLS, authentication, network, or environment protections to force access. | NO |

## 13. Final Classification

**BLOCKED_MULTIPLE_PREREQUISITES**

[INFERENCE based on VERIFIED FROM REPOSITORY, VERIFIED FROM BACKUP FILES, VERIFIED FROM TEST FIXTURE, and the historical VERIFIED FROM LIVE DATABASE catalog artifact] This is not a single missing-file issue. The workspace has no reproducible base schema or migration runner/version ledger; the dated backup is missing 23 workflow tables present in the 2026-09-30 catalog snapshot; the test fixture is a 41-table partial schema without Emergency/Triage; and this task did not obtain a fresh live catalog. Emergency/Triage migration work must not proceed on this baseline.

## 14. Recommended Next Step

[INFERENCE / RECOMMENDATION] First obtain and preserve a fresh, authorized, read-only schema-only capture of the verified current main HMS schema, with its project/database identity, UTC capture time, server/client versions, included/excluded schema list, exact non-secret command/options, and SHA-256 manifest. Then reconcile it against all 24 migration files and the 2026-09-30 audit artifact, choose and approve the baseline/versioning policy, and build a full-schema disposable replay before any Emergency/Triage migration design is implemented.

## 15. Safety / Execution Record

- Source files modified:
  - only tests/reports/hms-migration-baseline-readiness.md
- Database writes: 0
- Database migrations executed: 0
- Database reset commands: 0
- Database destructive commands: 0
- Packages installed: 0
- Navigation changes: 0
- UI changes: 0
- Permission changes: 0
- Secrets exposed: 0
- Live DB connection attempted: Yes, one authorized read-only metadata connection attempt.
- Live DB connection result: FAILED before PostgreSQL authentication, TLS session establishment, or SQL; AggregateError with three EACCES causes. URL project-ref guard matched the expected ref; server identity NOT VERIFIED.
- Main DB SQL statements executed: 0
- Main DB writes: 0
- Tests executed: 0
- Final classification: BLOCKED_MULTIPLE_PREREQUISITES; Phase 1 Gate 1 FAILED.

