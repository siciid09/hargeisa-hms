# Maternity / Newborn V1 Clinical Architecture and Readiness Audit

**Audit date:** 2026-10-04 (Africa/Nairobi)  
**Scope:** Read-only repository, checked-in schema artifacts, and existing aggregate audit evidence  
**Final classification:** **REQUIRES_CLINICAL_APPROVAL**

## Scope and audit method

This is an architecture/readiness report only. No source, migration, permission, navigation, or data was changed. No application workflow, test, build, migration, or database query was run during this audit. Search covered application code, routes, database migrations and schema artifacts, tests, fixtures, and repository reports. The configured database endpoint was identified as a remote Supabase pooler, not a confirmed local development database; no current clinical rows were queried from it.

The latest known aggregate count for maternity tables is the read-only main-HMS audit captured on 2026-09-30, which reported zero rows in all five maternity/newborn tables. The 2026-09-27 repository SQL data backup also contains zero rows in those five tables. Those snapshots do not prove current development-data counts on 2026-10-04. The existing evidence is linked in [the HMS domain audit](./hms-domain-architecture-audit.md) and [the live schema capture](./hms-live-schema-capture-2026-09-30.md).

## 1. Executive summary

Maternity/Newborn is not a blank domain. The repository has five working API families and application layers for antenatal, labor, delivery, postpartum, and newborn records. The database already has five corresponding tables with substantial clinical fields. The modules validate patient, encounter, staff, and parent-record organization relationships in application code and use the authenticated organization for queries.

It is not ready to expose as a safe end-to-end clinical workflow. There is no maternity UI, dedicated maternity migration, pregnancy-episode object, state-transition API, per-record versioning, idempotency, or maternity audit/history path. Database RLS is disabled. Several status and observation fields are free text, and the existing validators contain clinical numeric limits that have no local approval evidence in this repository. Birth outcome, identity correction, multiple-birth integrity, neonatal transfer, and death handling need explicit decisions.

Recommended V1: establish a pregnancy episode linked to the existing mother patient; reuse encounters, admissions, nursing, surgery/anesthesia, lab, blood bank, pharmacy, transfer, ICU, and billing; record one delivery event with one child record per newborn; and retain maternal and newborn records as separate patient identities and care histories. Do not assume singleton birth. Treat current maternity tables and APIs as a starting foundation that needs an integrity, actor-attribution, and clinical-governance review.

## 2. Existing implementation inventory

### Database

The captured HMS schema contains these five ordinary tables. Counts and columns below are from the 2026-09-30 live catalog capture; the repository also contains a 2026-10-01 schema artifact and 2026-09-27 production backup schema.

| Table | Columns | Existing content represented |
|---|---:|---|
| `hms.antenatal_records` | 50 | Mother patient and optional encounter; obstetric history, dates, gestational age, pregnancy type/risk, blood group/Rh text, medical/allergy/history summaries, exam and fetal fields, BP/weight, urine/ultrasound/lab summaries, supplements/immunizations, plan, education, next visit, status and attending staff. |
| `hms.labor_records` | 44 | Mother patient, optional encounter and antenatal link; admission/onset/source, gestational age, cervical and fetal fields, membranes/contractions, maternal observations, medications/analgesia, monitoring/progress/complications/plans, expected/actual delivery mode, delivery time/status and attending staff. |
| `hms.delivery_records` | 35 | Mother patient, optional encounter/antenatal/labor links; event time/mode/indication/place, delivering and assistant staff, anesthesia/analgesia, episiotomy/tear, placenta, estimated blood loss, maternal complications and postpartum hemorrhage fields, cord fields, newborn count, birth summary, plans and status. |
| `hms.newborn_records` | 53 | Mother patient, optional newborn patient, encounter, delivery and labor links, newborn number and optional birth order, sex/time/gestational-age/size/Apgar fields, immediate status and observations, feeding, prophylaxis/immunization, complications, NICU flag/reason, location/staff, discharge fields and status. |
| `hms.postpartum_records` | 43 | Mother patient, optional encounter/antenatal/labor/delivery links, assessed time/day/staff, maternal status/observations, bleeding/lochia/involution, perineal/wound/breast/breastfeeding, bladder/bowel/mobility/emotional fields, education, medication/instructions, follow-up, discharge and complications. |

All five tables have `created_at`/`updated_at`; the captured schema has `updated_at` triggers. They do not have a direct `organization_id`, `facility_id`, or optimistic `version` column. There are no maternity-specific history/revision tables. `status` is text; no database transition constraint or state machine was found.

The 32 checked-in SQL migrations contain no maternity/newborn DDL or permission seed. The five base tables exist in the captured HMS schema, but are not reconstructible from the current migration directory: the repository's migration history is incremental and does not include a canonical initial HMS schema.

### APIs and application layers

Each family has controller, service, repository, mapper, types, and Zod validation files under `src/modules/<family>/`:

