# ICU / Critical Care Persistence and Workflow Specification

**Status: SPECIFICATION_READY — proposed architecture only; not implementation authorization.**

This specification builds on the read-only ICU readiness audit dated 2026-10-02. It recommends using the existing dedicated ICU schema as the source of truth for ICU-specific workflow records, while retaining shared HMS domains for their existing responsibilities. Proposed clinical rules and schema changes still require the approvals identified below.

## Scope and safety record

- Evidence: `tests/reports/icu-critical-care-readiness-audit-2026-10-02.md/.json`, `tests/reports/hms-domain-architecture-audit.md/.json`, and inspected ICU module/API inventory in the readiness audit.
- This specification performs no database connection or SQL, creates no migration, and changes no source, permissions, navigation, Emergency/Triage, migration-runner, or fingerprint files.
- Database writes: **0**. Source changes: **0**. Migrations executed: **0**. Permission changes: **0**. Navigation changes: **0**.
- The prior audit observed the schema catalog only. It did not read remote ICU patient/census rows or validate remote permission grants.

## 1. Canonical architecture decision

Use `hms.icu_stays` as the center of ICU workflow and use the existing dedicated `icu_*` and `ventilator_*` tables for ICU-specific state and records. Keep the shared HMS domain that owns each cross-specialty concept as its sole authority. Existing `/api/v1/icu-admissions`, `/icu-beds`, `/icu-monitoring`, and `/icu-care` wrappers are not a second source of truth: they should become compatibility adapters to the stay-centered services or be retired after clients move. Do not dual-write to dedicated and generic tables.

Before switching writers, perform a separately approved read-only inventory and mapping of existing ICU-tagged rows in generic tables. Do not delete or silently reclassify historical rows. Any data conversion or compatibility policy requires its own reviewed migration and rollback plan.

### 1.1 Canonical ownership matrix

| Concept | Authoritative domain/table | Ownership rule and current ICU wrapper treatment |
|---|---|---|
| Patient | `hms.patients` | One patient identity; never create an ICU patient copy. |
| Encounter | `hms.encounters` | Clinical visit context; ICU stay and child records must bind to the same patient and organization. |
| Hospital admission | `hms.admissions` | Owns the hospital inpatient admission. An ICU stay references it; ICU must not create a parallel admission record. |
| ICU stay | `hms.icu_stays` | Owns one continuous ICU episode, state, stay number, admission source/reason, acuity, and current unit/bed/staff references. |
| ICU unit | `hms.icu_units` | ICU service/unit identity, scoped to its facility/department/location. |
| ICU bed | `hms.icu_beds` | ICU-specific overlay and equipment/monitoring capability for a physical bed. `icu_beds.bed_id` is the canonical physical-bed link. |
| Physical hospital bed | `hms.beds` | Owns the physical bed and its shared ward/room/location identity. |
| ICU bed assignment | `hms.icu_bed_assignments` | Owns ICU bed occupancy history. `hms.bed_assignments` remains authoritative for non-ICU/general bed workflows; do not create duplicate active occupancy rows for one ICU placement. |
| ICU monitoring | `hms.icu_monitoring_records` | Owns ICU bedside monitor snapshots and ICU-specific respiratory/neurologic/cardiovascular monitoring fields. |
| General observations/vitals | `hms.observations` | Owns separately ordered/recorded coded clinical observations outside ICU monitoring. Do not persist the same measurement to both tables as competing authoritative values. |
| ICU assessment | `hms.icu_assessments` | Owns critical-care system assessment and plan. |
| Nursing assessment | `hms.nursing_assessments` and its revisions | Remains nursing-authored and nursing-workflow-owned; an ICU stay may link or display it, but does not copy it. |
| ICU fluid balance | `hms.icu_fluid_records` | Owns ICU intake/output events and the ICU balance ledger. |
| Nursing fluid outside ICU | `hms.nursing_fluid_entries` and revisions | Remains the nursing workflow source outside ICU. During ICU care, one source must be selected per event; no mirrored row. |
| Medication request | `hms.medication_requests` | Owns medication orders. ICU orders use its patient/encounter and normal authorization path. |
| Medication administration | `hms.medication_administrations` | Owns administered/not-given dose events and correction history. ICU displays and initiates through the existing medication/nursing workflow. |
| ICU round | `hms.icu_rounds` | Owns multidisciplinary ICU round records. |
| ICU clinical event | `hms.icu_clinical_events` | Owns ICU escalation, rapid-response, and other ICU event timeline entries. |
| ICU handover | `hms.icu_handovers` | Owns shift/transfer handover content for ICU care. |
| Ventilator | `hms.ventilators` | Owns ventilator equipment identity/status. `hms.assets` remains the organization/facility asset master when the device is an asset. |
| Ventilator assignment | `hms.ventilator_assignments` | Owns the association of a device with an ICU stay/patient and its assignment/release interval. |
| Ventilator settings | `hms.ventilator_settings` | Owns timestamped setting snapshots for an assignment. |
| Ventilator events | `hms.ventilator_events` | Owns device events/interventions for an assignment. |
| ICU discharge summary | `hms.icu_discharge_summaries` | Owns the ICU transition/discharge summary. `hms.discharges` remains the hospital-admission discharge record. |
| Patient transfer | `hms.patient_transfers` and transfer handovers | Owns cross-location/facility transfer. ICU lifecycle and bed/device assignment changes link to the existing transfer; do not create a second transfer record. |
| Billing | Existing encounter charges, charge catalog, invoices, payments | ICU records reference the encounter and use shared billing services; no ICU invoice/charge ledger. |

