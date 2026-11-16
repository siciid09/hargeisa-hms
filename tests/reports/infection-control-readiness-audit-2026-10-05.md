# Infection Control / Infection Prevention — Phase A Readiness & Architecture Audit

**Repository:** `D:\backup\web\hargeisa-hospital`  
**Audit date:** 2026-10-05  
**Audit type:** Read-only repository and schema-artifact review  
**Database access:** None; no database commands or connections were made  
**External clinical research:** None; repository findings below are not clinical guidance or hospital policy.

## 1. Executive summary

The repository does not contain an active Infection Control / Infection Prevention workflow. There is no infection-control API, service, repository, domain validator/ruleset, workspace, report, or navigation entry. `src/lib/permission-codes.ts` declares three `infection_prevention.*` constants, but repository search finds no use beyond that declaration and no migration assigning them to roles. Constants do not prove that the permissions exist in a target database or are granted.

The dated HMS schema artifact contains adjacent clinical and operational records, not an Infection Control case or surveillance model. Infection-related fields appear in anesthesia, ICU assessment, newborn, pre-operative and ICU-care source code. They have different clinical owners and meanings; they do not define HAI criteria, surveillance evidence, precaution authority, exposure investigations, outbreaks, or an Infection Control history. Existing patient, encounter, nursing, laboratory, medication, admission, transfer, staff, audit, reporting, and Housekeeping modules may provide references or integrations, but they remain owners of their own records.

The DDL snapshot is not a live-database or data review. It cannot establish the current deployed schema, actual role grants, whether infection-related values have been entered, or the amount and meaning of any such data. The repository also contains separate generic incident/public-report structures from the Quality / Patient Safety architecture review. Their relationship to Infection Control is not established. These source records and the scattered clinical fields must be reconciled before selecting a canonical Infection Control data model.

No candidate that makes or records an infection-control clinical decision is safe to implement from repository evidence alone. Clinical definitions and authorities need clinical approval; access, ownership, notification, retention, and reporting rules need local policy. The immediate gate is an architecture and ownership decision that incorporates those approvals and a separately authorized, read-only inventory of the identified non-production target data. No implementation, permission grant, navigation change, or data change is authorized by this report.

## 2. Final classification

**NOT READY — ARCHITECTURE RECONCILIATION REQUIRED**

Reason: no canonical Infection Control record model exists in the reviewed repository, infection-related fields are embedded in several other clinical workflows, and potentially overlapping incident/report structures have no reconciled ownership. Clinical approval and local policy decisions are also outstanding prerequisites, but selecting a new model before resolving these overlaps would be premature.

## 3. Existing implementation

Repository search found no Infection Control files or active workflow under `src/modules`, `src/app`, or the migration directory. No infection-control API endpoint, controller, service, repository, validator, rules module, test suite, or report was found. Existing fields and unrelated text hits were reviewed as source-domain evidence rather than treated as Infection Control implementation.

Current infection-related application fields include:

- Anesthesia assessments accept and persist `infectionRisk` (`src/modules/anesthesia-assessments`). The anesthesia assessment remains its source workflow.
- ICU admission/care accepts `isolationRequired` and `isolationType`; ICU care also accepts `infectionPreventionPlan`. ICU assessment records have an `infectionStatus` field (`src/modules/icu-admissions`, `src/modules/icu-care`, `src/modules/icu-workflow`). These are ICU-context fields, not a cross-facility precaution or surveillance service.
- Pre-operative assessments accept `infectionRisk` and `specialPrecautions` (`src/modules/preop-assessments`).
- Newborn records accept `infectionRisk` (`src/modules/newborns`).
- Housekeeping owns cleaning task execution. Its allowed task types are `routine_cleaning`, `room_turnover`, `discharge_cleaning`, `scheduled_area_cleaning`, `urgent_cleaning_request`, and `special_request`. Validation rejects `isolation_cleaning`. The Housekeeping implementation report explicitly leaves infection-control classification, PPE, chemicals, concentration, contact time, isolation rules, and clinical verification policy unconfigured.

Search terms covered infection, IPC/HAI, isolation/precautions, outbreaks, exposures, surveillance, colonization/MDRO, hand hygiene, PPE, disinfection/sterilization, device-associated infections, SSI, antimicrobial stewardship, and related terms. Search hits were limited to the above clinical fields, Housekeeping boundary/tests, permission constants, and unrelated generic software uses such as CSS `isolation`. No infection-specific database workflow, notification workflow, or reporting logic was identified.

## 4. Existing database/schema

