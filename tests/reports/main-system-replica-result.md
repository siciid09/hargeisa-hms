# Source-derived main-system replica and Laboratory migration report

Generated: 2026-09-27T10:47:20.483Z

**Test route:** kncrcyvzyqyzgcsdaoeh / postgres / role postgres / PostgreSQL 17.6 on aarch64-unknown-linux-gnu.
**Scope:** only the disposable test project was changed; Supabase-managed schemas were left intact.

## Replica limits

There is no complete authoritative base schema in the repository. This source-derived fixture covers core organization/patient/encounter/request, appointments, notes, admissions/discharges, medication, inventory, RBAC, audit and Laboratory contracts; 88 hms table names are referenced by the app and many unrelated modules remain absent. No production schema or rows were read.

## Synthetic baseline and counts

All records are synthetic; no real patient data was copied.

| Table | Before migrations | After Laboratory migration |
|---|---:|---:|
| organizations | 2 | 2 |
| facilities | 2 | 2 |
| departments | 2 | 2 |
| staff | 11 | 11 |
| patients | 2 | 2 |
| encounters | 2 | 2 |
| appointments | 2 | 2 |
| service_requests | 3 | 3 |
| clinical_notes | 1 | 1 |
| admissions | 1 | 1 |
| discharges | 1 | 1 |
| medications | 2 | 2 |
| medication_requests | 1 | 1 |
| medication_dispenses | 1 | 1 |
| inventory_items | 2 | 2 |
| inventory_locations | 2 | 2 |
| inventory_batches | 2 | 2 |
| stock_balances | 2 | 2 |
| stock_transactions | 2 | 2 |
| stock_requisitions | 1 | 1 |
| stock_requisition_items | 1 | 1 |
| catalog_tests | 4 | 4 |
| lab_orders | 3 | 3 |
| specimens | 3 | 3 |
| lab_results | 3 | 3 |
| lab_result_items | 6 | 6 |
| audit_logs | 1 | 1 |

## Migration execution

Inventory migration: 2026-09-27T10:47:07.989Z to 2026-09-27T10:47:08.216Z (225 ms).
Laboratory migration: 2026-09-27T10:47:10.547Z to 2026-09-27T10:47:10.785Z (238 ms).
Laboratory rerun: PASS; 195 ms. Forced transactional failure/rollback: PASS.

Laboratory permission metadata: lab_orders.submit, lab_results.correct, lab_results.critical_notify, lab_results.verify, specimens.process, specimens.reject. Role grants from the Laboratory migration: 0.

## Catalog-test identity

Catalog-backed results in the verified organization→patient→order→order-item→catalog chain: 2.
Cross-organization catalog test attachment to a Test Hospital B order: rejected by the migration trigger.
A result’s test identity is its persisted `lab_order_item_id`, whose `test_id` references the catalog. This chain is unambiguous once the order item is selected; the system cannot independently infer a caller’s clinical intent if a client deliberately selects another valid item from the same multi-test order.

## Test database object snapshots

Before any reset, [main-system-schema-comparison.json](./main-system-schema-comparison.json) records current test catalog details and table-source coverage. This run captured 41 fixture tables before Laboratory and 43 tables after it.
hms RLS policies after migration: 0; hms enums/domains/composite types: 43; database functions: 1; triggers: 1.

Authenticated HTTP/JWT tests and RLS under a real user session are not included because this test only had project database credentials and did not create synthetic Supabase Auth users.

Full machine-readable catalog, changed object lists, and counts: [main-system-replica-result.json](./main-system-replica-result.json).

**Status:** PASS for this focused synthetic schema and migrations; PARTIAL for a full main-system replica. This is a test result, not production readiness.