| API family | Collection | Detail | Persistence |
|---|---|---|---|
| Antenatal | `GET, POST /api/v1/antenatal` | `GET, PATCH /api/v1/antenatal/[antenatalId]` | `hms.antenatal_records` |
| Labor | `GET, POST /api/v1/labor` | `GET, PATCH /api/v1/labor/[laborId]` | `hms.labor_records` |
| Delivery | `GET, POST /api/v1/deliveries` | `GET, PATCH /api/v1/deliveries/[deliveryId]` | `hms.delivery_records` |
| Postpartum | `GET, POST /api/v1/postpartum` | `GET, PATCH /api/v1/postpartum/[postpartumId]` | `hms.postpartum_records` |
| Newborn | `GET, POST /api/v1/newborns` | `GET, PATCH /api/v1/newborns/[newbornId]` | `hms.newborn_records` |

The delivery family is clinical: its fields and repository target are `delivery_records`, not supply or inventory delivery. Existing create/search/get/update handlers use module-specific `requirePermission` checks. Services validate input and check that patients, encounters, staff and linked maternity parents belong to the authenticated organization. Updates are generic patches; there are no dedicated finalize, correct, transfer, discharge, delivery-completion, or other lifecycle action routes.

### Validation, permissions, UI, tests, and history

- Validation files exist for all five record families. Several fields/statuses remain free text. Existing fixed limits include newborn gestational weeks 0–45 and days 0–6, Apgar values 0–10, oxygen saturation 0–100, labor dilation 0–10 and effacement 0–100; schema checks also include birth order at least 1 when set and delivery newborn count at least 1. These are recorded implementation facts, not clinical endorsements. Their provenance and applicability require local clinical approval before reuse.
- `src/lib/permission-codes.ts` defines `antenatal.*`, `labor.*`, `deliveries.*`, `postpartum.*`, and `newborns.*` read/create/update codes, plus umbrella `maternity.*` read/create/update constants. The five controllers use the family-specific codes. No checked-in migration seeds or assigns these permissions. A source constant does not prove a live permission row or a role grant; role assignments were not queried in this audit.
- No Maternity/Newborn page, workspace, dashboard, navigation entry, or dedicated UI component was found. No tests specifically target antenatal, labor, maternity delivery, postpartum, or newborn behavior. Laboratory-named tests are unrelated.
- The modules do not import or call `src/modules/audit/audit.writer.ts`. The shared `audit_logs` table and writer exist, and other domains use them. An `updated_at` timestamp is not an audit trail.
- Search also found pregnancy-context fields in `anesthesia_assessments.pregnancy_status` and `surgery_preop_assessments.pregnancy_status`. These are perioperative snapshots, not a pregnancy episode. `newborn_records.feeding_method`/`feeding_status` and `postpartum_records.breastfeeding_status` are domain-specific fields, not a general dietary workflow. No other general pregnancy/newborn care domain was found.

## 3. Existing database foundations

The following counts are the latest known aggregate-only HMS snapshot (2026-09-30), not refreshed development counts. They demonstrate reusable foundations and do not include patient identifiers.

| Foundation | Known rows or tables | Maternity integration implication |
|---|---|---|
| Patients, staff, users | `patients` 6; `staff` 7; `app_users` 8 | Mother and infant should each use the existing patient identity. Staff and authenticated app users are separate records. |
| Encounters and appointments | `encounters` 7; `appointments` 13; `provider_schedules` 15 | Reuse encounter, facility, department, provider and appointment context. |
| Admission/discharge/transfer | `admissions` 4; `discharges` 3; `patient_transfers` 2; wards, rooms, beds and assignments exist | Admission, bed occupancy, discharge and transfer remain shared workflows. The labor table has no `admission_id`, so the future labor-to-admission link needs design. |
| Clinical record | `clinical_notes` 3; `conditions` 4; `allergies` 3; `observations` 6 | Reuse authoritative chart entries and observations; do not create another general allergy, condition, or vital-sign registry. |
| Nursing | `nursing_assessments` 1; `nursing_tasks` 1; nursing observation/fluid and correction-history foundations exist | Nursing owns general nursing assessments, tasks, and intake/output; link maternity-specific context instead of duplicating those workflows. |
| Emergency/Triage | `emergency_events` 1; `triage_assessments` 1 | Unscheduled maternal arrival and triage should use existing emergency/encounter intake. |
| ICU | ICU/ventilator specialty tables exist; the prior domain audit reported them empty | Reuse ICU/admissions/transfer for escalation. No neonatal-specific ICU workflow or NICU page was found. |
| Laboratory | `lab_orders` 2; `lab_results` 2 and associated catalog/specimen/item tables exist | Lab summaries in antenatal records must not replace ordered and verified laboratory results. |
| Blood Bank | one donor, donation, unit, request, and crossmatch; no issued unit | Reuse typed blood request, compatibility, issue, and traceability workflow. |
| Pharmacy | `medication_requests` 5; `medication_dispenses` 2; administrations 0 | Use medication orders, dispensing and administration records; free-text medication fields are summaries only. |
| Billing | accounts, invoices, payments and related finance tables exist; the prior snapshot reported no patient invoices/payments | Charge and invoice lifecycle stays with Billing. |
| Providers/staff | provider directory and staff/department assignment APIs and tables exist | Reuse staff/provider and department membership; authorize maternity duties through approved role grants. |

