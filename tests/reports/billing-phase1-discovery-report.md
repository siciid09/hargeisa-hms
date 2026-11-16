# Billing Phase 1 Discovery Report

**Audit date:** 2026-09-28  
**Scope:** Read-only repository and database discovery.  
**Overall readiness:** **NOT READY** for a functional Billing rollout. A substantial but empty financial schema exists in the main HMS database; the repository contains permission constants and one separate Laboratory catalog price, but no Billing/finance application module, APIs, or UI.  
**Database:** Main HMS Supabase project, project ref `urcwaqwiqsoiomqovxrf`. The user confirmed this project contains development/test data only.

## 1. Executive Summary

The database already has patient-account, charge-catalog, price-list, encounter-charge, invoice, payment, allocation, refund, payer, patient-coverage, claim, and expense tables. All 14 Billing/financial tables inspected contain zero rows in all three organizations. The financial foreign keys are validated, but the schema has no financial `CHECK` constraints, no direct audit triggers, and no Billing workflow code. Invoice and payment number uniqueness exists; source-charge and payment-allocation idempotency do not.

The repository has no Billing or Finance module directory, route, service, repository, component, test, or Billing migration. `permission-codes.ts` does define Billing and Insurance permission constants, but none of those finance permission codes exists in `hms.permissions`. No Cashier, Billing Officer, Accountant, Finance Manager, or Insurance role exists. `plannedNavigation` has a future FINANCE placeholder, while active navigation remains unchanged.

Clinical events have potentially billable source data: appointments, service requests, procedures, Laboratory orders/items, Radiology orders/studies, medication requests/dispenses, and inpatient admission/bed occupancy. None is linked to Billing by application code. The Laboratory test catalog is the only service catalog with a live price field; its price is mutable and is not snapshotted onto Laboratory orders. Pharmacy stock costs are procurement costs, not patient charges.

## 2. Current Billing Readiness

| Area | Classification | Evidence |
|---|---|---|
| Billing database model | PARTIAL | 14 empty, related financial tables already exist in `hms`. No corresponding DDL migration or complete schema fixture is committed. |
| Billing application/API | MISSING | No Billing/finance source module or finance routes found. |
| Billing UI | MISSING | No Billing page, patient account section, invoice/payment form, or finance dashboard found. |
| Permission vocabulary | PARTIAL | Local Billing permission constants exist, but the database permission catalog contains zero matching Billing/finance codes. |
| Operational financial data | MISSING | The inspected Billing/finance tables all contain zero rows. |
| Clinical service pricing | PARTIAL | `lab_test_catalog.price` exists; no other active service price was found in application workflows. |
| Audit and financial controls | NOT READY | Shared audit infrastructure is reusable, but no Billing write path uses it; financial statuses are text and there are no immutability controls. |

**Readiness classification: NOT READY.** The database foundation should be reconciled and hardened before implementation; existing tables should be reused rather than shadowed with another patient/invoice/payment model.

## 3. Existing Financial Tables

The following database structures were read from `hms` system catalogs. There are 191 `hms` base tables in total. All 14 tables below have zero rows across Hargeisa Group Hospital, Test Hospital, and Test Hospital B. Columns are listed by name; monetary fields are described in Sections 9–10. All listed foreign keys were validated. None of these tables has a check constraint. “Audit” refers only to the generic `audit_logs` entity fields; no finance table has an audit foreign key or finance audit trigger.

