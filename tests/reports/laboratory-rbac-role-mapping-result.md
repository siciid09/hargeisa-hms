# Laboratory RBAC Role Mapping Test

- Result: **A - RBAC mapping validated in disposable environment**
- Generated: 2026-09-27T00:28:06.236Z
- Environment: disposable project kncrcyvzyqyzgcsdaoeh
- Database identity: **postgres as postgres, PostgreSQL 17.6 on aarch64-unknown-linux-gnu**; transaction_read_only: **on**
- Verified TLS: **yes**
- Production accessed or modified: **no**
- Dedicated workflow grants before/after: **0/6**
- Full role-permission snapshot rows before/after: **55/61**
- Exact permission diff: **six proposed grants added, no other additions/removals**

| Permission | Proposed Role | Reason | Authorized Test | Unauthorized Test | Result |
|---|---|---|---|---|---|
| `lab_orders.submit` | Senior Doctor (organization-scoped; fixture code senior_doctor) | The Senior Doctor owns clinical authorization to submit a drafted Laboratory order. Keep order submission separate from administrative CRUD and laboratory processing. Excluded: Administrator, Doctor, Nurse, Laboratory Technician, Laboratory Verifier, Unauthorized user. | senior_doctor: HTTP 200 | doctor: HTTP 403 | PASS |
| `specimens.process` | Laboratory Technician (organization-scoped) | Processing a received specimen is a Laboratory bench operation assigned to Laboratory staff. Excluded: Administrator, Senior Doctor, Doctor, Nurse, Laboratory Verifier, Unauthorized user. | lab_technician: HTTP 200 | lab_verifier: HTTP 403 | PASS |
| `specimens.reject` | Laboratory Technician (organization-scoped) | Rejecting a specimen with a recorded reason is a Laboratory handling operation. Excluded: Administrator, Senior Doctor, Doctor, Nurse, Laboratory Verifier, Unauthorized user. | lab_technician: HTTP 200 | lab_verifier: HTTP 403 | PASS |
| `lab_results.verify` | Laboratory Verifier (organization-scoped) | Final verification is a separate review step assigned to the Laboratory Verifier. Excluded: Administrator, Senior Doctor, Doctor, Nurse, Laboratory Technician, Unauthorized user. | lab_verifier: HTTP 200 | lab_technician: HTTP 403 | PASS |
| `lab_results.correct` | Laboratory Verifier (organization-scoped) | Correction of a finalized result is a sensitive, audited action for the Laboratory Verifier. Excluded: Administrator, Senior Doctor, Doctor, Nurse, Laboratory Technician, Unauthorized user. | lab_verifier: HTTP 200 | lab_technician: HTTP 403 | PASS |
| `lab_results.critical_notify` | Laboratory Verifier (organization-scoped) | The Laboratory Verifier records the required recipient, method, and time for a critical result notification. Excluded: Administrator, Senior Doctor, Doctor, Nurse, Laboratory Technician, Unauthorized user. | lab_verifier: HTTP 200 | lab_technician: HTTP 403 | PASS |

## Disposable database identity and scope

- PASS - TLS certificate verification enabled; PostgreSQL PostgreSQL 17.6 on aarch64-unknown-linux-gnu.
- PASS - identity transaction reported database postgres, user postgres, transaction_read_only=on.
- PASS - only the disposable project was used; production was neither accessed nor modified.

## Existing role definitions

| Organization | Role code | Role name |
|---|---|---|
| a0000000-0000-4000-8000-000000000001 | admin | Administrator |
| a0000000-0000-4000-8000-000000000001 | doctor | Doctor |
| a0000000-0000-4000-8000-000000000001 | nurse | Nurse |
| a0000000-0000-4000-8000-000000000001 | senior_doctor | Senior Doctor |
| a0000000-0000-4000-8000-000000000001 | test_lab_user | Test A Laboratory User |
| a0000000-0000-4000-8000-000000000002 | lab_technician | Laboratory staff |
| a0000000-0000-4000-8000-000000000002 | lab_verifier | Laboratory verifier |
| a0000000-0000-4000-8000-000000000002 | test_lab_user | Test B Laboratory User |
| a0000000-0000-4000-8000-000000000002 | test_unauthorized | Test B Unauthorized |
| a0000000-0000-4000-8000-000000000002 | test_verifier | Test B Verifier |
| a0000000-0000-4000-8000-000000000002 | unauthorized | Unauthorized user |

## Mapping evidence

