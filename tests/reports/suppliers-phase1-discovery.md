# Suppliers Phase 1 Discovery

**Date:** 2026-09-29  
**Status:** Discovery complete; safe to proceed with additive implementation.  
**Scope:** Focused source and database inspection only. No database, application, navigation, environment, or role changes were made during discovery.

## Summary

The existing `hms.suppliers` table is the correct Supplier directory foundation. It is empty in all three organizations and already has the expected contact and status fields. There is no Supplier CRUD service, API, UI, audit workflow, or Supplier permission catalog entry. Inventory uses Supplier lookup and organization checks; Expenses now references Suppliers through a tenant-safe composite FK and only offers active Suppliers for new Expenses. Purchase Orders and Goods Receipts also reference Suppliers, but their tables are empty and no Procurement workflow is in scope.

The main HMS database identity was verified against `SUPABASE_URL` and `DATABASE_URL`: project `urcwaqwiqsoiomqovxrf`, database `postgres`, user `postgres`, PostgreSQL 17.6, and `transaction_read_only=on`. TLS used the saved trusted CA with certificate and hostname verification enabled. The inspected Supplier-related tables have RLS disabled. No patient-level values, credentials, or connection strings were selected or reported.

## Repository findings

| Area | Finding |
|---|---|
| Supplier schema/API/service/repository/validation/UI | No Supplier management implementation found. |
| Permission constants | `suppliers.read`, `suppliers.create`, `suppliers.update`, and `suppliers.delete` already exist in `src/lib/permission-codes.ts`. |
| Permission catalog and role grants | No `suppliers.*` rows in `hms.permissions`; no Supplier role grants were found in the captured role fingerprints. |
| Inventory integration | Inventory repository returns tenant-scoped Supplier lookups and validates Supplier organization on writes. Current lookup and validation do not filter inactive Suppliers. |
| Expenses integration | Expenses lookup and draft validation require `status='active'`; historical Expense joins remain tenant-scoped. |
| Procurement | Purchase Order and Goods Receipt tables exist; no Supplier/Procurement app workflow is present in the searched repository. Procurement remains out of scope. |
| Audit | No Supplier audit calls or dedicated Supplier audit table found. Reuse the shared `hms.audit_logs` writer. |
| Tests and migrations | No Supplier-specific tests or workflow migration found. Existing Expenses migration added a composite organization/Supplier key and tenant FK. |
| Navigation | Existing planned navigation mentions Suppliers; navigation is frozen and must remain unchanged. |

The only discovered application references are the permission constants, Inventory lookup/validation, Expenses lookup/validation, and their existing Supplier ID relationships. `asset-maintenance.vendor_name` is free text and is not a Supplier FK; it will not be rewritten or migrated.

## Database baseline

`hms.suppliers` contains these columns: `id uuid` (PK/default UUID), `organization_id uuid NOT NULL`, `code text NULL`, `name text NOT NULL`, `contact_person text NULL`, `phone text NULL`, `email text NULL`, `address text NULL`, `tax_number text NULL`, `status text NOT NULL DEFAULT 'active'`, and `metadata jsonb NOT NULL DEFAULT '{}'`. It has a validated organization FK and primary key, plus indexes on `id` and `(organization_id,id)`; there is no code/name uniqueness, status check, lifecycle audit, timestamps, or actor columns. There are no Supplier triggers. RLS is disabled.

| Organization | Suppliers | Active | Inactive | Other/missing status |
|---|---:|---:|---:|---:|
| Hargeisa Group Hospital | 0 | 0 | 0 | 0 |
| Test Hospital | 0 | 0 | 0 | 0 |
| Test Hospital B | 0 | 0 | 0 | 0 |