| Table | Columns | PK, foreign keys, uniqueness and indexes | Status / organization / audit |
|---|---|---|---|
| `charge_catalog` | `id, organization_id, code, name, category, department_id, default_price, taxable, active, metadata` | PK `id`; FKs `organization_id → organizations`, `department_id → departments`; unique `(organization_id, code)`; PK and organization/code indexes. | `active` boolean. Direct organization scope. No audit columns or trigger. |
| `encounter_charges` | `id, patient_id, encounter_id, charge_id, source_type, source_id, description, quantity, unit_price, discount_amount, tax_amount, total_amount, status, created_by, created_at` | PK `id`; FKs `patient_id → patients`, `encounter_id → encounters`, `charge_id → charge_catalog`, `created_by → app_users`; PK index only. No business unique or check constraint. | `status` text default `unbilled`; organization derived through patient/encounter. `source_id` is an unconstrained polymorphic UUID, with no source FK or deduplication key. `created_by` nullable. |
| `price_lists` | `id, organization_id, name, currency, effective_from, effective_to, active` | PK `id`; FK `organization_id → organizations`; PK index only. No org/name/date uniqueness or check. | `active` boolean. Direct organization scope. No version/history or audit fields. |
| `price_list_items` | `id, price_list_id, charge_id, price` | PK `id`; FKs `price_list_id → price_lists` (`ON DELETE CASCADE`), `charge_id → charge_catalog`; unique `(price_list_id, charge_id)`; PK and composite unique indexes. | Organization derived through price list; no constraint that the charge belongs to the same organization as the list. No audit fields. |
| `patient_accounts` | `id, organization_id, patient_id, account_number, status, currency, credit_limit, metadata` | PK `id`; FKs `organization_id → organizations`, `patient_id → patients`; unique `(organization_id, account_number)`; PK and account-number indexes. | `status` text default `active`. Direct organization and patient links; no balance, guarantor, or transaction ledger. No audit fields. |
| `invoices` | `id, organization_id, facility_id, patient_id, encounter_id, patient_account_id, invoice_number, invoice_date, due_date, currency, subtotal, discount_amount, tax_amount, total_amount, paid_amount, balance_amount, status, created_by, finalized_by, finalized_at, notes, metadata` | PK `id`; FKs to organization, facility, patient, encounter, patient account, creator and finalizer; unique `(organization_id, invoice_number)`; PK, patient/date and invoice-number indexes. No check constraints. | `status` text default `draft`; direct `organization_id`; patient, facility, encounter and account are nullable. No `admission_id`. Actor FKs nullable. Only trigger is `set_updated_at`; no audit/immutability trigger. |
| `invoice_items` | `id, invoice_id, encounter_charge_id, charge_id, description, quantity, unit_price, discount_amount, tax_amount, line_total` | PK `id`; FKs `invoice_id → invoices` (`ON DELETE CASCADE`), `encounter_charge_id → encounter_charges`, `charge_id → charge_catalog`; PK index only. No charge/source uniqueness or check. | Organization derives from invoice. No actor or audit fields. Deleting an invoice cascades to its items. |
| `payments` | `id, organization_id, facility_id, patient_id, invoice_id, payment_number, payment_method, provider_reference, currency, amount, status, received_by_user_id, paid_at, reversed_at, reversal_reason, metadata` | PK `id`; FKs to organization, facility, patient, invoice, and receiver; unique `(organization_id, payment_number)`; PK, patient/date and payment-number indexes. No provider-reference uniqueness or check. | `status` text default `completed`; direct organization, optional invoice link; `received_by_user_id` nullable. No receipt entity, audit, or immutability trigger. |
| `payment_allocations` | `id, payment_id, invoice_id, amount` | PK `id`; FKs `payment_id → payments` (`ON DELETE CASCADE`), `invoice_id → invoices`; PK index only. No unique `(payment_id, invoice_id)` or check. | Organization derives through payment/invoice. No actor/audit fields. Deleting a payment cascades to allocations. |
| `refunds` | `id, payment_id, patient_id, amount, reason, status, requested_by, approved_by, processed_by, requested_at, approved_at, processed_at` | PK `id`; FKs to payment, patient and requester/approver/processor; PK index only. No business uniqueness or check. | `status` text default `requested`; organization derives through payment/patient. Actor columns nullable. No refund-reversal record or audit trigger. |
| `payers` | `id, organization_id, name, payer_type, phone, email, address, active` | PK `id`; FK `organization_id → organizations`; PK index only. No unique business key. | `active` boolean. Direct organization scope. No audit fields. No payer rows exist; no contact values were read. |
| `patient_coverages` | `id, patient_id, payer_id, policy_number, member_number, plan_name, valid_from, valid_to, coverage_percent, status, metadata` | PK `id`; FKs `patient_id → patients`, `payer_id → payers`; PK index only. No uniqueness or check. | `status` text default `active`; organization derived through patient and payer. Coverage percentage is not database-constrained to 0–100. |
| `claims` | `id, patient_id, encounter_id, coverage_id, invoice_id, claim_number, status, claimed_amount, approved_amount, submitted_at, responded_at, rejection_reason, metadata` | PK `id`; FKs to patient, encounter, coverage and invoice; PK index only. No claim-number uniqueness or check. | `status` text default `draft`; organization derived through patient. No claim-item table, payer-responsibility split, actor fields or audit trigger. |
| `expenses` | `id, organization_id, facility_id, department_id, expense_number, category, description, supplier_id, currency, amount, expense_date, payment_method, reference_number, created_by, approved_by, approved_at, status, metadata` | PK `id`; FKs to organization, facility, department, supplier, creator and approver; PK index only. No expense-number unique or check. | `status` text default `recorded`; direct organization. Actor columns nullable. This is operating expense infrastructure, not patient Billing. |