### 1.2 Generic ICU metadata migration boundary

- Stop new ICU-specific `metadata.icu`, `unitType=ICU`, acuity, ICU attending/admitting staff, respiratory-support/escalation, and ICU nurse-lead values from being written as authoritative state on generic `admissions` or `care_plans`. Map each to the appropriate `icu_stays`, `icu_assessments`, ventilator/device, `icu_clinical_events`, or staff-assignment record. Keep ordinary hospital admission fields and genuine longitudinal care plans in their shared tables.
- Stop creating generic `beds` as a substitute for `icu_beds`. A physical `beds` row remains shared; ICU capabilities/status belong in `icu_beds` and ICU occupancy in `icu_bed_assignments`.
- Stop storing ICU bedside monitor values, monitoring frequency, device details, and alert level as `observations` metadata when the event is an ICU monitoring snapshot. Continue using `observations` for general coded observations; do not duplicate a single vital event into both sources.
- Do not replace or erase historical metadata during cutover. Classify legacy records in a reviewed data-mapping plan and preserve their provenance.

## 2. ICU stay lifecycle and state model

These are proposed lifecycle values, not approved clinical policy. The existing `icu_stays.status` is text and the audit found no ICU state check constraint. Do not add a check constraint until owners approve the vocabulary and transition semantics.

| Proposed state | Meaning | Terminal? |
|---|---|---|
| `planned` | Accepted intent to provide ICU care; patient has not arrived/been admitted to the ICU. | No |
| `awaiting_admission` | Awaiting physical ICU arrival/acceptance, bed, or required admission paperwork. | No |
| `admitted` | Patient has arrived and the ICU team has accepted the episode; bed assignment may be completing. | No |
| `active` | ICU care is underway with a current stay and care team. | No |
| `discharge_pending` | Clinician has initiated discharge/transfer reconciliation; the stay remains active until the atomic close. | No |
| `transferred` | This ICU stay ended because the patient left ICU care for another unit/facility. A temporary trip to theatre is not this state. | Yes |
| `discharged` | ICU care ended with a discharge/step-down destination. The hospital admission may remain open. | Yes |
| `deceased` | Death occurred during the ICU stay and required death workflow was completed. | Yes |
| `cancelled` | Planned/awaiting episode cancelled before ICU acceptance/admission. | Yes |

`observation` is **not recommended as an ICU-stay lifecycle state**. It is ambiguous between observation-unit admission, acuity, and monitoring intensity. Represent patient acuity and monitoring level in their designated fields. If the clinical service means a distinct observation unit, approve it as a unit/type or admission class, not an ambiguous terminal/active state.

### 2.1 Proposed transitions

| From | To | Guard / effect |
|---|---|---|
| `planned` | `awaiting_admission` | Admission request is accepted for queueing; retain author/reason. |
| `planned` | `cancelled` | Authorized cancellation before arrival; reason required. |
| `awaiting_admission` | `admitted` | Patient, encounter, general admission policy, unit, accepting staff, and placement are verified. |
| `awaiting_admission` | `cancelled` | Cancellation before ICU acceptance; reason required. |
| `admitted` | `active` | Admission handover accepted and current placement/care responsibility recorded. |
| `admitted` | `cancelled` | Only if the patient was not actually accepted/treated; requires an explicit correction/cancellation reason and audit. |
| `active` | `discharge_pending` | Authorized clinician begins discharge/step-down/transfer workflow. |
| `discharge_pending` | `active` | Cancellation of an uncompleted discharge/transfer; reason and version check required. |
| `discharge_pending` | `discharged` | Summary and destination are complete; bed is released; admission is closed only if leaving hospital. |
| `active` or `discharge_pending` | `transferred` | Transfer out is accepted and linked to the existing transfer/handover; source ICU placement is closed. |
| `active` or `discharge_pending` | `deceased` | Death workflow is verified; disposition, time, and required summary are recorded. |