### Artifact scope and structural findings

`tests/artifacts/hms-reference-2026-10-01-schema.sql` is a dated schema artifact. It is not evidence of the current remote or development database state and does not provide a patient-data inventory. The repository also has forward migrations after that artifact date, including `database/migrations/20261008_housekeeping_workflow.sql`; this audit inspected the migration source but did not apply it.

The artifact has no Infection Control / IPC / HAI / outbreak / occupational-health-specific tables or views, no infection-specific stored functions or triggers, no infection-specific indexes, and no RLS policies. The one view found, `hms.recurring_report_candidates`, is generic recurring-report infrastructure. The schema has general functions and triggers for updated timestamps, nursing record/history scope, lab item scope, and unrelated domains. They do not implement infection-control rules. The newer Housekeeping migration defines operational task/event/action-request tables and facility/status/history indexes, but no clinical isolation or infection-control rules.

The following structures are potentially useful references. “Used” means a corresponding current application module/repository was found; it does not imply that it is an Infection Control record. The schema artifact’s primary/foreign keys, ordinary status constraints, indexes, and `updated_at` triggers provide structural integrity where defined, but are not substitutes for tenant authorization, clinical validation, event history, or Infection Control policy.

| Artifact structure | Infection-relevant fields / links | Scope, history, and application use |
| --- | --- | --- |
| `hms.patients`, `hms.encounters`, `hms.admissions` | Patient organization; encounter facility/patient/department/location; admission encounter/patient, admission/discharge dates and status. | Patient organization is the tenant anchor; encounters/admissions derive scope through linked records. Active patient, encounter, and admission workflows. General updated timestamps; no Infection Control history. |
| `hms.encounter_locations`, `hms.patient_transfers`, `hms.transfer_handovers` | Encounter/location intervals; patient/admission/encounter and from/to facility, department, location and bed; transfer/arrival times and status; handover details. | Supports location and movement context; active transfer workflows. It does not declare an isolation/precaution decision or IPC contact chain. |
| `hms.allergies`, `hms.patient_flags`, `hms.conditions` | Patient and optional encounter links; allergy substance/status/reaction; generic patient flag type/severity/start/end/active; condition name/category/status/severity/onset/abatement. | Allergy and patient-flag code exists. No Infection Control flag type, HAI attribution, screening state, or surveillance semantics were found. A generic flag is not an approved precaution order. |
| `hms.clinical_notes`, nursing assessments/observations and revision tables | Patient/encounter and staff actor links; signed/confidential note fields; nursing assessment and observation facts/times; finalization/revision records. | Active clinical-note and Nursing workflows. Nursing history/revision objects have scope and immutability guards. Clinical documentation belongs to its existing authors; a new IPC workflow should link to it rather than copy or reinterpret it. |
| `hms.lab_orders`, `hms.lab_order_items`, `hms.specimens`, `hms.lab_results`, `hms.lab_result_items`, `hms.lab_result_versions` | Patient/encounter/order/test/specimen links; specimen type/body site/collection and processing times; result status/text/conclusion, critical notification, version/correction fields. | Active Laboratory workflows. Result versions and correction metadata support lab-owned result history. No IPC case definition, organism surveillance classifier, colonization protocol, or HAI attribution is present. |
| `hms.medication_requests`, `hms.medication_administrations`, related medication records | Patient/encounter, medication, prescriber/administrator, dose/route/frequency/timing/status/reason. | Active Pharmacy/medication and Nursing administration workflows. These are not an antimicrobial stewardship protocol or infection-treatment record owned by Infection Control. |
| `hms.icu_assessments`, `hms.icu_stays`, `hms.icu_units` | ICU assessment has `infection_status`; stay links patient/encounter/admission/unit and has dates/status; unit has facility/department/location. | Active ICU workflow. Snapshot indexes include ICU stay patient/status/unit and assessment-by-stay/time. ICU fields remain ICU-owned; there is no cross-unit Infection Control case or shared precaution history. |
| `hms.anesthesia_assessments`, `hms.surgery_preop_assessments`, `hms.newborn_records` | `infection_risk` in anesthesia and newborn; pre-op application fields include `infectionRisk` and `specialPrecautions`; maternal/newborn and procedure context. | Active specialty workflows. Their wording/context differs; no canonical Infection Control meaning or conversion rule was found. |
| `hms.incidents` and public-report / investigation / action structures | Generic facility incident, optional patient/encounter/department, type/severity/description, reporter/assignee/status/investigation/corrective action; public-report family has separate investigation/action/history structures. | The dated artifact contains the structures. The Quality / Patient Safety audit reports no active application workflow for them. No Infection Control ownership, case mapping, or canonical incident relationship was found. |
| `hms.staff`, `hms.staff_department_assignments`, `hms.facilities`, `hms.departments`, `hms.locations`, `hms.organizations` | Organization, facility, department/location relationships and staff department assignments. | Active master-data modules support identity and scope. No occupational-health, staff-exposure, immunity, or staff-screening record model was found. HR/occupational-health ownership is unresolved. |
| `hms.audit_logs` | Organization, user, optional patient/encounter, entity/action, old/new JSON, reason, request ID and occurrence time. | Active audit service. It provides application audit events, not a domain case timeline, complete record version history, or permission policy. |
| `hms.notifications` | Organization, user/department recipient, optional patient/encounter, type/title/body/priority/channel/status/scheduled/sent/read times and generic reference. | DDL and permission constants exist, but no active notification module, service, or API using this table was found. The `/notifications` page is a general Settings shell. No Infection Control delivery or escalation behavior exists. |
| Housekeeping migration tables | Facility/department/location, task status/assignment/scheduling, versioned actions and task event history. | A dedicated active Housekeeping module/API exists. It handles cleaning work; it intentionally does not define isolation precautions, infection-control rules, chemicals, contact time, or PPE requirements. |