Related procurement/cost structures exist separately: `purchase_orders`, `purchase_order_items`, `goods_receipts`, `goods_receipt_items`, `inventory_batches.unit_cost`, and `stock_transactions.unit_cost`. These represent purchasing/stock costs, not patient charges. Purchase orders and receipt tables are empty. No `general_ledger`, receivables, cash-drawer, receipt, exchange-rate, payment-method, guarantor, or dedicated write-off table was found.

## 4. Existing Financial APIs

No routes were found under `/api/v1/billing/*`, `/invoices/*`, `/payments/*`, `/charges/*`, `/accounts/*`, or `/insurance/*`. There is no Billing controller/service/repository. `/api/v1/discharges/*` is clinical discharge, not a financial endpoint. No API implements invoice, charge, payment, allocation, refund, claim, account-balance, price-list, expense, or ledger writes.

Two adjacent APIs may supply future integration data, but are not Billing APIs:

| API | Methods and permission | Scope, actor, validation, transaction and audit |
|---|---|---|
| `/api/v1/service-requests`, `/api/v1/service-requests/{serviceRequestId}` | GET/POST; GET/PATCH/DELETE. `service_requests.read/create/update/delete`. | Controller passes authenticated organization; service checks facility, patient, encounter/patient and staff/departments. Zod validates status text, dates and request fields; lists support bounded search pagination. `requestedByStaffId` is accepted from the body and only checked for same-organization membership, so it can misattribute a clinical requester within the tenant. No finance charge is created. No audit writer or explicit transaction wrapper was found in this module; DELETE exists. |
| `/api/v1/lab-test-catalog`, `/api/v1/lab-test-catalog/{labTestId}` | GET/POST; GET/PATCH/DELETE. `lab_test_catalog.read/create/update/delete`. | Organization and actor come from authenticated context; price validation accepts finite nonnegative JavaScript numbers. Create/update/delete use a repository transaction and same-transaction `writeAuditEvent`. Search accepts limit/offset. Price edits overwrite the catalog value; no price history or order price snapshot exists. |

## 5. Existing Financial UI

No Billing, invoice, payment, charge, patient-account, insurance, expense, or finance dashboard page/component was found. The active `hospitalNavigation` has no Finance item. `plannedNavigation` contains future FINANCE labels (`Billing`, `Payments`, `Insurance`, `Expenses`), but they are placeholders, not implemented pages. Navigation is frozen and was not changed.

## 6. Existing Patient-Account Infrastructure

`patient_accounts` is a minimal organization/patient account-number/status/currency/credit-limit row. It has no guarantor, responsible party, balance, transaction history, statement, aging, credit approval, or account closure workflow. `invoices.patient_account_id` can link to it. No patient-account API or UI exists. No Patient entity is duplicated or should be.

## 7. Existing Charge Infrastructure

`charge_catalog` is an organization-scoped service-charge catalog with code/name/category, optional department, numeric default price, taxable flag and active flag. `price_lists` and `price_list_items` provide effective dates and organization/currency context, but have no application services. `encounter_charges` can snapshot description, quantity, unit price, discounts, tax and total; it has `source_type/source_id`, but no source FK, unique event key, correction history, reversal reason, or application workflow. Its status is unrestricted text defaulting to `unbilled`. No charge is automatically or manually generated by an existing API. The only schema-level charge void support is a local permission constant; there is no void route/service or reversal table.

