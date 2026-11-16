# Expenses Phase 1 — Discovery Report

**Audit date:** 2026-09-29  
**Status:** **DISCOVERY COMPLETE — READY FOR IMPLEMENTATION**  
**Scope:** Read-only repository and main HMS Expenses, finance, Supplier, procurement, Inventory, role and permission discovery. No source, test, database, role, permission, navigation or environment changes were made. Only this report and its structured JSON companion were created.

## 1. Executive summary

The existing HMS schema has an hms.expenses table that can anchor a small operating-expense workflow. It is empty. It stores organization, facility, department, supplier, category, description, currency, amount, date, payment method, reference, creator, approver and status. No Expenses API, service/repository, UI, audit integration or application tests exist. Expense status, amount and tenant relationships are not protected by Expense-specific business constraints.

Supplier, purchase order, purchase-order item, goods receipt and goods-receipt item tables also exist, but they are empty and have no application workflows. Inventory already looks up organization-scoped suppliers and records supplier/unit-cost references on inventory batches. Procurement receiving and inventory costing should remain separate from operating expenses unless a later approved workflow explicitly links them.

The configured DATABASE_URL and Supabase HTTPS URL resolve to the same main HMS project, urcwaqwiqsoiomqovxrf. Identity was checked over CA- and hostname-verified TLS in BEGIN TRANSACTION READ ONLY: database postgres, user postgres, PostgreSQL 17.6, transaction_read_only=on. The database contains Hargeisa Group Hospital, Test Hospital and Test Hospital B. Expense, supplier, purchase-order and goods-receipt data are absent in all three organizations. Integrity checks are structural and vacuous for empty financial tables; they do not establish operational workflow behavior.

Expense permission constants exist in source, but the database contains no expenses.* permission entries or assignments. Existing Hargeisa Billing Officer, Finance Manager, Cashier and Administrator roles provide a role model for later review. No role received Expense access during discovery.

## 2. Database infrastructure

The reviewed application tables are in schema hms. All inspected primary and foreign-key constraints were validated. No reviewed table has RLS enabled or forced. No reviewed Expense, Supplier, procurement or Inventory table has an application audit trigger.

| Table | Existing shape and constraints | Indexes / RLS | Disposition |
|---|---|---|---|
| expenses | id; organization_id; optional facility_id, department_id, expense_number and supplier_id; category, description, currency, amount, expense_date and status; optional payment_method, reference_number, created_by, approved_by and approved_at; metadata. Creator and approver reference app_users. Amount is numeric(14,2), set by the existing Billing migration. Seven validated constraints: PK and FKs to organizations, facilities, departments, suppliers and app_users for both actors. No amount/status checks, expense-number uniqueness, updated_at or audit columns. | PK index only; no trigger; RLS off. | Reuse and harden additively. |
| suppliers | Organization, optional code, name/contact details, status and metadata. Validated organization FK and PK. No unique organization/code or organization/name rule. | PK only; no trigger; RLS off. | Retain as supplier directory; add application workflow only if separately scoped. |
| purchase_orders | Organization, optional facility, supplier, PO number/status/timing/currency, subtotal/discount/tax/total, creator/approver app-user IDs, approval time and notes. Validated FKs, PK and unique (organization_id, po_number); no status or money checks. | PK and organization/PO unique indexes; no trigger; RLS off. | Reuse for purchasing; a PO is not an incurred or paid expense. |
| purchase_order_items | Purchase order, Inventory item, quantity, unit cost, discount, tax and line total. Validated FKs, including cascading delete from PO; PK only; no amount/quantity checks. | PK only; no trigger; RLS off. | Reuse for procurement line items. |
| goods_receipts | Optional PO and supplier, required Inventory location, receipt number/time, receiving app user, supplier invoice number and notes. Validated FKs and PK; receipt number is not unique; no organization column. | PK only; no trigger; RLS off. | Reuse for receiving evidence; derive tenant through related records. |
| goods_receipt_items | Receipt, Inventory item, optional batch, received/rejected quantities, optional unit cost and rejection reason. Validated FKs and PK; no organization, status checks or secondary indexes. | PK only; no trigger; RLS off. | Reuse for received-stock detail, not Expense posting. |
| inventory_batches | Inventory item, optional supplier, batch/lot/dates, unit_cost and metadata. Validated FKs and PK; organization derives through Inventory item. | PK only; no trigger; RLS off. | Existing Inventory supplier/cost integration. |
| stock_transactions | Inventory item/batch/location movement, quantity, optional unit cost/reference/reason and user/time. Validated FKs and PK; checks constrain positive quantity, movement type and location direction. No organization column. | Item/time index and PK; no trigger; RLS off. | Inventory ledger, not general Expense ledger. |
| assets | Direct organization, optional facility/department/location, asset identity/type, optional purchase date/cost and status. Validated FKs, PK and organization/asset-number uniqueness. | PK and organization/asset-number indexes; no trigger; RLS off. | Adjacent asset register; acquisition cost is not an Expense workflow. |
| asset_maintenance | Asset, maintenance type/status/times, optional performing staff/vendor/cost/findings/work details/next due date. Validated asset/staff FKs and PK; organization derives through asset. | PK only; no trigger; RLS off. | Separate maintenance workflow; do not import or reclassify as Expense. |
| audit_logs | Shared audit events with optional organization/user/patient/encounter, action/entity, old/new values, reason, request metadata and time. | Entity/time and patient/time indexes plus PK; RLS off. | Reuse with shared same-transaction audit writer for future Expense actions. |

