# HMS Domain and Module Architecture Audit

**Audit date:** 2026-09-30  
**Scope:** Repository and main HMS database, read-only discovery  
**Main project:** `urcwaqwiqsoiomqovxrf`  
**Production/database writes:** None  
**Source/configuration changes:** None; only the two requested report files were created.

## 1. Executive summary

The audit enumerates 45 business domains or separately named subdomains. One is classified **COMPLETE** (Laboratory, consistent with the prior verified project results); 29 are **IMPLEMENTED BUT PARTIAL**; eight have database and API foundations but no operational UI; three are **DATABASE FOUNDATION ONLY**; three are **NOT PRESENT**; and one, standalone Pathology, is **NOT NECESSARY / SHOULD BE PART OF ANOTHER DOMAIN** because the current Laboratory catalog/specimen/result workflow is the existing diagnostics home. No domain was classified as source/API-only without database support, or as a duplicate with no value at all.

The main HMS database has 199 `hms` base tables, one view, 518 indexes, 1,250 constraints, 42 functions, and 104 non-internal triggers. The `hms` schema has no RLS-enabled tables or policies. Organization boundaries therefore depend on authenticated application-layer authorization and tenant-scoped repository queries. This audit confirms the design in source and current structural metadata; it is not a full authenticated cross-organization runtime test of every module.

The most consequential remaining work is completing clinical workflows whose data/API foundation exists but is not reachable through a dedicated UI: Emergency/Triage, Blood Bank, ICU, Operating Theatre/Surgery with Anesthesia, and Maternity/Newborn. Ambulance has only database tables today and should build on Emergency rather than introduce a second patient/encounter system. Notifications, maintenance/medical gas, staff shifts, and patient-safety workflows also need clear ownership and UI/API integration.

Two business-data configuration findings were identified: expense categories/payment methods are hard-coded, and several money workflows default to `USD` even though the organization model has `default_currency`. No hard-coded department-name array was found in the inspected UI paths; department choices are loaded from the database/API.

## 2. Current HMS architecture

- **Web application:** Next.js App Router under `src/app`; authenticated hospital pages live under `src/app/(hospital)`, with API endpoints under `src/app/api/v1`.
- **Shared application services:** `src/lib` contains database access, authentication, permission checks, and shared infrastructure. Business modules are organized under `src/modules/<domain>` and commonly contain controller, service, repository, mapper, types, and validation files. There are no parallel top-level `src/services`, `src/types`, `src/hooks`, `src/repositories`, or `src/utils` trees in this repository layout.
- **UI:** domain workspaces/components are under `src/components/modules`; shared shell and context are under `src/components/shell`.
- **Database source-of-truth limitation:** `database/` contains a migrations directory, but no complete canonical initial HMS schema snapshot. The live database is substantially broader than the 24 checked-in SQL migration files. A clean database cannot be reconstructed from this migration directory alone.
- **Main database:** schemas observed include `hms`, `auth`, `extensions`, `graphql`, `graphql_public`, `public`, `realtime`, `storage`, and `vault`. The application domain inventory below is for `hms`.
- **Organization inventory:** three organizations are present: Hargeisa Group Hospital, Test Hospital, and Test Hospital B. Across them there are four facilities, six departments, nine roles, and five active user-role rows. The counts are database-wide and contain no patient identifiers.

### Database structure and selected current counts

The full `hms` catalog was inspected for tables, columns, constraints, indexes, functions, triggers, and RLS metadata. The complete structural catalog (3,004 columns and the other objects) is embedded under `database.schemaCatalog` in the [JSON report](./hms-domain-architecture-audit.json); it contains schema metadata only, not table contents. The sections below summarize domain tables, counts, and important scope relationships.

| Domain area | Tables and current row counts |
|---|---|
| Organization structure | `organizations` 3; `facilities` 4; `departments` 6; `wards` 1; `rooms` 1; `beds` 1; `bed_assignments` 3; `locations` 1 |
| People and access | `patients` 6; `staff` 7; `app_users` 8; `roles` 9; `user_roles` 5; `permissions` 361; `role_permissions` 619; `staff_department_assignments` 4 |
| Patient care | `appointments` 13; `provider_schedules` 15; `encounters` 7; `clinical_notes` 3; `conditions` 4; `allergies` 3; `observations` 6; `admissions` 4; `discharges` 3; `patient_transfers` 2 |
| Nursing | `nursing_assessments` 1; `nursing_tasks` 1; revision/event tables exist and are empty |
| Pharmacy | `medications` 6; `medication_requests` 5; `medication_dispenses` 2; `medication_administrations` 0 |
| Pharmacy inventory | `inventory_items` 1; `inventory_batches` 0; `inventory_locations` 0; `stock_balances` 0; `stock_transactions` 0; `stock_requisitions` 0 |
| Laboratory | `lab_test_catalog` 1; `lab_orders` 2; `lab_order_items` 2; `specimens` 2; `lab_results` 2; `lab_result_items` 5; `lab_result_versions` 0 |
| Radiology | `imaging_orders` 1; `imaging_studies` 1; `imaging_reports` 1; `imaging_report_versions` 0; `imaging_critical_events` 0 |
| Blood Bank | `blood_donors` 1; `blood_donations` 1; `blood_units` 1; `blood_requests` 1; `blood_crossmatches` 1; `blood_issues` 0 |
| Emergency/Triage | `emergency_events` 1; `triage_assessments` 1; uses shared `encounters` and `patients` |
| ICU | ICU stays, units, beds, monitoring, fluid, assessments, rounds, handovers, events, discharge summaries and ventilator tables exist; each currently has 0 rows |
| Surgery/Anesthesia | `operating_theatre_sessions`, surgery pre/post-op, surgery cases/procedures, anesthesia assessments/records/recoveries exist; each currently has 0 rows. Generic `procedures` has 1 row. |
| Maternity/Newborn | antenatal, labor, delivery, postpartum, and newborn tables exist; each currently has 0 rows |
| Ambulance | ambulance, request, dispatch, transport, crew, equipment, event, handover, usage-log, and check tables exist; each currently has 0 rows |
| Maintenance/medical gas | `assets` 1; `asset_maintenance` 1; `gas_types` 1; `gas_cylinders` 1; gas-cylinder movements 0 |
| Staff scheduling | `staff_shifts` 0; `attendance` 0; `leave_requests` 0 |
| Quality/public reporting | `incidents` 0; `public_reports` 0; public-report categories 13 and sources 7; associated case/action/history tables are empty |
| Notifications/audit | `notifications` 0; `audit_logs` 21 |
| Queues and service workflow | `queues` 1; `queue_entries` 1; `service_requests` 3; `tasks` 0 |
| Finance/procurement | `expenses` 0; `suppliers` 1; purchase orders/goods receipts 0; patient accounts/invoices/payments/refunds/claims 0 |

