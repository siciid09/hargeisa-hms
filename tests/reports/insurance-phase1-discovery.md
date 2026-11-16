# Insurance Phase 1 Discovery

**Date:** 2026-09-29  
**Status:** Discovery complete; implementation follows.  
**Database:** Main HMS Supabase development/test project, project ref `urcwaqwiqsoiomqovxrf`; PostgreSQL 17.6. Preflight used the saved CA with chain and hostname verification enabled inside `BEGIN TRANSACTION READ ONLY` (`transaction_read_only=on`). No patient values or credentials were selected.

## Findings

- The repository contains Insurance permission constants for payers, patient coverage, claims, eligibility and preauthorization, but no Insurance service, API or `/insurance` page. There is no preauthorization table or external payer integration.
- Existing `hms.payers`, `hms.patient_coverages` and `hms.claims` are the Insurance foundation. They are empty in Hargeisa Group Hospital, Test Hospital and Test Hospital B. These will be extended, not duplicated.
- Existing coverage only has patient/payer, policy/member number, plan, dates, coverage percent, status and metadata. Existing claims only have patient/encounter/coverage/invoice, claim number, status, claimed/approved amounts, submission/response timestamps, rejection reason and metadata. No eligibility history or claim line table exists.
- Existing payer, coverage and claim constraints are validated primary/foreign keys only. The tables have only primary-key indexes, no RLS and no workflow or date/amount checks.
- The three organizations are present. The preflight found zero payer, policy, claim, encounter-charge, invoice-item, invoice, payment or payment-allocation rows in each. Coverage/payer organization mismatch, invalid coverage dates, claim/policy patient mismatch and claim/invoice tenant mismatch checks returned zero.
- No Insurance permission code exists in the live permission catalog. Existing Hargeisa roles include Administrator, Billing Officer, Cashier, Finance Manager, Senior Doctor, Laboratory Technician, Laboratory Verifier and Nurse. Test Hospital B has its own Administrator role. Existing user-role assignments were fingerprinted without exposing account identifiers.
- Existing main-database insurance tables all have RLS disabled. The implementation retains application-layer organization isolation and will not add RLS.

## Existing schema disposition

| Existing table | Disposition |
|---|---|
| `hms.payers` | Extend as the organization-scoped Insurance provider catalog; preserve the existing `active` vocabulary. |
| `hms.patient_coverages` | Extend as patient policies, with explicit organization, subscriber, priority and basic benefit fields. |
| `hms.claims` | Extend as claim headers and controlled workflow state, linked to existing policy and Billing invoice. |
| `hms.invoices`, `hms.invoice_items`, `hms.encounter_charges` | Reuse as Billing sources; no Billing balance or payment is created by Insurance. |
| `hms.payments`, `hms.payment_allocations` | Leave under Payments; Insurance creates no payment records. |
| Eligibility history and claim lines | Add only these missing Insurance-specific structures, tied to the existing policy/claim and Billing source rows. |

## Preflight evidence

| Check | Result |
|---|---|
| Configured Supabase URL and database login project ref | Match expected main project `urcwaqwiqsoiomqovxrf` |
| CA file | Readable; TLS chain and hostname verification enabled |
| Database identity | `postgres`, user `postgres`, PostgreSQL 17.6, read-only transaction on |
| Organizations | Hargeisa Group Hospital, Test Hospital, Test Hospital B |
| Existing provider / policy / claim rows | 0 / 0 / 0 across all three organizations |
| Relevant Billing / Payments rows | Charges, invoices, invoice items, payments and allocations all 0 across all three organizations |
| Invalid dates / cross-organization or patient links | 0 detected |
| Existing Insurance permissions | 0 |
| Existing RLS on payer / policy / claims | Disabled; retained disabled |

Role-permission fingerprints and assignment counts were recorded before migration. Full hashes and post-migration comparison belong in the implementation result. No writes occurred during discovery.