The Billing Phase 1 inventory identified 14 pre-existing financial tables, including expenses. Billing is now implemented and its migration normalized expenses.amount to numeric(14,2); this is the only Expense-table change found in repository migrations. Billing retained expenses outside patient revenue and did not create an Expense workflow.

## 3. Existing data and integrity checks

| Data set | Hargeisa Group Hospital | Test Hospital | Test Hospital B | Total / note |
|---|---:|---:|---:|---|
| Expenses | 0 | 0 | 0 | No status, category or currency values to inspect. |
| Suppliers | 0 | 0 | 0 | Empty. |
| Purchase orders | 0 | 0 | 0 | Empty. |
| Purchase-order items | 0 | 0 | 0 | Empty; parent POs are empty. |
| Goods receipts / items | 0 / 0 | 0 / 0 | 0 / 0 | Empty. Receipt children lack direct organization, but all parent/source tables are empty. |
| Inventory batches / stock transactions | 0 / 0 | 0 / 0 | 0 / 0 | Empty. |
| Assets / maintenance | — | — | 1 / 1 scheduled maintenance record | One asset and one maintenance record exist; only organization/status aggregates were read. No names, costs or work descriptions were selected. |
| Audit logs | — | — | — | 20 total rows; zero Expense entity/action matches. |

Expense status/category/currency groupings are empty. Aggregate checks found no null organization, negative amount, malformed three-letter currency, missing expense number/status, orphan organization, or cross-organization supplier/facility/department relationships. These zero findings are vacuous because there are no Expense rows. Supplier, PO, receipt and Inventory relationship checks are likewise limited by empty source tables. No patient-identifying data, individual financial values, credentials, tokens or connection strings were selected or included. Existing rows were not changed.

## 4. APIs

No /api/v1/expenses or Supplier/procurement route exists. There is no Expense action, approval, void, payment, reporting or search endpoint.

Adjacent routes are Billing at /api/v1/billing for patient accounts, services, charges, invoices, payments, discounts, refunds and reports, and Inventory at /api/v1/inventory for items, locations, batches, balances, transactions, receiving/adjusting/transferring stock, requisitions, lookups and dispensing options. Billing handles patient revenue; Inventory handles stock. Neither is an Expense API.

