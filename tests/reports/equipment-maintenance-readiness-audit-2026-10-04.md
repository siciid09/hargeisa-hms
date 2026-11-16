# Equipment / Maintenance V1 Architecture and Readiness Audit

**Audit date:** 2026-10-04  
**Classification:** `REQUIRES_LOCAL_POLICY`  
**Scope:** Read-only source and checked-in schema review. No source, migration, permission, navigation, or data changes were made. No implementation tests were run.

## 1. Executive summary

The HMS already has one general asset master, `hms.assets`, and a basic maintenance-record table, `hms.asset_maintenance`, with CRUD APIs. That is a useful starting point, but it is not a production-ready equipment assurance or work-order workflow: asset state is free text, maintenance records are directly editable, and the current modules do not provide versioning, idempotency, domain history, server-derived actor attribution, or a workspace UI.

Do not create another asset master or a parallel generic work-order table. The safest V1 is to strengthen `hms.assets` and make `hms.asset_maintenance` the canonical work-order record. Add only supporting schedule, assignment/history, and inspection records that the approved V1 needs. Reuse Facilities, Suppliers, Procurement, Inventory, shared audit, and the specialist ICU/Medical Gas workflows at their existing boundaries.

The remaining decisions that affect patient-use restrictions, return-to-service authorization, locally required inspections/calibrations, maintenance intervals, and staff authority require local engineering policy and clinical-owner input. Those values and rules must remain unconfigured until approved.

## 2. Existing implementation

### Asset master

The checked-in schema snapshots `tests/artifacts/hms-reference-2026-10-01-schema.sql` and `production-backup-2026-09-27/schema.sql` contain the same core `hms.assets` table. Its fields are organization, optional facility, asset number/type/name, manufacturer/model/serial, department/location, purchase date/cost, warranty expiry, expected life, free-text status, free-text criticality, and metadata. It has a primary key and a unique `(organization_id, asset_number)` constraint. Its schema snapshot has no version, creation/update actor, or asset-history fields.

`src/modules/assets` supplies validation, mapper, service, repository, and controller code. Current APIs are:

- `GET /api/v1/assets` — paginated search by facility, asset number/type/name, manufacturer, serial, department, location, status, or criticality.
- `POST /api/v1/assets` — create.
- `GET /api/v1/assets/{assetId}` — read one.
- `PATCH /api/v1/assets/{assetId}` — partial update.

Asset creation and update validate organization membership for facilities and departments and validate a location against the selected facility. Asset numbers are organization-unique. The API does not expose a DELETE handler although a delete permission constant exists. `assetType`, `status`, and `criticality` remain free text; create defaults status to `active`.

### Maintenance records

`hms.asset_maintenance` contains `asset_id`, free-text `maintenance_type`, text `status` defaulting to `scheduled`, scheduled/started/completed timestamps, `performed_by_staff_id`, free-text vendor name, cost, findings, work performed, next-due timestamp, and `created_at`. The checked-in schema has a primary key and foreign keys to assets and staff, but no work-order version, action actor, facility/org columns, event history, schedule identifier, or status check constraint.

`src/modules/asset-maintenance` exposes:

- `GET /api/v1/asset-maintenance` — paginated search by asset, maintenance type, status, performer, and vendor.
- `POST /api/v1/asset-maintenance` — create.
- `GET /api/v1/asset-maintenance/{assetMaintenanceId}` — read one.
- `PATCH /api/v1/asset-maintenance/{assetMaintenanceId}` — partial update.

The application schema limits status values to `scheduled`, `in_progress`, `completed`, and `cancelled` and checks some timestamp ordering. It does not enforce allowed status transitions: a caller can directly change between any accepted statuses. Completed records remain mutable and may be reassigned to another asset. Create/update operations have no transaction spanning validation and write, expected-version check, idempotency, or audit event. `performedByStaffId` comes from the request and is checked only for organization membership; it is not the authenticated actor.

There is no equipment or maintenance page/workspace, and no direct asset/maintenance UI test suite was found. No migration in `database/migrations` creates the base asset or maintenance tables; they predate the checked-in forward migrations. ICU adds ventilator-to-asset linkage. Medical Gas links specialized systems/components and maintenance requirements to shared assets and shared `asset_maintenance` records.