Terminal states cannot be reopened or silently edited. A later ICU readmission creates a new `icu_stays` row. Corrections create attributable amendments/compensating records and audit events; they do not erase the prior clinical event. Temporary transfer to operating theatre keeps the ICU stay active and records a transfer/event and handover; whether the ICU bed is held or released is an operational policy requiring clinical approval.

## 3. ICU admission and readmission policy proposal

- A live ICU stay requires a patient and encounter. The encounter must belong to the patient and same organization/facility scope.
- An ICU stay wraps the hospital admission. For an inpatient ICU stay, a valid general `hms.admissions` row should exist by the time the stay becomes active. If none exists, the ICU workflow may call the shared admission service in the same transaction only where hospital policy permits; it must not invent a second ICU admission table or create a duplicate admission.
- `admission_id` may remain nullable for a planned request before general admission is established; it must be present before active inpatient care. This lifecycle-specific nullability rule needs clinical/project approval before enforcement.
- Multiple sequential ICU stays may reference one encounter and one hospital admission. Readmission after a terminal ICU stay is a new stay number, linked to the same admission if it is the same hospitalization. At most one active ICU stay may exist for a patient at a time unless an explicitly approved exceptional workflow says otherwise.
- A continuous ICU episode moving between ICU units at the same facility remains one stay. Close the source `icu_bed_assignments` row and create the destination assignment; update the stay's current unit/bed. The assignment history gives the unit history through each ICU bed. Cross-facility transfer ends the source stay and creates a destination episode linked to the existing `patient_transfers` record; preserve/establish encounter linkage according to the receiving facility's encounter policy.
- `attending_staff_id` and `admitting_staff_id` describe current/initial clinician responsibilities. They are not substitutes for a time-bounded care-team assignment history.

## 4. Bed and occupancy model

`icu_beds.bed_id` is the canonical link to the physical `hms.beds` row. `icu_beds` holds ICU-only bed capabilities and unit mapping; the shared bed remains the physical resource. `icu_bed_assignments` is the source for ICU occupancy history. Do not mirror the same ICU placement into `bed_assignments` unless a separately approved shared-bed invariant requires it; if a shared view needs occupancy, derive it from the authoritative active assignment.

Proposed operational statuses requiring approval:

- `available`: ready for use with no active assignment.
- `reserved`: held for an accepted pending placement but not occupied.
- `occupied`: derived from one active ICU bed assignment; should not be independently editable if assignment is authoritative.
- `cleaning`, `maintenance`, `blocked`: unavailable for new assignment for the stated operational reason.
- `inactive`: decommissioned/unavailable.

The implementation must prevent overlapping active assignments to the same ICU bed and prevent a stay from holding two current ICU beds. Admission/bed transfer must lock both source/destination resources in stable ID order, close the source assignment, create the destination assignment, and update the current stay placement atomically. Unique partial constraints or exclusion constraints should enforce occupancy in addition to service validation. A bed marked unavailable cannot receive a new assignment.

## 5. Monitoring versus observations

Use `icu_monitoring_records` for ICU bedside monitor snapshots: timestamp, heart/respiratory rate, blood pressure/MAP, oxygen saturation, temperature/glucose when monitored, pain/consciousness, oxygen/respiratory/cardiovascular/neurological status, source, and other ICU monitoring context. Add a structured cadence/schedule only if the clinical service approves required frequency and missed-reading behavior.

Use `observations` for general clinical observations and separately ordered/coded results shared across departments. For one measurement event, choose one authoritative row. A UI may display a read-only aggregate of ICU monitoring and general observations, clearly identifying source/time; it must not duplicate persistence. If interoperability requires a formal observation derived from a monitor record, define one source record and a stable source link/idempotency rule before adding that projection.

The existing `/icu-monitoring` wrapper currently writes to `observations` with `category=icu_monitoring` and metadata for cadence/device/alert. Those ICU-specific values should move to the dedicated ICU service when the new workflow is adopted; the legacy data must be mapped, not discarded.

## 6. ICU and nursing assessments

