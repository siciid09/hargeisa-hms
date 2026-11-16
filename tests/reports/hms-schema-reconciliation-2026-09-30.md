# HMS Schema Reconciliation — 2026-09-30

**PHASE 2 READ-ONLY RECONCILIATION: COMPLETE**

## 1. Executive summary

The fresh 2026-09-30 live catalog capture is the current operational schema reference for this comparison. Its SHA-256 matches the requested value. The historical 2026-09-27 SQL backup, all 24 migration files present in this workspace, and the 41-table synthetic fixture were inspected without connecting to a database.

All 176 HMS table names in the backup remain in the live catalog. The live catalog has 23 additional HMS tables, exactly the 23 tables created by the migration set. No migration-created table is absent from live. The fixture's 41 table names all occur live, but its definitions are reduced; it is not a full schema replay source.

The backup-to-live structural delta is: 23 tables; 173 net-added columns; 13 changed column properties; 393 additional constraints; 143 additional indexes; 40 additional routine names; and 65 additional triggers. Compared backup objects were matched by name and normalized definition for constraints, explicit indexes, triggers, sequences, and Emergency/Triage definitions. Limitations are documented below.

**Baseline decision:** a canonical, replayable baseline cannot be approved from these artifacts alone. The live capture is exhaustive catalog metadata, not executable DDL; the backup is historical; migrations are deltas with no verified ledger or runner; the fixture is partial; and the workspace has no .git directory. The technically supportable direction is a hybrid current baseline plus preserved forward-migration evidence, after human decisions and a clean full-schema disposable replay. No baseline or migration is created in this phase.

## 2. Source inventory and verification

| Source | Observed evidence |
|---|---|
| Live capture | tests/reports/hms-live-schema-capture-2026-09-30.json; SHA-256 462364891f099fc736464c13f195ba51870cec650211b9d62cb4539159f348f8; 6,446,510 bytes. Timestamp 2026-09-30T15:56:27.050Z; PostgreSQL 17.6; project-ref guard recorded as urcwaqwiqsoiomqovxrf. |
| Historical backup | production-backup-2026-09-27; roles.sql 5,956 bytes; schema.sql 679,189 bytes; data.sql 241,368 bytes; manifest 231 bytes. All three manifest hashes match. schema.sql identifies PostgreSQL 17.6 and pg_dump 17.11. |
| Migration set | 24 SQL files under database/migrations, ordered lexically from 20260925 through 20260929. File presence is verified; checked-in/commit status is not because .git is absent. |
| Fixture | tests/fixtures/main-system-replica.sql; 41 HMS CREATE TABLE definitions; header describes a synthetic focused fixture, not a full production schema. |
| Migration process | No .git directory, application migration runner, application migration ledger, or authoritative baseline bootstrap was found in the prior repository inventory. Tracking, deployment order/history, and applied status remain unverified. |

The data.sql row contents were not read. Only its path, size, manifest hash, and recorded COPY-section count were used. No patient data or credentials are included.

## 3. Live schema summary

| HMS object | Live count |
|---|---:|
| Ordinary tables | 199 |
| Columns | 3,004 |
| Primary keys | 199 |
| Foreign keys | 783 |
| Unique constraints | 86 |
| Check constraints | 182 |
| Exclusion constraints | 0 |
| All constraints | 1,250 |
| Indexes | 518 |
| Sequences | 3 |
| Views / materialized views | 1 / 0 |
| Functions / procedures | 42 / 0 |
| Non-internal triggers | 104 |
| HMS custom / enum types | 0 / 0 |
| RLS-enabled HMS tables / policies | 0 / 0 |
| Installed extensions | 5 |
| Information-schema privilege rows | 13,500 |

The complete live names, columns, types, nullability, defaults, constraints, indexes, routines, triggers, RLS, grants, and dependencies are in the Phase 1 JSON artifact. Planner row estimates are metadata, not exact row counts.

## 4. Backup summary