The schema contains named constraints and workflow/status fields, but important enum-like fields are generally text/check-constrained rather than modeled through a shared configurable status catalog. Child records often inherit tenant scope through their parent rather than holding a direct `organization_id`.

## 3. Complete domain map

```text
HMS
├── Organization and structure
│   ├── Organizations → Facilities → Departments
│   ├── Wards → Rooms → Beds → Bed assignments
│   ├── Locations and operational resources (assets, medical gas)
│   └── No generic Unit or Service master table
├── People and access
│   ├── Patients; staff/provider records; application users
│   └── Organization-scoped roles → permission catalog → assignments
├── Patient care
│   ├── Appointments/provider availability → Encounters/clinical records
│   ├── Admissions → transfers → discharge; nursing and care plans
│   ├── Emergency events and triage (backend foundation)
│   ├── ICU, surgery, anesthesia and maternity (backend foundations)
│   └── Pharmacy → medication requests → dispensing → administration
├── Diagnostics and transfusion
│   ├── Laboratory (complete and verified previously)
│   ├── Radiology/Imaging (implemented; UI and workflow tests exist)
│   └── Blood Bank (separate donor/unit/crossmatch/issue backend foundation)
├── Operations
│   ├── Inventory, suppliers and procurement
│   ├── Ambulance transport (database foundation only)
│   ├── Asset maintenance and medical gas (API/database, no workspace)
│   └── Staff shifts/attendance (database foundation only)
├── Finance
│   ├── Billing, charges, invoices, payments and refunds
│   ├── Insurance/claims
│   └── Expenses and procurement financial integration
└── Management and safety
    ├── Audit, reports and analytics
    ├── Notifications (table plus settings placeholder; no delivery workflow)
    ├── Support (static help page; no ticket workflow)
    └── Incidents/public reporting (database foundation; no incident workspace)
```

## 4. Feature completeness matrix

`Y` = evidence exists; `P` = partial/stub or backend-only capability; `N` = not found; `—` = not applicable. “Tests” means test files were found, not that this audit ran them. Organization scope means an application/database scope mechanism exists, not that every module received a live cross-org penetration test. Status uses exactly the requested A–I classification.