### Other found code

- `src/components/modules/facilities-management.tsx`, Facilities APIs, and Department APIs provide facility/department administration. They are reference/placement owners, not a maintenance workflow.
- Procurement and Suppliers provide supplier records, purchase orders, and goods receipts. No equipment-specific purchase-to-asset registration workflow or maintenance vendor foreign key was found.
- Inventory provides item, batch, location, stock balance, transaction, and requisition workflows. It is the owner of stock/spare-part inventory; no work-order parts reservation/consumption link was found.
- Expenses includes generic `Equipment` and `Maintenance` categories. Asset purchase and maintenance cost fields are not connected to a fixed-asset ledger, expense, billing, or capitalization workflow.
- ICU owns ventilator registration/assignment and clinical records, and links ventilators to shared assets. Medical Gas owns its service/system/component assurance records and uses a maintenance link to the shared asset-maintenance record. No general Quality/Patient Safety maintenance module was found.

The repository has checked-in schema snapshots, but this audit did not connect to a live database. The conclusions above are based on those snapshots and source/migration code, not a current runtime catalog query.

## 3. Database architecture and ownership boundaries

| Concern | Current owner | Boundary for Equipment / Maintenance V1 |
|---|---|---|
| Asset identity and common asset details | `hms.assets` | Keep this as the one asset master. Improve its state, assignment history, audit, and concurrency. |
| General maintenance record | `hms.asset_maintenance` | Extend this as the one canonical work-order record; do not add a duplicate `work_orders` master. |
| Building/facility/department/location | Facilities and Departments (`hms.facilities`, `hms.departments`, `hms.locations`) | Reuse IDs; enforce same organization and, where applicable, same facility. Do not copy location or department catalogs. |
| Supplier/vendor | Suppliers (`hms.suppliers`) | Reference a supplier where a vendor relationship is required. Keep a legacy/display name only for compatibility if needed. Do not create another vendor master. |
| Purchase orders and goods receipts | Procurement | Procurement owns buying and receiving. Define a future asset registration link if needed; do not recreate purchasing inside maintenance. |
| Stock and spare parts | Inventory (`inventory_items`, batches, locations, balances, transactions, requisitions) | Inventory owns stock identity and movements. Work-order consumption is an integration, not a duplicate stock ledger. |
| ICU ventilator assignment and patient-care use | ICU | ICU remains authoritative for patient/stay assignment and ventilator clinical records. The relationship to common asset availability must be decided without dual-writing conflicting statuses. |
| Medical Gas network, inspections, faults, and assurance | Medical Gas | Medical Gas keeps domain-specific system/component/fault/inspection state. General maintenance execution remains linked to `asset_maintenance`. |
| Financial expense/accounting treatment | Finance/Expenses | Current cost columns are operational records only. Cost posting, capitalization, depreciation, and vendor invoice reconciliation need Finance policy/integration. |
| Clinical safety events and patient impact | Relevant clinical owner; no general equipment incident module found | Clinical teams own patient-care actions. A generic asset state cannot replace a clinical incident or device-specific workflow. |

## 4. V1 scope classification