Observed HMS scope in schema.sql: 176 tables, 2,599 columns, 857 constraints, 124 explicit CREATE INDEX objects plus 251 primary/unique constraint-backed indexes (375 index names represented), 3 sequences, 2 routines, 39 triggers, 1 view, no HMS RLS or policies. The whole-project dump contains 214 tables across nine schemas, 210 explicit CREATE INDEX statements, 4 sequences, 15 non-HMS custom types, 48 functions/procedures, 47 triggers, 1 view, 4 CREATE EXTENSION entries, and 328 GRANT statements.

The backup contains pg_stat_statements, pgcrypto, supabase_vault, and uuid-ossp extension entries. The live capture reports five installed extensions, including plpgsql; this is a live-only extension inventory difference. The dump includes Supabase-managed schemas as well as HMS. Do not replay managed-schema DDL without an explicit scope/ownership decision.

SHA256SUMS.txt matches roles.sql, schema.sql, and data.sql. Hash agreement establishes file integrity against that manifest, not capture provenance or freshness.

## 5. Migration inventory

All 24 files contain a top-level BEGIN and COMMIT. Counts below are static source statement counts: CREATE TABLE, ADD COLUMN, ADD CONSTRAINT, CREATE INDEX, routine declarations, direct CREATE TRIGGER, permission INSERT, role_permissions INSERT, and roles INSERT. They are not proof of historical execution. Trigger counts identify dynamic trigger loops where applicable.

| # | Migration | Tables created; tables altered | Columns / constraints / indexes | Functions / direct triggers (+ dynamic) | Permission / role_permission / role INSERTs |
|---:|---|---|---:|---:|---:|
| 1 | 20260925_pharmacy_inventory.sql | creates none; alters inventory_items, inventory_locations, stock_balances, stock_transactions, stock_requisitions, stock_requisition_items | 0 / 12 / 0 | 0 / 0 | 1 / 1 / 0 |
| 2 | 20260926_laboratory_workflow.sql | creates lab_order_items, lab_result_versions; alters lab_order_items, lab_orders, specimens, lab_results | 25 / 5 / 12 | 1 / 1 | 1 / 0 / 0 |
| 3 | 20260927_laboratory_rbac_assignments.sql | no tables altered or created | 0 / 0 / 0 | 0 / 0 | 0 / 1 / 1 |
| 4 | 20260928_nursing_rbac_assignments.sql | no tables altered or created | 0 / 0 / 0 | 0 / 0 | 0 / 3 / 1 |
| 5 | 20260928_nursing_rbac_catalog.sql | no tables altered or created | 0 / 0 / 0 | 0 / 0 | 1 / 0 / 0 |
| 6 | 20260928_nursing_workflow.sql | creates 11 nursing revision/event/intervention/fluid/wound tables; alters nursing_assessments, nursing_tasks, care_plans, care_plan_goals, clinical_handovers, medication_administrations | 10 / 9 / 12 | 5 / 2 (+23 dynamic) | 0 / 0 / 0 |
| 7 | 20260928_radiology_admin_rbac.sql | no tables altered or created | 0 / 0 / 0 | 0 / 0 | 0 / 1 / 0 |
| 8 | 20260928_radiology_workflow.sql | creates imaging_report_versions, imaging_critical_events; alters imaging_orders, imaging_studies, imaging_reports | 7 / 7 / 8 | 5 / 0 (+7 dynamic) | 1 / 0 / 0 |
| 9 | 20260929_billing_invoice_refund_workflow.sql | no tables altered or created | 0 / 0 / 0 | 1 / 0 | 0 / 0 / 0 |
| 10 | 20260929_billing_invoice_updated_at.sql | alters invoices | 1 / 0 / 0 | 0 / 0 | 0 / 0 / 0 |
| 11 | 20260929_billing_rbac.sql | no tables altered or created | 0 / 0 / 0 | 0 / 0 | 1 / 2 / 1 |
| 12 | 20260929_billing_refund_allocation.sql | alters refunds | 1 / 1 / 1 | 0 / 0 | 0 / 0 / 0 |
| 13 | 20260929_billing_workflow.sql | creates billing_number_sequences, billing_discounts; alters price_lists, price_list_items, patient_accounts, encounter_charges, invoices, invoice_items, payments, payment_allocations, refunds, charge_catalog, claims, expenses, billing_discounts | 40 / 57 / 26 | 11 / 11 | 0 / 0 / 0 |
| 14 | 20260929_expenses_created_at_fix.sql | alters expenses | 1 / 0 / 0 | 0 / 0 | 0 / 0 / 0 |
| 15 | 20260929_expenses_rbac.sql | no tables altered or created | 0 / 0 / 0 | 0 / 0 | 1 / 2 / 0 |
| 16 | 20260929_expenses_workflow.sql | creates expense_number_sequences, expense_events; alters expenses | 19 / 15 / 11 | 2 / 2 | 0 / 0 / 0 |
| 17 | 20260929_insurance_guards.sql | no tables altered or created | 0 / 0 / 0 | 6 / 5 | 0 / 0 / 0 |
| 18 | 20260929_insurance_rbac.sql | no tables altered or created | 0 / 0 / 0 | 0 / 0 | 1 / 1 / 0 |
| 19 | 20260929_insurance_workflow.sql | creates insurance_number_sequences, insurance_eligibility_checks, insurance_claim_items; alters payers, patient_coverages, claims | 39 / 15 / 20 | 0 / 3 | 0 / 0 / 0 |
| 20 | 20260929_procurement_rbac.sql | no tables altered or created | 0 / 0 / 0 | 0 / 0 | 1 / 2 / 0 |
| 21 | 20260929_procurement_workflow.sql | creates procurement_document_counters; alters purchase_orders, purchase_order_items, goods_receipts, goods_receipt_items | 31 / 21 / 15 | 7 / 7 | 0 / 0 / 0 |
| 22 | 20260929_suppliers_goods_receipt_scope_fix.sql | no tables altered or created | 0 / 0 / 0 | 1 / 0 | 0 / 0 / 0 |
| 23 | 20260929_suppliers_rbac.sql | no tables altered or created | 0 / 0 / 0 | 0 / 0 | 1 / 3 / 0 |
| 24 | 20260929_suppliers_workflow.sql | alters suppliers, purchase_orders | 4 / 6 / 4 | 3 / 4 | 0 / 0 / 0 |