Other reusable structures include `hms.consents` (patient/encounter, consent type/status, named grantor/relationship, times, witness and document reference), `hms.patient_preferences`, and `hms.audit_logs`. Their existence does not establish that they currently have a complete Maternity consent or actor-attribution workflow.

### Existing pregnancy/postpartum/feeding/blood fields

- `antenatal_records` holds a blood group and rhesus factor as record fields; `lab_orders`/`lab_results` and Blood Bank requests have separate results/group fields. The antenatal fields are not foreign-keyed to an authoritative test.
- Anesthesia assessment and surgery pre-op assessment each have a `pregnancy_status` field; neither is the canonical pregnancy source.
- `postpartum_records` contains breastfeeding status, and `newborn_records` contains feeding method/status. No dedicated lactation/feeding event history was found.
- `newborn_records` has optional `newborn_patient_id`, birth measurements, immediate record fields, `nicu_required`, destination, and discharge fields. Patient-level identity and death fields remain owned by Patients.
- No standalone pregnancy episode, maternity admission, labor admission FK, structured delivery outcome, maternal-newborn link-history, or mother-baby relationship event table was found.

## 4. Mother–newborn architecture

### Cardinality supported today

- **One mother, multiple pregnancies:** structurally possible. `antenatal_records` has a unique antenatal number but no unique constraint on `patient_id`; multiple antenatal records can point to one patient. The schema does not yet define which row is the stable pregnancy episode versus an antenatal visit.
- **One delivery, multiple newborns:** structurally possible and explicitly anticipated. A delivery has `number_of_newborns`; multiple `newborn_records` can reference one `delivery_id`, with optional `birth_order`. The schema does not ensure that newborn-row count matches the delivery count and does not enforce unique `(delivery_id, birth_order)`.
- **Each newborn as a patient:** supported as an optional link through nullable `newborn_patient_id`; the newborn record remains separate from the mother's patient. This enables birth documentation before the infant has a permanent patient registration, but no explicit identity-pending/registration workflow exists.
- **Current chain gaps:** `newborn_records` has direct mother, delivery, labor, and encounter references, but no `antenatal_id`. The create API accepts and validates `antenatalId`, then intentionally does not persist it. The current service checks `encounterId` against the mother, not the newborn patient. Treat it as maternal encounter context; create or link a separate infant encounter/admission through the existing shared workflows when appropriate.

### Recommended relationship model

Use stable, immutable identifiers and explicit foreign keys:

```text
Mother patient 1 ── N Pregnancy episode
Pregnancy episode 1 ── N Antenatal records / labor episodes (cardinality to confirm)
Pregnancy episode 1 ── N Delivery events only if approved domain semantics require it
Delivery event 1 ── N Newborn birth records
Newborn birth record 0..1 ── Infant patient
Mother and infant ── distinct encounters/admissions/transfers as applicable
```

An explicit pregnancy episode is recommended because antenatal care is optional and the current antenatal row mixes pregnancy summary and care data. It gives labor, delivery, and follow-up a stable anchor even if no antenatal visit occurred. To avoid duplicate sources, make an architecture decision first: either formally treat `antenatal_records` as that one-per-pregnancy anchor and split visits into child assessment rows, or introduce `pregnancy_episodes` and make the current antenatal table visit/assessment data linked to it. The latter better expresses the separation, but its migration/mapping must be based on a fresh development-data inventory.

Each birth record should represent one infant and retain the mother-patient, pregnancy, delivery, birth-order (when approved/available), independent infant-patient, and infant encounter/admission links. Do not require an infant patient ID before birth documentation. A separate mother-infant relationship history is warranted only if the locally approved use cases require relationships that can change or differ from the birth parent relationship; do not overload this clinical birth link as a general legal-guardian model.

Keep record numbers scoped and collision-safe. Retain the relationship if an infant MRN is corrected or assigned later. A correction must identify the superseded value and preserve who made the change and why. Do not enforce one infant per delivery or one pregnancy per patient.

## 5. Clinical ownership boundaries