Potential charge-producing clinical records are encounters/appointments, service requests, completed procedures, completed Laboratory order items, performed Radiology studies, medication dispensing/administration, and inpatient bed/admission days. The project has not defined when a clinical event becomes billable. No pricing policy is inferred here.

## 8. Existing Invoice Infrastructure

`invoices` stores organization/facility, optional patient/encounter/account, unique organization invoice number, invoice and due dates, currency, subtotal/discount/tax/total/paid/balance, text status, creator/finalizer and notes. Status defaults to `draft`; finalization timestamp/actor columns suggest an issuance step, but no status enumeration, transition rules or workflow API exists. All invoice fields are currently absent from data because the table is empty.

`invoice_items` has invoice, optional encounter-charge/catalog charge, description, quantity, unit price, discount, tax and line total. These fields can preserve a price snapshot when a future invoice is created. There are no item-level history rows, immutable issued-invoice guard, amount checks, calculated-total enforcement, audit event, or safe credit-note workflow. Invoice deletion cascades to items.

## 9. Existing Payment Infrastructure

`payments` stores organization, optional facility/patient/direct invoice, organization-unique payment number, free-text payment method/provider reference, 3-character currency, amount, text status (default `completed`), receiver user and reversal timestamp/reason. `payment_allocations` can split payments across invoices, but has no unique payment/invoice pair, no allocation actor/time, and no amount checks. `refunds` stores payment/patient, amount/reason, text status (default `requested`), requested/approved/processed users and timestamps.

There are no rows in payments, allocations or refunds. There is no payment-method configuration table or enforced method enum, no receipt or cash-drawer table, no unique provider-reference constraint, and no idempotency key. No source references to Zaad or eDahab were found; no payment provider integration exists. Refund, reversal and allocation behavior cannot be inferred from defaults alone.

## 10. Existing Pricing and Financial Integrity

Amounts use PostgreSQL exact `numeric(14,2)` in charges, invoices, invoice items, payments, allocations, refunds, expenses, claims and list/catalog prices. Quantities are numeric without a fixed scale. Currency columns are `character(3)` and default to USD on invoices, payments, accounts, expenses, price lists and purchase orders. All three organizations currently have `default_currency='USD'`. The database can store per-record currencies but has no currency registry, exchange-rate table or conversion service. No billing data exists from which to infer currencies used in practice.

PostgreSQL `numeric` avoids database floating-point storage. No Billing calculation/rounding layer exists. The Laboratory catalog is the one priced clinical catalog (`lab_test_catalog.price numeric(14,2)`); its mapper converts the database decimal to a JavaScript `Number`, so it must not become a source for monetary arithmetic without a decimal-safe boundary and explicit rounding rule.

## 11. Existing Discounts and Taxes

Discount and tax snapshots exist as numeric amounts on encounter charges, invoice items and invoices; purchase orders also have discount/tax fields. `charge_catalog.taxable` is only a boolean. There is no discount entity, reason, code, authorization/approval, maximum, audit, tax-rate table, tax jurisdiction, or calculation policy. No records exist. Do not expose arbitrary discount percentages/amounts in a future API.

## 12. Existing Insurance Integration Points

The database has `payers`, patient-linked `patient_coverages` and `claims`. Coverage stores payer, free-text plan name, policy/member numbers, valid dates, coverage percent and status. Claims can point to patient, encounter, coverage and invoice and record claimed/approved amounts, status, submission/response dates and rejection reason. There is no separate insurance-plan/member table, claim-items table, authorization/preauthorization or eligibility record table, payer/member API, or Billing/Insurance UI. No payer/coverage/claim rows exist.

Keep Billing and Insurance separate. Billing should eventually record gross charges, invoice, cash/payment allocations and patient responsibility; a later Insurance module can manage coverage, eligibility, preauthorization and payer claim/responsibility. The current optional claim-to-invoice link is a future integration point, not a complete claims workflow.

## 13. Existing Pharmacy Billing Integration

`medications` is an organization catalog; `medication_requests` records orders; `medication_dispenses` records quantities, lots and dispensing; `medication_administrations` records MAR events. None has a patient sale price or invoice/charge reference. Inventory batch/stock unit costs are procurement costs. Current aggregates: Hargeisa has 3 medication catalog rows, 2 active requests, 1 completed dispense and 0 MAR rows; Test Hospital B has 3 catalog rows, 3 active requests, 1 completed dispense and 0 MAR rows; Test Hospital has none in those tables. Billing must not modify Pharmacy inventory or dispense logic. If medication charges are approved later, decide whether the billable event is issue/dispense or administration and snapshot the selected price separately.