Totals: 23 CREATE TABLE statements; 178 ADD COLUMN clauses; 148 ADD CONSTRAINT clauses; 109 CREATE INDEX statements; 42 routine declarations representing 40 distinct names (two names are replaced/redeclared); 35 direct trigger statements plus 30 dynamic trigger instances; 9 permission-catalog INSERT statements; 16 role_permissions INSERT statements; 3 role INSERT statements. No migration creates an extension, type, view, materialized view, schema, or RLS policy. Migrations do not issue SQL GRANT/REVOKE; RBAC changes are application rows.

The migration set includes guarded backfills and object replacement. Static scanning found no DROP TABLE, DROP COLUMN, DELETE FROM, or TRUNCATE. It found one DROP CONSTRAINT IF EXISTS and 25 DROP TRIGGER IF EXISTS statements.

### Created-table names by domain

- Laboratory: lab_order_items, lab_result_versions.
- Nursing: nursing_assessment_revisions, nursing_task_events, nursing_observation_revisions, care_plan_revisions, care_plan_goal_revisions, care_plan_interventions, medication_administration_revisions, nursing_fluid_entries, nursing_fluid_entry_revisions, nursing_wound_records, nursing_wound_revisions.
- Imaging: imaging_report_versions, imaging_critical_events.
- Billing: billing_number_sequences, billing_discounts.
- Expenses: expense_number_sequences, expense_events.
- Insurance: insurance_number_sequences, insurance_eligibility_checks, insurance_claim_items.
- Procurement: procurement_document_counters.

## 6. Fixture summary

