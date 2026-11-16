# Procurement Phase 1 — Read-Only Discovery

**Date:** 2026-09-29  
**Discovery result:** **READY FOR ADDITIVE IMPLEMENTATION**  
**Target:** Existing main HMS development/test project `urcwaqwiqsoiomqovxrf`  
**Database actions:** Read only; every database query ran in `BEGIN TRANSACTION READ ONLY` and rolled back. No Procurement writes or migrations were performed during discovery.

## Executive summary

The main HMS project and Supabase URL match the expected project ref. PostgreSQL identity is database `postgres`, user `postgres`, PostgreSQL 17.6. The configured CA file was readable, TLS chain verification and hostname validation were enabled, and `transaction_read_only` returned `on`.

The repository has no Procurement service, repository, API routes, UI, workflow migration, or Procurement tests. The database already has Supplier, Purchase Order, Purchase Order Item, Goods Receipt, and Goods Receipt Item tables. They currently have no rows in Hargeisa Group Hospital, Test Hospital, or Test Hospital B. No Procurement permission catalog entries or grants exist. Existing role-permission fingerprints and the user-role fingerprint were recorded for the later RBAC migration.

The empty tables make an additive workflow migration safe. No destructive repair or existing business-row conversion is needed. Relationship mismatch queries returned zero, but those results are vacuous because the Procurement tables are empty.

## Repository findings

| Area | Finding |
|---|---|
| Procurement module | No Purchase Order/Goods Receipt application services or repositories found. |
| API | No Procurement or Purchase Order/Goods Receipt API routes found. |
| UI | No `/procurement` route or Procurement workspace found. |
| Existing permission constants | Stale constants exist for Purchase Orders, Purchase Order Items, Goods Receipts, and Goods Receipt Items. Database catalog currently has no Procurement permission entries. The implementation must add only the needed current workflow permissions, not blindly assume these constants are seeded. |
| Supplier | Supplier module is complete and reused. Current Supplier rows are zero across the three organizations. Existing PO and Goods Receipt Supplier references remain tenant checked by the Supplier migration. |
| Inventory receiving | `inventory.stock.service.ts` already implements `RECEIVE`, stock-balance locking/update, stock transaction insertion, and same-transaction audit. Its public receive service owns a separate transaction, so atomic Procurement posting needs a transaction-aware Inventory helper that can be called inside the Procurement transaction. |
| Inventory scope | Existing Hargeisa Inventory permissions are assigned only to Administrator; no distinct Inventory/receiving role exists. |
| Audit | Reuse `hms.audit_logs` and `writeAuditEvent` from `src/modules/audit/audit.writer.ts`. No Procurement-specific audit system exists. |
| Expenses/Billing | Expenses remains operating-expense workflow. No automatic Expense or patient Billing integration will be added for Purchase Orders or receipts. |
| Navigation/RLS | Navigation is frozen. RLS remains disabled; tenant isolation stays in application checks and additive database constraints/triggers. |

## Existing database objects and mapping

