# Medical Gas V1 Implementation Verification — 2026-10-04

**Status: BLOCKED**

Medical Gas focused tests, TypeScript, scoped lint, and the production build pass. The migration has not been applied to a disposable PostgreSQL database: the configured provisioning URL and local PostgreSQL tools are unavailable. The broader migration checks also fail on the unrelated Dietary migration checksum and transaction wrapper. No Medical Gas source defect was confirmed in this review.

## A. Files in the Medical Gas implementation

Medical Gas migration, API, service, UI, legacy write guards, tests, and package script:

- `database/migrations/20261004_medical_gas_workflow.sql` — dedicated workflow schema and controlled cylinder state; legacy `status` retained as `legacy_status`.
- `src/modules/medical-gas/medical-gas.rules.mjs`
- `src/modules/medical-gas/medical-gas.service.ts`
- `src/modules/medical-gas/medical-gas.controller.ts`
- `src/app/api/v1/medical-gas/[...segments]/route.ts`
- `src/app/(hospital)/medical-gas/page.tsx`
- `src/components/modules/medical-gas/medical-gas-workspace.tsx`
- `src/lib/permission-codes.ts`
- `src/modules/gas-cylinders/gas-cylinder.controller.ts` — legacy writes fail closed; reads remain available.
- `src/modules/gas-cylinder-movements/gas-cylinder-movement.controller.ts` — legacy writes fail closed; reads remain available.
- `tests/medical-gas-rules.test.mjs`
- `tests/medical-gas-api.test.mjs`
- `tests/medical-gas-database.integration.test.mjs`
- `package.json` — focused Medical Gas test script.
- `tests/hms-migration-runner.test.mjs` — expected migration discovery list includes Medical Gas; this is a test file, not the runner or baseline.
- This verification report.

The workspace does not contain Git metadata, so a tracked/untracked diff could not be independently reconstructed. The list above is the implementation file inventory available from the current tree and prior work record.

## B. Migration and schema

`20261004_medical_gas_workflow.sql` is wrapped in `BEGIN`/`COMMIT`. Static transaction-wrapper extraction and the Medical Gas migration checksum check passed. It adds these tables:

- `hms.medical_gas_facility_services`
- `hms.medical_gas_systems`
- `hms.medical_gas_components`
- `hms.medical_gas_inspection_templates`
- `hms.medical_gas_inspections`
- `hms.medical_gas_faults`
- `hms.medical_gas_maintenance_links`
- `hms.medical_gas_action_requests`

It extends existing cylinder and movement tables, adds controlled state and scope constraints, and adds database protections for append-only cylinder movement history and finalized inspection immutability. It adds six Medical Gas permissions and does not grant them to roles.

### Legacy cylinder read compatibility

The migration renames the former free-text `gas_cylinders.status` column to `legacy_status` and adds a constrained canonical `status`, initialized to `unverified`. The cylinder repository’s `SELECT gc.*` and mapper still find `status` and `metadata`; its list filters still compile against `gc.status`. Movement reads use `gcm.*` and retain the columns consumed by the old repository. No missing-column or result-shape failure was found in those read queries.

Historical free-text values are preserved in `legacy_status`, but legacy API reads and `status` filters now expose/use the canonical status. Historical rows therefore appear as `unverified`; searches for former values such as free-text fill states do not match. This is the migration’s deliberate no-inference behavior, and the old status is not mapped back as current state.

## C. Tables and ownership

Medical Gas system, component, inspection, fault, and action-request records live in the new Medical Gas tables. Cylinder inventory continues to use `hms.gas_cylinders`; locations and gas types remain shared. Physical assets and authorized work continue to use `hms.assets` and `hms.asset_maintenance`, linked through Medical Gas references. The implementation does not introduce a second general asset or maintenance system.

## D. Permissions

The migration declares `medical_gas.read`, `medical_gas.configure`, `medical_gas.record`, `medical_gas.inspect`, `medical_gas.acknowledge`, and `medical_gas.approve`. Controllers enforce the corresponding existing permission middleware at the selected facility. No role grants are seeded; an authorized administrator must configure local role access before users can operate the workspace.

## E. API surface

The authenticated catch-all route provides facility-scoped reads for the snapshot and its services, systems, components, templates, inspections, faults, cylinders, maintenance requirements, and gas types. Mutations use collection `POST`s and explicit action `POST`s for service verification, system/component transitions, inspection finalization/amendment, fault transitions, maintenance authorization/cancellation, and cylinder movement/state transitions. `PATCH` is limited to draft inspection updates. The legacy cylinder and movement read routes remain; their old mutation routes fail closed instead of writing around the dedicated workflow.

## F. UI route

The workspace is served at `/medical-gas`. It presents configured services, systems, components, templates, faults, inspections, cylinder traceability, and maintenance links. It shows unconfigured states without seeding engineering values. The route is not added to global navigation.

## G. Workflow and lifecycle

Service verification, system/component state transitions, fault progression, cylinder state transitions, and inspection finalization/amendment are explicit actions. Unknown legacy cylinder state becomes `unverified`; lifecycle changes are not inferred from missing data. Maintenance authorization creates/links shared maintenance work and does not itself assert that a gas system is operational.

