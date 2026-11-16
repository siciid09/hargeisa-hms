# ICU / Critical Care Readiness Audit — 2026-10-02

## Result

**REQUIRES_DATABASE_MODEL_CHANGES**

ICU has a broad database foundation and four ICU-named API families, but the API families currently write ICU-tagged records into shared admissions, beds, observations, and care-plans tables. They do not use the dedicated ICU stay, assessment, event, round, handover, fluid, discharge-summary, or ventilator tables. There is no ICU workspace, ICU audit-writer integration, ICU-specific test suite, or complete lifecycle API. The existing foundation is useful, but it does not yet provide an auditable end-to-end critical-care workflow.

## Scope and safety

- Repository/code inspection, local disposable database reads, and a current remote catalog-only check.
- Local database: 127.0.0.1:5433, database hms_baseline_replay, user postgres, PostgreSQL 17.11. Identity was verified; three read-only catalog transactions were rolled back.
- Remote database: configured HMS project urcwaqwiqsoiomqovxrf, database postgres, user postgres, PostgreSQL 17.6, port 5432. The configured project reference matched the explicit expected reference. Node TLS was encrypted and CA/hostname-authorized. Nine catalog SELECT statements ran inside BEGIN TRANSACTION READ ONLY, followed by ROLLBACK.
- Remote writes/DML/migrations: **0 / 0 / 0**. No remote clinical/application rows or remote row counts were selected.
- No application data rows were selected. ICU/ventilator table counts only were read locally; all 15 specialized tables had zero rows in this local replay. Remote row counts were not queried.
- No source, migration, permission, navigation, database object, or Emergency/Triage changes were made.
- The current remote ICU catalog was checked during this audit and matches the local replay and the recorded ICU schema shape: 15 tables, the same table columns, 76 constraints, 27 indexes, four updated_at triggers, and no RLS policies. No remote row counts were checked. The prior full-HMS reference is the 2026-09-30 capture, SHA-256 462364891f099fc736464c13f195ba51870cec650211b9d62cb4539159f348f8; it was not used to infer current runtime data or grants.
- Relevant prior local architecture evidence: tests/reports/hms-domain-architecture-audit.md, which also recorded no ICU UI, no ICU tests, empty ICU tables, and no ICU calls to the shared audit writer.

## 1. Current ICU database inventory

The current remote PostgreSQL 17.6 catalog and local PostgreSQL 17.11 disposable replay each contain 11 ICU tables and four ventilator tables, with the same 227 columns and all 15 relations ordinary tables. The local replay tables were empty at audit time. Remote table row counts were not queried.