| Referencing table | Rows | Supplier references | Existing relationship |
|---|---:|---:|---|
| `expenses` | 0 | 0 | Normal FK plus validated composite `(organization_id,supplier_id)` tenant FK |
| `inventory_batches` | 0 | 0 | Validated `supplier_id` FK; tenant is derived from the inventory item |
| `purchase_orders` | 0 | 0 | Validated `supplier_id` FK; table has `organization_id` |
| `goods_receipts` | 0 | 0 | Validated `supplier_id` FK; location supplies organization context |
| `purchase_order_items` | 0 | n/a | No direct Supplier FK; references Purchase Orders and Inventory items |
| `goods_receipt_items` | 0 | n/a | No direct Supplier FK; references receipt, item, and optional batch |

All inspected constraints are validated. Since the Supplier and reference tables are empty, orphan, cross-organization, and invalid-status checks returned zero but are vacuous for existing business rows. Existing foreign keys use restrictive default deletion behavior; none cascade-delete Suppliers or Supplier history. The separate asset-maintenance aggregate remains one `scheduled` row in Test Hospital B.

## RBAC baseline

There are no Supplier permission catalog rows. The existing role-permission fingerprints captured before any work are:

| Organization | Role | Fingerprint |
|---|---|---|
| Hargeisa | Administrator | `b81ffcecd5b5541fafda07b1c4a1d3ba` |
| Hargeisa | Billing Officer | `5068ff9834a712570e19b2427486d592` |
| Hargeisa | Cashier | `0dcef5b2553916675ff570f86535a5af` |
| Hargeisa | Finance Manager | `fa536b18e09767a10275379fbddf8b56` |
| Hargeisa | Laboratory Technician | `a4d6aa7fd0639d892daa664cc0c6219d` |
| Hargeisa | Laboratory Verifier | `f8cbf1234a90ce282e438bc60003bcfe` |
| Hargeisa | Nurse | `d5e167cc268b7a91171d1e17ac2ac6b1` |
| Hargeisa | Senior Doctor | `e61fdb59bd7e73f3832a3cc2faabd3e8` |
| Test Hospital B | Org B Administrator | `e9b91717d35e4f88bedcc91fbcd1bd64` |

The existing five user-role assignments have fingerprint `b2fc094363c016a983bb62b560997c43`. These are the comparison baseline for the separate Supplier RBAC migration. The RBAC snapshot returned no role belonging to Test Hospital; all three organizations are still preserved and included in data checks.

## Safe implementation decisions

1. Reuse `hms.suppliers`; do not add a Vendor or parallel Supplier table.
2. Add only justified timestamps/actor fields, status validation, normalized organization-scoped code/name uniqueness, supporting indexes, and an updated-at trigger. Keep existing contact columns and use existing metadata for notes.
3. Resolve organization from authenticated context and actor from the current application user/staff mapping; reject body-supplied tenant and actor fields.
4. Implement create, draft-safe update, list, detail, and explicit activate/deactivate actions. Do not physically delete Suppliers; preserve history and use deactivation. Existing `suppliers.delete` remains ungranted and unused.
5. Audit create/update/activate/deactivate atomically through the shared audit writer.
6. Grant least-privilege Supplier permissions only to existing Hargeisa Administrator, Finance Manager, Billing Officer, and Cashier roles. Leave clinical roles, other organizations, and user-role assignments unchanged.
7. Make Inventory reject inactive Suppliers for new assignments while keeping historical batch references visible; Expenses already enforces active Supplier use. Do not implement Procurement.
8. Keep application-layer organization isolation, do not add RLS, and leave navigation frozen.

## Baseline and preservation checks

- Database project reference in both URLs: `urcwaqwiqsoiomqovxrf`.
- Three organizations present: Hargeisa Group Hospital, Test Hospital, Test Hospital B.
- Supplier count: zero across all three organizations.
- Purchase Orders, PO items, Goods Receipts, receipt items, Inventory batches, and Expenses: zero rows.
- Supplier references, Supplier relationship mismatches, and Supplier permission catalog entries: zero.
- RLS remains disabled on the inspected tables.
- No writes, role changes, test fixtures, environment changes, or navigation changes were made during discovery.

**Conclusion:** The current empty Supplier table is safe to harden additively. No destructive repair or unresolved policy decision is required to proceed with the directory-only module.
