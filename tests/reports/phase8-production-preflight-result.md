# Production Laboratory Preflight

- Overall: **C) NOT READY**
- Production database identity: **PASS**
- TLS certificate verification: **PASS**
- Production SQL reads: read-only transactions only
- Production writes: **none**
- Backup performed: **no**
- Laboratory migration applied: **no**
- Patient identifiers or secrets included: **no**

## 1. Identity and TLS

`.env.local` has one disposable `DATABASE_URL`, one `PRODUCTION_SUPABASE_URL`, one `PRODUCTION_DATABASE_URL`, and one `PRODUCTION_DB_CA_FILE`. The production HTTPS and PostgreSQL endpoints agree on project ref `urcwaqwiqsoiomqovxrf`; the disposable target is `kncrcyvzyqyzgcsdaoeh`.

The CA file at `.local-certs/prod-ca-2021.crt` exists, is readable, is a currently valid CA certificate, and is ignored by Git. PostgreSQL connected with the CA and TLS verification enabled (`rejectUnauthorized=true`, hostname verification enabled). No verification bypass was used.

The identity transaction returned:

- Project ref: `urcwaqwiqsoiomqovxrf`
- Database: `postgres`
- Current user: `postgres`
- PostgreSQL: `17.6`
- `transaction_read_only`: `on`

Each inspection transaction ended with `ROLLBACK`. One initial aggregate attempt referenced the not-yet-created `hms.lab_order_items` table and returned `42P01`; that read-only transaction was rolled back, and the corrected guarded inspection completed. No data was modified.

## 2. Schema and migration compatibility

The `hms` schema has 176 tables. All required legacy tables and columns referenced by the Laboratory migration are present. `hms.lab_order_items` and `hms.lab_result_versions` are absent, as expected before this migration. No conflicting objects use the planned index names; the migration's new indexes and constraints are not yet present.

| Table | Rows / state |
|---|---:|
| `lab_orders` | 2 |
| `lab_order_items` | absent; migration creates it |
| `specimens` | 2 |
| `lab_results` | 2 |
| `lab_result_items` | 5; 0 orphaned |
| `lab_result_versions` | absent; migration creates it |
| `lab_test_catalog` | 1 |

Observed statuses are valid: orders are 1 `ordered` and 1 `completed`; specimens are 1 `collected` and 1 `received`; both results are `final`. There are no invalid statuses, missing rejection reasons, missing critical notifications, duplicate patient/accession pairs, result/specimen or patient/order mismatches, or catalog organization mismatches.

One order has a null test association; none point to an unresolved or inactive test. The migration maps that row to its explicit `LEGACY-UNSPECIFIED` snapshot. Both results map unambiguously because the migration seeds one order item per order.

## 3. Permissions, organization isolation, and audit

**Permission compatibility: FAIL.** Production has legacy Laboratory permissions assigned to role `b-admin`, but none of the six permissions introduced by the migration exist or have role assignments: `lab_orders.submit`, `specimens.process`, `specimens.reject`, `lab_results.verify`, `lab_results.correct`, and `lab_results.critical_notify`. The workflow controller checks these codes. The migration seeds their metadata but intentionally does not grant them to roles, so these workflow actions will remain unavailable until an approved role mapping is applied separately.

Organization checks found 1 organization across 2 orders, with no order/patient or catalog organization mismatches. RLS is disabled on the inspected `hms` Laboratory tables and there are no policies, but the `anon`, `authenticated`, and `service_role` database roles have no `hms` schema usage or table access. Do not expose the `hms` schema through those roles without a separate security review.

The `hms.audit_logs` table has the columns used by the application's audit writer. The Laboratory workflow code calls that writer. No Laboratory audit events or database audit triggers were found; `lab_results` has an `updated_at` trigger. This is recorded as a warning for post-deployment audit verification.

## 4. Safety matrix

| Category | Status | Finding |
|---|---|---|
| `DATABASE_IDENTITY` | PASS | Expected production ref, database, current user, version, and read-only state verified over TLS. |
| `ENVIRONMENT_CONFIGURATION` | PASS | One entry per URL/path; production refs agree and differ from the disposable ref. |
| `TLS_CERTIFICATE_VALIDATION` | PASS | Project CA loaded; CA and hostname verification enabled. |
| `SCHEMA_COMPATIBILITY` | PASS | Required legacy tables/columns exist; two migration-created tables are absent as expected. |
| `LEGACY_DATA` | WARNING | One order has no test ID; migration preserves it as `LEGACY-UNSPECIFIED`. Other checked invariants passed. |
| `CONSTRAINT_COMPATIBILITY` | PASS | No checked duplicate or relationship conflicts; planned constraints are migration-created. |
| `INDEX_COMPATIBILITY` | PASS | No planned index name collisions; indexes are migration-created. |
| `FOREIGN_KEYS` | PASS | Checked order/patient/specimen relationships have no mismatches. |
| `STATUS_COMPATIBILITY` | PASS | All observed order, specimen, and result statuses are supported. |
| `RESULT_COMPATIBILITY` | PASS | Two final results; zero critical results; no ambiguous order-item mapping. |
| `SPECIMEN_COMPATIBILITY` | PASS | Specimens are linked to orders and have valid status/type data. |
| `PERMISSION_COMPATIBILITY` | **FAIL** | Six new action permissions have no role assignments. |
| `ORG_ISOLATION` | PASS | No checked cross-organization links; API roles have no `hms` access. |
| `ROW_LEVEL_SECURITY` | WARNING | RLS is off on inspected `hms` tables; current API roles have no schema/table grants. |
| `AUDIT_COMPATIBILITY` | WARNING | Audit schema/application writer are compatible; no existing Laboratory audit events were found. |
| `BACKUP_READINESS` | NOT TESTED | Backup/PITR configuration and restore were not checked; no backup was performed. |
| `ROLLBACK_PLAN` | WARNING | Forward-only recovery approach recorded, but a production restore path is not verified. |

## 5. Local quality gates

- TypeScript (`node_modules/.bin/tsc --noEmit`): **PASS**
- `npm run lint`: **PASS**, 0 errors and 37 warnings
- `npm run build`: **PASS** after allowing the build to fetch its Google Fonts
- `npm run test:lab`: unavailable; `package.json` has no such script
- `npm run test:laboratory`: **PASS**, 19/19
- `npm run test:inventory`: **PASS**, 6/6

## 6. Readiness and next steps

Production remains **C) NOT READY** for migration. The main blocker is the missing role mapping for the six workflow permissions. Backup/PITR and isolated restore readiness also remain unverified and were explicitly deferred.

Resolve and approve the role-to-permission mapping in a separately authorized change, then verify the effective assignments. Before any future migration, verify the backup/PITR mechanism and an isolated restore. This phase performed no backup, production writes, role grants, or migration.