| Table | Current shape / relationship | Rows | Discovery decision |
|---|---|---:|---|
| `hms.suppliers` | Existing Supplier directory; organization/status, normalized unique name/code, timestamps and actor columns were added by the completed Supplier phase. | 0 | Reuse unchanged except its existing active-state and tenant relationship protections. |
| `hms.purchase_orders` | `id`, `organization_id`, optional `facility_id`, required `supplier_id`, `po_number`, text `status` default `draft`, `ordered_at`, `expected_at`, `currency`, numeric `subtotal`, `discount_amount`, `tax_amount`, `total_amount`, `created_by`, `approved_by`, `approved_at`, `notes`. Organization/PO number is already unique. Supplier has both FK and composite organization/Supplier FK. No department, submit/reject/cancel history, updated timestamp, workflow checks, or application workflow exists. | 0 | Reuse and add only lifecycle, actor/history, department, audit-supporting and tenant-safe fields/constraints. Keep the existing organization-scoped PO-number unique key. |
| `hms.purchase_order_items` | `id`, `purchase_order_id`, `item_id`, numeric `quantity`, `unit_cost`, `discount_amount`, `tax_amount`, `line_total`; FKs to PO and Inventory item. Only the PK index was found. | 0 | Reuse; add receipt progress and immutable item/unit snapshots plus validated tenant/item constraints and query indexes. |
| `hms.goods_receipts` | `id`, optional `purchase_order_id`, optional `supplier_id`, required `inventory_location_id`, `receipt_number`, optional `received_by_user_id`, `received_at`, optional supplier invoice and notes. Has FKs to PO, Supplier, location, app user. No organization or status column, no receipt-number unique key, no created/posted/cancel workflow. | 0 | Reuse; add organization and draft/posted/cancel lifecycle, actor fields and organization-scoped receipt number. New Procurement receipts will require an approved PO and use its Supplier. |
| `hms.goods_receipt_items` | `id`, `goods_receipt_id`, `item_id`, optional `batch_id`, numeric `quantity_received`, `quantity_rejected`, optional `unit_cost`, rejection reason. FKs to receipt, Inventory item and batch; receipt FK currently cascades on parent deletion. No PO-item reference or tenant-aware relationship. | 0 | Reuse; add required PO-item linkage, tenant relationship checks, accepted/remaining progress constraints and indexes. Posted receipts will not be deletable. |
| `hms.inventory_items` | Organization-scoped catalog, unit of measure, active flag, batch/expiry tracking booleans and optional medication reference. | 1 Hargeisa; 0 elsewhere | Reuse; no changes to existing item data. |
| `hms.inventory_locations` | Facility-scoped active location; optional department/location links. | 0 | Reuse and validate destination location against PO organization/facility. |
| `hms.inventory_batches` | Item/Supplier, batch/lot, manufacture/expiry, numeric unit cost; Supplier migration enforces tenant and active assignment for new links. | 0 | Reuse only where item configuration requires batch/expiry tracking. |
| `hms.stock_balances` | Item/location/optional batch unique balance with nonnegative and reservation constraints. | 0 | Reuse exclusively through the Inventory stock service; Procurement will not issue raw stock-balance updates. |
| `hms.stock_transactions` | `RECEIVE` is already an allowed type, alongside existing transfer/adjustment/dispense types. Stock rows carry item, optional batch, destination, numeric quantity/cost, reference and authenticated app-user actor. | 0 | Reuse the existing `RECEIVE` transaction convention and Inventory audit behavior. |
| `hms.stock_requisitions` / items | Separate internal stock requests; they use department and Inventory locations, not vendor Purchase Orders. | 0 | Leave unchanged; no third requisition workflow or duplicate stock system. |
| `hms.expenses` | Separate organization-scoped operating expense workflow; Supplier composite tenant FK exists. | 0 | No automatic Expense creation from PO or receipt. |
| `hms.facilities`, `departments`, `staff` | Existing organization/facility/department/staff anchors. Composite facility/department relationships are available for tenant validation. | See main database, no identities selected | Reuse as scope references; never accept organization or actor values from client input. |

All inspected existing constraints were validated. RLS was disabled on Procurement, Supplier, Inventory, Expense, facility, department and staff tables. Existing Inventory transaction constraints allow `RECEIVE` only with a destination location and positive quantity. No rows meant there were no observed existing invalid statuses, orphans, or cross-organization Procurement relationships; these integrity checks are vacuous for existing rows.

## Read-only row-count baseline

| Organization | Suppliers | POs | PO items | Goods receipts | Receipt items | Inventory items | Inventory locations | Batches | Balances | Stock transactions | Requisitions/items | Expenses |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Hargeisa Group Hospital | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 / 0 | 0 |
| Test Hospital | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 / 0 | 0 |
| Test Hospital B | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 / 0 | 0 |

No Supplier, PO, receipt, stock transaction, stock balance, or Expense records were selected. The existing Hargeisa Inventory item was counted, not read by name or contents. The three-organization set was confirmed as Hargeisa Group Hospital, Test Hospital, and Test Hospital B.

## Current Procurement permission and role baseline

No permission code matching `purchase_orders.%`, `purchase_order_items.%`, `goods_receipts.%`, or `goods_receipt_items.%` exists in `hms.permissions`. No Procurement grants exist.