| Capability | Classification | Current evidence / V1 boundary |
|---|---|---|
| Equipment registration | **REQUIRED V1** | Existing asset CRUD is reusable, but introduce controlled type/criticality configuration and actor/version safeguards. |
| Equipment assignment/location | **REQUIRED V1** | Current department/location fields exist; history, responsible department/custodian semantics, and safe transfers are absent. Patient/stay assignment remains clinical-module-owned. |
| Operational status | **REQUIRED V1** | Required as an explicit controlled lifecycle. Current asset `status` is arbitrary text. It must describe recorded operational state, not assert safety from missing evidence. |
| Preventive maintenance | **REQUIRED V1** | No plan/schedule exists. Due dates must come from locally configured plans or manufacturer instructions; do not seed a general interval. |
| Corrective maintenance | **REQUIRED V1** | Existing maintenance rows can seed the canonical work-order flow after data mapping. |
| Breakdown reporting | **REQUIRED V1** | No structured breakdown intake/triage exists. Use a reported maintenance request linked to the asset. |
| Maintenance work orders | **REQUIRED V1** | Strengthen `asset_maintenance` as canonical order lifecycle and preserve history. |
| Inspection | **REQUIRED V1** | General equipment inspection evidence is absent. Medical Gas inspection is specialized and does not cover all assets. Templates/checks are locally configured. |
| Calibration | **OPTIONAL V1 — REQUIRES_LOCAL_POLICY** | Support records only for equipment identified by local engineering/manufacturer policy. No tolerance, interval, or calibration scope can be inferred. |
| Repair completion | **REQUIRED V1** | Current work/findings fields exist, but completion state is directly mutable and not auditable. |
| Downtime | **OPTIONAL V1** | Useful availability history, but no current record exists and a local definition of downtime is needed. Can follow the core workflow. |
| Warranty/vendor tracking | **OPTIONAL V1** | Asset has a warranty expiry date; maintenance has free-text vendor name. Contract/claim history is absent. Reuse Suppliers if vendor identity becomes structured. |
| Maintenance history | **REQUIRED V1** | No domain event history; use the established audit writer plus a queryable asset/work-order timeline if audit records are not suitable for the UI. |
| Decommissioning | **REQUIRED V1** | Needed to end active equipment use without deleting its record. Authorization and evidence require local asset policy. |
| Disposal | **DEFERRED** | Requires Finance/Procurement rules for disposition, proceeds, and fixed-asset reconciliation. Preserve the asset record. |
| Spare parts | **ALREADY OWNED BY ANOTHER MODULE** | Inventory owns stock. Work-order issue/return linkage can be a later integration; do not add a parts catalog. |
| Maintenance cost tracking | **REQUIRED V1** | Existing per-record cost can be retained and audited. Accounting treatment and approvals are Finance policy and outside V1 workflow ownership. |

## 5. Proposed equipment lifecycle

These are proposed controlled record states, not current behavior. Local policy must define which asset classes use them and who may approve transitions. A state is a recorded workflow condition, not an automated engineering judgment.

| State | Meaning | Allowed transitions | Actor / evidence | Terminal / audit |
|---|---|---|---|---|
| `registered` | Asset identity recorded; not yet represented as cleared for use by this workflow. | `commissioning`, `out_of_service`, `decommissioned` | Asset registrar; identity/source evidence and facility/department/location. | Non-terminal; audit creation and every change. |
| `commissioning` | Required local setup records are being collected. | `in_service`, `out_of_service`, `decommissioned` | Authorized engineering/maintenance staff; locally configured evidence references. | Non-terminal; audit. |
| `in_service` | The record has the locally required release evidence. It does not mean the application measured or independently certified safety. | `out_of_service`, `under_maintenance`, `decommissioned` | Authorized approver; reference to required inspection/commissioning evidence. Clinical-use blocking is a separate policy/integration decision. | Non-terminal; audit. |
| `out_of_service` | Recorded as unavailable pending resolution or review. | `under_maintenance`, `decommissioned` | Permitted reporter or maintenance authority; reason, time, and source. | Non-terminal; audit. |
| `under_maintenance` | Work is active against a linked work order. | `return_review`, `out_of_service` | Assigned maintenance staff; work-order link and start event. | Non-terminal; audit. |
| `return_review` | Work was recorded complete; required return evidence is under review. | `in_service`, `under_maintenance`, `out_of_service` | Authorized reviewer; completion and any locally required inspection evidence. Reviewer role and whether dual approval is required are **REQUIRES_LOCAL_POLICY**. | Non-terminal; audit. |
| `decommissioned` | Removed from service permanently; record retained. | `disposed` | Authorized asset owner; reason and open assignment/work-order reconciliation. | Terminal for use; audit. |
| `disposed` | Disposal was recorded; historical asset and work records remain. | None | Authorized asset/finance role; locally required disposition reference. | Terminal; audit. |

Do not bulk-map legacy `active` status to `in_service` without review. Existing generic asset status does not prove commissioning or return-to-service evidence. Any clinical-use block must be enforced by relevant clinical APIs if approved; a UI warning alone is insufficient. ICU and Medical Gas must not dual-write contradictory generic and domain status values.

## 6. Proposed maintenance work-order lifecycle