The fixture defines 41 synthetic HMS tables and 392 column declarations, with 41 primary-key clauses, 113 REFERENCES clauses, 11 UNIQUE clauses, and no CHECK clauses. It defines no standalone indexes, sequences, routines, triggers, views, custom types, extensions, RLS, or policies. It does not contain emergency_events or triage_assessments. All 41 fixture table names occur in live; no fixture-only table name was found.

Across those 41 tables, the fixture has 392 column names while live has 568: 357 names coincide, 211 live column names are omitted, and 35 fixture column names have no same-named live column in those tables. This is a reduced synthetic contract, not a structurally faithful slice in every column. It cannot reproduce the whole HMS schema.

**Classification: focused synthetic test fixture / partial fixture; not a full baseline.**

## 7. Table reconciliation

| Comparison | Result |
|---|---|
| Live vs backup | All 176 backup HMS table names remain live. Live has 23 additional HMS table names. |
| Live vs migration CREATE TABLE set | All 23 migration-created tables are live; migration-only table set is empty. The other 176 live tables are pre-existing base tables not created by this migration set. |
| Backup vs migration CREATE TABLE set | All 23 migration-created table names are absent from the 2026-09-27 backup. |
| Live vs fixture | All 41 fixture table names are live; fixture-only table-name set is empty. |
| Backup-only HMS tables | None found. |
| Fixture-only HMS tables | None found. |
| Migration-only HMS tables | None found. |

The 23 live/backup table differences, all created by migrations, are: billing_discounts, billing_number_sequences, care_plan_goal_revisions, care_plan_interventions, care_plan_revisions, expense_events, expense_number_sequences, imaging_critical_events, imaging_report_versions, insurance_claim_items, insurance_eligibility_checks, insurance_number_sequences, lab_order_items, lab_result_versions, medication_administration_revisions, nursing_assessment_revisions, nursing_fluid_entries, nursing_fluid_entry_revisions, nursing_observation_revisions, nursing_task_events, nursing_wound_records, nursing_wound_revisions, procurement_document_counters.

The live-only table set relative to migration CREATE TABLE statements has 176 pre-existing base tables. Their complete names are in the authoritative Phase 1 capture inventory.

## 8. Column reconciliation

Across 176 backup/live common tables: 2,599 backup columns versus 2,772 live columns. The comparison found 173 net-added columns, zero removed columns, and 13 column-property differences (2 type/precision, 10 nullability, 1 default). Differences are confined to tables touched by migrations. The JSON report lists every added column name by table. No patient data was inspected.

The 23 migration-created tables contribute 232 live columns; 2,772 + 232 = 3,004 live columns. The fixture is narrower than live as summarized above. PostgreSQL catalog and pg_dump definitions were normalized for comparison; planner estimates were not treated as schema properties.

## 9. Constraint reconciliation

Backup HMS constraints: 857. Live HMS constraints: 1,250. All 857 common constraint names were found live with the same normalized definitions; 393 additional live constraints correspond to migration DDL, including ADD CONSTRAINT clauses and constraints in newly created tables. No backup constraint was found missing or definition-mismatched.

## 10. Index reconciliation

The backup represents 375 HMS index names: 124 explicit indexes plus 251 indexes backing primary/unique constraints. All are present live; common explicit index definitions match after normalization. Live has 143 additional index names: 109 explicit CREATE INDEX names in migrations and 34 indexes backing migration-created primary/unique constraints. The fixture contains no standalone index definitions.

## 11. Routine reconciliation

Live has 42 HMS functions and no procedures. The backup has 2 HMS routines; the migration set declares 40 distinct routine names in 42 statements (two declarations replace/redeclare an existing name). The name/count delta accounts for live routines. Full live routine definitions are in the Phase 1 JSON. Routine body equivalence across every source is not asserted byte-for-byte because PostgreSQL catalog output and SQL source use different rendering and quoting.

## 12. Trigger reconciliation

The backup has 39 HMS triggers. Their names and normalized definitions match the live catalog. Migrations account for 65 additional live triggers: 35 direct CREATE TRIGGER statements, 23 Nursing triggers generated by a loop, and 7 Imaging triggers generated by a loop. 39 + 65 = 104 live non-internal triggers; no unexplained trigger-name delta was found. Dynamic trigger names and definitions are in the live capture and migration source.