| Domain | DB | API | UI | Workflow | Perms | Audit | Org scope | Tests | Status |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|---|
| Organization | Y | Y | Y | P | Y | P | Y | — | B — partial |
| Facilities | Y | Y | Y | Y | Y | Y | Y | — | B — partial |
| Departments | Y | Y | Y | Y | Y | Y | Y | — | B — partial |
| Wards/Rooms/Beds | Y | Y | P | P | Y | P | Y | — | B — partial |
| Patients | Y | Y | Y | Y | Y | Y | Y | Y | B — partial |
| Providers | Y | Y | Y | P | Y | Y | Y | — | B — partial |
| Staff directory | Y | Y | Y | P | Y | Y | Y | — | B — partial |
| Users and RBAC | Y | Y | Y | Y | Y | Y | Y | Y | B — partial |
| Settings | Y | Y | Y | P | Y | P | Y | — | B — partial |
| Dashboard | Y | Y | Y | P | Y | — | Y | Y | B — partial |
| Appointments/provider schedules | Y | Y | Y | Y | Y | Y | Y | — | B — partial |
| Encounters/clinical records | Y | Y | Y | Y | Y | Y | Y | — | B — partial |
| Admissions/transfers/discharge | Y | Y | Y | Y | Y | Y | Y | — | B — partial |
| Nursing | Y | Y | Y | Y | Y | Y | Y | Y | B — partial |
| Emergency/Triage | Y | Y | N | P | Y | N | Y | N | E — UI missing |
| ICU/Critical Care | Y | Y | N | P | Y | N | Y | N | E — UI missing |
| Laboratory | Y | Y | Y | Y | Y | Y | Y | Y | A — complete* |
| Radiology/Imaging | Y | Y | Y | Y | Y | Y | Y | Y | B — partial |
| Pathology as a separate module | N | N | N | N | N | N | — | N | I — part of Laboratory |
| Blood Bank/transfusion | Y | Y | N | P | Y | N | Y | N | E — UI missing |
| Pharmacy/medication | Y | Y | Y | P | Y | Y | Y | — | B — partial |
| Pharmacy inventory/requisitions | Y | Y | Y | P | Y | Y | Y | Y | B — partial |
| Surgery/Operating Theatre | Y | Y | N | P | Y | N | Y | N | E — UI missing |
| Anesthesia | Y | Y | N | P | Y | N | Y | N | E — UI missing |
| Maternity/Newborn | Y | Y | N | P | Y | N | Y | N | E — UI missing |
| Ambulance/transport | Y | N | N | P | N | N | P | N | C — database only |
| Equipment/maintenance | Y | Y | N | P | Y | N | Y | N | E — UI missing |
| Medical gas | Y | Y | N | P | Y | N | Y | N | E — UI missing |
| Staff scheduling/attendance | Y | N | N | P | N | N | P | N | C — database only |
| Procurement | Y | Y | Y | Y | Y | Y | Y | Y | B — partial |
| Suppliers | Y | Y | Y | Y | Y | Y | Y | Y | B — partial |
| Billing/charges/invoices | Y | Y | Y | Y | Y | Y | Y | Y | B — partial |
| Payments/refunds | Y | Y | Y | Y | Y | Y | Y | Y | B — partial; part of Billing |
| Insurance/claims | Y | Y | Y | Y | Y | Y | Y | Y | B — partial |
| Expenses | Y | Y | Y | Y | Y | Y | Y | Y | B — partial |
| Queues/service requests/tasks | Y | Y | P | P | Y | P | Y | — | B — partial |
| Reports | Y | Y | Y | Y | Y | Y | Y | Y | B — partial |
| Analytics | Y | Y | Y | Y | Y | P | Y | Y | B — partial |
| Audit | Y | Y | Y | Y | Y | Y | Y | — | B — partial |
| Notifications | Y | N | P | N | P | N | P | N | B — partial |
| Support/helpdesk | N | N | P | N | N | N | — | N | B — UI-only help page |
| Quality/Patient Safety | Y | N | N | P | P | N | P | N | C — database only |
| Dietary/Nutrition | N | N | N | N | N | N | — | N | G — not present |
| Infection Control | N | N | N | N | N | N | — | N | G — not present |
| Housekeeping | N | N | N | N | N | N | — | N | G — not present |

\*Laboratory completeness is based on the prior deployment verification supplied in project context (including its prior test result); tests were not rerun for this discovery report. Radiology is not classified complete because this audit does not establish full authenticated runtime coverage.

## 5. Department architecture

`hms.organizations` owns organizations. `hms.facilities.organization_id` is the direct organization edge. `hms.departments` belongs to a facility through `facility_id` and can reference `parent_department_id`; it does not carry its own organization ID. The six current departments are therefore scoped through their facility. Hargeisa has two, Test Hospital three, and Test Hospital B one.

Wards, locations, rooms, beds and bed assignments are separate records with foreign-key relationships to facility/department/location/ward/room. `department_type`, `location_type`, `ward_type`, and `room_type` are fields, not a shared type/catalog table. A generic organizational `units` table was not found. ICU has a dedicated `icu_units` table, but it is not a generic hospital-unit model. Billing has `charge_catalog`; that is a charge/pricing catalog, not a general clinical-service catalog. `service_requests` are patient/encounter requests, not a master list of services.

The Department Management page and `/api/v1/departments` load departments dynamically. No hard-coded Emergency/Laboratory/Radiology department array was found. Database-driven department selection is present, although the schema does not enforce a normalized department-type catalog.

| Concept | Current representation | Architecture classification |
|---|---|---|
| Organization | `organizations` | Tenant boundary |
| Facility | `facilities.organization_id` | Physical/administrative site under an organization |
| Department | `departments.facility_id`, optional parent | Organization-configured department, scoped through facility |
| Ward | `wards` and facility/department/location references | Inpatient care area |
| Room/Bed | `rooms`, `beds`, `bed_assignments` | Physical resources and occupancy |
| Unit | No generic unit table; `icu_units` is ICU-specific | Current schema does not support a common unit distinction |
| Service | `charge_catalog` and transactional `service_requests` | Pricing catalog/request workflow, not a complete service master |
| Resource | Beds, inventory, assets, gas cylinders, locations | Resource records belong to separate operational models |

Emergency, Laboratory, Radiology, Pharmacy, Blood Bank and Maternity can be configured as departments where the hospital chooses; doing that alone does not create their operational workflow. ICU is a specialty unit/ward workflow with dedicated unit and bed tables. Operating Theatre is represented by an operating-theatre session associated with locations/departments, not a theatre master record. Ambulance is a fleet/transport resource and workflow, not a ward. Dietary and Housekeeping are absent; current schema cannot distinguish their service/resource catalogs from departments through dedicated domain models.

## 6. Ambulance audit