Use `hms.asset_maintenance` as the canonical record, with explicit commands rather than arbitrary status PATCH. The following lifecycle is a V1 proposal; who may authorize and verify work is **REQUIRES_LOCAL_POLICY**.

| State | Meaning / transition | Actor and required record | Terminal / audit |
|---|---|---|---|
| `reported` | Initial breakdown, planned task, or corrective request; moves to `triaged`, `rejected`, or `cancelled`. | Reporter is server-attributed; asset, report time, request reason/source. | Non-terminal; audit. |
| `triaged` | Scope and impact reviewed; moves to `authorized`, `rejected`, or `cancelled`. | Maintenance coordinator; priority/impact and disposition reason. | Non-terminal; audit. |
| `authorized` | Work is approved to proceed; moves to `scheduled` or `cancelled`. | Locally authorized supervisor; approval reason and any applicable cost/reference. | Non-terminal; audit. |
| `scheduled` | Work has a target time and responsible technician/vendor; moves to `in_progress` or `cancelled`. | Scheduler; assigned technician/vendor and scheduled time. | Non-terminal; audit. |
| `in_progress` | Work has started; moves to `work_completed` or `work_aborted`. | Assigned technician; start time and work events. | Non-terminal; audit. |
| `work_completed` | Technician records the result; moves to `verified` or, if review finds more work, back to `in_progress` with a rework event. | Technician; completion time, findings, work performed, and cost/parts references where applicable. | Non-terminal; audit. |
| `verified` | Required record review is complete; moves to `closed`. | Locally authorized reviewer; evidence review and any return-to-service reference. | Non-terminal; audit. |
| `closed` | Work record closed; further work requires a linked new/rework order rather than silently rewriting history. | Maintenance coordinator/reviewer. | Terminal; audit. |
| `rejected` | Triage determined the request will not proceed. | Maintenance coordinator; reason. | Terminal; audit. |
| `cancelled` | Work was stopped before it began. | Requester/coordinator; reason. | Terminal; audit. |
| `work_aborted` | Work began but did not complete; must receive disposition and close or create linked follow-up. | Technician/supervisor; partial work and reason. | Terminal state for that attempt; audit. |

If local policy does not require independent verification for a work class, the reviewer step can be configured appropriately; do not silently treat a completed record as equipment release. Engineering acceptance criteria must come from local policy/manufacturer instructions, not invented thresholds.

## 7. Safety requirements and decisions

- **Equipment safety/operational status:** V1 needs a controlled `out_of_service` state, reason, actor, and effective time. It must not auto-label equipment safe/unsafe based solely on missing or present records.
- **Unavailable/repair restriction:** The equipment record should visibly indicate unavailable state. Whether that state blocks assignment in ICU or other clinical modules is **REQUIRES_LOCAL_POLICY** and needs server-side integration if approved.
- **Inspection status:** Record performed, due, findings, and referenced evidence only for approved inspection types. Do not assume a universal checklist.
- **Maintenance due state:** Derive due only from a configured plan/manufacturer instruction. Unconfigured intervals stay null/unconfigured; do not seed a default.
- **Calibration:** Scope, tolerances, approved provider, evidence, and interval are all **REQUIRES_LOCAL_POLICY**.
- **Return to service:** Requires explicit evidence and an authorized action. What constitutes adequate engineering/clinical release and whether independent sign-off is mandatory are **REQUIRES_LOCAL_POLICY**.
- **Clinical-use blocking:** The affected clinical product owner must approve which asset classes and states prevent use. If enabled, enforce it at each relevant clinical API; do not rely on a banner or duplicate state in UI.
- **Decommission/disposal:** Retain history and block new assignments. Finance/Procurement must define disposal evidence and accounting treatment.

## 8. Security, tenant scope, permissions, and audit

Current asset and maintenance handlers call `requirePermission` and derive `organizationId` from the authenticated context. Repository reads/writes are organization-filtered; maintenance scope is inherited through its linked asset. The existing permission constants are `assets.read/create/update/delete` and `asset_maintenance.read/create/update/delete`. Current APIs use read/create/update; no delete handlers exist. No asset-specific permission grant migration was found, and actual deployed role grants could not be confirmed from schema-only artifacts.

Concrete V1 gaps:

- Permissions are not passed a facility scope. Asset rows allow a null facility, and maintenance list/item checks are organization-wide. Facility access restrictions therefore need an explicit organization-shared-asset rule and facility-aware authorization.
- Department validation checks organization but does not establish that the department belongs to the asset facility. Database snapshots show ordinary single-column FKs, not composite same-facility constraints.
- `performedByStaffId` is client-selected. It must become an assigned-technician reference with validation, while action actor and audit identity are always server-derived.
- Asset/master and maintenance services do not use the established audit writer. A successful state, assignment, work-order, verification, or decommission action must record authenticated actor, organization/facility, resource, action, time, and before/after values.
- Current broad `update` permissions do not separate work authorization, work completion/verification, or decommissioning. Reuse current permissions only where authority is genuinely equivalent; any added permission codes/grants require a separate approval and are not proposed as inserted here.

V1 must scope every read and write by authenticated organization and permitted facility, validate department/location and linked supplier/inventory/asset records against that same scope, and forbid client-supplied organization or actor identity from selecting authority.

## 9. Concurrency, idempotency, and duplicate handling

- Use `expectedVersion` on asset, assignment/location, work-order, schedule, and mutable inspection records. Lock rows for lifecycle changes; increment once per successful state change.
- Wrap multi-row mutations (assignment transfer, work-order transitions plus asset availability, PM generation, completion plus inspection/release) in one transaction.
- Use `Idempotency-Key` and request-hash replay for retryable create/action operations. Same key and same request replays the original result; changed body under that key conflicts.
- A repeated completion should replay or conflict on current state, never write a second completion event. Completed/closed history should not be silently edited.
- Distinct maintenance reports with similar text are not necessarily duplicates; do not deduplicate by fuzzy text. Prevent duplicate generated PM orders by schedule-occurrence identity/unique constraint. Keep inspection entries distinct unless a specific scheduled occurrence identity is repeated.
- Concurrent assignments/location transfers lock the asset and compare its version; if an assignment history table is used, enforce one current assignment per asset.
- Add audit history in the same transaction as the mutation. Reuse the established HMS audit writer; only add a specialized event table if the shared audit store cannot serve the required asset/work-order timeline.

## 10. UI scope

No Equipment/Maintenance workspace or page route was found. A minimum UI can use the current HMS shell and shared forms/tables:

1. `/equipment` register/search with facility, department, location, type, criticality, and controlled operational-state filters.
2. Equipment detail with identity, current assignment/location, status history, PM plan/due state, inspections/calibration records where configured, warranties, and linked maintenance timeline.
3. Maintenance queue with reported/triaged/approved/scheduled/in-progress/review/closed filters and pagination.
4. Work-order detail with authorized state actions, technician assignment, evidence, findings, downtime/cost, linked inventory consumption if later approved, and immutable audit history.
5. Configurable PM schedule and due queue; show “not configured” when local policy does not provide a plan.

Do not add navigation as part of this audit. Patient/stay device assignment remains in clinical modules, with availability integration only after the relevant product/clinical decision.

## 11. Migration requirements

After decisions are approved, use an additive forward migration; do not edit historical migrations or the baseline. The migration should be limited to:

1. Add asset version/update actor/time fields and constraints/indexes; replace free-text state only after an explicit legacy status reconciliation plan.
2. Add facility/organization-scoped relationships and consistency constraints. Decide whether null-facility shared assets remain supported before tightening `facility_id`.
3. Extend `asset_maintenance` as the canonical work-order lifecycle with version, state constraints, request/approval/completion/review actor fields, idempotency association, and same-scope asset links.
4. Add a PM-plan/occurrence structure if generated preventive orders are in V1. Ensure one order per plan occurrence.
5. Add assignment/location event history and structured inspection/calibration records only for the approved scope. Preserve all historical asset and maintenance records; do not infer commissioning, inspection, completion, or safety state from legacy fields.
6. Add due-queue indexes and history constraints. Use the existing audit writer and established action-request pattern for audit/idempotency rather than duplicating global audit infrastructure.
7. Integrate shared suppliers/assets/inventory by foreign keys or documented APIs; do not create duplicate catalogs or stock balances.