| Table | Columns and purpose represented by the current schema |
|---|---|
| hms.icu_units | 12: id, facility_id, department_id, location_id, code, name, icu_type, description, capacity, is_active, created_at, updated_at |
| hms.icu_beds | 15: id, icu_unit_id, bed_id, bed_number, bed_type, monitoring_level, has_cardiac_monitor, has_ventilator, has_oxygen, has_suction, status, notes, is_active, created_at, updated_at |
| hms.icu_stays | 22: id, facility_id, patient_id, encounter_id, admission_id, icu_unit_id, icu_bed_id, stay_number, admission_datetime, admission_source, admission_reason, primary_diagnosis, acuity_level, attending_staff_id, admitting_staff_id, discharge_datetime, discharge_destination, discharge_reason, status, created_by, created_at, updated_at |
| hms.icu_bed_assignments | 10: id, icu_stay_id, icu_bed_id, assigned_at, released_at, reason, assigned_by, released_by, notes, created_at |
| hms.icu_monitoring_records | 24: id, icu_stay_id, patient_id, recorded_at, recorded_by, heart_rate, respiratory_rate, systolic_bp, diastolic_bp, mean_arterial_pressure, oxygen_saturation, temperature, glucose, consciousness_level, pain_score, oxygen_support, oxygen_flow, oxygen_unit, neurological_status, respiratory_status, cardiovascular_status, other_findings, source, created_at |
| hms.icu_assessments | 20: id, icu_stay_id, patient_id, assessment_datetime, assessment_type, assessed_by, airway_status, breathing_status, circulation_status, neurological_status, renal_status, gastrointestinal_status, infection_status, skin_status, mobility_status, nutrition_status, fluid_status, assessment_summary, clinical_plan, created_at |
| hms.icu_fluid_records | 12: id, icu_stay_id, patient_id, record_datetime, record_type, category, amount, unit, source_description, recorded_by, notes, created_at |
| hms.icu_rounds | 14: id, icu_stay_id, patient_id, round_datetime, round_type, lead_staff_id, participants, clinical_summary, assessment, plan, pending_actions, escalation_required, escalation_notes, created_at |
| hms.icu_clinical_events | 11: id, icu_stay_id, patient_id, event_datetime, event_type, severity, description, intervention, outcome, staff_id, created_at |
| hms.icu_handovers | 18: id, icu_stay_id, patient_id, handover_datetime, from_staff_id, to_staff_id, shift, clinical_summary, current_condition, active_problems, medications, devices, pending_tasks, risks, escalation_plan, notes, acknowledged_at, created_at |
| hms.icu_discharge_summaries | 17: id, icu_stay_id, patient_id, summary_datetime, prepared_by, admission_summary, major_events, procedures, treatments, medications, clinical_course, condition_at_transfer, outstanding_issues, follow_up_plan, destination, notes, created_at |
| hms.ventilators | 13: id, facility_id, asset_id, equipment_code, manufacturer, model, serial_number, ventilator_type, status, current_icu_bed_id, notes, created_at, updated_at |
| hms.ventilator_assignments | 10: id, ventilator_id, icu_stay_id, patient_id, assigned_at, released_at, assigned_by, released_by, reason, notes |
| hms.ventilator_settings | 19: id, ventilator_assignment_id, recorded_at, recorded_by, mode, fio2, peep, pressure_support, tidal_volume, respiratory_rate, inspiratory_pressure, inspiratory_time, flow_rate, target_saturation, actual_saturation, other_settings, clinical_reason, notes, created_at |
| hms.ventilator_events | 10: id, ventilator_assignment_id, event_datetime, event_type, severity, description, action_taken, staff_id, resolved_at, created_at |

### Constraints, indexes, triggers, RLS

For the 11 ICU and four ventilator tables together, the local catalog reports 76 constraints: 15 primary keys, 52 foreign keys, four unique constraints, and five checks. The checks enforce nonnegative unit capacity and fluid amount, and release/discharge time not earlier than assignment/admission time. Unique constraints cover ICU bed number within a unit, stay number within facility, unit code within facility, and ventilator equipment code within facility.

There are 27 indexes: one primary-key index per table plus 12 non-primary indexes. The non-primary indexes are:

- icu_assessments(icu_stay_id, assessment_datetime)
- icu_beds unique (icu_unit_id, bed_number)
- icu_clinical_events(icu_stay_id, event_datetime)
- icu_monitoring_records(icu_stay_id, recorded_at)
- icu_stays unique (facility_id, stay_number), plus indexes on patient_id, status, and icu_unit_id
- icu_units unique (facility_id, code)
- ventilator_assignments(icu_stay_id)
- ventilator_settings(ventilator_assignment_id, recorded_at)
- ventilators unique (facility_id, equipment_code)

Four non-internal triggers update updated_at on icu_beds, icu_stays, icu_units, and ventilators using the shared hms.set_updated_at() function. No ICU workflow or history trigger was found. RLS is disabled and there are zero policies on all 15 tables.

The foreign-key graph links ICU units to facilities/departments/locations; ICU beds to units and general beds; ICU stays to facility, patient, encounter, admission, ICU unit/bed, staff, and app user; and clinical child records to ICU stay, patient, and staff. Ventilator rows link to assets, facilities, ICU beds/stays, and staff. These are mostly independent single-column foreign keys: they do not enforce that the patient matches the encounter or ICU stay, that a child row's patient matches its stay, or that referenced staff/facility/unit belong to the same organization. Application checks are therefore material.

Related shared-domain tables are present in the local schema: organizations, facilities, departments, locations, wards, rooms, beds, bed_assignments, admissions, encounters, patients, staff, patient_transfers, nursing assessments/tasks/fluid entries/handovers, observations, medication requests/administrations, lab orders/results, imaging orders/reports, procedures, audit_logs, and permissions.