Ten ambulance/fleet tables were found: `ambulances`, `ambulance_requests`, `ambulance_dispatches`, `ambulance_transports`, `ambulance_crew_assignments`, `ambulance_equipment`, `ambulance_events`, `ambulance_handovers`, `ambulance_usage_logs`, and `ambulance_checks`; all have zero rows. No ambulance API route, module, UI, permission namespace, audit writer integration, or test file was found. The schema relates vehicles to assets/facilities/locations and transport requests to patient/encounter/admission/facility context. Classify it as **DATABASE FOUNDATION ONLY**. Architecturally it is a transport/fleet resource workflow; it should reuse Emergency encounters, patients, facilities, staff, and existing asset records.

## 7. Blood Bank audit

`blood_donors`, `blood_donations`, `blood_units`, `blood_requests`, `blood_crossmatches`, and `blood_issues` form a distinct traceable donor → donation → unit → request/crossmatch → issue chain. Current counts are 1, 1, 1, 1, 1, and 0 respectively. Dedicated REST routes and `src/modules/blood-*` controllers/services/repositories/types/validation exist, and the catalog contains 19 `blood_bank` permissions. There is no operational Blood Bank page/workspace, no direct audit-writer integration, and no named Blood Bank test. This is **UI MISSING**, not a duplicate of Laboratory. Laboratory may process diagnostic tests; Blood Bank needs its own unit inventory, compatibility, issue, and transfusion traceability workflow.

## 8. Emergency / ER audit

`emergency_events` (1) and `triage_assessments` (1) plus dedicated APIs and module services exist. Triage can attach to the existing patient; emergency events can attach to an existing encounter. Four permissions exist for each catalog group. There is no dedicated Emergency/ER page, intake queue, or test file, and these modules do not call the shared audit writer. Existing appointments, encounters, admissions, nursing, beds, and clinical records cover reusable foundations, but do not provide a complete unscheduled emergency arrival, triage, stabilization, disposition, and admission UI. This is **UI MISSING** with backend workflow foundations.

## 9. ICU audit

ICU has dedicated tables for units, beds, stays/admissions, monitoring, clinical care/events, fluid records, assessments, rounds, handovers and discharge summaries. Ventilator assignments/settings/events and ventilators are modeled separately. All ICU/ventilator tables are empty. API routes and `src/modules/icu-*` services/controllers/repositories/types/validation exist; there is no ICU workspace/page, no dedicated test, and no direct audit-writer integration. It should reuse general beds, admissions, encounters, patients, observations, nursing, medications and staff rather than create parallel patient or bed records. Classification: **UI MISSING**.

## 10. Surgery / Operating Theatre audit

The database has `operating_theatre_sessions`, `surgery_preop_assessments`, `surgery_postop_recoveries`, `surgery_cases`, and `surgery_procedures`, all empty. Generic `procedures` has one record. Routes and controller/service/repository/validation/type layers exist for surgery cases and procedures; there is no dedicated operating theatre/surgery UI or test. The three-code surgery permission catalog is present, but Hargeisa has no surgery grants. Theatre sessions are anchored to existing locations/departments; there is no standalone theatre resource master. Classification: **UI MISSING**. Reuse patients, encounters, admissions, providers, procedures and locations.

## 11. Anesthesia audit

Anesthesia assessment, record and recovery tables and REST/module layers exist, all empty. No anesthesia UI or named test was found. The module has no direct audit-writer integration. Anesthesia is a distinct perioperative workflow, but should connect to surgery cases and existing encounters/admissions; it should not create another procedure, patient, or encounter model. Classification: **UI MISSING**.

## 12. Dietary / Nutrition audit

No dedicated diet order, meal, nutrition service, delivery, or menu table/API/UI/permission workflow was found. A nutrition-related field in ICU assessment is not a dietary module. Classification: **NOT PRESENT**. A future workflow should integrate with patient/admission/ward and clinician-entered diet orders, rather than introduce another patient or admission domain.

## 13. Infection Control audit

No dedicated healthcare-associated infection, isolation, exposure, outbreak, or infection-control tables, API, UI, permission group, or tests were found. Free-text risk fields in other clinical forms do not constitute an infection-control workflow. Classification: **NOT PRESENT**.

## 14. Maintenance / Biomedical audit

`assets` has 1 row and `asset_maintenance` has 1 row. Asset and maintenance APIs plus `src/modules/assets` and `src/modules/asset-maintenance` layers exist. There is no dedicated maintenance workspace/page or named test; these modules do not call the shared audit writer. Asset/maintenance records are organization/facility scoped, and maintenance links to assets and staff. Medical gas is modeled separately below. Classification: **UI MISSING**. Keep existing asset/maintenance records intact; do not build a second procurement or inventory system.

## 15. Staff Scheduling audit

`staff_shifts`, `attendance`, and `leave_requests` exist but are empty. No shift/roster/attendance API route, module, page, permission group, or named test was found. `provider_schedules` has 15 rows and supports appointment availability; it is not staff shift scheduling. Classification: **DATABASE FOUNDATION ONLY**. Future clinical shifts should reference existing staff and department/facility assignments, not become an unbounded HR replacement.

## 16. Quality / Patient Safety audit