### Table-level DDL and application-use detail

The following records are the Infection Control-relevant candidates identified in the dated artifact and the later Housekeeping migration. The notes distinguish direct tenant columns from scope derived through foreign keys. The artifact gives primary/foreign keys, indexes and triggers but, except where noted, does not give a domain version/history mechanism. RLS is absent throughout the inspected artifact.

**Patient, admission and movement context**

- `hms.patients`: `organization_id`, identity, status, `created_at`/`updated_at`; organization FK, self-merge FK, unique `(organization_id, medical_record_number)`, two indexes and updated-at trigger. No facility/encounter/admission/department/staff link or version-history table. Active Patients code.
- `hms.encounters`: patient, facility, department, location, attending staff, status and start/end times; no organization column (derive through facility/patient and validate both), FKs to those context/actor records, unique `(facility_id, encounter_number)`, one index and updated-at trigger. No event-version field/history table. Active encounter workflows.
- `hms.admissions`: patient/encounter, admitting staff, admission/discharge timestamps and status; no direct organization/facility/department column, three FKs, unique encounter, no secondary index, updated-at trigger. No record version/history in this artifact. Active Admissions code.
- `hms.encounter_locations`: encounter/location, status, `starts_at`/`ends_at`; FKs to encounter/location, no secondary index, trigger, version, or history table. Used as location context by encounter workflows.
- `hms.patient_transfers`: patient, encounter/admission, origin/destination facilities, departments, locations and beds, staff actors, status and lifecycle times; no organization column (scope via linked facility/patient), FKs for those links, unique `(facility_id, transfer_number)`, one patient/requested-time index and updated-at trigger. No version field in this artifact. `hms.transfer_handovers` links transfer and handing/receiving staff, has `handover_at`/`created_at`, PK/FKs only and no index/trigger/version. Both have active transfer code.

**Patient clinical evidence**

- `hms.allergies`: patient/optional encounter/staff recorder, substance/type/status/criticality/reaction and `recorded_at`; FKs to patient/encounter/staff, PK only, no index/trigger/version/revision table. Active Allergies module.
- `hms.patient_flags`: patient, creator, flag type/severity/title/details, start/end, active and created time; patient/creator FKs, PK only, no index/trigger/version/history. Active patient repository code uses this generic facility; no IPC-specific flag type/rule was found.
- `hms.conditions`: patient/encounter/diagnosing staff, code/name/category/status/severity/onset/abatement and recorded time; FKs to patient/encounter/staff, one index, no trigger/version/history. It is a clinical diagnosis candidate, not HAI surveillance. No infection-specific use found.
- `hms.procedures`: patient/encounter/service request/location/performer, procedure status and performed times; FKs to each reference, PK only, no trigger/version/history in the artifact. Surgery/anesthesia source workflows reference procedures.
- `hms.clinical_notes`: patient/encounter/author/signer, note type/body/status, signed fields, confidentiality and `amended_from_note_id`; FKs to patient/encounter/staff/self, PK only and updated-at trigger. No row-version/history table in this artifact; note amendments are represented by the self-reference. Active Clinical Notes and specialty workflows.
- `hms.nursing_assessments`: patient/encounter/admission, assessing/finalizing staff, timestamps, summary, workflow status and finalization fields; FKs to all linked records, finalization/status checks, Nursing scope trigger. Revision records have immutable/scope triggers. `hms.observations` has patient/encounter/service/recorder links, values, category/body site/method/status and observed time; four FKs, one index and Nursing scope trigger, with nursing observation revision records. Active Nursing code. Neither is an IPC case table.