| Domain | Owns | Maternity/Newborn interaction |
|---|---|---|
| Maternity | Pregnancy context, maternity-specific antenatal assessments if approved, labor episode context, delivery event, postpartum maternal observations specific to the approved maternity record, newborn birth record, mother–birth–infant links and maternity handoff. | Own the specialty episode and relationships. Do not create parallel patient/encounter/admission/bed/medication/lab/audit systems. |
| Patients / Clinical Records | Patient identity, MRN, patient demographics/deceased flag, clinical notes, conditions, allergies and generic chart context. | Create/link each infant through the Patients owner. Read and reference maternal allergies/conditions; do not copy a maternal allergy into the newborn chart. |
| Admissions / beds / transfers / discharge | Admission, encounter-linked inpatient stay, bed assignment, transfer request/acceptance/arrival and discharge. | Maternity requests and records its handoff; mother and infant are transferred/discharged as separate patients. Existing labor/delivery/postpartum tables have no admission FK, so this boundary needs explicit linkage. |
| Nursing | Nursing assessments/tasks, routine observations and intake/output, medication administration where assigned. | Maternity may display or link nursing context; do not create a second intake/output or generic nursing assessment workflow. Any specialty-specific observation form needs Nursing ownership agreement. |
| Emergency | Unscheduled arrival, triage and emergency event workflow. | Reuse for maternal/newborn emergency arrivals; maternity does not replace triage. |
| ICU / neonatal escalation | Existing ICU stay, unit/bed, monitoring, assessment, rounds, ventilator and discharge summary workflows. | Maternity/Newborn records the reason/handoff and links the receiving stay/transfer. No neonatal-specific operating workflow is currently evident; local owners must choose whether neonatal care uses ICU or a later dedicated module. |
| Laboratory | Catalog, order, specimen, verified result and correction history. | Maternity requests tests through Laboratory and displays result provenance. Free-text lab/urine summaries must not be treated as authoritative results. |
| Blood Bank | Donor/unit inventory, request, crossmatch, issue and transfusion traceability. | Record the clinical reference/handoff only; never duplicate compatibility, unit assignment or issue state in maternity. |
| Pharmacy | Medication catalog, medication requests, dispensing, administration and inventory. | Link approved orders/admin records. Existing supplements, prophylaxis and discharge-medication text/booleans are not substitutes for medication workflows. |
| Surgery / Theatre / Anesthesia | Procedure/case, operating-theatre session, pre-op, consent/anesthesia record and recovery. | Maternity records indication/mode/outcome and links the approved case/procedure. It does not own a parallel cesarean operative/anesthesia lifecycle. |
| Staff / Providers / RBAC | Staff identities, provider schedules, organization/facility/department assignment, permissions. | Resolve clinical actor from authenticated context and approved role grants; do not accept client actor/org identity as authoritative. |
| Billing | Service request, charge, account, invoice, payment/refund/claim lifecycle. | Maternity may create/use billable service requests through Billing's owner; no maternity invoice/payment copy. |

## 6. Proposed V1 scope

The classification is for the capability, not a blanket approval of its clinical fields. A narrowly scoped V1 can be built after the approvals in section 15.

| Item | Capability | Classification | Boundary / reason |
|---|---|---|---|
| A | Pregnancy episode | **REQUIRED V1** | Stable mother-linked episode is the anchor; decide whether the antenatal row can be its source or whether it needs its own table. |
| B | Antenatal care | **OPTIONAL V1** | Current table/API covers substantial fields. Visit schedule, assessment form, risk terminology, test content, and education require local approval. |
| C | Admission for labor | **ALREADY OWNED BY ANOTHER MODULE** | Use the existing Admissions/Encounters/bed workflow. Add maternity linkage, not a second admission model. |
| D | Labor tracking | **REQUIRED V1** | Persist an episode and approved observations; partograph behavior, observation schedule, alert thresholds, and protocol are not approved here. |
| E | Delivery event | **REQUIRED V1** | Needed to link mother, one event, and one or more newborn records; avoid implying that an API row is a completed workflow. |
| F | Delivery outcome | **REQUIRES CLINICAL APPROVAL** | Approve the complete outcome vocabulary and handling of each outcome, including non-live outcomes; current free-text status/mode is insufficient. |
| G | Cesarean workflow | **ALREADY OWNED BY ANOTHER MODULE** | Surgery/Theatre/Anesthesia own operative case, procedure, consent, anesthesia and recovery. Maternity must link and summarize. Specific obstetric workflow remains incomplete and locally governed. |
| H | Vaginal delivery workflow | **REQUIRES CLINICAL APPROVAL** | V1 may record an approved event; do not encode a pathway, maneuvers, thresholds, or treatment protocol without sign-off. |
| I | Postpartum care | **REQUIRED V1** | Preserve maternal follow-up and continuity linked to delivery/admission; field set, schedule, and discharge criteria require approval. |
| J | Mother–newborn linkage | **REQUIRED V1** | One mother can have several pregnancies; each delivery can link to multiple distinct newborn records and patient identities. |
| K | Newborn registration | **ALREADY OWNED BY ANOTHER MODULE** | Patients owns infant MRN and demographic identity. Maternity needs a birth record and a safe link to the resulting infant patient. |
| L | Newborn immediate record | **REQUIRED V1** | One record per infant with identity, birth event, author, time, and approved observations. No unapproved score, threshold, or treatment rule. |
| M | Newborn feeding | **REQUIRES CLINICAL APPROVAL** | Clarify whether this is a maternity observation, nursing intake, or diet/lactation workflow; do not infer advice or treatment. |
| N | Newborn transfer/disposition | **ALREADY OWNED BY ANOTHER MODULE** | Admissions, Transfers, Discharges, and the receiving care unit own movement/disposition; Maternity records the linked handoff. |
| O | Maternal complications | **REQUIRES CLINICAL APPROVAL** | Approve coded concepts and relation to Emergency, Surgery, Blood Bank, Lab, Pharmacy, Nursing, and ICU workflows. |
| P | Newborn complications | **REQUIRES CLINICAL APPROVAL** | Approve neonatal terminology, documentation ownership, escalation path, and transfer evidence. |
| Q | Stillbirth/death handling | **REQUIRES CLINICAL APPROVAL** | Needs local clinical, identity, legal, registration, notification, and amendment rules. Current tables have no typed outcome/death event model. |
| R | Transfer to ICU/neonatal care | **ALREADY OWNED BY ANOTHER MODULE** | Use Admissions/Transfers and ICU for accepted destination workflow. A neonatal-specific care service and escalation rules are not established; clinical approval is needed before defining them. |