## 13. Views, types, sequences, extensions

- View: recurring_report_candidates exists in both backup and live. No materialized view exists. Byte-identical view SQL is not claimed.
- Sequences: the three HMS sequence names in backup and live match: audit_logs_id_seq, integration_messages_id_seq, login_events_id_seq. The backup also has one sequence outside HMS.
- Types: zero standalone HMS custom or enum types in live. The backup's 15 custom types belong outside HMS.
- Extensions: four extension entries in backup; five installed extensions in live. The additional live entry is plpgsql. Extension ownership and Supabase-managed installation policy require a decision.
- Fixture: no sequence, view, type, or extension definitions.

## 14. RLS and policy reconciliation

Live HMS has 0 RLS-enabled tables and 0 policies; backup HMS and fixture also show zero. No migration enables RLS or creates a policy. This reports observed state; it does not decide whether RLS should be enabled in future.

## 15. Emergency / Triage reconciliation

| Object | Live | Backup | Migrations | Fixture | Structural result |
|---|---|---|---|---|---|
| hms.emergency_events | Present, 11 columns, 4 constraints, 1 PK index, no trigger, RLS off, no policy | Present | Neither created nor altered | Absent | Live and backup column/type/nullability/default sets, constraint names/definitions, and PK index name match. |
| hms.triage_assessments | Present, 12 columns, 4 constraints, 1 PK index, no trigger, RLS off, no policy | Present | Neither created nor altered | Absent | Live and backup column/type/nullability/default sets, constraint names/definitions, and PK index name match. |

Both tables have patient, encounter, and staff foreign keys and a primary key. They are not live-only; both exist in the historical backup. Both are absent from fixture and migration history. No Emergency/Triage implementation change was made.

## 16. Missing objects, extra objects, and structural differences

- Live tables missing from backup: the 23 migration-created tables listed in §7.
- Migration-created tables missing live: none.
- Backup HMS table names missing live: none.
- Live tables not created by migrations: 176 pre-existing base tables; their complete names are in the Phase 1 capture.
- Backup-only HMS tables / fixture-only table names: none.
- Live structural additions over backup: 173 net-added columns, 13 changed column properties, 393 constraints, 143 indexes, 40 distinct routine names, 65 triggers, and 23 tables.
- Removed backup columns, constraints, indexes, triggers, or sequences: none found in compared sets.
- Migration object conflicts: no missing migration-created tables or unmatched migration-created routine/trigger/index/constraint names were found.
- Permission/role data-row outcomes cannot be proven from a schema-only capture. The migration report counts INSERT statements, not live RBAC row contents.
- Whole-project backup includes Supabase-managed schemas/objects outside the HMS-only live catalog comparison. This is a scope difference, not proof of absent live objects.

## 17. Dependencies and historical base gaps

The migration files extend a pre-existing HMS database and are not a bootstrap. They assume base relations such as organizations, patients, encounters, staff, app_users, roles, permissions, role_permissions, admissions, departments, facilities, inventory, Laboratory, Imaging, Nursing, Billing, Insurance, Procurement, Suppliers, and audit logs. The prior dependency inventory identified at least 37 distinct referenced tables not created by this migration set. The 23 created tables also depend on these existing relations.

No canonical initial HMS schema migration, migration ledger, runner, or documented adoption procedure was found. Filename order is not verified deployment history. Transaction wrappers alone do not establish a safe fresh-install/replay strategy.

## 18. Baseline feasibility

A canonical baseline cannot currently be generated and certified from these artifacts alone.

1. The live capture is a complete catalog inventory but not dependency-ordered executable DDL.
2. The 2026-09-27 backup is historical and lacks the 23 workflow tables found live.
3. Existing migrations assume a base schema and do not recreate all 199 live tables.
4. The 41-table fixture is reduced and omits most HMS objects, Emergency, and Triage.
5. Operational migration history and tracked source state are unverified.
6. The dump includes Supabase-managed schemas, grants, roles, and extensions whose replay scope needs approval.
7. No full restore/replay test was performed.