## 2. Current ICU application inventory

### API and code modules

Four flat API families are present. Each collection route supports GET and POST; each detail route supports GET and PATCH. There are no ICU DELETE, unit-management, ICU bed-assignment, rounds, handover, clinical-event, discharge-summary, or ventilator routes.

| API | Controller/service/repository/validation | Actual persistence target |
|---|---|---|
| /api/v1/icu-admissions and /[icuAdmissionId] | src/modules/icu-admissions/icu-admission.controller.ts, .service.ts, .repository.ts, .validation.ts | hms.admissions. The repository creates/updates ordinary admissions and tags metadata with icu=true, unitType=ICU, acuity, attending/admitting ICU staff IDs, location, support, and related free-form fields. |
| /api/v1/icu-beds and /[icuBedId] | src/modules/icu-beds/icu-bed.controller.ts, .service.ts, .repository.ts, .validation.ts | hms.beds, constrained by a generic ward whose ward_type is ICU. The API exposes generic bed fields and optional metadata; dedicated hms.icu_beds equipment/monitoring fields are not used. |
| /api/v1/icu-monitoring and /[icuMonitoringId] | src/modules/icu-monitoring/icu-monitoring.controller.ts, .service.ts, .repository.ts, .validation.ts | hms.observations with category icu_monitoring and metadata. The DTO supports common values, optional encounter/admission/bed identifiers, monitoring type/frequency, device fields, and alert level. hms.icu_monitoring_records is not used. |
| /api/v1/icu-care and /[icuCareId] | src/modules/icu-care/icu-care.controller.ts, .service.ts, .repository.ts, .validation.ts | hms.care_plans with metadata icu=true and unitType=ICU. ICU plans such as respiratory support, acuity, escalation, and nursing lead are stored as metadata; hms.icu_assessments, icu_rounds, icu_handovers, and icu_discharge_summaries are not used. |

Controllers authorize against authenticated organization context and the ICU permission constants, then pass organizationId and the client body to the service. Validation uses Zod. Search endpoints provide limit/offset pagination. No ICU route accepts a parent route ID; relationships arrive as body/query IDs and are checked in service code.

### UI, tests, and shared infrastructure

No ICU or Critical Care page/workspace is present under src/app/(hospital), and src/components/shell/navigation-config.ts has no ICU navigation entry. The repository has no ICU-specific test file. Reusable UI includes the admissions workspace/detail, nursing workspace, clinical patient record, and shared organization/encounter patient context.

The shared audit infrastructure is src/modules/audit/audit.writer.ts plus hms.audit_logs. The writer supports actor-attributed events and can participate in the same database transaction. ICU modules do not import or call it. Other reusable history patterns include nursing assessment/fluid/observation revisions and events, nursing note finalization/amendments, medication-administration corrections, and lab/imaging result version history.

## 3. Permissions

The code catalog defines these existing action permissions:

- ICU admissions: icu_admissions.read, icu_admissions.create, icu_admissions.update
- ICU beds: icu_beds.read, icu_beds.create, icu_beds.update
- ICU monitoring: icu_monitoring.read, icu_monitoring.create, icu_monitoring.update
- ICU care: icu_care.read, icu_care.create, icu_care.update

The generic icu.read/create/update constants also exist, but current ICU controllers use the four domain-specific groups above. This audit did not check remote role grants or change permissions. Permission constants do not prove that an operator has those permissions. Do not automatically grant them to Hargeisa roles.

## 4. Workflow coverage