`icu_assessments` is for medical/critical-care assessments: airway, breathing, circulation, neurological, renal, gastrointestinal, infection, skin, mobility, nutrition, fluid status, clinical summary, and plan. `nursing_assessments` remains for nursing assessment, nursing needs, and nursing workflow status. Each record is authored by an authenticated user mapped to staff; `assessed_by` is server-derived.

Proposed behavior: drafts may be edited only before finalization; finalization stamps authenticated actor/time and makes the record immutable. Amendments append a correction linked to the original and retain the reason and actor; final rows are never silently overwritten or physically deleted. If server-persisted drafts are required, add an explicit draft/finalized status and finalization fields; otherwise draft content may remain client-side until submitted. The clinical owner must decide who may finalize/amend and which fields are mandatory by assessment type.

## 7. Fluid balance

Use `icu_fluid_records` for ICU intake/output events and the ICU shift/day balance. Proposed controlled `record_type` values distinguish intake, output, and correction; proposed categories cover clinically approved fluids/route or output source. The running balance is calculated from retained entries and is not a separately mutable value. Validate nonnegative quantities and explicit units; conversion rules and shift boundaries require clinical approval.

Do not copy the same ICU event into `nursing_fluid_entries`. Outside ICU, nursing fluid entries remain nursing-owned. If an existing UI must display a unified chart, read from the chosen authoritative source for each event. Corrections append a linked reversal/correction with reason and actor; never overwrite or delete a finalized volume. The clinical owner must approve category vocabulary, unit conversions, and correction permissions.

## 8. Ventilator and respiratory-device workflow

The workflow is `ventilators` equipment master → `ventilator_assignments` → append-only `ventilator_settings` snapshots and `ventilator_events` → release. An assignment belongs to one ICU stay and its patient; service and relational checks verify the patient matches the stay. One physical ventilator may have at most one active assignment. A stay may have more than one respiratory device if clinically needed; do not assume a single device per stay without approval.

Settings are timestamped snapshots and should not be edited in place after clinical recording. A correction is a new linked setting/correction with reason and actor. Device event history is append-only. A ventilator that accompanies a patient to theatre/transport stays assigned to the same patient and cannot be reassigned until a documented release. `ventilators.asset_id` links to the shared `assets` master when the device is asset-managed; do not duplicate ownership, procurement, or maintenance data. Facility compatibility between asset, ventilator, ICU bed, stay, and assignment must be enforced.

## 9. Care-team and authorship model

Authorship is server-derived through authenticated principal → `app_users` → linked `staff`. Never accept `recorded_by`, `assessed_by`, `staff_id`, `prepared_by`, `assigned_by`, or other actor fields as authoritative client values. If a staff mapping is absent or ambiguous, reject the clinical mutation and resolve identity through an approved identity workflow.

Keep **AUTHORED BY** separate from **ASSIGNED TO**. Authorship is the authenticated actor recorded in `audit_logs` and the relevant staff actor column. Assignment to attending, bedside nurse, respiratory therapist, or other staff is a separate validated relationship; the client may request an assignee, but the server verifies same organization/facility, role/eligibility, active dates, and permission. Existing attending/admitting columns can hold current responsibility; a time-bounded `icu_stay_staff_assignments` history is needed for bedside/other team roster changes and handoffs.

## 10. Transfers, discharge, and death

| Flow | Proposed canonical behavior |
|---|---|
| Emergency → ICU | Reuse the same patient/encounter and Emergency episode; accept a handover; ensure the general admission per policy; create one ICU stay and ICU bed assignment. Do not duplicate the Emergency event or create a second transfer record for the same movement. |
| Ward → ICU | Reuse patient, encounter, admission, and existing `patient_transfers` workflow; accept handover; create/activate ICU stay and assignment atomically. |
| ICU → ward | Create/use one `patient_transfers` record and handover; close ICU bed assignment and ICU stay as transferred/discharged according to approved state semantics. Keep the hospital admission open; do not close the admission unless leaving hospital. |
| ICU → operating theatre | Link the existing theatre session/procedure and transfer/handover. Keep the ICU stay active during a temporary trip; record departure/return. Release or hold the ICU bed only under approved operational policy. A device traveling with the patient remains assigned. |
| ICU unit → another ICU unit, same facility | Same continuous stay; close source assignment, create destination assignment, update current unit/bed and retain event/audit history. |
| ICU → another facility | End source ICU stay as transferred, release source bed, retain device assignment only if transfer protocol explicitly carries it, and link source/destination workflow to one shared patient transfer. Receiving-side stay follows the receiving encounter/admission policy. |
| ICU discharge/step-down | Finalize ICU discharge summary, close stay and ICU bed assignment in one transaction. Close the general admission only if the patient is leaving the hospital through the existing admission/discharge service. |
| Death in ICU | Use the existing patient/admission death and discharge policy; transition ICU stay to deceased, record summary/time/destination as required, close bed assignment, and release equipment consistently. No deletion or silent alteration of prior records. |