`incidents` and `public_reports` are empty. Public-report categories (13) and sources (7) are configured, with auxiliary public-report workflow/history tables present but empty. No incident-management API, dedicated quality/safety workspace, or named test was found; no direct audit-writer coverage exists. `reports` is report generation and is not a safety-case workflow. Classification: **DATABASE FOUNDATION ONLY**. The schema can seed a safety/report domain, but there is not yet an operational incident lifecycle.

## 17. Notifications audit

`notifications` exists with 0 rows. No notification API/service, delivery worker, email/SMS integration, event subscription, or test was found. `/notifications` leads to a Settings notifications section whose component displays an unavailable placeholder. Classification: **IMPLEMENTED BUT PARTIAL** (database plus placeholder only). This should be a cross-cutting delivery/preferences capability fed by existing domain events, not a second audit or task system.

## 18. Support audit

`/support` and `SupportWorkspace` render a static help/account page. The page explicitly states that an in-app support request inbox is not connected. No ticket/helpdesk table or API was found. Classification: **IMPLEMENTED BUT PARTIAL; UI-ONLY HELP**. Do not treat the existing public-report or patient complaint concepts as an internal technical-support queue without a deliberate product requirement.

## 19. Hard-coded business-data findings

No hard-coded department/facility/ward/unit name array was found in the inspected UI source. Department, facility, supplier and location choices are fetched from the application APIs. State-machine status values are code-defined in validation/workflow rules; those are workflow contracts and were not flagged merely for being literals.

| File and line | Hard-coded data | Why it matters | Recommended source |
|---|---|---|---|
| `src/components/modules/expenses/expenses-workspace.tsx:12-14`; `src/modules/expenses/expense-rules.mjs:2-8` | Expense categories: Utilities, Rent, Supplies, Maintenance, Transport, Equipment, Services, Other; methods: CASH, BANK_TRANSFER, MOBILE_MONEY, CARD, OTHER | Expense rows store category/payment method as text; hospitals may need organization-specific options and reporting consistency. | Organization-scoped expense category/payment-method configuration, or a documented shared catalog. |
| `src/components/modules/billing/billing-workspace.tsx:20,52,102`; `src/modules/billing/billing.service.ts:112-114,178,349,495` | `USD` fallback/default for display/account/payment flows; payment methods are also an explicit service allowlist. | Organization settings already store `default_currency`; USD defaults can mislabel/create amounts if the hospital uses another currency. | Read `organizations.default_currency`; keep method/state allowlists only if intentionally global and product-owned. |
| `src/components/modules/expenses/expenses-workspace.tsx:22,74,176`; `src/modules/expenses/expense-rules.mjs:57,151` | `USD` formatting/create fallback. | Same organization-currency mismatch risk. | Organization default currency. |
| `src/components/modules/procurement/procurement-workspace.tsx:24,107,164,170,270-279`; `src/modules/procurement/procurement-rules.mjs:134`; `src/modules/procurement/procurement.service.ts:147` | `USD` display/create/normalization fallback. | Purchase documents should respect organization/procurement currency policy. | Organization currency/configuration, subject to supplier/order currency support. |

No fix was made. No broad inventory of harmless display labels is included.

## 20. Duplication and reuse risks

| Future work | Decision | Existing model to reuse |
|---|---|---|
| Emergency/ER | REUSE EXISTING | Patients, encounters, emergency events, triage assessments, admissions, beds, nursing and clinical notes. Add arrival/queue/disposition workflow where absent. |
| Blood Bank | NEW DOMAIN REQUIRED | Dedicated donor, donation, unit, request, crossmatch and issue chain exists; do not fold blood inventory into Laboratory. Reuse patient/encounter and inventory/audit conventions. |
| ICU | REUSE EXISTING | ICU specialty tables plus general beds, admissions, encounters, patients, observations, nursing, medications and staff. Do not build a second bed/admission/vitals system. |
| Surgery + Anesthesia | NEW WORKFLOW, REUSE CORE | Existing procedure, surgery, anesthesia, encounter/admission and location models. Connect them; do not create another patient/procedure/encounter. |
| Ambulance | NEW TRANSPORT WORKFLOW, REUSE CORE | Ambulance tables, assets, staff, facility/location, Emergency encounters/admissions. No second patient registry. |
| Maternity/Newborn | NEW SPECIALTY WORKFLOW, REUSE CORE | Antenatal/delivery/postpartum/newborn tables; existing patient, encounter, admission and staff. |
| Notifications | NEW CROSS-CUTTING DELIVERY | Existing domain events, audit and user/organization context; do not create a second task/audit system. |
| Support | NEW DOMAIN ONLY IF REQUIRED | No helpdesk workflow exists. Keep separate from clinical patient safety and public reports. |
| Quality/Patient Safety | EXTEND EXISTING FOUNDATION | `incidents`, `public_reports`, categories, tasks and audit; avoid a duplicate generic complaint/ticket model. |
| Dietary | NEW WORKFLOW IF REQUIRED | Reuse patient, admission, ward, clinical orders and kitchen resources; no diet subsystem exists. |
| Infection Control | NEW DOMAIN REQUIRED | No HAI/isolation/exposure workflow exists; integrate with existing patient/encounter/admission and audit. |
| Pathology | NOT NECESSARY AS A SEPARATE BASE DOMAIN | Laboratory already owns test catalog, orders, specimens and results; a pathology specialty can be represented within that domain unless a distinct workflow is established. |
| Standalone Payments | NOT NECESSARY AS A SECOND SYSTEM | Payments/refunds are already Billing capabilities and tables; the `/payments` page reuses Billing workspace. |
| Inventory/Facilities/Departments/Users/Clinical records | REUSE EXISTING | Avoid duplicate inventory, resource, tenant, user, encounter, admission, bed, note, observation, medication, billing, or audit models. |