## 14. Existing Laboratory Billing Integration

`lab_test_catalog` has one active Test Hospital B catalog row with a numeric price; its price value was not read. `lab_orders` reference service requests/patients/encounters and a catalog test. `lab_order_items` snapshots test code/name/specimen/reference/unit but not price. Current Test Hospital B aggregates are 2 orders (one `ordered`, one `completed`), 2 items (one `submitted`, one `completed`), 2 specimens (`collected`/`received`), 2 final results and 5 result analyte rows. Hargeisa has no Lab order/catalog rows in the inspected counts.

The lab catalog API can edit or delete a price and audits those catalog writes, but does not keep historical price versions. No catalog/order-to-charge or invoice relationship exists. Billing should later consume an explicitly completed/billable test item and preserve the price snapshot; do not modify Laboratory during Billing discovery or make Laboratory automatically create charges.

## 15. Existing Radiology Billing Integration

Radiology has one Test Hospital B imaging order (`ordered`), one study (`legacy_unclassified`) and one preliminary report. Imaging orders include `service_request_id`, patient/encounter, modality/status and direct organization ID. Studies and reports also carry organization/patient/encounter relations. No charge, catalog price, invoice or payment relation exists. No Hargeisa/Test Hospital imaging rows were found in the inspected aggregates. Use a future performed-study billing candidate with a verified source event; do not couple order creation to automatic charging.

## 16. Existing Admission Billing Integration

Admissions are patient/encounter-linked with admitted/discharged status. Test Hospital B has 4 admissions (1 admitted, 3 discharged), 3 discharges, 3 bed-assignment rows (1 active, 2 completed), and one ward/room/bed. Hargeisa and Test Hospital have no admissions/bed assignments in the inspected counts. Invoices have no `admission_id`; they can only link through nullable patient/encounter/facility/account. No ward daily rate, occupancy tariff, room rate or automatic daily billing exists. Do not add daily bed charges without an explicit hospital policy and effective-dated rate model.

## 17. Organization Isolation

There are three organizations: Hargeisa Group Hospital, Test Hospital, and Test Hospital B. Every inspected financial table has RLS disabled, consistent with the application-layer isolation model. Direct `organization_id` exists on charge catalog, price lists, patient accounts, payers, invoices, payments, expenses and purchase orders. Other records derive organization through patient, invoice, payment or price-list parent.

Foreign keys ensure referenced rows exist but are not composite tenant keys. For example, an invoice’s organization is not constrained to match its optional patient/facility/encounter/account; a payment allocation does not enforce matching payment/invoice organization; a price-list item does not enforce matching list/charge organization; and coverage does not enforce payer/patient organization equality. There are no financial rows, so the read-only cross-organization checks found zero existing mismatches. New Billing APIs must derive tenant from authenticated context and validate every linked entity within that organization; never trust body organization IDs. No RLS was added.

## 18. Audit Infrastructure

`hms.audit_logs` is a generic organization/user/patient/encounter/action/entity log. `writeAuditEvent(client, event)` resolves the authenticated application user to same-organization staff and writes within the caller’s transaction; this is the preferred atomic pattern. `recordAuditEvent` starts a separate transaction and should not be used after an already-committed financial write when atomicity is required. No Billing module uses either writer. Read-only aggregates found zero financial/invoice/charge/payment/refund/claim/coverage/expense/price/account/ledger audit rows. No audit trigger exists on financial tables; the only relevant trigger is invoice `updated_at` maintenance.

Future audit events should cover charge creation/reversal, invoice draft/issue/void/credit, price changes, discount approvals, payment receipt/allocation/reversal, refunds, claims handoff and write-offs. Keep financial text/PHI out of audit JSON unless required; actor and organization must be server-derived.

## 19. Existing Permissions