| # | Capability | Classification | Existing evidence and reusable code; gap |
|---:|---|---|---|
| 1 | ICU admission | PARTIAL | ICU admission API wraps hms.admissions and stores an ICU metadata object. Dedicated hms.icu_stays is not used, so ICU stay lifecycle and child records are not joined through the API. Reuse admissions/encounters/patients. |
| 2 | ICU bed assignment | PARTIAL | ICU bed API creates generic hms.beds in ICU-type wards; general hms.bed_assignments and admission bed-assignment routes are reusable. No ICU-specific assignment history or transaction across stay, bed, and assignment. |
| 3 | ICU unit assignment | DB FOUNDATION ONLY | hms.icu_units and ICU unit foreign keys exist. Current API uses ICU wards/locations and has no unit CRUD or assignment route. |
| 4 | ICU patient transfer | PARTIAL | hms.patient_transfers and its API/handover routes exist; ICU admission accepts transfer locations as metadata. No atomic ICU bed release, destination assignment, stay state transition, and handover orchestration. |
| 5 | ICU discharge | PARTIAL | Generic admission update and discharge routes exist; ICU discharge summary table exists but has no service/API. No one ICU discharge transaction closes stay, releases bed/equipment, and records summary. |
| 6 | ICU readmission | PARTIAL | A later general admission can represent another encounter. There is no ICU readmission lifecycle/history. The ICU wrapper rejects an encounter already having any admission, so same-encounter readmission behavior is not supported explicitly. |
| 7 | ICU attending/provider assignment | PARTIAL | icu_stays.attending_staff_id exists; wrapper accepts attendingIcuStaffId in admission metadata and ICU care metadata. No dedicated assignment/history endpoint for an ICU stay. |
| 8 | ICU nursing assignment | PARTIAL | ICU care DTO supports nursingLeadStaffId in care-plan metadata. Reuse staff department assignments, shifts, nursing staff/tasks/handovers. No patient-to-nurse ICU roster or shift assignment workflow is exposed. |
| 9 | Vital-sign monitoring | PARTIAL | ICU monitoring API writes common vital values through hms.observations. Dedicated hms.icu_monitoring_records is not used; no ICU census/timeline UI. |
| 10 | Observation frequency | PARTIAL | monitoringFrequency can be placed in observation metadata and monitoringPlan is free text. No schedule, due/overdue logic, frequency enforcement, or missed-observation escalation exists. |
| 11 | Clinical monitoring | PARTIAL | Shared observations and nursing observation workflows exist, and ICU monitoring API tags observations. No ICU-specific monitoring-record workflow is wired to its table. |
| 12 | Intake/output | PARTIAL | hms.icu_fluid_records exists without an ICU API. Reuse nursing fluid-entry APIs and correction history; no ICU-stay-linked balance workflow is exposed. |
| 13 | Medication administration | PARTIAL | Medication request/administration and nursing administration APIs exist, including correction support. ICU stays do not own/link those actions through a dedicated ICU workflow. |
| 14 | Oxygen/respiratory support | PARTIAL | Bed oxygen capability flags, monitoring oxygen fields, and ICU care respiratory-support plan metadata exist. No oxygen device/therapy assignment or observation escalation workflow. |
| 15 | Ventilator information | DB FOUNDATION ONLY | ventilators, ventilator_assignments, ventilator_settings, and ventilator_events have a schema and constraints. No corresponding application routes/services/workspace were found. |
| 16 | Lines/tubes/drains | MISSING | No structured ICU line/tube/drain inventory or care/removal workflow was found. Handover devices is free text only. |
| 17 | Patient acuity | PARTIAL | icu_stays.acuity_level exists and the wrapper accepts free-form acuity metadata. No validated score, scale, timestamped acuity history, or recalculation workflow. |
| 18 | Daily ICU assessment | DB FOUNDATION ONLY | hms.icu_assessments models system assessments but has no API. Reuse nursing assessment workflow only for generic nursing assessments; it does not replace a medical ICU assessment. |
| 19 | Critical-care notes | PARTIAL | ICU care endpoint stores a care plan; clinical/nursing note modules exist. No ICU-specific note lifecycle or immutable amendment path. |
| 20 | Laboratory integration | PARTIAL | Existing lab orders/results are linked to patient/encounter and can be reused. No ICU stay relation, ICU dashboard integration, or ICU escalation linkage. |
| 21 | Radiology integration | PARTIAL | Existing imaging orders, reports, critical notifications, and version history are reusable. No ICU stay relation or ICU workspace integration. |
| 22 | Procedure integration | PARTIAL | Generic procedures and surgery/theatre modules are present and linked to patients/encounters. No ICU stay link or peri-procedure ICU handover orchestration. |
| 23 | Escalation/rapid response | DB FOUNDATION ONLY | icu_clinical_events, icu_rounds escalation fields, and icu_handovers escalation_plan exist. No corresponding ICU event/round/handover APIs or activation workflow. |
| 24 | Deterioration alerts | MISSING | No ICU threshold evaluator, due-observation monitor, or alert acknowledgement/escalation workflow was found. Critical lab/imaging workflows are separate and do not evaluate ICU vital trends. |
| 25 | Mortality/death handling | PARTIAL | Patient deceased fields, general admission discharge disposition, and Emergency/encounter context are reusable. No ICU death transition, time/cause documentation, bed release, and terminal record workflow. |
| 26 | Transfer to ward | PARTIAL | General patient-transfers and bed assignment APIs exist. ICU-specific transfer, stay closure, handover, and bed/equipment release are not atomic or implemented together. |
| 27 | Transfer to operating theatre | PARTIAL | Operating-theatre sessions, surgery procedures, generic procedures, and patient transfers are reusable. ICU-to-theatre state and return handover are not implemented. |
| 28 | Transfer from Emergency | PARTIAL | Emergency event/encounter and general admissions can provide patient context. ICU admission does not consume an Emergency episode or provide a dedicated accepted handover path. |
| 29 | Discharge from ICU | PARTIAL | Generic discharge can be reused, and hms.icu_discharge_summaries exists. No ICU discharge endpoint closes an ICU stay or records its discharge summary. |
| 30 | Audit/history | PARTIAL | hms.audit_logs and audit.writer exist, but ICU module files do not call the writer. ICU tables have no revision/history tables; updated_at triggers are not history. |
| 31 | Actor attribution | PARTIAL | Controllers obtain auth context but pass only organizationId to ICU services. DTOs accept actor staff IDs such as admittedByStaffId, recordedBy, and authorStaffId; services check organization membership, but do not derive those actors from the authenticated user. |
| 32 | Version/concurrency | MISSING | ICU domain records have no version column or expected-version contract. No optimistic check/row lock spans read-validation-write sequences. Updated_at triggers alone do not prevent lost updates. |
| 33 | Idempotency | MISSING | No ICU idempotency key or deduplication path was found. Repeated POST requests can create duplicate admissions/observations/care plans. |
| 34 | Cross-organization security | PARTIAL | ICU services perform application organization checks and search through patient/facility organization joins. RLS is off; ICU foreign keys do not encode tenant equality; no ICU tenant-isolation tests were found. |