## 5. Services and repositories

No src/modules/expenses service, controller, repository, validation or type layer exists. There is no Supplier or procurement service/repository. Inventory repositories expose a tenant-filtered supplier lookup, join supplier names to batches, and validate the selected supplier against the authenticated organization. Those are Inventory integrations, not Supplier management.

Billing provides reusable implementation patterns: permission-guarded controllers, organization context, PostgreSQL transactions, explicit workflow actions and decimal-string/BigInt-cent money helpers. The shared writeAuditEvent resolves an authenticated application user to same-organization staff and inserts an event inside the caller's transaction.

## 6. UI

There is no Expenses page or workspace. The navigation source contains only a plannedNavigation placeholder listing Expenses under Finance and Suppliers/Procurement under Operations. The active sidebar was not changed. Existing Billing UI is at /billing; Inventory presents supplier names as batch context.

## 7. Permission catalog

Source constants define:

- Expenses: expenses.read/create/update/approve/delete.
- Suppliers: suppliers.read/create/update/delete.
- Purchase orders: purchase_orders.read/create/update/approve/cancel.
- Purchase-order items: purchase_order_items.read/create/update/delete.
- Goods receipts: goods_receipts.read/create/update.
- Goods-receipt items: goods_receipt_items.read/create/update.
- General ledger: general_ledger.read/create/update/post.

Database inspection found zero expenses.* permission entries and no Supplier, purchase-order, goods-receipt or general-ledger permissions. Hargeisa Billing roles currently use 33 billing.* permissions. Those permissions authorize patient Billing and are not Expense authorization. No permissions were added or assigned.

Source constant expenses.delete is broader than an immutable financial-record workflow should normally allow. Later design should distinguish draft deletion from cancellation/voiding and preserve submitted/approved history.

## 8. Existing roles and fingerprints

| Organization | Existing roles | Active user-role assignments |
|---|---|---|
| Hargeisa Group Hospital | Administrator, Billing Officer, Cashier, Finance Manager, Laboratory Technician, Laboratory Verifier, Nurse, Senior Doctor | Administrator: 1; every other listed role: 0 |
| Test Hospital | No role rows | 0 |
| Test Hospital B | Org B Administrator | 1 |

Current role-permission fingerprints (MD5 of sorted permission codes), captured as a read-only baseline:

| Organization / role | Permission count | Fingerprint | Expense permissions |
|---|---:|---|---:|
| Hargeisa / Administrator | 172 | 86c3fa722b890e5865244850b8db3b4e | 0 |
| Hargeisa / Billing Officer | 24 | e93ac5063bdeedac117ab1d3d958cabb | 0 |
| Hargeisa / Cashier | 9 | 6ddc18a44f99eb6adc8e1344376068bf | 0 |
| Hargeisa / Finance Manager | 26 | 71dda8279bcfa584e8d33501f2d3a349 | 0 |
| Hargeisa / Laboratory Technician | 2 | a4d6aa7fd0639d892daa664cc0c6219d | 0 |
| Hargeisa / Laboratory Verifier | 3 | f8cbf1234a90ce282e438bc60003bcfe | 0 |
| Hargeisa / Nurse | 41 | d5e167cc268b7a91171d1e17ac2ac6b1 | 0 |
| Hargeisa / Senior Doctor | 16 | e61fdb59bd7e73f3832a3cc2faabd3e8 | 0 |
| Test Hospital B / Org B Administrator | 210 | e9b91717d35e4f88bedcc91fbcd1bd64 | 0 |

These are the current baseline after Billing implementation, not a change comparison. No role, assignment or permission row was changed. For later review, use Finance Manager for approval/oversight and Billing Officer for entry and draft maintenance. Administrator access should follow existing administrative policy but remain scoped to Expenses. Cashier can be read-only unless a disbursement requirement justifies a narrower action. Clinical, Laboratory, Radiology, Nursing and unrelated operational roles should not receive Expense mutations by default. Reuse existing roles unless workflow review proves a gap. Do not grant permissions to Test Hospital or Test Hospital B as part of an Hargeisa-only rollout.