`src/lib/permission-codes.ts` defines constants for `price_lists`, `charge_catalog`, `price_list_items`, `patient_accounts`, `encounter_charges`, `invoices`, `invoice_items`, `payments`, `payment_allocations`, `refunds`, `payers`, `patient_coverages`, `claims`, `expenses`, `general_ledger`, `insurance_eligibility` and `insurance_preauthorization`. The constants include read/write/delete/void/finalize/reverse/approve/process/post operations.

The connected `hms.permissions` catalog contains **zero** of these finance permission codes, and no role has Billing permission assignments. These source constants are not an active authorization system until the permission catalog and controlled, organization-scoped role assignments are reconciled. No permission or role changes were made in this phase.

## 20. Existing Roles

The current role catalog contains six active roles: Hargeisa Administrator (4 active user-role assignments), Senior Doctor (0), Laboratory Technician (0), Laboratory Verifier (0), Nurse (0), and Test Hospital B Org B Administrator (1). Test Hospital has no role rows in the current role catalog. No Cashier, Billing Officer, Accountant, Finance Administrator/Manager, or Insurance role exists. No role was added or assigned during discovery.

## 21. Existing Financial Data Counts

| Financial table | Hargeisa | Test Hospital | Test Hospital B | Total |
|---|---:|---:|---:|---:|
| `charge_catalog` | 0 | 0 | 0 | 0 |
| `encounter_charges` | 0 | 0 | 0 | 0 |
| `price_lists` / `price_list_items` | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| `patient_accounts` | 0 | 0 | 0 | 0 |
| `invoices` / `invoice_items` | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| `payments` / `payment_allocations` | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| `refunds` | 0 | 0 | 0 | 0 |
| `payers` / `patient_coverages` / `claims` | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| `expenses` | 0 | 0 | 0 | 0 |

No amounts, invoice numbers, payment references, payer details or patient values were selected. Procurement purchase orders, receipts, suppliers, stock batches and stock transactions are also empty in the inspected aggregates.

## 22. Data-Integrity Findings

All 14 financial tables are empty. Read-only checks therefore returned zero existing duplicate invoice numbers, duplicate payment numbers/provider references, duplicate allocations, orphan invoices/items/payments/charges/allocations, negative/nonpositive amounts, invoice or item total mismatches, balance mismatches, overpayments/overallocations and cross-organization financial links. No invalid status values could be assessed because there are no financial rows; defaults do not establish valid workflow states. These zero findings describe an empty data set; they do not validate live workflow behavior. All 65 PK/FK/unique constraints on these financial tables are validated. There are zero financial `CHECK` constraints, so numeric/status invariants are not database-enforced. No repairs were made.

## 23. Security Findings

- No financial API exists, so there is no current app endpoint to exercise for 401/403 or to classify as an active HTTP vulnerability.
- Financial actor columns (`created_by`, `finalized_by`, `received_by_user_id`, refund actors) are nullable. Claims have no actor fields. Future code must derive actors from the authenticated context.
- Service-request creation/update accepts `requestedByStaffId` in the request body and checks same-organization membership, allowing same-tenant requester misattribution in this non-Billing source API. It also exposes DELETE and has no financial audit path; it should not be treated as an immutable charge event.
- Financial FKs are not tenant-composite and RLS is disabled. Application-layer checks will be the tenant security boundary.
- `invoice_items` cascade-deletes with invoices; payment allocations cascade-delete with payments. No immutable issued invoice/payment or correction history trigger exists.
- `encounter_charges.source_id`, payment provider references and allocation pairs lack idempotency/uniqueness guarantees.
- Text statuses are unrestricted. Monetary database fields are exact decimals, but no Billing application exists to enforce arithmetic/rounding, actor, amount, or state rules.
- No financial audit events or financial runtime tests exist.

## 24. Missing Functionality

Billing authorization catalog/role grants; charge-entry and reversal workflow; service price administration/history; charge-to-invoice workflow; draft/issue/void/credit lifecycle; reliable invoice numbering; payment capture and allocation; receipts; payment reversal/refund; discount/tax approval; patient responsibility/guarantor handling; aging/receivables; cash reconciliation; audit/event history; financial reports; authenticated APIs/UI; cross-organization and concurrency tests; and a tracked schema migration/reconciliation path. No finance-specific reporting API or dashboard was found. Future reporting candidates include daily revenue and payments, outstanding balances and invoice aging, and revenue by department, provider, service, pharmacy, laboratory, radiology and inpatient care, with discounts/refunds/write-offs.