No capability was classified COMPLETE.

## 5. Tenant, relational integrity, and security

Application services validate the authenticated organization for patients, encounters, staff, facilities/wards, ICU admissions, and beds in their respective workflows. ICU monitoring and care validate encounter-to-patient correspondence when an encounter is supplied. ICU admission validates patient and encounter belong together. These checks are a useful application boundary.

The database does not independently enforce those cross-object organization and patient/encounter invariants. ICU child rows commonly store both icu_stay_id and patient_id with independent foreign keys, so the database permits a child row whose patient differs from the referenced stay. The ICU stays table separately references facility, patient, encounter, admission, unit, bed, and staff with single-ID foreign keys. There is no RLS or tenant policy. The ICU bed assignment API does not create records in hms.icu_bed_assignments, and the ICU services' multi-query validation is not protected as one transaction. Thus race conditions and cross-tenant mistakes remain possible if a service check is bypassed or relevant records change between validation and write.

No ICU-specific authenticated cross-organization security test exists. Reuse the existing organization filters, then add negative API and repository tests plus database constraints appropriate to the approved model. Remote current ICU schema metadata was inspected read-only; remote role grants and operational rows were not inspected.

## 6. Audit and history

The shared audit log and writer are established infrastructure; the current ICU API layer does not write actor-attributed audit events. Current API persistence is updateable and does not preserve ICU-specific prior values in a revision table. The ICU schema contains created_at/updated_at and four timestamp-maintenance triggers, but no ICU history revisions or immutable amendment model. Some ICU tables include a staff actor FK, while ICU bed/stay creation uses app_users IDs for created/assigned actors; this split needs consistent identity handling.