- database/migrations/20260925_pharmacy_inventory.sql states Hargeisa has Administrator and Senior Doctor roles; it describes no pharmacy/store role.
- src/components/modules/laboratory/laboratory-orders.tsx exposes Submit order only for lab_orders.submit on a draft order.
- src/components/modules/laboratory/laboratory-specimens.tsx gates process and reject actions on specimens.process and specimens.reject.
- src/components/modules/laboratory/laboratory-results.tsx gates final verification, corrections, and critical-result notification on their corresponding dedicated permissions.
- src/modules/laboratory-workflow/workflow.controller.ts binds each HTTP mutation to the dedicated permission; auth.organizationId and auth.userId are passed into workflow services.
- src/modules/laboratory-workflow/workflow.service.ts scopes entity lookup by patient organization and writes audit events using authenticated identity.
- Permission grants attach to organization-owned hms.roles IDs, so each proposed assignment is organization-scoped.

## Authenticated test checks

- PASS - Disposable project identity and verified read-only transaction
- PASS - Login admin ({"status":200,"expected":200,"code":null})
- PASS - Database role context admin ({"status":200,"expected":200,"code":null})
- PASS - Login senior_doctor ({"status":200,"expected":200,"code":null})
- PASS - Database role context senior_doctor ({"status":200,"expected":200,"code":null})
- PASS - Login doctor ({"status":200,"expected":200,"code":null})
- PASS - Database role context doctor ({"status":200,"expected":200,"code":null})
- PASS - Login lab_technician ({"status":200,"expected":200,"code":null})
- PASS - Database role context lab_technician ({"status":200,"expected":200,"code":null})
- PASS - Login lab_verifier ({"status":200,"expected":200,"code":null})
- PASS - Database role context lab_verifier ({"status":200,"expected":200,"code":null})
- PASS - Login unauthorized ({"status":200,"expected":200,"code":null})
- PASS - Database role context unauthorized ({"status":200,"expected":200,"code":null})
- PASS - Login user without organization membership ({"status":200,"expected":200,"code":null})
- PASS - No-organization account has no HMS context ({"status":401,"expected":401,"code":""})
- PASS - Only the proposed organization-scoped role mappings were inserted
- PASS - Each workflow permission has one assignment and six total
- PASS - Administrator received none of the six workflow permissions
- PASS - lab_orders.submit: proposed role authorized ({"status":200,"expected":200,"code":null})
- PASS - lab_orders.submit: unauthorized role receives 403 ({"status":403,"expected":403,"code":""})
- PASS - lab_orders.submit: audit actor and organization come from authenticated identity
- PASS - specimens.process: proposed role authorized ({"status":200,"expected":200,"code":null})
- PASS - specimens.process: unauthorized role receives 403 ({"status":403,"expected":403,"code":""})
- PASS - specimens.process: audit actor and organization come from authenticated identity
- PASS - specimens.reject: proposed role authorized ({"status":200,"expected":200,"code":null})
- PASS - specimens.reject: unauthorized role receives 403 ({"status":403,"expected":403,"code":""})
- PASS - specimens.reject: audit actor and organization come from authenticated identity
- PASS - lab_results.verify: proposed role authorized ({"status":200,"expected":200,"code":null})
- PASS - lab_results.verify: unauthorized role receives 403 ({"status":403,"expected":403,"code":""})
- PASS - lab_results.verify: audit actor and organization come from authenticated identity
- PASS - lab_results.correct: proposed role authorized ({"status":200,"expected":200,"code":null})
- PASS - lab_results.correct: unauthorized role receives 403 ({"status":403,"expected":403,"code":""})
- PASS - lab_results.correct: audit actor and organization come from authenticated identity
- PASS - lab_results.critical_notify: proposed role authorized ({"status":200,"expected":200,"code":null})
- PASS - lab_results.critical_notify: unauthorized role receives 403 ({"status":403,"expected":403,"code":""})
- PASS - lab_results.critical_notify: audit actor and organization come from authenticated identity
- PASS - Administrator is denied all six dedicated workflow actions
- PASS - No-organization user is denied a Laboratory workflow action
- PASS - Read-only Laboratory role can read results
- PASS - Read-only Laboratory role cannot perform any workflow mutation
- PASS - Organization B Laboratory Technician cannot process an Organization A specimen ({"status":404})
- PASS - Organization B Laboratory Verifier cannot verify an Organization A result ({"status":404})
- PASS - Spoofed organization and actor fields did not change submitted order audit identity
- PASS - Spoofed organization and actor fields did not change correction audit identity
- PASS - Existing Laboratory and unrelated module role permissions are unchanged except for the six mappings
- PASS - Temporary read-only Laboratory permission was removed
- PASS - Six intended workflow assignments remain after fixture cleanup