## 25. Duplicate-System Risks

Do not create another Patient, Encounter, Admission, medication catalog, Laboratory catalog, Radiology order, or inventory/cost system. Reuse the empty `patient_accounts`, `charge_catalog`, `price_lists`, `encounter_charges`, `invoices`, `invoice_items`, `payments`, `payment_allocations`, `payers`, `patient_coverages`, `claims`, `refunds` and `expenses` after schema reconciliation. Do not treat purchase-order unit cost as sale price. Do not use free-text service requests or mutable Laboratory catalog prices as an immutable historical charge.

## 26. Recommended Billing Architecture

Build Billing as its own organization-scoped application module over the existing financial tables, after their actual schema is reconciled to repository migrations. Separate Billing (charges, invoices, payments, adjustments) from Insurance (coverage eligibility, authorizations, claims). Keep clinical modules as sources of candidate events; initially reconcile candidates into charges through an explicit review/work queue instead of coupling every clinical write to automatic charging. Use source-event idempotency and immutable monetary snapshots. Use PostgreSQL `numeric`/decimal-safe application handling throughout.

## 27. Recommended Workflow

1. Resolve authenticated user, active role and organization; validate facility, patient, encounter, admission and source-event scope.
2. Produce a tenant-scoped billable-candidate queue from approved clinical events; do not infer policy from current data.
3. A permitted Billing user confirms a candidate, selects an effective organization price list, and records a charge snapshot with a unique source-event key.
4. Group charges into a draft invoice; calculate subtotals/discount/tax using a documented rounding/currency rule.
5. Issue/finalize atomically, preserving the exact invoice and item snapshots. Correct via void/credit document, not destructive rewrite.
6. Record payments as immutable receipts; allocate atomically against same-organization, same-currency invoices with locking/idempotency; compute balance from allocations or reconcile stored totals.
7. Use separately approved refund/reversal and claim handoff workflows. Preserve every actor, reason and audit event.

## 28. Recommended Data Model

Reconcile and reuse existing entities. Add or harden only after requirements approval: service/source idempotency on encounter charges; a documented status/check model; append-only charge/invoice/payment/refund correction events; currency and tenant consistency; invoice-item/order/source links; effective-dated price revisions; payment-allocation uniqueness and balance invariants; and optional patient-account transaction/guarantor records if a signed-off workflow needs them. Add an admission reference only if an approved inpatient workflow needs an immutable admission linkage. Avoid an accounting general ledger until accounting/period-close requirements are specified. Keep separate Insurance claim/authorization lifecycle from patient Billing.

## 29. Recommended Permissions

Use the existing source permission groups only after adding/reconciling them to the DB catalog. Recommend distinct read, catalog/pricing, charge create/void, invoice draft/issue/void-credit, payment receive/allocate/reverse, refund request/approve/process, discount approve, claim handoff, expense, and report permissions. Administrator should receive the approved full Billing set by explicit organization role assignment, following the project’s Nursing convention. Future Cashier should receive payment/receipt permissions without pricing/discount configuration; Billing Officer should manage charges/invoices; Finance Manager should approve discounts/refunds/write-offs; Accountant should receive reconciled reporting/period close. These are recommendations, not current roles. Keep Insurance grants separate.

## 30. Recommended Audit Events

Audit charge created/voided/reversed; price-list and charge-catalog changes; invoice drafted/issued/voided/credited; discount/tax adjustment requested/approved; payment received/allocated/unallocated/reversed; receipt issued; refund requested/approved/processed; write-off approved/posted; claim submitted/accepted/rejected and patient/payer allocation changes. Write the financial change and audit event in one transaction. Resolve actor and organization from authenticated context. Store minimal old/new monetary state plus reason/request ID; avoid patient values beyond required references.

## 31. Recommended APIs

Add organization-scoped APIs only after workflow/RBAC approval: charge-candidate queue/confirmation, charge correction/void, price-list/catalog administration, invoice draft/items/finalize/void-credit/history, payment receipt/allocation/reversal/receipt, refund request/approval/process, account statement/balance, and later payer/coverage/claim integration in a distinct Insurance API. Use bounded pagination, explicit action endpoints and idempotency keys. Never accept caller-selected organization or actor IDs. Do not add these APIs in Phase 1.