Before migration, validate existing orphan/mismatched facility, department, location, staff, asset, and maintenance relationships against a disposable database and produce a data mapping report. No such DB validation was performed during this read-only audit.

## 12. Deferred scope

- Fixed asset accounting, depreciation, capitalization, disposal proceeds, and invoice reconciliation.
- Full contract administration, warranty claims, vendor service-level tracking, and tender/purchase workflows.
- Spare-parts catalog, stock balance, purchasing, or inventory valuation; use Inventory/Procurement.
- Remote telemetry/control and automatic engineering safety verdicts.
- Unapproved calibration standards, thresholds, schedules, checklists, or clinical-use rules.
- New generic clinical-device assignment tables that duplicate ICU or other clinical workflow ownership.

## 13. Local policy decisions required

Before enabling operational state transitions, the hospital engineering and relevant clinical owners must define:

- Which asset classes are in scope and how legacy `active`/other statuses are reconciled.
- Whether facility may be null for centrally shared assets; department/location consistency and equipment custodian model.
- Who may report faults, triage/authorize work, perform work, verify completion, release equipment, decommission, and dispose of it.
- Which equipment requires inspections or calibration, acceptable evidence sources, calibration tolerances, and locally approved intervals.
- Whether/how `out_of_service` or overdue state blocks clinical assignment, including ICU ventilators and Medical Gas assets, and which module owns each status.
- PM task vocabulary, schedules, due/overdue semantics, escalation, and duplicate occurrence identity.
- Vendor/supplier linkage, contract/warranty evidence, and whether maintenance is performed internally or externally.
- Finance handling for purchase/maintenance cost and disposal.
- Any additional permission separation needed for authorization, verification, and decommissioning.

All engineering numbers, intervals, and clinical restrictions remain unconfigured until supplied and approved locally.

## 14. Risks

1. Free-text asset status can be set arbitrarily, while clinical-use and specialty workflows may maintain separate statuses.
2. Same-organization assets, departments, locations, and work orders can cross facility boundaries because current authorization is not facility-scoped and department/facility consistency is not enforced.
3. Client-selected performer identity, absent action audit, and editable completed records weaken accountability and maintenance history.
4. Direct status PATCH permits skipped, reversed, or duplicated workflow actions; no row version prevents concurrent overwrites.
5. No preventive plan, inspection/calibration history, downtime record, or equipment UI exists for general assets.
6. Linking without clear ownership could duplicate Medical Gas work or conflict with ICU ventilator availability.
7. A stale/unmapped legacy `active` value must not be presented as an engineering release.
8. Only checked-in schema artifacts were reviewed; no live database reconciliation was possible.

## 15. Exact implementation phases after policy approval

1. **Decision record:** approve asset scope, facility/shared scope, roles, controlled states, PM/inspection/calibration policy, return-to-service behavior, clinical interlocks, and supplier/finance boundaries.
2. **Data audit and mapping:** inspect a disposable copy; quantify orphaned and cross-facility references; map legacy statuses conservatively; agree cleanup before DDL.
3. **Additive schema:** extend `assets` and `asset_maintenance`, add required assignment/PM/inspection history records, scope constraints, versions, idempotency references, and indexes. Keep existing masters.
4. **Backend workflow:** server-derived actor, permission/scope checks, explicit transitions, row locks/expected versions, idempotent replay, audit in transaction, and immutable terminal/history rules.
5. **Integrations:** Facilities/Departments references, Supplier references, optional Inventory issue/return, and explicit read-only availability contracts with ICU/Medical Gas. Avoid dual writes.
6. **UI:** equipment register/detail, maintenance queue/order detail, configured PM and inspection views, loading/error/empty states, and permission-aware actions.
7. **Verification:** rules and service/API tests, tenant/facility/actor/permission tests, retry/concurrency/audit/history tests, cross-module integration tests, clean-install and upgrade migration tests, TypeScript/lint/build, and final diff/scope review.

## 16. Readiness classification

**`REQUIRES_LOCAL_POLICY`** — The existing asset master and simple maintenance CRUD are reusable, so the domain is not blocked by absent infrastructure. A safe operational V1 cannot finalize return-to-service authority, clinical-use blocking, scope of required inspection/calibration, or maintenance intervals until local engineering and clinical policy supplies those decisions. No implementation was performed.