## Complete permission snapshot before test
Rows: 55. Organization | role | permission.
- a0000000-0000-4000-8000-000000000001 | admin | inventory_batches.create
- a0000000-0000-4000-8000-000000000001 | admin | inventory_batches.delete
- a0000000-0000-4000-8000-000000000001 | admin | inventory_batches.read
- a0000000-0000-4000-8000-000000000001 | admin | inventory_batches.update
- a0000000-0000-4000-8000-000000000001 | admin | inventory_items.create
- a0000000-0000-4000-8000-000000000001 | admin | inventory_items.delete
- a0000000-0000-4000-8000-000000000001 | admin | inventory_items.read
- a0000000-0000-4000-8000-000000000001 | admin | inventory_items.update
- a0000000-0000-4000-8000-000000000001 | admin | inventory_locations.create
- a0000000-0000-4000-8000-000000000001 | admin | inventory_locations.delete
- a0000000-0000-4000-8000-000000000001 | admin | inventory_locations.read
- a0000000-0000-4000-8000-000000000001 | admin | inventory_locations.update
- a0000000-0000-4000-8000-000000000001 | admin | lab_orders.cancel
- a0000000-0000-4000-8000-000000000001 | admin | lab_orders.create
- a0000000-0000-4000-8000-000000000001 | admin | lab_orders.read
- a0000000-0000-4000-8000-000000000001 | admin | lab_orders.update
- a0000000-0000-4000-8000-000000000001 | admin | lab_results.create
- a0000000-0000-4000-8000-000000000001 | admin | lab_results.read
- a0000000-0000-4000-8000-000000000001 | admin | lab_results.update
- a0000000-0000-4000-8000-000000000001 | admin | lab_test_catalog.create
- a0000000-0000-4000-8000-000000000001 | admin | lab_test_catalog.delete
- a0000000-0000-4000-8000-000000000001 | admin | lab_test_catalog.read
- a0000000-0000-4000-8000-000000000001 | admin | lab_test_catalog.update
- a0000000-0000-4000-8000-000000000001 | admin | specimens.create
- a0000000-0000-4000-8000-000000000001 | admin | specimens.read
- a0000000-0000-4000-8000-000000000001 | admin | specimens.update
- a0000000-0000-4000-8000-000000000001 | admin | stock_balances.read
- a0000000-0000-4000-8000-000000000001 | admin | stock_requisition_items.create
- a0000000-0000-4000-8000-000000000001 | admin | stock_requisition_items.delete
- a0000000-0000-4000-8000-000000000001 | admin | stock_requisition_items.read
- a0000000-0000-4000-8000-000000000001 | admin | stock_requisition_items.update
- a0000000-0000-4000-8000-000000000001 | admin | stock_requisitions.approve
- a0000000-0000-4000-8000-000000000001 | admin | stock_requisitions.create
- a0000000-0000-4000-8000-000000000001 | admin | stock_requisitions.fulfill
- a0000000-0000-4000-8000-000000000001 | admin | stock_requisitions.read
- a0000000-0000-4000-8000-000000000001 | admin | stock_requisitions.update
- a0000000-0000-4000-8000-000000000001 | admin | stock_transactions.adjust
- a0000000-0000-4000-8000-000000000001 | admin | stock_transactions.create
- a0000000-0000-4000-8000-000000000001 | admin | stock_transactions.read
- a0000000-0000-4000-8000-000000000001 | admin | stock_transactions.transfer
- a0000000-0000-4000-8000-000000000002 | lab_technician | lab_orders.create
- a0000000-0000-4000-8000-000000000002 | lab_technician | lab_orders.read
- a0000000-0000-4000-8000-000000000002 | lab_technician | lab_orders.update
- a0000000-0000-4000-8000-000000000002 | lab_technician | lab_results.create
- a0000000-0000-4000-8000-000000000002 | lab_technician | lab_results.read
- a0000000-0000-4000-8000-000000000002 | lab_technician | lab_results.update
- a0000000-0000-4000-8000-000000000002 | lab_technician | lab_test_catalog.read
- a0000000-0000-4000-8000-000000000002 | lab_technician | specimens.create
- a0000000-0000-4000-8000-000000000002 | lab_technician | specimens.read
- a0000000-0000-4000-8000-000000000002 | lab_technician | specimens.update
- a0000000-0000-4000-8000-000000000002 | lab_verifier | lab_orders.read
- a0000000-0000-4000-8000-000000000002 | lab_verifier | lab_results.read
- a0000000-0000-4000-8000-000000000002 | lab_verifier | lab_results.update
- a0000000-0000-4000-8000-000000000002 | lab_verifier | lab_test_catalog.read
- a0000000-0000-4000-8000-000000000002 | lab_verifier | specimens.read