**Laboratory and medication evidence**

- `hms.lab_orders`: patient/encounter/service request/test, instructions, order/completion/cancellation times and status; FKs to patient/encounter/request/catalog, order/status constraints, three indexes; no update trigger or version history here. `hms.lab_order_items`: order/test and catalog snapshots/status/times; FKs, three indexes and lab organization-scope trigger. Active Laboratory code.
- `hms.specimens`: patient/encounter/order, specimen type/body site/accession, collection/receipt/processing/rejection actors and times, status/rejection reason; patient/encounter/order/staff FKs, status/rejection checks, three indexes including unique patient/accession and composite scope keys; no trigger/version field in this artifact. Active Specimen code.
- `hms.lab_results`: patient/encounter/order/item/specimen, result and critical-result notification fields, performers/verifiers, status, `version_number`, correction/cancellation fields and timestamps; FKs to source records and staff, status/version/critical-final-notification checks, three status/critical/item indexes and updated-at trigger. `hms.lab_result_versions` stores result snapshot/version/reason/actor/time with unique `(lab_result_id, version_number)` and one index; `hms.lab_result_items` links analytes/values to a result. Active Lab Results code. This is Lab-owned result correction/history, not an IPC classification.
- `hms.medication_requests`: patient/encounter/medication/requester, prescription/status/intent, dose/route/frequency/duration, reason/discontinuation and authored times; source/actor FKs, one patient/time index and updated-at trigger; no version field/history table in the artifact. `hms.medication_administrations`: patient/encounter/request/medication/administering staff, dose/route/status/scheduled/administered times; FKs, one partial unique request/schedule index and Nursing scope trigger; administration revision table has immutable/scope guards. Active medication and Nursing code.

**Specialty records and generic safety data**

- `hms.icu_assessments`: ICU stay/patient/assessed-by staff, assessment time/type, clinical sections including `infection_status`; FKs to those three records, one stay/time index, no status/version/trigger/history in the artifact. `hms.icu_stays`: patient/encounter/admission/unit/bed/staff/facility, status and admission/discharge fields; FKs to context records, unique `(facility_id, stay_number)`, discharge-time check, three indexes and updated-at trigger. `hms.icu_units`: facility/department/location and unit state; FKs, unique `(facility_id, code)`, updated-at trigger. `hms.icu_clinical_events` links stay/patient/staff and event time; one index and no version field. Active ICU code owns these records.
- `hms.anesthesia_assessments`: patient/encounter/procedure/request/theatre and staff, `infection_risk`, status and timestamps; relevant FKs, unique assessment number, six indexes and updated-at trigger. `hms.surgery_preop_assessments`: similar patient/encounter/procedure/staff references, special-requirement fields/status and dates; unique assessment number, six indexes and updated-at trigger. `hms.newborn_records`: mother/newborn patients, encounter/delivery/labor/location/staff, `infection_risk`, status and birth/discharge times; relevant FKs, unique newborn number, seven indexes and updated-at trigger. These are source-domain records; no shared IPC history or version field was identified.
- `hms.incidents`: facility plus optional patient/encounter/department, reporting/assignment users, type/severity/description/status, investigation/corrective-action text and reported/occurred/closed times; FKs to those records, unique `(facility_id, incident_number)`, no secondary index, updated-at trigger, version or separate event history in the artifact. The QPS audit found no active incident application workflow.
- `hms.public_reports` and related party, assignment, investigation, action, follow-up, review, relationship/tag, communication/attachment, and status-history tables form a separate legacy public-report model. It has more history/action structures, but this audit found no active service or approved IPC mapping. Do not equate it with `hms.incidents` or an IPC case table.

**Organizational, audit and operational infrastructure**