Reuse audit.writer with the authenticated user ID and transaction client, following nursing, admission, discharge, and imaging patterns. Reuse nursing corrections/revisions and lab/imaging version patterns for clinical record amendments. The audit must cover stay state changes, bed/unit/provider assignments, monitoring, assessments, fluid records, events, handovers, ventilator changes, transfer, discharge, and void/correction actions.

## 7. Integration assessment and reusable infrastructure

- Patient, encounter, facility, organization, staff: hms.patients, encounters, facilities, organizations, staff and current patient/encounter services.
- Admissions/discharge: hms.admissions and its create/update/discharge APIs; ICU wrapper currently writes there.
- Physical beds: hms.wards, rooms, beds, bed_assignments and their routes/services; ICU bed wrapper currently writes generic beds.
- Nursing: nursing assessments, tasks, handovers, fluid entries, medication administrations, corrections, care plans, and staff workflow. These modules provide reusable assignment/task/history patterns.
- Observations/vitals: hms.observations and observation APIs; ICU monitoring wrapper currently writes here.
- Medication/pharmacy: medication requests, administrations, inventory/dispensing modules, and nursing administration corrections. ICU should reference/order through these rather than duplicate medication records.
- Laboratory: lab orders, specimens, results, critical result notification, verification, and result versions.
- Radiology: imaging orders/studies/reports, critical notification/acknowledgement, and report version history.
- Procedures/operating theatre: procedures, surgery procedures, theatre sessions and pre/post-operative assessments.
- Transfers/referrals: patient_transfers, transfer handovers and referrals.
- Billing: encounter_charges, invoices, payments, and billing services. No ICU-specific charge/order mapping is in the ICU APIs.
- Audit: audit.writer and audit_logs, with transaction-aware patterns available.
- Ventilator equipment: hms.assets and ventilator tables exist, but no ventilator application module was found.

These are integration points, not proof that ICU coordination is implemented.

## 8. Missing capabilities

1. No ICU workspace, census, unit/bed board, patient timeline, monitoring chart, assessment view, or discharge workspace.
2. Existing ICU APIs do not use the dedicated ICU clinical tables; separate shared-table metadata is the current persistence model.
3. No unit assignment, ICU bed assignment/history, ICU stay transition, rounds, handover, clinical event, discharge summary, or ventilator operation endpoints.
4. No ICU-specific actor-attributed audit, correction/revision history, optimistic concurrency, or idempotency.
5. No database-enforced tenant equality or RLS for ICU tables.
6. No structured observation schedule, deterioration rule evaluation, alert acknowledgement, or escalation pathway.
7. No structured lines/tubes/drains or complete respiratory-support device workflow.
8. No ICU-specific integration tests or end-to-end workflow proof.
9. No verification of current remote permission grants was performed; local code constants are not evidence of a production role grant.

## 9. Database changes potentially required

This audit does not design a final schema. The existing ICU tables cover many concepts, so first decide whether they are the authoritative persistence model and map the current shared-table ICU wrappers to them, or whether an explicitly approved shared-model design is intended.

Potential additive model work for the requested complete workflow includes database-enforced patient/encounter/stay and organization consistency; active bed/stay uniqueness and transfer invariants; actor identity consistency; immutable assessment/monitoring correction history; version/idempotency support; structured device/line/tube/drain records; observation schedule and alert state; and missing ICU-to-order/procedure linkage if product requirements need that linkage. Some controls could use existing shared infrastructure or application transactions rather than new tables; confirm this during design. Do not copy the ICU rows into duplicate patient, admission, bed, observation, medication, laboratory, or imaging systems.

## 10. API changes potentially required

- Implement stay-oriented operations against the approved source of truth: census/search, detail, admission, transition, transfer, readmission, discharge, and correction/void.
- Add unit and ICU bed assignment history operations; coordinate them transactionally with general bed state.
- Expose assessments, rounds, handovers, events, fluid records, ventilator assignments/settings/events, and discharge summaries where the workflow requires them.
- Bind child route IDs to the requested parent stay and authenticated organization; reject mismatched nested IDs.
- Derive actor IDs from auth context; add audit events in the same transaction as clinical changes.
- Add expected-version checks and idempotency for retryable creates/transitions.
- Reuse the existing orders/results and clinical modules and expose relevant references in the ICU stay view rather than creating duplicate records.
- Keep existing permission codes unless the operation separation requires a documented security distinction; do not grant permissions automatically.