## Complete permission snapshot after test
Rows: 61. Organization | role | permission.
- a0000000-0000-4000-8000-000000000001 | admin | inventory_batches.create
- a0000000-0000-4000-8000-000000000001 | admin | inventory_batches.delete
- a0000000-0000-4000-8000-000000000001 | admin | inventory_batches.read
- a0000000-0000-4000-8000-000000000001 | admin | inventory_batches.update
- a0000000-0000-4000-8000-000000000001 | admin | inventory_items.create
- a0000000-0000-4000-8000-000000000001 | admin | inventory_items.delete
- a0000000-0000-4000-8000-000000000001 | admin | inventory_items.read
- a0000000-0000-4000-8000-000000000001 | admin | inventory_items.update
- a0000000-0000-4000-8000-000000000001 | admin | inventory_locations.create
- a0000000-0000-4000-8000-000000000001 | admin | inventory_locations.delete
- a0000000-0000-4000-8000-000000000001 | admin | inventory_locations.read
- a0000000-0000-4000-8000-000000000001 | admin | inventory_locations.update
- a0000000-0000-4000-8000-000000000001 | admin | lab_orders.cancel
- a0000000-0000-4000-8000-000000000001 | admin | lab_orders.create
- a0000000-0000-4000-8000-000000000001 | admin | lab_orders.read
- a0000000-0000-4000-8000-000000000001 | admin | lab_orders.update
- a0000000-0000-4000-8000-000000000001 | admin | lab_results.create
- a0000000-0000-4000-8000-000000000001 | admin | lab_results.read
- a0000000-0000-4000-8000-000000000001 | admin | lab_results.update
- a0000000-0000-4000-8000-000000000001 | admin | lab_test_catalog.create
- a0000000-0000-4000-8000-000000000001 | admin | lab_test_catalog.delete
- a0000000-0000-4000-8000-000000000001 | admin | lab_test_catalog.read
- a0000000-0000-4000-8000-000000000001 | admin | lab_test_catalog.update
- a0000000-0000-4000-8000-000000000001 | admin | specimens.create
- a0000000-0000-4000-8000-000000000001 | admin | specimens.read
- a0000000-0000-4000-8000-000000000001 | admin | specimens.update
- a0000000-0000-4000-8000-000000000001 | admin | stock_balances.read
- a0000000-0000-4000-8000-000000000001 | admin | stock_requisition_items.create
- a0000000-0000-4000-8000-000000000001 | admin | stock_requisition_items.delete
- a0000000-0000-4000-8000-000000000001 | admin | stock_requisition_items.read
- a0000000-0000-4000-8000-000000000001 | admin | stock_requisition_items.update
- a0000000-0000-4000-8000-000000000001 | admin | stock_requisitions.approve
- a0000000-0000-4000-8000-000000000001 | admin | stock_requisitions.create
- a0000000-0000-4000-8000-000000000001 | admin | stock_requisitions.fulfill
- a0000000-0000-4000-8000-000000000001 | admin | stock_requisitions.read
- a0000000-0000-4000-8000-000000000001 | admin | stock_requisitions.update
- a0000000-0000-4000-8000-000000000001 | admin | stock_transactions.adjust
- a0000000-0000-4000-8000-000000000001 | admin | stock_transactions.create
- a0000000-0000-4000-8000-000000000001 | admin | stock_transactions.read
- a0000000-0000-4000-8000-000000000001 | admin | stock_transactions.transfer
- a0000000-0000-4000-8000-000000000001 | senior_doctor | lab_orders.submit
- a0000000-0000-4000-8000-000000000002 | lab_technician | lab_orders.create
- a0000000-0000-4000-8000-000000000002 | lab_technician | lab_orders.read
- a0000000-0000-4000-8000-000000000002 | lab_technician | lab_orders.update
- a0000000-0000-4000-8000-000000000002 | lab_technician | lab_results.create
- a0000000-0000-4000-8000-000000000002 | lab_technician | lab_results.read
- a0000000-0000-4000-8000-000000000002 | lab_technician | lab_results.update
- a0000000-0000-4000-8000-000000000002 | lab_technician | lab_test_catalog.read
- a0000000-0000-4000-8000-000000000002 | lab_technician | specimens.create
- a0000000-0000-4000-8000-000000000002 | lab_technician | specimens.process
- a0000000-0000-4000-8000-000000000002 | lab_technician | specimens.read
- a0000000-0000-4000-8000-000000000002 | lab_technician | specimens.reject
- a0000000-0000-4000-8000-000000000002 | lab_technician | specimens.update
- a0000000-0000-4000-8000-000000000002 | lab_verifier | lab_orders.read
- a0000000-0000-4000-8000-000000000002 | lab_verifier | lab_results.correct
- a0000000-0000-4000-8000-000000000002 | lab_verifier | lab_results.critical_notify
- a0000000-0000-4000-8000-000000000002 | lab_verifier | lab_results.read
- a0000000-0000-4000-8000-000000000002 | lab_verifier | lab_results.update
- a0000000-0000-4000-8000-000000000002 | lab_verifier | lab_results.verify
- a0000000-0000-4000-8000-000000000002 | lab_verifier | lab_test_catalog.read
- a0000000-0000-4000-8000-000000000002 | lab_verifier | specimens.read