- `hms.staff`: organization/user and employment identity/status/dates; organization/user FKs, unique organization/employee number and unique user, updated-at trigger, no record-version/history table. `hms.staff_department_assignments` links staff/department with active/start/end and has no organization column; scope must be derived and checked. Active Staff code. No occupational-health/exposure table was identified.
- `hms.facilities` has direct organization ownership, unique `(organization_id, code)`, three indexes and updated-at trigger. `hms.departments` links facility/parent, unique `(facility_id, code)`, two indexes and updated-at trigger. `hms.locations` links facility/department/parent with PK/FKs and updated-at trigger, no secondary index. Active master-data code; only facilities directly carry organization ownership.
- `hms.audit_logs`: organization/user/patient/encounter and event/value/reason/request/time columns; four FKs, two entity/patient indexes and PK, no row version or table trigger. Active audit writer; application appends events.
- `hms.notifications`: organization, recipient user/department, optional patient/encounter, generic notification/reference and delivery/read times/status; FKs to those records, one recipient/status/time index, no version/history trigger. No active table consumer/API was found.
- `hms.housekeeping_tasks`, `hms.housekeeping_task_events`, and `hms.housekeeping_action_requests` are added by `20261008_housekeeping_workflow.sql`, after the snapshot. Migration source includes task version/state guards, idempotent action requests, append-only event guards, and facility/status/schedule/assignee/history indexes. Active Housekeeping module owns these operations. It is not a source of clinical isolation policy.

No occupational-health record model was identified. No schema object has been selected as the Infection Control canonical table. The schema artifact contains general PK/FK/unique/check constraints and ordinary indexes for several source workflows; it does not establish that an Infection Control actor may access a linked record. RLS and database policies were not present in the inspected schema artifact. Actual deployed objects and policies remain unverified.

## 5. Existing permissions

`src/lib/permission-codes.ts` declares only:

- `infection_prevention.read`
- `infection_prevention.create`
- `infection_prevention.update`

Search found these only in the constant declaration. No Infection Control endpoint consumes them, no Infection Control module invokes `requirePermission`, and no checked-in migration seeds or assigns these codes to roles. The artifact is schema DDL, not evidence of permission rows or grants in a live database. Existing incidents permissions are also generic and do not establish Infection Control authorization.

### Minimum future permission considerations

After owner/policy approval, the design will need to separate at least: scoped read; report/case creation; case maintenance/triage/assignment; controlled clinical decisions such as precaution initiation or discontinuation if approved; restricted exposure/occupational data access; closure/reopen or equivalent terminal decisions if the approved workflow has them; and aggregate reporting/configuration. This is a capability checklist, not proposed permission-code names or a grant. User identity and actor attribution must come from authenticated server context. Access should be scoped by organization and facility, with department/patient/staff restrictions where approved; hiding UI controls alone is insufficient.

## 6. Existing UI

There is no Infection Control dashboard, case queue/detail, surveillance view, precaution view, exposure queue, outbreak workspace, history view, configuration screen, or report. No sidebar/navigation entry exists. General `/audit`, `/reports`, and `/notifications` shells are not an Infection Control workflow. The reports and analytics modules provide general facilities, but no Infection Control report catalog, denominator, or metric was found.

## 7. Existing Infection Control-related data

Repository-visible structured concepts are the anesthesia `infection_risk`, ICU assessment `infection_status`, newborn `infection_risk`, ICU admission/care isolation fields, ICU infection-prevention-plan field, and pre-op infection-risk/special-precaution fields. Lab results/specimens, diagnoses, nursing notes, patient flags, clinical notes, and generic incident records may hold relevant evidence, but their contents and clinical meaning cannot be inferred from schema names.

No database rows or clinical values were queried. Therefore this audit cannot say whether the current target has any infection-related records, whether notes or lab rows represent IPC cases, or whether historical data can be migrated. The only safe finding is that the repository contains several different source-domain representations and no approved cross-domain mapping.

## 8. Ownership analysis

| Record or decision | Proposed owner | Infection Control boundary |
| --- | --- | --- |
| Patient identity/demographics | Patients | Reference the patient when authorized; do not duplicate identity. |
| Clinical diagnoses, notes, treatment | Clinical Records / treating service | Link to source records; do not rewrite, infer, or migrate a diagnosis into an IPC case without an approved mapping. |
| Nursing observations, nursing care and handover | Nursing | Read only what the approved IPC purpose requires; Nursing remains author and correction owner. |
| Specimens, microbiology orders/results and corrections | Laboratory | Reference verified source results; Laboratory remains owner of specimen/result status and corrections. |
| Medication and antimicrobial orders/administration | Pharmacy and prescribing/clinical services | Reference only if approved; Infection Control must not change prescriptions or create duplicate treatment records. |
| Admission, discharge, movement and handover | Admissions / Transfers | Read contextual dates/locations; do not alter movement lifecycle. |
| ICU assessment and care | ICU | Existing infection/isolation fields remain ICU-owned unless owners approve a defined integration; avoid a second competing clinical flag. |
| Cleaning task execution | Housekeeping | Submit/link an approved operational task only through its owning workflow; Housekeeping controls assignment and completion. |
| Adverse-event / safety investigation | Quality / Patient Safety | Separate from infection surveillance. Refer/link cases only after the generic incident/public-report ownership and history model is reconciled. |
| Staff identity and employment | Staff / HR | Use staff identity/scope references. Occupational exposure records require an expressly named Occupational Health/HR owner and restricted access. |
| Facility, department, location | Facilities / master data | Use as scope and movement context; do not duplicate location catalogs. |
| Infection-specific surveillance, case review, exposure/case investigation | Infection Control, subject to clinical/governance approval | This is a proposed domain boundary, not an existing repository owner or approved local mandate. |