## 7. Deferred scope

Defer until local clinical governance and the core episode/link model are settled:

- Full antenatal scheduling, visit frequency, risk categories, screening protocols, fetal monitoring rules and clinical decision support.
- Electronic partograph, automated alerting, fetal surveillance intervals, and any threshold-triggered action.
- Medication, analgesia, anesthesia, induction/augmentation, resuscitation, prophylaxis, immunization and treatment pathways.
- Scored newborn assessment workflows; neonatal classification or escalation rules; NICU admission criteria.
- Complex maternal/neonatal complication pathways, morbidity review, and clinical dashboards that imply validated risk.
- Stillbirth, pregnancy loss, neonatal death, death certificate and family notification workflows until local clinical/legal ownership is agreed.
- Long-term infant, breastfeeding/lactation, vaccination, and post-discharge follow-up beyond the approved episode boundary.
- Any navigation change, role grant, or new maternity route until the module and permission model are approved. A direct `/maternity` route can be used later without changing navigation as part of this audit.

## 8. Pregnancy / labor / delivery / postpartum lifecycle proposal

No approved Maternity status vocabulary or transition graph was found. The states below are **technical lifecycle candidates only**; validate their names and close conditions locally before implementation. They do not encode clinical thresholds or outcomes.

| Record | Candidate state and transitions | Actor / evidence | Terminal and correction behavior |
|---|---|---|---|
| Pregnancy episode | `open` after identity and episode are recorded; remains open through antenatal care and related encounters; `closed` only after an approved, explicitly recorded pregnancy-ending outcome. A data-entry error may be marked `voided` with a reason. | Authenticated clinician/midwife role to be named locally. Evidence: mother patient ID, episode identifier, author/time, source for dates and gestational facts, linked encounters, and the approved ending event. | Open is non-terminal; closed/voided are terminal operational states. Never delete or silently reopen; correct by an append-only amendment with prior state, reason, actor, time and audit event. |
| Labor episode | `open` when the approved labor-care workflow starts in the linked maternal encounter/admission; progress is recorded as timestamped observations; `closed` when linked to a delivery event or to a locally approved non-delivery disposition. | Authenticated approved maternity clinician/nurse role. Evidence: mother, encounter, admission, start time, authorship, and each approved observation's measured time/source. | Open is non-terminal; closed is terminal. A correction appends the replacement/correction and preserves original event history. Admission/transfer state remains owned by the shared module. |
| Delivery event | `draft` while documentation is assembled; `recorded` when event facts and each known newborn link are attested according to locally approved required fields; later changes use `amended`, not destructive replacement. | Authenticated authorized birth-documenting clinician. Evidence: mother, pregnancy/labor/encounter link where available, event time/place, delivery identifier, newborn rows (zero/one/many only as approved), staff attribution, and source for corrected facts. | Recorded is terminal for ordinary editing; amended versions preserve the recorded version. Do not couple clinical event time to save time. Resolve child-count discrepancies through an explicit correction, not by deleting infants. |
| Postpartum episode | `open` from the linked delivery/approved postpartum start; append dated assessments; `closed` only when the shared discharge/transfer owner supplies the linked disposition and locally approved postpartum requirements are documented. | Authenticated authorized maternity/nursing clinician. Evidence: mother, delivery/admission, dated authored assessments, and referenced shared discharge/transfer event. | Open is non-terminal; closed is terminal operationally. Corrections append; reopening is a distinct audited action requiring an approved role. Do not duplicate the admission or discharge record. |

For every transition, the current actor must be derived from the authenticated server context. Domain permissions authorize the operation, while approved clinical role grants authorize the clinical action. The current APIs accept staff attribution fields in client input, so a future lifecycle API must separate the authenticated author from a separately documented participant/attendant.

## 9. Newborn lifecycle proposal

Use one birth record per infant, not one record per delivery. Treat these technical lifecycle states as proposals subject to local approval:

1. **Birth documented / identity pending:** a birth event creates a newborn record linked to mother and delivery, even before a permanent infant MRN exists. Required evidence and author fields must be locally approved.
2. **Infant registered:** the Patients workflow creates or finds the infant patient, and a controlled link is attached to the newborn record. Duplicate search and identity-resolution rules must be approved; a name alone is not an identity key.
3. **Active care:** newborn clinical and nursing records attach to the infant's own patient/encounter/admission. Mother's encounter and the infant encounter remain separate.
4. **Separated or co-located:** record separation/handoff as an explicit event with actor/time and both patient identities. Do not infer that a baby shares the mother's bed or admission.
5. **Transferred / escalated:** link to a receiving admission, transfer, ICU stay or future neonatal service. The sender's handoff and receiver's acceptance belong to the shared transfer/receiving module.
6. **Discharged:** link to the existing infant discharge event and preserve instructions/recipient as approved. Do not close a newborn record by changing free-text status alone.
7. **Death or other sensitive outcome:** keep the infant identity and birth event; record the approved clinical/legal event without deletion. Definitions, authority, timestamps, certificates, and family notifications require local approval.
8. **Correction:** append an identity or clinical amendment with reason and actor; preserve original identity/link history and audit evidence.

No clinical escalation threshold, resuscitation protocol, medication, Apgar interpretation, or neonatal classification is proposed here.

## 10. Safety-critical requirements

| Concern | Required design control | Existing condition / decision |
|---|---|---|
| Correct mother identity | Search/select the canonical patient; confirm two locally approved identifiers before starting or linking an episode; show organization and encounter context. | Reuse Patients and its identifiers/MRN. Do not create an alternate maternal registry. Exact identification procedure requires local approval. |
| Newborn identity | Give every newborn a distinct birth-record ID and independent infant patient link when registered. Keep twins/multiples separate even where names or timestamps coincide. | `newborn_patient_id` is nullable today; duplicate prevention and identity-pending workflow are absent. Define temporary identifiers and reconciliation locally. |
| Duplicate delivery/newborn prevention | Enforce a unique request/idempotency key for create actions and database uniqueness for approved parent/order keys; surface replay as the same result. | Current unique delivery number prevents only duplicate numbers. It does not prevent duplicate clinical deliveries with new numbers or duplicate newborns under one delivery. |
| Birth documentation | Store event time separately from entry time; capture author, source, delivery link and one row per infant; reconcile newborn count and child rows before an approved final state. | Delivery `number_of_newborns >= 1` is only a scalar constraint. It does not prove any child record exists or that the child count matches. Outcome semantics are missing. |
| Allergies | Read the patient's authoritative allergy list with verification/status. Never transfer the mother's allergy record to the infant. Record source/time if a snapshot is displayed. | Existing generic `allergies` table/API exists. Antenatal/newborn free-text summaries are not the canonical allergy record. |
| Blood group | Reference source, result date, and verification status from existing Lab/Blood Bank data where available. Do not overwrite one source with an unverified copied value. | Antenatal group/Rh fields are text without result FK/provenance; Blood Bank/Lab own their records. Local policy defines clinical use. |
| Consent | Reuse `hms.consents` for the correct patient and encounter when applicable; identify the consenting person, relationship, witness and document according to the existing model and approved policy. | A shared consent table exists; current maturity/route and suitability for newborn guardian consent must be verified before use. No maternity-specific consent workflow was found. |
| Procedure documentation | Link cesarean and other procedures to existing Surgery/Theatre/Anesthesia records, with the existing consent/recovery chain. | Do not duplicate procedure execution, anesthesia or consent in maternity text. Current perioperative modules exist but are not a complete operational UI. |
| Transfer and discharge | Use existing admission, transfer, bed, ICU and discharge actions separately for mother and infant; retain sender/receiver acknowledgement and times. | Newborn's `nicu_required`, location, destination and discharge fields are not a transfer/discharge workflow. |
| Corrections/amendments | Preserve original data and add correction reason, authenticated actor, event time, prior/new values, version and request ID; write business change and audit record atomically. | Current APIs PATCH records and update `updated_at`; no maternity append-only history or audit-writer call exists. |
| Clinical rules | Every range, required field, status list and alert must be traced to a locally approved protocol and owner before it ships. | Existing hard-coded bounds in source/schema are unproven by this audit; do not treat them as validated clinical rules. |

All local policies for identifiers, delivery/outcome terminology, consent, procedure documentation, transfer, discharge, corrections, death handling, and clinical rules must be approved before production use.

## 11. Security and tenant model

- **Organization:** controllers call `requirePermission` and pass `auth.organizationId`; the client body does not choose the organization for the repository query. Services check selected patient/encounter/staff/related record membership in that organization. Preserve this server-derived scope.
- **Database enforcement:** maternity records inherit scope through `patients.organization_id` and application joins. The specialty tables do not have their own organization key; the latest audited HMS schema reports RLS disabled/no RLS policies. An incorrect repository path would therefore bypass tenant boundaries. Add database-enforced tenant relationship integrity where compatible with the canonical schema.
- **Facility and department:** no direct maternity facility/department fields were found. Encounter may carry facility and department, but encounters are optional on several maternity DTOs. Define which facility owns the birth event and whether out-of-facility birth is allowed; do not assume the mother's current encounter facility is the birth facility.
- **Actor resolution:** handlers pass authenticated organization but not authenticated user ID into the maternity services. DTOs accept `attendingStaffId`, `assessedByStaffId`, `deliveringStaffId`, and other staff IDs, and services check that those staff belong to the organization. This verifies scope but does not prove that the logged-in person authored the event. Resolve the actual actor through the shared audit/auth mechanism; store other participants as separate attributed staff.
- **Permissions:** existing source constants are granular by record family, but the live catalog/grants were not verified. Before exposure, review/create least-privilege permission rows and assign only approved maternity, midwifery, obstetric, neonatal and support roles. Do not infer permissions from names or assign by title alone.
- **Department scope:** no maternity-specific department restriction was found in the controller path. If the organization requires facility/department scope beyond tenant scope, enforce it in server services/repositories and test cross-facility access.