## Exact permission diff

- Added (6):
  - a0000000-0000-4000-8000-000000000001|senior_doctor|lab_orders.submit
  - a0000000-0000-4000-8000-000000000002|lab_technician|specimens.process
  - a0000000-0000-4000-8000-000000000002|lab_technician|specimens.reject
  - a0000000-0000-4000-8000-000000000002|lab_verifier|lab_results.correct
  - a0000000-0000-4000-8000-000000000002|lab_verifier|lab_results.critical_notify
  - a0000000-0000-4000-8000-000000000002|lab_verifier|lab_results.verify
- Removed (0):
  - none
- PASS - only expected additions: true.

## Regression suites

- typescript: **PASS - npx tsc --noEmit (exit 0)**
- lint: **PASS - npm run lint (0 errors, 37 warnings)**
- build: **PASS - npm run build (exit 0)**
- laboratory: **PASS - npm run test:laboratory (19/19)**
- inventory: **PASS - npm run test:inventory (6/6)**
- authenticatedSecurityBaseline: **PARTIAL - 100/100 application checks passed, 0 failed; suite reports the existing RLS finding (0/43 hms tables enabled, no policies)**
- laboratoryApplicationIntegration: **PASS - disposable Laboratory integration (1/1), completed before this mapping run**
- laboratoryRbacRoleMapping: **PASS - authenticated HTTP mapping suite (47/47; six permission pairs passed)**

## Partial-state normalization

- PASS - partial disposable state normalized; verified disposable TLS.
- Before reset: 61 total assignments, 6 target grants.
- Removed exactly: a0000000-0000-4000-8000-000000000001|senior_doctor|lab_orders.submit; a0000000-0000-4000-8000-000000000002|lab_technician|specimens.process; a0000000-0000-4000-8000-000000000002|lab_technician|specimens.reject; a0000000-0000-4000-8000-000000000002|lab_verifier|lab_results.correct; a0000000-0000-4000-8000-000000000002|lab_verifier|lab_results.critical_notify; a0000000-0000-4000-8000-000000000002|lab_verifier|lab_results.verify.
- After reset: 55 total assignments, 0 target grants.
- Diff check: PASS; no additions.

## Warnings and limitations

- Phase 6 authenticated security suite reports PARTIAL because PostgreSQL RLS is disabled on 0 of 43 hms tables and no hms policies exist. All 100 application-level checks passed; RLS was outside this phase and unchanged.
- Lint completed with 0 errors and 37 warnings across the repository.
- Laboratory and Inventory unit commands emitted Node MODULE_TYPELESS_PACKAGE_JSON performance warnings; all tests passed.
- The disposable fixture did not initially contain the documented Senior Doctor role. A synthetic senior_doctor role/account was added only to the disposable fixture. The production role catalog was not accessed, so the production role code is not asserted here.
- The Phase 6 baseline suite was run before the mapping test because it explicitly verifies that all six workflow permissions are unassigned. It observed zero grants before and after its baseline checks.

## Test fixture notes

- The repository describes a Hargeisa Senior Doctor role, while the existing disposable replica did not contain one. A synthetic senior_doctor representation was added to the disposable fixture only; the production role code was not inspected.
- Permission catalog entries remain global. Assignments are organization-scoped through each hms.roles row and hms.role_permissions.role_id.

## Decision
**A) RBAC MAPPING VALIDATED**

Synthetic Auth identities and workflow records are confined to the disposable project. This report contains no passwords, tokens, connection strings, or patient-identifying information.