## 9. Candidate V1 capabilities

These are readiness classifications, not a scope approval. No infection-specific clinical decision or workflow can be marked safe end-to-end from current repository evidence alone.

| Candidate | Classification | Reason / boundary |
| --- | --- | --- |
| A. Infection surveillance | **REQUIRES CLINICAL APPROVAL** | Requires approved case definitions, surveillance population, attribution, evidence, review and denominator rules. |
| B. HAI case tracking | **REQUIRES CLINICAL APPROVAL** | HAI definition, onset window, attribution and required evidence are clinical decisions. No canonical case record exists. |
| C. Infection/colonization documentation | **REQUIRES CLINICAL APPROVAL** | Diagnosis and microbiology remain source-domain facts; clinical approval must determine what Infection Control may classify or record separately. |
| D. Isolation / transmission-based precautions | **REQUIRES CLINICAL APPROVAL** | Indications, type, start/stop authority and reconciliation with ICU fields are undefined. |
| E. Exposure/contact investigation | **REQUIRES CLINICAL APPROVAL** | Exposure and contact definitions, risk categories, evidence and follow-up are not established. |
| F. Outbreak investigation | **REQUIRES CLINICAL APPROVAL** | Case linkage, outbreak threshold, declaration authority and investigation rules need clinical governance. |
| G. Occupational exposure | **BELONGS TO ANOTHER DOMAIN** | No Occupational Health module/model was found. Project governance must name HR/Occupational Health ownership and a controlled liaison before any integration. |
| H. Infection-control screening | **REQUIRES CLINICAL APPROVAL** | Indications, populations, tests, intervals and handling of results require approved clinical criteria. |
| I. Hand-hygiene monitoring | **DEFER** | No approved observation/audit instrument, responsible owner, or measurement definitions were found. |
| J. PPE monitoring | **DEFER** | No approved competency, observation, or escalation model; do not infer requirements from Housekeeping. |
| K. Environmental-cleaning verification | **BELONGS TO ANOTHER DOMAIN** | Housekeeping owns task execution. Any IPC verification or trigger needs a policy-defined handoff and owner. |
| L. Sterilization/disinfection monitoring | **DEFER** | No applicable source workflow or responsible sterile-processing owner was established in this review. |
| M. Device-associated infection surveillance | **REQUIRES CLINICAL APPROVAL** | Device definitions, exposure periods, numerator/denominator and attribution require approval. |
| N. Surgical-site infection surveillance | **REQUIRES CLINICAL APPROVAL** | Surgical source records exist; SSI definitions, follow-up window and attribution do not. |
| O. Antimicrobial stewardship | **BELONGS TO ANOTHER DOMAIN** | Medication actions belong to Pharmacy/prescribers; stewardship needs a separately named clinical governance owner. |
| P. Infection-control dashboards | **REQUIRES LOCAL POLICY** | Operational case queues could follow an approved model; cohort access, facility aggregation and metrics are not defined. |
| Q. Infection-control reports | **REQUIRES LOCAL POLICY** | Definitions, recipients, confidentiality, retention, and internal/external reporting ownership are missing. |
| R. Notifications/escalations | **REQUIRES LOCAL POLICY** | Triggers, recipients, deadlines, escalation path and acknowledgement rules are absent; the generic notification table has no active service. |

Potentially bounded technical work after the gates are resolved could include a scoped work queue, linked evidence references, attributed updates, audit/history display, and approved operational counts. That is not authorization to create those records now and would not define clinical criteria.

## 10. Deferred capabilities