The clinical owner must approve destination/state semantics, theatre bed-hold behavior, required handover fields, death documentation, and whether the existing transfer module supports each movement type.

## 11. Audit, history, and corrections

Call `src/modules/audit/audit.writer.ts` with the authenticated `app_user` identity and the same transaction client as every consequential mutation. Audit events include entity/stay ID, operation, organization/facility, actor, timestamp, request/correlation/idempotency key, and before/after or event summary without copying unnecessary patient-sensitive payloads.

Audit at least: stay request/acceptance/state transition/cancel; admission link; unit/bed assignment/release; care-team assignment; monitoring create/amend; assessment draft/finalize/amend; fluid entry/correction; rounds/events/escalation acknowledgement; handover/acknowledgement; ventilator assignment/settings/event/release; transfer; discharge/death; and permission-sensitive read/export if existing policy requires it.

The audit log is the operational actor/change trail, but the clinical record itself remains authoritative. Never edit or delete a finalized assessment, fluid event, monitoring snapshot, ventilator setting, handover, or discharge summary in place. Where correction is clinically allowed, retain the original and append a correction linked to it with reason, authenticated author, and timestamp. A dedicated ICU amendment/revision relation or explicit self-reference on the affected record is **required if the chosen record type cannot express that link through existing fields**; the exact minimal implementation should be selected after reviewing existing audit writer payloads and clinical correction requirements. Rounds, events, handovers, device events, and completed summaries should otherwise be append-only. Audit logs alone are insufficient if they cannot identify the corrected clinical record and present its version chain to clinicians.

## 12. Tenant and relational integrity (RLS remains disabled)

RLS remains disabled; this specification does not propose changing it. Because the audit found that current single-ID FKs do not enforce tenant equality, enforce tenant identity in both the service and relational model:

- Add/confirm candidate composite unique keys on parent identities needed by composite FKs (for example, `(facility_id,id)`, `(organization_id,id)`, `(patient_id,encounter_id,facility_id)` where compatible with current keys). Do not add a copied `organization_id` column when it can be derived safely and constrained from facility.
- `icu_stays.facility_id` must match its ICU unit, physical bed/unit, encounter, admission, and patient organization. `encounter.patient_id` must equal `icu_stays.patient_id`; admission must represent that same patient and organization.
- Child rows carrying both `icu_stay_id` and `patient_id` must prove that the patient matches the stay. Assessment, monitor, fluid, round, event, handover, summary, and ventilator assignment must resolve through the same tenant-scoped stay.
- `icu_units.facility_id`, department, and location must be mutually compatible. `icu_beds.icu_unit_id` and `bed_id` must resolve to the same facility. `icu_bed_assignments` must refer to a bed belonging to the stay's current facility/unit.
- Staff actors/assignees must resolve to active staff and be in the stay's organization/facility scope. Authorship uses `app_users`; assignment uses staff. Never use client actor IDs to establish authorship.
- Ventilator, asset, ICU bed, assignment, and stay facility must be compatible. One active assignment per ventilator is a database invariant.
- Nested route IDs are binding: load the parent stay using authenticated organization scope first, then query/mutate the child with both `stay_id` and child ID. If the child’s stored stay differs from the path, return not found or a consistent authorization-safe error. Do not ignore a parent ID supplied in the path or trust a body `icu_stay_id`.
- Repositories must include organization/facility scope in every read and write. Add cross-organization negative tests at API and repository boundaries.

Exact composite-key DDL must be derived from the actual parent keys and reviewed for existing uniqueness/data compatibility; no SQL is included in this plan.

## 13. Transactions, locking, and concurrency