The required current-state target includes 199 tables, 3,004 columns, 1,250 constraints, 518 indexes, 3 sequences, 42 routines, 104 triggers, 1 view, extensions, grants, RLS state, and dependency order. This report confirms catalog counts but does not produce or test executable baseline SQL.

## 19. Migration strategy analysis

| Strategy | Assessment |
|---|---|
| A. Full canonical baseline + forward migrations | Appropriate target architecture, but not ready until a current executable schema export, managed-schema scope, adoption policy, and full disposable replay are available. |
| B. Rebuild complete migration history | Not supported by available evidence. No historical ledger/deployment history or complete base DDL was found; reconstructing past intent from a current snapshot would invent history. |
| C. Hybrid baseline + preserve existing forward migrations | Recommended direction, subject to approval. Establish a current baseline at an explicit cutoff, preserve existing files as historical evidence, define how already-deployed environments adopt it without rerunning deltas, then prove clean replay. |
| D. Other | No evidence supports a safer alternative. |

The recommended direction is an inference from verified gaps, not authorization to create a baseline or ledger now.

## 20. Risks

- Replaying the stale backup as current could omit deployed workflow schema.
- Re-running historical migrations on a current database could duplicate, replace, or conflict with existing objects/data.
- Filenames do not prove application order or deployment status.
- Restoring all nine schemas without a Supabase ownership decision could conflict with provider-managed objects.
- The fixture can give false confidence for cross-module dependencies and security behavior.
- Catalog metadata does not prove restore behavior, application semantics, or RBAC row contents.
- Without Git metadata, source provenance and prior dirty state cannot be established.

## 21. Unknowns and required human decisions

1. Which schemas belong in the HMS baseline, and which Supabase-managed schemas remain provider-owned?
2. What is the authoritative migration cutoff and how will deployed databases record baseline adoption without rerunning historical deltas?
3. Are these 24 files the approved release history? Their Git tracking and production application order are unverified.
4. Which roles, grants, extensions, and RBAC seed rows are baseline data versus environment-specific configuration?
5. Is the observed zero-RLS HMS state intentional or separately governed?
6. Which isolated disposable environment will receive the baseline and replay?
7. Who approves the baseline, ledger, restore procedure, and rollback policy?
8. Should Emergency/Triage remain unchanged until their implementation phase?

## 22. Recommended next phase

After these decisions, prepare a draft-only baseline and adoption/ledger plan from an approved current schema export, preserving the 24 files unchanged as historical forward-migration evidence. Restore/replay in a separate full-schema disposable project, compare its catalogs to the authoritative capture, and run synthetic dependency/isolation checks. Obtain review before any production migration. This report does not start that work.

## 23. Limitations

- Static/local reconciliation only; no database connection or SQL was used in Phase 2.
- No restore, replay, migration, test, build, or reset was run.
- Live capture is authoritative for its timestamp only; it does not prove later state.
- data.sql row contents were not inspected.
- Catalog-normalized definitions were compared where described; byte-for-byte equivalence for all routine/view bodies, grants, owners, or managed-provider objects is not claimed.
- Live information-schema privilege rows and whole-project pg_dump GRANT statements differ in representation and scope; role-by-role ACL equality is not claimed.
- Schema-only capture contains no permission or role-assignment row contents.
- Checked-in status cannot be verified without .git; workspace file presence is verified.

## 24. Safety record and final gate

- Database connections / SQL statements in Phase 2: 0
- Database writes / migrations / DDL / DML / grants: 0
- Source, migration, fixture, environment, or database files modified: none
- Local files created: only this report and its JSON companion
- Credentials, tokens, patient identifiers exposed: none
- Full restore/replay: NOT TESTED
- Phase 3 started: no

**PHASE 2 READ-ONLY RECONCILIATION: COMPLETE** — all available local sources were inspected and compared; limitations and unverified history are stated above. Do not proceed to Phase 3 automatically.