Hand-hygiene and PPE monitoring, sterilization/disinfection monitoring, automated external reporting, cross-domain alerts, antibiotic stewardship, clinical infection dashboards, and any comparative facility ranking should remain deferred until their owner, measurement/clinical rules, confidentiality and source-data boundaries are approved. Housekeeping task execution, clinical result/diagnosis entry, and staff employment/occupational health remain with their established or designated domains rather than being copied into an IPC module.

## 11. Clinical decisions required

An authorized clinical IPC/governance body must define, without relying on code defaults: infection and colonization case meaning; HAI definitions and surveillance criteria; attribution and required evidence; approved organism/MDRO groupings; screening indications/tests; isolation indications and types; who may initiate, change, communicate and discontinue precautions; start/end criteria; exposure and contact definitions, risk and follow-up; outbreak definition and declaration authority; device-associated and SSI definitions; clinical escalation thresholds; and how relevant source laboratory/clinical data is reviewed. This audit selected no values and applied no WHO/CDC or other external standard as hospital policy.

## 12. Local policy decisions required

The project/security/database and hospital governance owners need to decide: accountable Infection Control team and delegated roles; how Infection Control differs from Quality / Patient Safety; occupational-health/staff-exposure owner; facility/department scope; confidentiality and field-level access; reportability and referral channels; internal escalation recipients and deadlines; notifications and acknowledgement; retention/archive/correction/reopen rules; report audiences and approved aggregates; and whether any external/public-health reporting is in scope and who owns it. These choices should be recorded and approved before they become permission rules, workflow states, or notification behavior.

## 13. Security model

Future requests must derive organization, authenticated user and actor from server-side authorization context, then verify each patient/encounter/admission/staff/facility/department/location reference belongs to the same authorized organization and applicable facility/department scope. Avoid trusting caller-supplied actor or tenant identifiers. Cross-facility and cross-organization reads must be denied by query scope, not merely filtered in the UI.

Infection cases may expose patient information, lab findings, staff exposure, or suspected clusters. Use least-privilege read and mutation separation, field-level restriction for occupational and reporter identities where policy requires it, access auditing, and export restrictions. The current `infection_prevention.*` constants are not proof of any of these protections. RLS/policies were absent from the inspected schema artifact; no live policy state was checked.

## 14. Audit/history requirements

`src/modules/audit/audit.writer.ts` exposes `writeAuditEvent(client, event)` so a domain mutation and audit insert can share a transaction; `recordAuditEvent(event)` opens a separate transaction and should not be used when atomicity is required. Any future IPC implementation should use the transaction-bound writer with server-derived actor and request context.

General audit logs alone are insufficient for a case timeline. The approved model should preserve immutable, attributable history for creation, classification decisions, evidence links, assignments, clinical precaution decisions, exposure/outbreak review, notification acknowledgements, correction/amendment, closure/reopening or equivalent approved lifecycle changes. Record reason/time/actor and before/after or append-only decision evidence as appropriate. Do not silently overwrite finalized clinical facts or duplicate the source laboratory/nursing history.

## 15. Concurrency/idempotency requirements

The repository has newer examples using transactions, idempotency keys, row locks, optimistic versions, and append-only workflow events. A future Infection Control command API should choose an appropriate combination: idempotency for retried create/notify/decision commands; expected-version checks or equivalent locking for concurrent review; stable duplicate-case handling under the approved definition; transactionally coupled domain history and `writeAuditEvent`; and explicit conflicts for stale edits. The actual command set, deduplication key, version field, and lifecycle cannot be selected before policy/model approval.

## 16. Cross-domain dependency map

| Dependency | Infection Control reads | Infection Control writes | Canonical owner / integration boundary |
| --- | --- | --- | --- |
| Patients | Authorized identity and organization link | None | Patients owns identity/demographics. |
| Clinical Records | Approved diagnosis/note references or limited evidence | No clinical note or diagnosis writes | Treating service / Clinical Records owns. |
| Nursing | Approved observations, care-plan or handover references | No nursing record writes | Nursing owns its observations, care and correction history. |
| Laboratory | Approved test/specimen/result references, including verified corrections | No orders/results/specimen writes | Laboratory owns tests, specimens and results. |
| Pharmacy | Approved medication context if needed | No prescribing/dispensing/administration writes | Pharmacy/prescriber/Nursing owns medication records; stewardship owner unresolved. |
| Admissions | Admission/discharge context | None | Admissions owns lifecycle. |
| Transfers | Location/movement/transfer references | None | Transfers owns movement and handover. |
| ICU | ICU infection/isolation context only under approved integration | No ICU workflow changes | ICU owns ICU assessment/care. |
| Housekeeping | Task status/reference if an approved handoff exists | Request through Housekeeping API only if approved | Housekeeping owns cleaning tasks and execution; no shared clinical rule currently. |
| Quality / Patient Safety | Linked safety-event reference if relevant | No duplicate incident/investigation writes without a governance decision | QPS owns its approved adverse-event workflow; current legacy structures need reconciliation. |
| Staff | Authorized identity, organization/department context | No employment/occupational-health writes | Staff/HR owns identity/employment; occupational-health owner needs explicit decision. |
| Facilities | Facility/department/location scope | No master-data writes | Facilities owns reference data. |
| Notifications | No active IPC integration found | None presently | Generic table exists without active API/service; future recipient/rule policy required. |
| Reports / Analytics | Approved aggregate IPC case data only | No source-domain record writes | General reporting modules exist; IPC measures and audiences are unapproved. |