- **Create/accept ICU stay:** one transaction binds patient/encounter/admission/unit/bed, creates stay and assignment, records audit, and creates a shared admission through its service only if the approved flow requires one. Lock the candidate bed/unit and enforce one active stay/assignment.
- **Bed assignment/transfer:** one transaction locks source and destination beds in stable ID order, checks statuses and active assignments, closes source, creates destination, updates current stay location/version, and audits both changes. Reject stale expected versions with `409 Conflict`.
- **Stay state change/discharge/death:** lock stay and active bed/device assignments; compare expected version; change state, write summary/transfer/admission actions, release required assignments, and audit atomically. A failed step rolls back all steps.
- **Ventilator assignment/release:** lock ventilator and stay, verify organization and active status, enforce one active device assignment, and audit in the same transaction. Settings/events append atomically with audit.
- **Care-team assignment:** lock/version the stay or assignment set; close prior interval and add new interval atomically with audit.
- **Monitoring/assessment/fluid append:** transactionally insert the clinical record and its audit event. A finalized record is immutable; correction is a new linked record.
- Add a monotonic `version` field to mutable stay state (and any separately edited resource whose optimistic concurrency is required) or define an equivalent reliable compare-and-swap token. `updated_at` alone is not a concurrency contract. Require `If-Match`/`expectedVersion` on state/placement/assignment updates.

## 14. Idempotency

Require an `Idempotency-Key` for operations that may create or close a clinically consequential episode on retry: stay creation/acceptance, bed placement/transfer, ICU discharge/death, ventilator assignment/release, and any cross-domain admission/transfer orchestration. Scope the key to authenticated organization, user, operation, and key; store a request hash and outcome; same key+same request returns the original result, same key+different request returns `409`. Persist the idempotency outcome in the same transaction as the clinical mutation. Monitoring/assessment/fluid/setting append endpoints should accept a key when clients retry delivery; where no key is supplied, clients must use a stable event ID or the request may create duplicates. The current ICU APIs have no ICU idempotency support.

## 15. Permissions

Keep existing permission namespaces for a compatibility-first implementation:

- `icu_admissions.read/create/update`: census/stay intake, acceptance, and lifecycle actions (fine-grained action checks still apply).
- `icu_beds.read/create/update`: unit/bed configuration and assignment/transfer placement.
- `icu_monitoring.read/create/update`: monitoring records and monitoring corrections.
- `icu_care.read/create/update`: assessments, rounds, clinical events, handovers, fluid balance, ventilator/respiratory care, and summaries.

Reuse admission, transfer, medication, nursing, lab, radiology, procedure, and billing permissions when calling those shared domains. Do not rename permission codes or grant any permissions automatically. A security owner should decide whether least privilege requires additional `icu_discharge.*`, `icu_ventilator.*`, or `icu_history.*` action groups before implementation; add only when an existing group cannot safely distinguish access. Existing role grants were not verified by the readiness audit.

## 16. Proposed stay-centered API architecture

This structure is appropriate as the target API; it is a proposal and does not change current routes:

| Route | Operations and contract |
|---|---|
| `GET /api/v1/icu/units` | List only units visible in authenticated organization/facility scope. |
| `GET, POST /api/v1/icu/stays` | Paginated census/search; create planned/awaiting stay with required patient/encounter and admission policy validation. POST requires idempotency key. |
| `GET, PATCH /api/v1/icu/stays/[stayId]` | Scoped stay detail and permitted non-final administrative fields only; state changes use explicit actions and expected version. |
| `POST /api/v1/icu/stays/[stayId]/accept` | Accept patient/handover and activate placement subject to guards and idempotency. |
| `POST /api/v1/icu/stays/[stayId]/bed` | Assign/transfer/release ICU bed; body names destination only; expected version and idempotency required. |
| `GET, POST /api/v1/icu/stays/[stayId]/monitoring` | Paginated append/read; validates parent binding, values, timestamp, source and actor derivation. |
| `GET, POST /api/v1/icu/stays/[stayId]/assessments` | Create draft/finalized assessment per approved policy; finalization explicit if drafts exist. |
| `GET, POST /api/v1/icu/stays/[stayId]/fluids` | Append/read intake/output/correction entries; no in-place finalized edit. |
| `GET, POST /api/v1/icu/stays/[stayId]/rounds` | Create/read rounds, participants, plan, pending actions, escalation. |
| `GET, POST /api/v1/icu/stays/[stayId]/events` | Create/read clinical/escalation events; explicit acknowledgement/resolution actions. |
| `GET, POST /api/v1/icu/stays/[stayId]/handovers` | Create/acknowledge handover with authenticated sender/receiver validation. |
| `GET, POST /api/v1/icu/stays/[stayId]/ventilator-assignments` | Assign/release device; nested settings/events under assignment, linked to the same stay. |
| `POST /api/v1/icu/stays/[stayId]/transfer` | Coordinate a shared `patient_transfers` record with ICU state/bed/handover transaction. |
| `POST /api/v1/icu/stays/[stayId]/discharge` | Complete step-down/hospital discharge/death disposition under explicit validation; requires version and idempotency key. |