Existing relevant roles are Hargeisa `admin`, `finance-manager`, `billing-officer`, `cashier`, `doctor`, `laboratory-technician`, `laboratory-verifier`, `nurse`; and Test Hospital B `b-admin`. No Test Hospital role was present in the role snapshot. The only existing role with Inventory item/location/batch/stock permissions is Hargeisa `admin`; no operational Inventory/receiving role exists. No role or user-role assignment was changed.

The post-Supplier, pre-Procurement role fingerprints are the migration baseline:

| Organization / role | Permission fingerprint | Permission count |
|---|---|---:|
| Hargeisa / admin | `6fccb2520139007ed71969b26bfb688f` | 189 |
| Hargeisa / billing-officer | `61a6c07a52595cb1ffc873c5fa9daeb7` | 32 |
| Hargeisa / cashier | `5caecfcc0935af2d2d6161d07130ba58` | 11 |
| Hargeisa / doctor | `e61fdb59bd7e73f3832a3cc2faabd3e8` | 16 |
| Hargeisa / finance-manager | `731ba7fa0ceefa8ce71f5aa5afa9d3d1` | 42 |
| Hargeisa / laboratory-technician | `a4d6aa7fd0639d892daa664cc0c6219d` | 2 |
| Hargeisa / laboratory-verifier | `f8cbf1234a90ce282e438bc60003bcfe` | 3 |
| Hargeisa / nurse | `d5e167cc268b7a91171d1e17ac2ac6b1` | 41 |
| Test Hospital B / b-admin | `e9b91717d35e4f88bedcc91fbcd1bd64` | 210 |

Existing user-role assignments: 5 rows; fingerprint `b2fc094363c016a983bb62b560997c43`.

### Proposed least-privilege role mapping

- **Hargeisa Administrator:** full Procurement and Goods Receipt access. This is the only existing Hargeisa role with Inventory permissions and stock-receiving capability.
- **Hargeisa Finance Manager:** Purchase Order read/create/update/submit/approve/reject/cancel and Goods Receipt read. No receiving mutation permission is assigned because no existing operational/Inventory role is present.
- **Billing Officer, Cashier, clinical roles:** no Procurement grants; their work does not justify procurement mutation or receipt posting.
- **Test Hospital and Test Hospital B roles:** no Procurement grants. Test Hospital B permission fingerprint is an explicit preservation check.

The Procurement permission catalog will use the seven PO workflow permissions (`read`, `create`, `update`, `submit`, `approve`, `reject`, `cancel`) and Goods Receipt permissions (`read`, `create`, `update`, `post`, `cancel`). The extra Goods Receipt update permission protects the requested draft `PATCH` route. No separate item CRUD permissions are necessary because PO/receipt actions own their line items.

## Implementation decisions from discovery

1. Reuse all five existing tables; do not create duplicate Supplier, Purchase Order, receipt, or stock tables.
2. Preserve the existing `RECEIVE` stock transaction type and route stock posting through a transaction-aware Inventory service helper.
3. Keep PO, PO items, receipt, receipt items, stock balance update, stock transaction, PO progress, and audit in a single database transaction when posting a receipt.
4. Serialize receipt posting by locking the Purchase Order and receipt/item rows; rely on a database uniqueness constraint for per-organization numbering and duplicate-post protection.
5. Use database `numeric` arithmetic for line and PO totals; do not calculate authoritative currency with JavaScript floating point.
6. Use additive schema migration and a separate RBAC migration, both guarded against unexpected organizations, existing row counts, permission fingerprints, and user-role changes. Do not add RLS.
7. Draft receipts may be cancelled without stock effects. Posted-receipt reversal is not supported unless Inventory gains explicit balanced reversal semantics; the current Inventory type/check constraints expose no such reversal. Posted receipts will therefore be immutable and non-deletable.
8. Keep Billing, Expenses, Pharmacy prescribing, and clinical workflows separate. Do not update navigation.

## Discovery conclusion

**PASS — safe additive implementation may proceed.** Identity/TLS verification passed, all three organizations were present, Procurement tables were empty, Supplier/Inventory relationships showed no mismatch, no Procurement permission rows existed, no unexpected data required repair, and no destructive operation is needed. Authenticated runtime verification will require an existing safe session; no user should be created merely to claim that verification.