## 17. Migration/data-reconciliation risks

The DDL snapshot proves structure only, not live rows. Infection-related words in clinical fields do not prove an HAI, surveillance case, precaution, outbreak, or occupational exposure. A migration could change meaning by converting free text or specialty risk flags into structured IPC classifications without approved definitions, provenance, attribution, or timestamps. Generic patient flags and public-report/incident records also must not be reclassified by name alone.

Before any migration proposal, the database owner should identify the exact non-production target and authorize a read-only inventory of the current schema and candidate record counts/metadata. Clinical/privacy owners must approve whether row-level values may be inspected. Then reconcile candidate fields and relevant note/result/incident sources by ownership and provenance. Preserve original source records and history; exclude ambiguous records unless an approved mapping explicitly resolves them. This Phase A review queried no database, selected no migration source, and migrates nothing.

## 18. Proposed future API boundaries

After the approvals and architecture record, keep an Infection Control API responsible only for its own approved case/surveillance records, workflow decisions, and authorized read models. A possible boundary is `/api/v1/infection-control` for scoped queues and case details, with separate command endpoints for approved case actions. Integrate source records by validated identifiers/read-only projections through their owning modules. Do not write diagnoses, notes, lab results, medication, admission, transfer, ICU, Housekeeping, HR, or QPS records from an IPC service. Exact resources and endpoints remain undecided pending model and policy approval.

## 19. Proposed future UI boundaries

If authorized after the gates, a bounded `/infection-control` workspace could present a permission-scoped operational queue, a case detail with linked source evidence and the approved decision history, and separate approved views for surveillance, precautions, exposure/outbreak work, or reports. Keep staff exposure details behind a separately approved access boundary. Do not duplicate patient demographics, result entry, clinical notes, cleaning execution, or source-workflow controls. This is a boundary recommendation, not a UI design or implementation.

## 20. Navigation impact

**NONE for this phase.** No navigation or route configuration was changed. A possible future route is `/infection-control`, subject to project authorization and permission design.

## 21. Verification limitations

- Static repository search and reading only; no tests, database commands, remote connection, or live-schema inspection were performed.
- `tests/artifacts/hms-reference-2026-10-01-schema.sql` is dated and cannot establish the deployed database’s present structure or data.
- Permission constants and DDL do not prove live permission rows, role grants, RLS state, or operational behavior.
- No patient identifiers, clinical values, or data counts were queried or reported.
- No external clinical standards were researched or applied.
- No source, migration, permission, role, navigation, clinical workflow, Housekeeping, or database changes were made.

## 22. Exact recommended next step

Before implementation, have the project owner convene the clinical Infection Control lead, hospital policy/governance owner, security/privacy owner, database owner, and owners of ICU, Laboratory, Housekeeping, Quality / Patient Safety, Staff/HR, and Pharmacy. Record approval for (1) clinical definitions and authorities, (2) local confidentiality, ownership, reporting, notification, retention, and escalation policies, and (3) a canonical Infection Control data/history boundary that links rather than duplicates the identified source records. As the next technical review, authorize a scoped read-only inspection of a named non-production database and reconcile its live structures and candidate data against that decision record. Only then can the owner approve a bounded implementation and migration plan.

## Safety counters

| Action | Count |
| --- | ---: |
| Remote database writes | 0 |
| Remote migrations | 0 |
| Local database writes | 0 |
| Local migrations | 0 |
| Source changes | 0 |
| Permission grants / role assignments | 0 |
| Navigation changes | 0 |
| Clinical workflow implementations | 0 |
| External data changes | 0 |

NOT READY — ARCHITECTURE RECONCILIATION REQUIRED