All list endpoints use bounded pagination and deterministic sorting. Every nested route first resolves a tenant-scoped stay and then binds child queries/writes to that `stayId`; mismatch cannot be ignored. Zod (or the existing shared validation convention) validates enums, ranges, required reasons, timestamps, and payload size. Actor fields are omitted from writable DTOs. Use `401` unauthenticated, `403` permission denied, `404` for out-of-scope/mismatched parents, `409` stale version/idempotency conflict/occupied resource, `422` invalid transition or clinical validation, and consistent `400` for malformed requests. Return an opaque resource ID, current version, state, and relevant timestamps; do not expose internal SQL errors or patient data outside scope.

## 17. ICU workspace contract (future; no UI/navigation changes now)

The future authenticated workspace should include an organization/facility-scoped ICU census, unit selector and bed board; active patient list and stay summary; attending/care-team assignments; monitoring trend and due-reading status; assessments and rounds; intake/output balance; medication administrations; lab/radiology/procedure results; ventilator/device state; event/escalation acknowledgement; handovers; transfer and discharge actions. Display each value's source and timestamp and avoid presenting a duplicate observation as a separate fact. Show terminal stays read-only with correction history. Enforce permissions server-side even when controls are hidden. Navigation remains frozen until separately approved.

## 18. Database change classification

Classifications describe the proposed complete workflow and are not permission to change the database. Exact DDL, compatibility, backfill, and deployment approval remain future work.

| Classification | Proposed change | Reason / boundary |
|---|---|---|
| **REQUIRED** | Composite tenant/relationship keys and FKs for stay ↔ patient/encounter/admission/facility/unit/bed; child row ↔ stay/patient; staff; ventilator/asset/facility. Add supporting unique keys only where actual parent keys require them. | Current single-column FKs do not guarantee tenant equality or patient/encounter/stay consistency; RLS is disabled. |
| **REQUIRED** | Enforce one active ICU bed assignment per ICU bed and one current bed per stay; enforce at most one active ventilator assignment per device. | Prevent concurrent double occupancy even if an API validation races. Use a DB-enforced active/interval invariant. |
| **REQUIRED** | Version/compare-and-swap field or equivalent durable expected-version mechanism on mutable ICU stay state and placement. | Prevent stale client transitions/lost updates; `updated_at` alone is insufficient. |
| **REQUIRED** | Persistent idempotency outcome for stay creation, placement/transfer, discharge/death, device assignment/release, and shared admission/transfer orchestration if no existing shared store is found. | Safe retries must not create duplicate clinical episodes or assignments. Prefer a shared HMS facility if one is established; readiness audit found none in ICU. |
| **REQUIRED** | Time-bounded ICU staff assignment history for attending/bedside/other care-team roles, unless an existing shared assignment model is proven to provide the same stay-specific history. | Current stay has attending/admitting columns but no stay-specific team/shift history. |
| **REQUIRED** | Correction linkage/history for any finalized monitoring, assessment, fluid, or ventilator-setting record that can be corrected; retain original row, link correction, require reason/actor. | Audit alone is insufficient if the correction cannot be followed in the clinical record. Choose minimal self-reference/revision structures after field-level review. If a record is strictly immutable and never correctable, this change is not needed for that record type. |
| **REQUIRED AFTER CLINICAL APPROVAL** | Database checks for approved state vocabulary, transition-compatible timestamps/required fields, accepted bed/unit statuses, and controlled fluid/assessment types. | The current text fields are not constrained, but their permissible values are clinical decisions and must not be guessed. |
| **OPTIONAL** | Persisted assessment drafts/finalized status and finalization metadata. | Required only if drafts must survive server-side before submission; otherwise insert finalized assessments and amend append-only. |
| **OPTIONAL** | Dedicated monitoring schedule/due-reading/alert-threshold and acknowledgement records. | Add only after cadence, threshold, escalation and false-alert policy are approved; current metadata is descriptive, not an alert engine. |
| **OPTIONAL** | Additional structured line/tube/drain/oxygen support records, or richer staff qualification snapshots. | Add only for concrete clinical requirements not served by existing devices/assets, monitoring, nursing, or procedure records. |
| **OPTIONAL** | `organization_id` copied onto ICU child tables. | Do not denormalize when facility/stay composite relationships can enforce tenant identity; use only if needed for safe indexed scoping and constrain it to parent. |
| **NOT REQUIRED** | New ICU patient, encounter, hospital admission, medication, laboratory, imaging, procedure, transfer, or billing tables. | Existing shared HMS domains are authoritative. |
| **NOT REQUIRED** | A second generic ICU bed or bed-assignment model. | Existing `icu_beds` overlays canonical `beds`; existing ICU assignment table owns ICU occupancy. |
| **NOT REQUIRED** | Duplicate the same ICU vital in `observations` and `icu_monitoring_records`, or the same ICU fluid event in `nursing_fluid_entries` and `icu_fluid_records`. | Avoid competing sources of truth. |
| **NOT REQUIRED / OUT OF SCOPE** | RLS enablement, permissions grants, navigation changes, Emergency/Triage changes, baseline/fingerprint/migration-runner changes. | Explicitly excluded by this specification task. |