## H. Tenant and facility scope

Controllers resolve resource facility under the authenticated organization, check facility permission, and reject resources outside that organization. Service queries and mutations include organization and facility predicates. Composite foreign keys constrain relationships to the same organization/facility, and cylinder locations are constrained to the cylinder facility. Cross-tenant and cross-facility use is covered by focused tests.

## I. Actor attribution

The service resolves the authenticated application user to an active staff identity server-side. Audit and created/updated/review fields use this resolved actor. Request schemas do not accept a caller-selected actor as authority; no client-provided actor identity is used for attribution.

## J. Audit, idempotency, and concurrency

Mutations run through the transaction wrapper, write via the established audit writer, and store idempotent outcomes in `medical_gas_action_requests`. The service serializes a key with an advisory transaction lock, compares the request hash, replays completed same-hash requests, and rejects conflicting reuse. Mutable records use `expectedVersion` with row locks/version increments. Cylinder movements lock/version-check the cylinder and append an actor-attributed movement record.

## K. Inspection immutability

Only draft inspections can be edited or finalized. The database trigger rejects update/delete of finalized records. Corrections create linked amendment records with a correction reason; they do not rewrite the finalized inspection.

## L. Cylinder traceability and movement

Cylinders begin in `unverified`; only declared lifecycle actions can change status. Retired cylinders cannot move. Movement validates facility locations, locks and checks the expected version, updates current placement, appends immutable history, and audits within one transaction. A failed action does not silently imply a fill, pressure, or safety condition.

## M. Fault reporting

Fault states are constrained to the explicit reported/acknowledged/work-open/resolved/closed progression. The service checks allowed transitions and records actor/reason/evidence. It does not automatically determine physical safety from the presence or absence of a fault record.

## N. Maintenance integration

Medical Gas requirements link to the shared asset maintenance workflow. The service uses the existing asset and maintenance records rather than creating a parallel general maintenance queue. Maintenance scheduling does not automatically transition a system or component to operational.

## O. Focused tests

`npm run test:medical-gas` — **PASS**: 9 passed, 0 failed, 1 database integration test skipped because `HMS_MIGRATION_TEST_PROVISIONING_URL` is not configured. The passing focused tests cover Medical Gas rules/API/source contracts; database behavior requiring PostgreSQL was not executed.

## P. Clean install and database verification

`npm run test:db-clean-install` — **SKIPPED**: `HMS_MIGRATION_TEST_PROVISIONING_URL` is not configured; no database was created. The environment also has no `docker`, `podman`, `psql`, `pg_ctl`, `initdb`, or `supabase` executable, and no local provisioning connection variable. No remote database was used. Consequently the schema was not applied and a live schema fingerprint was not captured.

`npm run test:db-migrations` — **FAIL**: 18 passed, 2 failed, 1 skipped. Both failures are outside Medical Gas:

1. The migration inventory test expects Dietary checksum `047483104d0a088793fe47ece9051ebdb45aa278005e55bb1ea21ed263a2c272`, while the current `20261004_dietary_nutrition_workflow.sql` hashes to `c95e1bc7117010b9e2bf05580b3d4e93c55878d7bbd2e772ca0aa02448c38951`.
2. The runner-owned transaction-wrapper test rejects `20261004_dietary_nutrition_workflow.sql` because it does not have the required outer `BEGIN;` and `COMMIT;` wrapper.

The Medical Gas migration itself has the expected checksum `336389ee1a12e180e9edd1a848fec669e3f4d09cd14118e053a104ea937de5d4` and passes static wrapper extraction. Dietary, the migration runner, and the approved baseline were not modified in this continuation.

## Q. TypeScript

`node_modules\\.bin\\tsc.cmd --noEmit` — **PASS**.

## R. Lint

Targeted ESLint over Medical Gas source/UI/API, legacy cylinder controllers, and focused tests — **PASS**, no findings.

## S. Production build

`npm run build` — **PASS**. Next production build includes `/medical-gas`.

## T. Schema fingerprint

**Not verified.** The required disposable PostgreSQL target is unavailable. Static SQL inspection is not a substitute for applying the migration or comparing the resulting schema fingerprint.

## U. Verification limits

No database writes were made. The database integration test and clean-install replay were skipped due to missing local provisioning. The general migration test remains blocked by the unrelated Dietary checksum/wrapper failures above. Git diff review was unavailable because the workspace has no `.git` metadata.

## V. Engineering configuration

Facility services, engineering references, equipment identifiers, inspection templates, and local configuration remain unconfigured until supplied by the responsible local engineering team. No pressure/purity/leak threshold, test interval, or other engineering value was invented or seeded. Unknown local configuration is intentionally left unconfigured.

## W. Explicitly not implemented

No remote gas or valve control, automatic safe/unsafe judgment, clinical response instructions, inferred cylinder fill state, new global asset system, new general maintenance system, or engineering thresholds/intervals were added.

## X. Final readiness classification

**BLOCKED** — Medical Gas source checks pass, but the required clean-install/schema verification could not run without a disposable PostgreSQL provisioning target. The available broader migration test is also blocked by the unrelated Dietary checksum mismatch and missing transaction wrapper. No concrete Medical Gas source repair remains identified from the completed checks.
