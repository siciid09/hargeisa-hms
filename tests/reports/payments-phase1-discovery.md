# PAYMENTS PHASE 1 DISCOVERY

**Date:** 2026-09-29  
**Status:** PASS — read-only discovery completed.  
**Scope:** Payments as the payment layer of the existing Billing module. No database, role, navigation, environment, or unrelated source changes were made during discovery.

## Target and safety

- Main HMS Supabase project ref was verified as `urcwaqwiqsoiomqovxrf`; `SUPABASE_URL` and `DATABASE_URL` matched. The CA file `.local-certs/prod-ca-2021.crt` was readable, and PostgreSQL TLS certificate and hostname verification remained enabled.
- A `BEGIN TRANSACTION READ ONLY` check returned database `postgres`, user `postgres`, PostgreSQL 17.6, and `transaction_read_only=on`.
- The database contains Hargeisa Group Hospital, Test Hospital, and Test Hospital B. This is the established main HMS development/test database.

## Existing Billing architecture

Billing already implements patient accounts, the service/charge catalog, effective price lists, encounter charges, invoice drafts/items and controlled issue/void/correct actions, payment intake, allocations, reversals, refund request/approval/rejection/processing, audit, role permissions, and printable receipts. Payment workflows already use `hms.payments`, `hms.payment_allocations`, and `hms.refunds`.

Payment routes are already provided under `/api/v1/billing/payments` and `/api/v1/billing/refunds`. The Billing workspace already had a Payments tab with intake, allocation, receipt, reversal and refund controls. Therefore Payments must extend Billing and must not add a second payment, invoice, account, allocation, or receipt store.

## Existing financial-table map

The 14 financial tables inventoried before Billing implementation are reused: `patient_accounts`, `charge_catalog`, `price_lists`, `price_list_items`, `encounter_charges`, `invoices`, `invoice_items`, `payments`, `payment_allocations`, `refunds`, `payers`, `patient_coverages`, `claims`, and `expenses`.

Billing already added `billing_discounts` and `billing_number_sequences`; both are present and reused. There is no `receipts` table. A printable receipt is derived from an existing payment, its account, allocations, and refund history. No duplicate receipt table or payment record is justified.

## Payment schema and current data

The live schema has fixed-precision monetary fields, organization-scoped payment numbering, method/status checks, same-organization relationship constraints, and indexes for idempotency, duplicate provider references, allocation idempotency/uniqueness, and refund idempotency. Relevant constraints are validated. The tables are protected by application-layer organization checks; RLS is disabled as required.

Payments, payment allocations, refunds, invoices, invoice items, patient accounts, charges, and the other inventoried financial tables were empty across all three organizations at preflight. The Billing database integration suite later confirmed its temporary synthetic workflow left persistent financial and audit tables empty. Consequently, live-row consistency and status checks are vacuous; workflow confidence comes from the existing database tests and source controls.

## Existing payment rules and roles

- Payment methods: `cash`, `card`, `bank_transfer`, `mobile_money`, `other`.
- Payment statuses: `completed`, `reversed`; finalized payment fields are not exposed for ordinary update.
- Allocations are explicit, immutable records. Payment and invoice row locks plus transaction-scoped validation protect available payment and invoice balances.
- Refund lifecycle: `requested` → `approved` → `processed`, with a reasoned `rejected` path. Refund requests reserve amounts against allocations; processing adjusts invoice paid/balance values without deleting or rewriting the original payment.
- Existing permission codes are `billing.payments.{read,create,allocate,reverse}` and `billing.refunds.{read,create,approve,process}`. Hargeisa Administrator has all eight; Cashier has read/create/allocate and refund read/request only; Finance Manager has payment read/reverse and refund read/approve/process. Billing Officer and clinical roles have no payment/refund permissions. Test Hospital B has no payment/refund grants.
- No new role or permission is required. No production or unrelated organization role change is justified.

## Discovery conclusion

**Reuse the existing Billing payment model and API.** The implementation gap was a direct `/payments` workspace, patient/account lookup in payment intake, improved payment search/list detail and metrics, and a printable receipt that includes its own stable receipt number plus payment/account/receiver details. The receipt number can safely derive from the organization-unique payment number; it does not need another sequence or table.

**Migration decision:** no Payments schema migration and no Payments RBAC migration are needed. Existing Billing schema and grants already provide the necessary foundation.

## Remaining verification limits

- No safe authenticated browser session exists; authenticated role-matrix, actor-spoofing and tenant-denial HTTP tests cannot be claimed.
- The database has no existing payment/refund rows. The existing Billing integration runs synthetic finance checks in a transaction and rolls them back; concurrent race stress was not performed.