## 19. Implementation order (future, separately authorized)

1. Obtain project-owner approval for canonical ownership, compatibility cutover, permission policy, and database constraints; obtain clinical approval for status, acuity, transfer, monitoring, fluid, ventilator, escalation, correction, discharge, and death rules.
2. Perform approved read-only inventory of existing ICU-tagged generic records and validate relational/tenant data against proposed constraints; record counts and anomalies without patient-row disclosure.
3. Finalize minimal additive schema/constraint design and backfill/cutover plan; have database/security and clinical owners review it.
4. Implement transaction-aware repositories/services around `icu_stays`, dedicated ICU tables, shared domains, audit writer, idempotency, and actor derivation. Preserve compatibility only through adapters; do not dual-write.
5. Add migrations only after schema and rollout approval; verify in a disposable environment and test legacy-row mapping.
6. Add repository/service/API, tenant, permission, concurrency, audit/history, idempotency, and end-to-end synthetic workflow tests.
7. Build the stay-centered ICU workspace. Review navigation separately before any navigation edit.
8. Stage, verify, and deploy under the approved release process; no production implementation is authorized by this specification.

## 20. Decisions and approvals

### A. Supported by existing architecture

- The existing dedicated `icu_*` and `ventilator_*` tables are the ICU persistence foundation; use them instead of creating another ICU model.
- Shared patient, encounter, admission, bed, transfer, nursing, observations, medication, laboratory, radiology, procedure, billing, asset, and audit domains remain authoritative for their own records.
- `icu_beds.bed_id` is the link from ICU bed capability to a physical `beds` row.
- Use authenticated organization scope and the shared audit writer; do not trust client-supplied actor IDs. Keep RLS disabled under this scope and compensate with scoped services plus relational constraints.
- Preserve Emergency/Triage implementation and navigation unchanged.

### B. Project-owner/security approval required

- Approve the legacy ICU wrapper cutover and historical metadata mapping/no-delete policy.
- Approve whether the stay-specific staff assignment and idempotency mechanisms reuse a shared facility if discovered or receive minimal ICU-owned structures.
- Approve composite tenant constraint strategy after parent-key compatibility review while RLS remains disabled.
- Decide whether current permission groups suffice or new least-privilege ICU action groups are necessary; do not grant any role automatically.
- Approve API compatibility/deprecation window for the four current ICU route families.

### C. Clinical workflow approval required

- Approve the lifecycle vocabulary/transitions, especially `admitted` versus `active`, whether `observation` denotes a unit/admission class rather than a stay state, cancellation boundary, and meaning of `transferred`.
- Approve general-admission requirements for ICU activation, ED-to-ICU intake, multiple sequential stays/readmission, and same-stay ICU-unit moves.
- Approve bed readiness/occupancy values and theatre bed-hold policy.
- Approve monitoring cadence, required observations, alert thresholds, rapid-response acknowledgement, and whether/when monitoring data should project into general observations.
- Approve assessment draft/finalization/amendment rules; nursing-versus-medical ownership; fluid categories/units/balance boundaries; ventilator correction/device-carry rules; care-team roles and assignment intervals.
- Approve ward/theatre/facility transfer, ICU versus hospital discharge, mortality/death documentation, required handovers and discharge-summary fields.

**No decision above is represented as already approved.** The specification itself is ready; implementation remains gated on the approvals above and on verification of any existing shared idempotency/assignment capability.

## Final status

**SPECIFICATION_READY** — the target architecture, workflow proposal, database change classification, API/UI contracts, and approval boundaries are documented. This is not authorization to implement, migrate, change permissions, modify navigation, or write to any database.