## 21. Permission architecture

`src/lib/permission-codes.ts` is the application permission-code source; controllers call shared authorization checks. The production catalog has 361 unique permission codes and 619 role-permission links. No duplicate permission code or duplicate role-permission pair was found. Three catalog codes have no role assignment: `inventory.stock_balances.update`, `permissions.permissions.create`, and `permissions.permissions.update`. No wildcard permission codes were found.

The permission catalog has module groups for core care, billing, inventory, Laboratory, Imaging, Nursing, Blood Bank, Emergency/Triage, ICU, Surgery, Anesthesia, equipment/maintenance, and medical gas. Exact code constants are in `src/lib/permission-codes.ts`, while controller guards determine each API action’s required code. The database-wide aggregate query did not produce a self-consistent per-module catalog/link breakdown, so this report does not attribute per-module totals. The stable verified totals and role-level counts are reported below.

Roles are organization-scoped; the database has eight Hargeisa roles and one Test Hospital B role. Hargeisa Administrator has 220 explicit permission links, including all 23 Laboratory permissions and 15 Imaging permissions. Laboratory Technician has two Laboratory grants; Laboratory Verifier has three. The Senior Doctor role has the Laboratory submit grant. Hargeisa has no grants in the observed Blood Bank, Emergency/Triage, Surgery or Patient Safety module groups. Several such grants are present on Test Hospital B's `b-admin`; they are organization-scoped and must not be copied across tenants. Administrator coverage for newly exposed clinical domains is a product/RBAC decision, not implied by the existence of the permission catalog.

## 22. Organization isolation

`src/lib/auth.ts` resolves authenticated identity to an active application user/staff context and organization; `src/lib/authorization.ts` checks explicit permission codes. Repository queries generally constrain direct `organization_id` columns or join through the authorized organization’s facility, encounter, patient, role, or parent record. Departments inherit scope through facility; child result/specimen records often inherit from their parent order/encounter.

The database has 0 RLS-enabled `hms` tables out of 199 and 0 `hms` policies. That matches the stated architecture decision not to add RLS, but means all tenant safety depends on server-side authorization and correctly scoped queries. Existing integration/security test files do not constitute a complete authenticated cross-organization runtime test for every domain. New API foundations were source-inspected for scoped repository patterns; no live end-to-end testing was done here.

## 23. Auditability

`hms.audit_logs` has 21 rows. `src/modules/audit/audit.writer.ts` derives the actor from authenticated application context and writes through a database client. The writer is used across core modules including admissions, appointments, billing, clinical notes, encounters, expenses, facilities, imaging, insurance, inventory, Laboratory, nursing, patients, procurement, RBAC, reports, staff, suppliers and transfers.

**GOOD/PARTIAL:** core transaction-oriented modules commonly record explicit events; Laboratory and Imaging also have correction/report version structures, while nursing, care-plan, medication-administration and related workflows have revision/event tables.  
**PARTIAL:** audit calls are not uniform; some `recordAuditEvent` paths manage their own transaction, so not every action is guaranteed to commit atomically with the domain change.  
**MISSING direct writer coverage:** Blood Bank, Emergency/Triage, ICU, Surgery, Anesthesia, Ambulance, asset maintenance, medical gas, notifications and the incident/public-report foundation were not in the audit-writer import inventory. Database triggers or revision tables are not equivalent to actor-attributed audit-log entries. This audit did not attempt destructive API operations or classify every individual endpoint’s deletion behavior.

## 24. Test coverage and build status

No tests, type checks, lint, or production build were run for this read-only discovery task. Existing test files were inventoried only. Per project context, authenticated runtime verification is unavailable for many modules; do not infer absence of implementation from that limitation.

Relevant test files found include:

- `tests/analytics-database.integration.test.mjs`, `tests/analytics-rules.test.mjs`
- `tests/billing-database.integration.test.mjs`, `tests/billing-money.test.mjs`
- `tests/expenses-database.integration.test.mjs`, `tests/expenses-rules.test.mjs`
- `tests/hospital-shell.test.mjs`
- `tests/insurance-database.integration.test.mjs`, `tests/insurance-rules.test.mjs`
- `tests/inventory-rules.test.mjs`
- `tests/laboratory-application.integration.mjs`, `tests/laboratory-database.integration.mjs`, `tests/laboratory-migration.test.mjs`, `tests/laboratory-rbac-role-mapping.integration.cjs`, `tests/laboratory-workflow.test.mjs`
- `tests/main-system-inventory.mjs`, `tests/main-system-replica.integration.test.mjs`
- `tests/nursing-implementation.test.mjs`, `tests/nursing-workflow.test.mjs`
- `tests/patients-dashboard-ui.test.mjs`, `tests/payments-rules.test.mjs`
- `tests/procurement-database.integration.test.mjs`, `tests/procurement-rules.test.mjs`
- `tests/radiology-workflow.test.mjs`
- `tests/reports-database.integration.test.mjs`, `tests/reports-rules.test.mjs`
- `tests/suppliers-database.integration.test.mjs`, `tests/suppliers-rules.test.mjs`
- `tests/phase6-authenticated-security.integration.cjs`