## 9. Audit

The shared audit writer supports atomic writes through a caller transaction. It derives the actor from the authenticated application user and verifies a staff link in the same organization. The current Expense table has optional creator/approver references to app_users, but no audit calls, event/history table, update timestamp or audit trigger were found. Audit contains 20 rows and no Expense events.

Future create, submit, approve/reject, payment/disbursement, cancel/void and correction actions should write audit in the same transaction as the business mutation. Actor identity must come from authenticated context, never a client-supplied actor field. Keep audited values minimal and require reasons for reversals.

## 10. Billing boundary

Billing is patient revenue: patient accounts, service catalog/pricing, encounter charges, invoices/items, payments/allocations/refunds, discounts and reports. Its migration retained expenses and only changed the empty amount column to fixed precision. Billing's 33 Hargeisa permissions are not Expense permissions. No vendor payable, Expense payment, PO matching, journal posting or general-ledger workflow exists in Billing. Keep operating expenses separate from patient charges and invoices.

## 11. Supplier workflow

The suppliers table is empty. Inventory includes supplier lookup, validation and display on batches; batch data stores optional supplier and unit cost. No Supplier CRUD API or UI exists. Supplier contact and tax fields exist, but organization-scoped code/name uniqueness is not enforced. Expense supplier references must be checked against the authenticated organization and must not imply that a PO or Inventory receipt is an expense.

## 12. Procurement and receiving

Purchase orders/items provide a basic schema with organization-scoped PO numbering, supplier, facility, item, quantity, unit cost, discount/tax and totals. Goods receipt headers/items connect receipt time and supplier invoice references to inventory location, item, batch, received/rejected quantities and optional cost. All are empty; no routes or workflow services exist. Goods receipts lack a direct organization key and unique receipt number. The schema has no PO-to-invoice matching, approval history, accounts payable, payment or posting workflow.

Reuse these records only for approved purchasing/receiving behavior. Conversion from receipt/PO to Expense needs an explicit duplicate-safe source link and an approved accounting point. Do not automatically convert stock receipts into expenses or alter Inventory behavior from Expenses.

## 13. Tests

No Expenses-specific unit, API, integration, permission, audit or concurrency tests exist. Package scripts cover Billing, Inventory and Laboratory, with no Expense script. The Billing database integration suite includes expenses in an empty financial-table preservation list but does not test Expense behavior. The main-system replica fixture contains synthetic suppliers for Inventory scenarios; it does not establish a production Supplier or Expense workflow.

Tests were not run because this is discovery-only. Database checks were read-only aggregates, not behavioral tests.

## 14. Organization isolation

Isolation remains application-layer; reviewed tables have RLS disabled. Expenses, suppliers, purchase_orders and assets have direct organization_id. Expense facility, department, supplier, creator and approver FKs validate existence but do not prove same-organization ownership. PO supplier/facility and PO-item/Inventory-item relationships similarly lack composite tenant constraints. Goods receipts/items derive scope through PO, Inventory location, supplier, item and batch. Asset maintenance derives scope through its asset.

Existing Inventory code filters supplier lookups by authenticated organization and validates the selected supplier against it. Future Expense reads/writes must derive tenant from authenticated context and validate every reference in that tenant, reject/ignore body-supplied organization/actor fields and test all three organizations. Current zero-row checks do not runtime-verify the controls.

## 15. Reusable HMS infrastructure

- Reuse hms.expenses as the starting record and avoid a duplicate operating-expense table.
- Reuse the authenticated permission guard, organization context, transaction helper and same-transaction audit writer.
- Reuse Billing's decimal-string/BigInt-cent calculations and fixed precision as a code pattern, while keeping Expenses separate from patient revenue.
- Reuse suppliers and existing PO/receipt tables only for explicitly approved procurement workflows.
- Reuse Inventory's organization-scoped supplier validation and batch/stock cost references without changing Inventory.
- Reuse organizations, facilities, departments, app users and staff rather than copying them.