## 11. UI/workspace changes potentially required

A future ICU workspace needs organization-scoped unit census and bed availability, active stay details, admission/transfer/discharge actions, assigned team, structured observation trends and due status, assessments/rounds, intake/output, devices/ventilator, active events/alerts, orders/results, and an auditable timeline. It should deep-link to shared patient, encounter, nursing, medication, laboratory, imaging, procedure, and billing records. Current routes/navigation contain no ICU page or navigation item; this report does not add either.

## 12. Permissions potentially required

Use the existing ICU admissions, beds, monitoring, and care read/create/update permissions for corresponding current operations. Existing shared domains retain authority over medication, nursing, lab, imaging, procedures, transfers, and billing operations. If separate permission boundaries are needed for ICU discharge, ventilator control, escalation acknowledgement, or clinical record correction, security owners should decide after route contracts are defined. Current role grants were not remotely inspected; no permission was modified or granted.

## 13. Risks

- ICU-named endpoints write shared tables with JSON metadata, while the dedicated ICU schema is disconnected; consumers can disagree about the canonical ICU state.
- ICU-specific child-record consistency and tenant boundaries depend on service code; RLS is disabled.
- Client-supplied same-organization staff identifiers can populate actor fields, which weakens attribution.
- Missing audit and revision calls weaken clinical accountability and correction traceability.
- Validation reads and subsequent writes are separate operations; assignment races and lost updates are possible.
- No idempotency can duplicate clinical records on request retry.
- Observation frequency and deterioration alerts are descriptive fields only, with no scheduler or clinical rules.
- ICU tables being empty in the local replay does not establish production census or configuration state; remote row counts were not queried.
- Remote ICU schema metadata was checked at audit time, but remote role grants and other runtime configuration were not inspected.

## 14. Recommended implementation order

1. Confirm clinical scope and policy owners for acuity terminology, observation frequency, deterioration thresholds, rapid-response handling, mortality, and transfer/discharge semantics.
2. Approve the authoritative ICU persistence mapping: dedicated ICU tables versus deliberate use of shared-domain records, including ownership of the current wrapper APIs.
3. Define tenant, actor, audit/history, concurrency, idempotency, and correction requirements; decide which require additive database changes.
4. Produce and review an additive migration only after the data-model decision; keep shared patient/admission/bed/observation/order systems authoritative.
5. Implement repositories/services with one transaction for related stay/bed/transfer/audit updates, explicit tenant/parent binding, auth-derived actor and optimistic/idempotent writes.
6. Add repository, service, API, cross-organization, permission, audit/history, concurrency, and end-to-end tests using synthetic data.
7. Build the ICU workspace with existing clinical components and the approved APIs; separately review any future navigation change.
8. Verify in an isolated disposable environment before considering any remote deployment.

## 15. Exact blockers

- A complete ICU workflow cannot be safely declared implementation-ready against the current code because the dedicated ICU schema is not the persistence target of the ICU API modules.
- A source-of-truth decision is needed before implementing lifecycle endpoints, to avoid split-brain between hms.icu_stays and ICU-tagged hms.admissions/care_plans/observations.
- Clinical observation cadence, alert thresholds, and escalation response are not defined in the inspected code or cited audit evidence; automated monitoring cannot be implemented safely until clinical owners specify them.
- Actor attribution, audit atomicity, correction history, and tenant-level database enforcement are absent or incomplete in ICU-specific paths.
- An ICU UI and ICU-specific verification suite do not exist.

These findings do not prevent additional read-only audit work. No external database access or approval was needed for this report.

## 16. Final readiness classification

**REQUIRES_DATABASE_MODEL_CHANGES**

The existing tables and shared clinical infrastructure provide a substantial foundation, but the requested complete ICU capability needs an approved persistence model and likely additive data-model support for tenant integrity, actor/history/version controls, and structured monitoring/device workflows. The exact schema remains intentionally unspecified in this readiness audit.