## 32. Recommended UI

Future Billing workspace should include a charge-candidate review queue, patient/encounter financial summary, draft and issued invoice view, price-list administration, payment intake/allocation/receipt, refund approvals and aging/reconciliation views behind specific permissions. Keep patient clinical content out of Billing except the minimum service context needed. Use explicit currency, decimal-safe totals, state/history, actor/time and correction reason. Do not add navigation in this discovery phase.

## 33. Recommended Tests

Add database-backed and authenticated tests for 401/403, role boundaries, cross-organization linked entities, actor/organization spoofing, body amount validation, tenant composite invariants, invoice lifecycle/concurrency, total/rounding/currency, historical price snapshots, duplicate source-charge, duplicate payment/provider reference, allocation caps, overpayment prevention, refunds/reversals, cascades/immutability, audit atomicity, and current inventory/Laboratory/Radiology/Admission regressions. No Billing, Finance, invoice or payment tests exist. The repository does contain general authenticated-security and Laboratory RBAC integration tests; they are not Billing coverage. No tests were run in this discovery-only phase.

## 34. Migration Strategy

The eight tracked migrations cover Pharmacy Inventory, Laboratory, Nursing and Radiology; no Billing/finance table-creation migration exists. The committed main-system fixture also has no financial table definitions. These tables therefore have no repository-tracked provenance in this inspection. Before implementation, capture/reconcile a sanitized schema snapshot, identify drift and exact live constraints, then write additive guarded migrations. Existing financial tables are empty, but that does not justify destructive reset or unguarded schema assumptions. Keep schema changes, permission catalog additions and role assignments separate. No migration or permission write was performed here.

## 35. Production Safety Assessment

The connection target was read from `.env.local` without printing it; its project ref matched `SUPABASE_URL` (`urcwaqwiqsoiomqovxrf`). PostgreSQL identity was verified as database `postgres`, user `postgres`, PostgreSQL 17.6, with `transaction_read_only=on`. The trusted `.local-certs/prod-ca-2021.crt` was used with certificate/hostname verification enabled. The three-organization inventory was preserved. All database discovery ran in read-only transactions. No source/database/environment/navigation/RLS/role/permission or patient data was changed. No credentials or PHI appear in this report.

## 36. Explicitly Not Built

No Billing UI/API/services, invoice/payment/charge workflows, Insurance functionality, Expense/Procurement additions, reports/analytics, navigation, migrations, permission seeds/grants, roles, users, RLS, automatic clinical charging, pricing policy, daily bed charges, payment provider integration, or audit changes were implemented.

## 37. Final Readiness Classification

**NOT READY.** A useful but entirely empty financial schema exists. The most important blockers are the absence of Billing APIs/services/UI, zero finance permission catalog entries and role grants, no recorded financial data/workflow to validate, no tracked migration provenance, and missing tenant-composite, status, amount, immutability and audit controls. The schema should be reconciled and the hospital’s charge/pricing/payment/insurance responsibilities agreed before Billing implementation begins. Discovery is complete; no other module was started.

## Evidence Index

- Permission vocabulary: [`permission-codes.ts`](../../src/lib/permission-codes.ts)
- Active/planned navigation: [`navigation-config.ts`](../../src/components/shell/navigation-config.ts)
- Audit writer: [`audit.writer.ts`](../../src/modules/audit/audit.writer.ts)
- Service-request API/controller/service/repository: `src/app/api/v1/service-requests`, `src/modules/service-requests`
- Priced Laboratory catalog API/service/repository/validation: `src/app/api/v1/lab-test-catalog`, `src/modules/lab-test-catalog`
- Clinical sources: `src/modules/appointments`, `encounters`, `admissions`, `service-requests`, `procedures`, `lab-orders`, `lab-test-catalog`, `specimens`, `lab-results`, `imaging-orders`, `imaging-studies`, `imaging-reports`, `medications`, `medication-requests`, `medication-dispenses`, `medication-administrations`, `bed-assignments`, `beds`, `wards`
- Migration inventory: `database/migrations` (no Billing/finance DDL)