No domain-named tests were found for Ambulance, Blood Bank, Emergency/Triage, ICU, Surgery/Anesthesia, Dietary, Infection Control, Maintenance, Staff Scheduling/Attendance, Notifications, Incidents/Quality or Support. Laboratory’s prior verified 19/19 result is from project context and was not rerun.

## 25. Remaining modules and priority classification

Priorities reflect existing data/API readiness, clinical dependencies, and duplication risk—not a generic hospital checklist.

| Priority | Work | Factual basis |
|---|---|---|
| **P0 — integrity prerequisite** | Add/maintain automated authenticated cross-organization tests for every API foundation before exposing it. | No `hms` RLS exists, so isolation is application-layer; the new-domain APIs do not have named integration tests. This is a security/integrity prerequisite, not a new department module. |
| **P1 — major clinical workflows** | Emergency/Triage; Blood Bank; ICU; Surgery/Operating Theatre with Anesthesia; Maternity/Newborn. | Dedicated schema/API foundations already exist; each represents an independent clinical workflow with missing user-facing operations. Emergency should precede Ambulance; surgery and anesthesia should be designed together. |
| **P2 — operational support** | Asset maintenance/biomedical and medical gas; staff shift/attendance; Notifications; Quality/Patient Safety; Ambulance after Emergency workflow. | Some have existing tables/APIs but no UI; shifts and ambulance are database-only; notifications have only a table/settings stub; quality tables lack a workflow. Ambulance depends on emergency disposition and fleet/resource workflows. |
| **P3 — optional/organization-specific** | Dietary/Nutrition, Infection Control, internal Support/helpdesk, Housekeeping. | No dedicated domain workflow exists; scope, users, and operational policy need definition. They should integrate with existing patient/ward/org models if approved. |
| **NOT REQUIRED as separate base module** | Pathology; a second Payment system; generic duplicate patient/encounter/admission/bed/medication/inventory/billing/audit/department/task models. | Existing Laboratory, Billing and core HMS domains already own these concepts. Extend their workflows where necessary. |

## 26. Recommended implementation order

1. Establish reusable authenticated cross-organization API tests and per-domain audit requirements before UI exposure; this follows from the lack of database RLS.
2. Complete Emergency/Triage UI and disposition flow against existing encounters, triage, admissions, beds and nursing. This creates the clinical arrival/disposition foundation Ambulance needs.
3. Complete Blood Bank UI and verify unit-level traceability, crossmatch and issue workflow. It is separate from Laboratory and already has a dedicated backend/data chain.
4. Complete ICU operations using existing ICU records plus general beds/admissions/nursing/observations and add explicit audit coverage.
5. Deliver Surgery and Anesthesia as one coordinated perioperative workflow connected to existing procedures, locations, encounters and admissions.
6. Complete Maternity/Newborn using the existing specialty API/data model and shared patient/encounter/admission records.
7. Add asset-maintenance/medical-gas workspaces and staff shift/attendance APIs only after deciding organization-scoped policies and audit events.
8. Build Notifications as a cross-cutting event/delivery service after event ownership, user preferences, and delivery channels are specified.
9. Add Quality/Patient Safety operations on the existing incident/public-report tables; define its separation from public reports and support tickets first.
10. Add Ambulance operations once Emergency intake/disposition and fleet ownership are defined. Add Dietary, Infection Control, Support tickets, or Housekeeping only with a clear local operational requirement.

This is a recommendation from the inspected dependencies, not a change to the frozen navigation or a claim that authenticated user sessions are currently available.

## 27. Modules that should not be created

- A second patient, user, role, department, encounter, admission, transfer, bed, observation, medication, inventory, billing, payment, or audit subsystem.
- Standalone Pathology as a separate base module unless a distinct pathology workflow is specified; use Laboratory catalog/workflow foundations first.
- A second Payment application/domain; extend Billing’s payment/refund flows.
- A generic Unit table solely to label every service. Current distinction is facility → department → ward/location/room/bed, with ICU-specific units; only add a generic layer for a concrete cross-specialty requirement.
- A separate patient complaint/helpdesk system that duplicates public reports/incidents without defining distinct ownership and confidentiality.

## 28. Known limitations

- The live database was queried read-only. This report contains aggregate counts and structural metadata only; it contains no patient identifiers or clinical record contents.
- The JSON companion contains the column-by-column catalog for all `hms` relations. The live schema—not the repository migration folder—is the current complete definition because a canonical initial schema migration is absent.
- The source and schema were inspected; no SQL mutation, migration, permission update, RLS change, source edit, test execution, lint, typecheck, build, or authenticated browser session was performed.
- A permission catalog entry or API route is not proof of an operational UI or a complete workflow. “Tests found” is not “tests pass.”
- Existing module maturity is not uniform. The matrix marks support present at the layer observed and does not imply production certification for every feature.

## 29. Exact files, routes, migrations, and tables inspected

### Core source paths

The JSON companion's `exactSourceFileInventory` lists the exact enumerated source, API, UI, module, migration, and test-code paths by repository root. The focused files below identify the review anchors; the inventory is not a claim that every listed file was individually opened line-by-line.