## 12. Concurrency and idempotency

Current protections are insufficient for delivery/newborn clinical actions:

- Record numbers have unique constraints, but they are globally unique strings, not scoped by organization/facility. Service pre-checks followed by insert are race-prone; the database constraint prevents a duplicate number but is not an idempotency contract.
- No expected-version field, row lock, idempotency key, or maternity history table was found. Update repositories write fields by row ID and set `updated_at`; two concurrent edits can silently overwrite each other.
- No unique constraint enforces one newborn per delivery birth-order slot or prevents duplicated mother–delivery–newborn links. The delivery's child count does not reconcile to child rows.
- Relationship validation occurs in separate queries before writes. Without a transaction/locking boundary, a parent can change between validation and update.
- Postpartum updates have no stale-version check. Transfer and discharge mutations are not explicit Maternity operations, but their existing shared actions also need idempotent handoff references when called from this flow.

Use existing HMS patterns: one transaction for parent/child changes plus audit; expected version on mutable episode projections; row-lock the pregnancy/delivery aggregate when finalizing or allocating birth order; append-only history; database unique keys for the approved tenant-scoped identifiers and delivery/birth-order relationship; and idempotency keys for create, transfer, discharge and finalization requests. A retried request should return its prior result, while reuse of the same key with a different payload should conflict. Existing ICU integrity migration demonstrates version and idempotency patterns; nursing demonstrates revision history. These patterns should be adapted, not copied blindly.

## 13. UI scope

Minimum later UI, following existing HMS shell/workspace styling:

1. Maternity dashboard/queue from approved active encounters/admissions and pregnancy/labor state.
2. Pregnancy episode summary/timeline linked to the mother chart.
3. Antenatal visit form only if approved for V1.
4. Labor board linked to admission, with timestamped approved observations and handoff status.
5. Delivery event form with an explicit list of newborns, supporting multiple infants.
6. Maternal postpartum timeline/summary linked to admission and discharge.
7. One newborn page per infant record, showing its own patient/encounter/admission and mother/delivery links.
8. Transfer/disposition handoff into existing Admissions/Transfers/ICU flows.
9. History, actor, source, audit trail and controlled correction view.

No UI or navigation was changed in this audit. A later direct `/maternity` route is acceptable if it uses existing authenticated shell and visual language; add navigation only through a separate approved change.

## 14. Data and migration requirements

1. No data was changed. The latest known aggregate count is zero for all five tables in the 2026-09-30 main-HMS audit; the checked-in 2026-09-27 data backup also has zero rows in all five. Current development counts are **not confirmed** because the configured endpoint is remote and was not established as development.
2. There is no maternity migration and no canonical initial HMS DDL in `database/migrations`. Base table definitions appear in repository schema/backup artifacts, but those are not by themselves an approved migration source of truth.
3. Before any migration, identify the intended development target, verify its project/database identity, and query table/row counts in an explicitly read-only transaction. Never infer zero from an older snapshot.
4. Decide the pregnancy episode and newborn encounter/admission relationships before DDL. Review direct tenant/facility keys, parent-child identity constraints, scoped numbering, status semantics, version/history/idempotency, and RLS/application authorization against the canonical live schema.
5. Author only additive/reversible migration steps after approval. Preserve existing rows. Preflight duplicate identifiers, orphan/mismatched links, status values, and measurements without outputting patient values. Define a reviewed repair/mapping plan before adding stricter constraints.
6. Rehearse clean-install and upgrade paths against a disposable database representing the current baseline; compare schema fingerprints before/after and verify rollback/retry behavior. The current migration directory alone cannot recreate the full HMS schema.

## 15. Clinical decisions requiring approval

All are **REQUIRES_LOCAL_CLINICAL_APPROVAL**; none is specified as a clinical rule by this audit:

- Definition and episode boundary for pregnancy, antenatal record versus visit, pregnancy dating sources, corrections, and multiple pregnancy handling.
- Approved labor documentation set, any partograph, timing/frequency, monitoring method, alerts, and who can start/end an episode.
- Delivery mode and outcome vocabulary; how a birth event records multiple infants and different individual birth times/outcomes; treatment of missing antenatal records and births outside the facility.
- Which antenatal/labor/delivery/postpartum fields are mandatory and which existing numeric bounds or enum-like free-text fields are valid in the local protocol.
- Apgar documentation and scoring interpretation, neonatal immediate assessment, resuscitation, medication/prophylaxis, immunization and feeding documentation.
- Gestational-age terminology/classification, fetal/newborn monitoring thresholds, maternal escalation, newborn escalation and ICU/NICU destination rules.
- Maternal and newborn complication categories and the relationship to Emergency, Surgery, Lab, Blood Bank, Pharmacy, Nursing and ICU owners.
- Postpartum observation schedule, discharge criteria, breastfeeding/lactation support, depression screening, contraception counseling, education and follow-up.
- Consent authority for maternal procedures and newborn care, guardian/representative identity, witness/documentation requirements and privacy/access separation.
- Stillbirth, pregnancy loss, neonatal death, identity, legal registration, certificates, notifications, amendments and retention requirements.
- Which staff roles may document, verify, amend, transfer or close each record and whether a second-person attestation is required for any event.
- Facility/service ownership for out-of-facility births and any neonatal ward/NICU model.

## 16. Risks

| Risk | Severity | Evidence / mitigation |
|---|---|---|
| Unapproved clinical behavior inherited from validators | Critical | Fixed measurement bounds and generic status fields already exist without policy provenance here. Clinical owners must approve/replace them before exposure. |
| Mother/newborn encounter ambiguity | Critical | Current newborn service validates its encounter against the mother. Add explicit infant encounter/admission references without reusing a maternal encounter as infant context. |
| Multiple-birth record mismatch or duplication | Critical | Count field plus multiple child rows is representable, but no count reconciliation, per-delivery order uniqueness, or idempotency exists. |
| Silent clinical overwrite | Critical | Generic PATCH, no expected version/history/audit. Add atomic versions and append-only corrections before go-live. |
| Cross-tenant/facility access | Critical | No RLS; tenant scope is application enforced and facility/department scope is absent in Maternity. Add scoped integrity and authenticated tests. |
| Wrong actor attribution | High | Body-supplied staff IDs are only organization-validated; they are not bound to authenticated author. Derive author server-side. |
| Status/outcome misclassification | High | Status and outcome are largely free text; stillbirth/death and non-delivery outcomes lack typed, approved lifecycle semantics. |
| Duplicate or conflicting source data | High | Antenatal blood group, lab summaries, maternal allergy summaries, medication and prophylaxis fields overlap with authoritative modules. Store references/provenance and preserve module ownership. |
| Migration drift / incomplete clean install | High | Existing tables are absent from checked-in migrations; current target schema cannot be reconstructed from this folder alone. Reconcile with canonical schema before changes. |
| Stale current-data assumption | High | Zero counts are from 2026-09-30 and backup 2026-09-27, not verified development counts on audit date. Re-inventory target before migration. |

## 17. Exact implementation phases

1. **Clinical governance gate:** approve the clinical decisions in section 15, field ownership, status/outcome vocabulary, role matrix, identity and death handling. Record approvals and protocol versions.
2. **Architecture decision record:** choose episode semantics, existing-table reuse versus explicit `pregnancy_episodes`, per-infant patient/encounter/admission relations, labor-to-admission linkage, facility ownership, and how maternal/newborn transfer/discharge use existing modules.
3. **Target and data verification:** identify a development database explicitly; capture read-only current counts, constraints, RLS, grants, and table shape; reconcile to canonical baseline and plan any mapping. No write until this gate passes.
4. **Persistence integrity:** author approved migration(s) for missing episode/link/version/history/idempotency structures and constraints; preserve existing domain data; add transactional audit and tenant/facility integrity. Rehearse upgrade, clean install, rollback, and retry on disposable data.
5. **Server workflow:** implement authenticated actor resolution, approved role and permission checks, organization/facility scope, explicit state actions, expected-version updates, idempotent creates/finalization, row locking, multiple-newborn registration, and append-only correction/history. Keep shared admissions, transfer, surgery/anesthesia, lab, blood, pharmacy and billing actions in their owning services.
6. **Clinical integrations:** link patient/encounter/admission/bed assignments, nursing observations/tasks, Lab/Blood Bank results, Pharmacy orders/administrations, surgical cases, transfers, ICU/neonatal destination and discharge. Validate both mother and each infant independently.
7. **UI and audit review:** build the screens in section 13 using existing visual language, clear mother-versus-infant identity, multiple birth rows, permission-gated actions and visible history. Keep navigation separate until approved.
8. **Verification and pilot:** add unit, database, authenticated cross-tenant, concurrency/idempotency, multiple-birth, correction, identity, transfer/discharge, death-handling, and migration replay coverage. Review with local clinical owners, train a limited pilot group, and go live only after clinical and technical sign-off.

## 18. Final readiness classification

**REQUIRES_CLINICAL_APPROVAL**

There is enough existing database and API foundation to plan a V1 without starting over, but a safe implementation boundary depends on local decisions for clinical forms, outcomes, statuses, actors, birth/death handling, and escalation. Before V1 implementation, also close the identified identity-link, tenant/facility, concurrency, audit/history, migration-source, and current-development-data gaps. This classification is not approval to deploy the existing APIs as a clinical workflow.