## 16. Missing functionality

- Expense service, repository, validation/types, controllers and APIs.
- Draft/submit/review/approve/reject/pay/cancel/void lifecycle and enforced transitions.
- Server-derived actor binding, immutable history/corrections and atomic audit.
- Tenant-safe facility, department, supplier and actor validation.
- Expense number uniqueness/sequence and optional idempotent source linkage.
- Category/payment-method vocabulary, currency rules and non-negative amount validation.
- Expense list/detail/search/report UI, permissions, tests and role grants.
- Supplier CRUD and procurement workflow, if in scope.
- Attachment/evidence retention, approval thresholds, disbursement evidence and correction policy.
- Decision on general ledger, budget, recurring expense, reimbursement, petty cash or payable scope. None should be added without confirmed need.

## 17. Minimal recommended Expenses scope

Start with an organization-scoped operating-expense register: create a draft/recorded entry; edit only before submission/approval; capture category, description, date, currency, decimal-safe amount, optional supplier/facility/department and reference; bind creator to authenticated context; then explicitly submit, approve/reject and cancel/void with actor, timestamp and reason. Preserve submitted/approved records through append-only correction or reversal history rather than silent overwrite or hard delete. Use an organization-unique expense number and idempotent source key only if procurement integration is approved.

Define category/status vocabularies and validate legacy values before adding checks. Decide whether “paid” belongs to Expenses or should link to a separate disbursement model before adding payment endpoints. Defer general ledger, payables, budgets, reimbursements, petty cash, payroll, tax engine and automatic PO/receipt posting unless requirements confirm them.

Review Finance Manager for approval/reporting, Billing Officer for entry/draft maintenance, Administrator for policy-scoped administration, and Cashier as read-only unless disbursement needs a narrow action. Do not give clinical/unrelated roles Expense mutation rights by default. Keep any RBAC migration separate from schema migration.

## 18. Safety and implementation notes

- The main HMS project was verified over strict CA- and hostname-checked TLS. Identity and database discovery ran in a read-only transaction.
- The project is reported as development/test data. No disposable or production database was targeted.
- Expense and procurement tables are empty; no record needed repair or rewrite. One unrelated scheduled Test Hospital B asset-maintenance record was preserved.
- Empty Expenses tables cannot validate real status, amount, tenant or workflow behavior. Relationship counts are vacuous.
- RLS was not enabled or modified. Application-layer tenant authorization remains the intended model.
- No source, test, migration, database, RBAC, navigation or environment configuration was changed. Only the two discovery reports were added.
- The workspace root has no Git metadata, so Git diff/status could not independently enumerate file changes.

## 19. Final status

**DISCOVERY COMPLETE — READY FOR IMPLEMENTATION**

The source and main HMS database contain enough reusable structure to begin a carefully scoped Expenses implementation without duplicating Supplier, PO, receipt or asset systems. This status means discovery is complete and implementation can be planned. It does not mean an Expense workflow exists, its controls are tested, or the module is production-ready.

### Evidence index

- Expense schema precision migration: database/migrations/20260929_billing_workflow.sql
- Expense/Supplier/procurement/General Ledger permission constants: src/lib/permission-codes.ts
- Active/planned navigation: src/components/shell/navigation-config.ts
- Inventory supplier lookup and organization validation: src/modules/inventory/inventory.repository.ts and src/modules/inventory/inventory.service.ts
- Shared atomic audit writer: src/modules/audit/audit.writer.ts
- Fixed-decimal money helper: src/modules/billing/billing-money.mjs
- Billing scope: tests/reports/billing-overnight-final-result.md
- Synthetic Supplier fixture: tests/fixtures/main-system-replica.sql