- `src/app/(hospital)/layout.tsx` and `src/app/(hospital)/*/page.tsx` — authenticated route/page inventory.
- `src/app/api/v1/**/route.ts` — API route inventory, including blood, ICU, triage/emergency, surgery, anesthesia, maternity, asset maintenance and gas routes.
- `src/components/modules/**` — workspaces/forms/queues and Settings/Support placeholders.
- `src/components/shell/hospital-shell.tsx` — shared authenticated organization/user context.
- `src/lib/auth.ts`, `src/lib/authorization.ts`, `src/lib/database.ts`, `src/lib/permission-codes.ts` — connection, authenticated organization scope, permissions.
- `src/modules/audit/audit.writer.ts` — actor attribution and audit persistence.
- Representative foundation modules: `src/modules/blood-donors/*`, `src/modules/blood-units/*`, `src/modules/blood-crossmatches/*`, `src/modules/emergency-events/*`, `src/modules/triage-assessments/*`, `src/modules/icu-*/*`, `src/modules/surgery-cases/*`, `src/modules/surgery-procedures/*`, `src/modules/anesthesia-*/*`, `src/modules/antenatal/*`, `src/modules/postpartum/*`, `src/modules/newborns/*`, `src/modules/asset-maintenance/*`, `src/modules/gas-*/*`.
- Business-data references: `src/components/modules/expenses/expenses-workspace.tsx`, `src/modules/expenses/expense-rules.mjs`, `src/components/modules/billing/billing-workspace.tsx`, `src/modules/billing/billing.service.ts`, `src/components/modules/procurement/procurement-workspace.tsx`, `src/modules/procurement/procurement-rules.mjs`, `src/modules/procurement/procurement.service.ts`, `src/components/modules/settings-workspace.tsx`, `src/components/modules/support-workspace.tsx`.
- Database directory: `database/migrations/` (24 SQL files; no initial full schema snapshot).

### Domain tables inspected

`organizations`, `facilities`, `departments`, `wards`, `locations`, `rooms`, `beds`, `bed_assignments`, `staff`, `staff_department_assignments`, `provider_schedules`, `app_users`, `roles`, `user_roles`, `permissions`, `role_permissions`, `patients`, `appointments`, `encounters`, `encounter_locations`, `encounter_participants`, `clinical_notes`, `conditions`, `allergies`, `observations`, `admissions`, `discharges`, `patient_transfers`, `nursing_assessments`, `nursing_tasks`, nursing revision/event tables, `medications`, `medication_requests`, `medication_dispenses`, `medication_administrations`, `inventory_items`, `inventory_batches`, `inventory_locations`, `stock_balances`, `stock_transactions`, `stock_requisitions`, `lab_test_catalog`, `lab_orders`, `lab_order_items`, `specimens`, `lab_results`, `lab_result_items`, `lab_result_versions`, `imaging_orders`, `imaging_studies`, `imaging_reports`, `imaging_report_versions`, `imaging_critical_events`, all six Blood Bank tables, `emergency_events`, `triage_assessments`, all ICU and ventilator tables, `operating_theatre_sessions`, surgery case/procedure/pre/post-op tables, anesthesia tables, antenatal/labor/delivery/postpartum/newborn tables, all ambulance tables, `assets`, `asset_maintenance`, `gas_types`, `gas_cylinders`, `gas_cylinder_movements`, `staff_shifts`, `attendance`, `leave_requests`, `incidents`, public-report tables, `notifications`, `audit_logs`, `queues`, `queue_entries`, `service_requests`, `tasks`, and finance/procurement tables (`expenses`, `suppliers`, `purchase_orders`, `goods_receipts`, `patient_accounts`, `invoices`, `payments`, `refunds`, `claims`).

### Migration inventory

`20260925_pharmacy_inventory.sql`; `20260926_laboratory_workflow.sql`; `20260927_laboratory_rbac_assignments.sql`; `20260928_nursing_rbac_assignments.sql`; `20260928_nursing_rbac_catalog.sql`; `20260928_nursing_workflow.sql`; `20260928_radiology_admin_rbac.sql`; `20260928_radiology_workflow.sql`; `20260929_billing_invoice_refund_workflow.sql`; `20260929_billing_invoice_updated_at.sql`; `20260929_billing_rbac.sql`; `20260929_billing_refund_allocation.sql`; `20260929_billing_workflow.sql`; `20260929_expenses_created_at_fix.sql`; `20260929_expenses_rbac.sql`; `20260929_expenses_workflow.sql`; `20260929_insurance_guards.sql`; `20260929_insurance_rbac.sql`; `20260929_insurance_workflow.sql`; `20260929_procurement_rbac.sql`; `20260929_procurement_workflow.sql`; `20260929_suppliers_goods_receipt_scope_fix.sql`; `20260929_suppliers_rbac.sql`; `20260929_suppliers_workflow.sql`.

## 30. Final discovery conclusion

The system has a broad and real operational core, plus several substantial clinical database/API foundations. The next build should complete a backend-backed clinical workflow rather than create another parallel resource or patient model. **Recommended next module: Emergency/Triage**, preceded by authenticated cross-organization regression coverage; it is already connected to encounters and triage and is the strongest dependency for later Ambulance work. Blood Bank is the next independent high-priority specialty workflow. Navigation remains intentionally unchanged.
