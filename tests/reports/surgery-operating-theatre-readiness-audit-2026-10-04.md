# Surgery / Operating Theatre — V1 Architecture and Readiness Audit

**Audit date:** 2026-10-04  
**Scope:** Read-only repository, checked-in schema snapshot, and read-only local baseline inspection.  
**Production/database writes:** None.  
**Application, permission, navigation, and migration changes:** None.  
**Final status:** **BLOCKED**

## 1. Executive summary

Surgery is not an empty domain. The repository has case and procedure API modules, theatre-location configuration, pre-op and post-op forms, and three anesthesia API areas. The 2026-10-01 schema snapshot contains theatre sessions, perioperative and anesthesia tables, generic procedures, and specimens. However, those sources do not form a safe, coherent operative workflow: case and procedure wrappers use generic tables, perioperative and anesthesia APIs write clinical notes rather than their corresponding dedicated tables, the theatre session table has no API, there is no dedicated Surgery UI or named Surgery test suite, and there is no surgery-specific migration source to reproduce/reconcile the snapshot.

The configured remote database could not be inspected from this environment (`EACCES`). The read-only local PostgreSQL baseline is an empty schema-only replay and is not production. Therefore this report does **not** certify that the 2026-10-01 snapshot still matches the live database or establish live surgical record counts. Resolve the schema/source-of-truth mismatch and obtain local clinical/legal workflow decisions before treating this as ready for implementation.

## 2. Current implementation inventory

### Backend and routes

Modules present under `src/modules/` include:

- `surgery-cases`: controller, service, repository, mapper, types, validation. The wrapper persists surgical requests in `hms.service_requests` with `request_type = 'surgery'`.
- `surgery-procedures`: corresponding layers; persists to generic `hms.procedures`.
- `operating-theatres`: corresponding layers; configures `hms.locations` with `location_type = 'theatre'`. It does not schedule `operating_theatre_sessions`.
- `preop-assessments`, `postop-recoveries`, `anesthesia-assessments`, `anesthesia-records`, `anesthesia-recoveries`: corresponding layers. They currently persist note content to `hms.clinical_notes`, often placing structured values in metadata; they do not use same-named dedicated snapshot tables.
- Generic `procedures` module also writes `hms.procedures`; Lab owns `specimens` through `src/modules/specimens`.

Routes are present for list/create and record read/update for cases, surgery procedures, theatre locations, post-op recoveries, and the three anesthesia areas. Pre-op has list/create at `/api/v1/preop-assessments`, but its apparent record route is physically `src/app/api/v1/preop-assessments/preopAssessmentId/route.ts` (literal directory, missing `[ ]` dynamic segment); it is not a usable dynamic record route as named. Generic `/api/v1/service-requests`, `/api/v1/procedures`, and `/api/v1/clinical-notes` are additional write paths to the same underlying records/concepts.

The exact route inventory is under `src/app/api/v1/{surgery-cases,surgery-procedures,operating-theatres,preop-assessments,postop-recoveries,anesthesia-assessments,anesthesia-records,anesthesia-recoveries}`.

### UI and tests

No dedicated Surgery, theatre schedule, pre-op, post-op, or anesthesia workspace/page was found. Patient profile includes surgical case history. No Surgery/Anesthesia/pre-op/post-op-specific tests were found under `tests/`. Existing Laboratory/specimen tests cover Lab ownership, not surgical handoff.

### Migrations and evidence sources

No Surgery-specific migration exists in `database/migrations`. The dated schema artifact `tests/artifacts/hms-reference-2026-10-01-schema.sql` includes a schema definition but is not a migration chain. The historical `tests/reports/hms-domain-architecture-audit.md` (2026-09-30) describes logical `surgery_cases` and `surgery_procedures` tables, while the schema artifact and current source show wrappers over `service_requests` and `procedures`; treat those names/counts as historical domain labels, not proof of physical tables.

The configured remote database connection failed with `EACCES`. The available local PostgreSQL 17.11 instance was queried in a read-only transaction and is a schema-only baseline replay, not the live hospital database. Its relevant rows were empty. Historical counts in the 2026-09-30 audit are explicitly historical only (including generic procedures 1 and specimens 2); they are not current 2026-10-04 counts.

## 3. Existing database architecture

The checked-in schema snapshot has no physical `surgery_cases` or `surgery_procedures` base table. Current case and performed-procedure modules reuse shared tables. Tables listed below are present in the 2026-10-01 snapshot; **live presence is unverified**.

| Table | Purpose / important fields | Relationships and scope | Owner and reuse |
|---|---|---|---|
| `service_requests` | Request number, type/category/code/name, status, intent, priority, requester, department, performer, requested/scheduled/completion/cancellation fields, reason/instructions, metadata | Direct patient, encounter, facility, staff references; facility + request-number uniqueness in snapshot. Organization is reached through facility/patient. | Shared request workflow; reuse for surgery indication/request, but constrain write paths and state transitions. Existing surgery wrapper filters `request_type='surgery'`. |
| `operating_theatre_sessions` | Facility, theatre location, request/procedure, patient/encounter, session number, scheduled/actual times, department, surgeon/team, procedure text, urgency/priority/status/cancellation/delay/notes | FKs to facility, location, request, procedure, patient, encounter, department, staff. No composite parent checks establish all facility/patient/encounter links agree. Session number is globally unique in the snapshot. | Intended OR scheduling/session record; reuse only after live reconciliation and safety hardening. No API/service currently owns it. |
| `procedures` | Patient, encounter, service request, code/name/status, performed times, performer/location, reason/outcome/complications/note | FKs to patient, encounter, service request, staff, location; no direct organization/facility. Cross-links need transactional validation. | Shared performed-procedure record; reuse. Surgery-specific and generic procedure APIs currently overlap. |
| `surgery_preop_assessments` | Assessment identity/date, request/procedure/patient/encounter, indication, history, medication/allergy/vital and system summaries, labs/imaging, risk/fasting/blood/consent fields, clearance, contraindications, requirements, status/completion | Patient/encounter/request/procedure/staff FKs; no direct organization/facility, and simple FKs do not prove parent records belong together. | Perioperative readiness content; snapshot table is not used by current pre-op API, which writes `clinical_notes`. Requires reconciliation before reuse. |
| `surgery_postop_recoveries` | Patient/encounter/request/procedure/session, recovery location/staff/times, observations, pain/nausea/O2, wound/bleeding/drains/fluids, complications, orders, criteria, discharge/transfer/status | FKs to patient, encounter, request, procedure, theatre session, locations, staff; no direct organization/facility or parent-pair constraints. | Post-op/recovery data. Some immediate recovery belongs with Anesthesia; ward recovery and nursing observations remain Nursing-owned. Current API writes notes, not this table. |
| `anesthesia_assessments` | Patient/encounter/request/procedure/theatre context, airway, history, medication/allergy/lab/blood/aspiration, ASA/risk/plan/consent fields | Patient/encounter/request/procedure and staff references; not directly tenant/facility scoped. | Anesthesia-owned assessment; snapshot table is not used by current API. |
| `anesthesia_records` | Start/end, anesthesia type/agents, fluids/blood, blood loss/urine, support, vitals summary, complications/interventions/post-op plan | Related patient/encounter/request/procedure/team fields; no immutable versions shown. | Anesthesia-owned intraoperative record; snapshot table is not used by current API. |
| `anesthesia_recoveries` | Recovery times, physiology, airway, pain/nausea/O2, interventions, complications/disposition | Patient/encounter/request/procedure and staff context; no immutable versions shown. | Anesthesia/PACU handoff record; snapshot table is not used by current API. |
| `clinical_notes` | Note type/title/body/status, author/signer, signed time, amendment link, confidentiality, metadata | Generic clinical record linked to patient/encounter and staff. | Clinical Records owns longitudinal documentation, author/signature semantics, and amendments. Current perioperative modules use this table; it is not a substitute for validated structured operative/anesthesia workflow. |
| `specimens` | Lab order/accession, type/site, collection/receipt/process/reject staff/times, status, container, volume | Patient/encounter/lab order and staff; lab-order/patient integrity is constrained. No direct surgical-session parent. | Laboratory owns specimen custody and processing. Surgery should create a linked handoff/request only if an approved contract is added. |
| `locations` | Facility/department/location type and identifying fields | Facility and department anchors. Theatre module creates/updates locations marked theatre. | Facilities/location master owns room identity; OR scheduling/resource use belongs to an OR session workflow. |

`patients.organization_id`; `encounters.facility_id`, `patient_id`, department/location/attending; `admissions.patient_id`, `encounter_id`, status/times; and facility/department/location/staff directory relationships are existing anchors. The relevant child tables mostly lack direct organization columns, and schema FKs alone do not ensure encounter, patient, request, procedure, theatre and facility all agree. The 2026-09-30 audit reports no RLS on `hms`; organization isolation therefore depends on application authorization and scoped queries.

The snapshot has ordinary foreign keys/checks and `updated_at` triggers on some records. The theatre session row has no version field, audit ledger, or overlap exclusion. No Surgery-specific append-only event/history, idempotency store, or concurrency mechanism was found. `service_requests.request_number` is unique with facility in the snapshot; `operating_theatre_sessions.session_number` is globally unique. Neither is a substitute for idempotent request execution or OR slot locking.

## 4. Existing related-module ownership

| Domain | Existing ownership to preserve |
|---|---|
| Admissions / transfers | Admission, inpatient encounter, bed assignment, transfer and discharge authority. Surgery records the clinical destination/handoff and requests transfer; it must not independently move beds or close admissions. |
| Clinical / Medical Records | Canonical notes, authorship/signature, amendments, diagnoses and longitudinal record. Perioperative structured records must link to the appropriate clinical record rather than create duplicate patient charts. |
| Nursing | Perioperative nursing checks and handoff, ward observations, bedside care, and nursing documentation. Surgery must not duplicate nursing assessments or observations. |
| Anesthesia | Pre-anesthesia assessment, anesthesia plan, intraoperative anesthetic record, and anesthesia recovery/disposition. Current API foundations exist but need a single structured ownership decision. |
| Laboratory / Pathology | Lab orders, specimen accession/custody, processing, results and pathology. No surgical specimen ledger should shadow the Lab chain. |
| Blood Bank | Blood requests, compatibility/crossmatch, issue and transfusion traceability. Surgery may reference/readiness-check blood availability under approved policy; it must not implement transfusion records. |
| Pharmacy | Medication catalog, medication requests, dispensing and administration. Surgery may record an approved perioperative plan/reference but must not duplicate order, dispensing or administration ledgers. |
| ICU | ICU placement, bed/stay, monitoring and critical-care plan. Surgery requests an approved disposition/handoff; ICU workflow owns the resulting stay. |
| Patients / staff / providers / facilities | Patient identity and tenant, staff identity/credentials, facility/department/location master data. Use existing IDs with authorization and scope checks. |
| Appointments / provider schedule | Outpatient consultation and provider availability; not an OR block/resource reservation system. Do not imply clinic scheduling books an operating room. |
| Inventory / procurement | Shared supplies, purchasing and stock transactions if available. No independent Surgery inventory or preference-card stock ledger in V1. |
| Billing | Service charges, invoices, payments and claim workflow. Surgery may emit a validated chargeable-event integration later; no OR fee, billing rule or duplicate financial record in this implementation. |

## 5. Surgery ownership boundary

Surgery owns the operative request/case orchestration, theatre session and team coordination, explicit operative lifecycle, surgical readiness evidence approved by policy, operative episode history, and handoff coordination. It does not own patient identity, admission/bed movement, longitudinal note semantics, anesthesia charting, bedside nursing observations, specimen custody/results, transfusion, medication dispensing/administration, ICU stays, inventory, or charges; those boundaries are detailed above. Existing shared records are reused only after the tenant/facility and write-path integrity gaps are resolved.

## 6. Proposed V1 scope

Recommended bounded first release: authorized surgical request, case queue/detail, OR session booking/team references, approved readiness evidence, controlled start/completion/cancellation, linked operative record, and explicit handoff to Anesthesia, Nursing, Admissions/ICU and Lab. Build on shared patient, encounter, admission, location, request and procedure records. Do not enable elective or emergency case progression until local clinical policy defines the hard safety gates and the source schema has been reconciled.

| Workflow | Classification | Reason |
|---|---|---|
| Indication / surgical request | REQUIRED FOR V1 | Existing surgery case wrapper reuses `service_requests`; needs authorized ordering and traceable request. |
| Case creation/detail/history | REQUIRED FOR V1 | Needed to coordinate one episode without duplicating patient/encounter records. Use append-only event/history. |
| OR scheduling and assignment | REQUIRED FOR V1 | Core theatre coordination; schema has session foundation but no API or conflict protection. |
| Surgical team references | REQUIRED FOR V1 | Session schema has named team roles. Verify staff facility/department eligibility; credential rules need approval. |
| Pre-op readiness | REQUIRED FOR V1 | Must be an explicit, auditable gate; exact checklist/evidence is a local clinical decision. |
| Surgical safety verification | REQUIRED FOR V1 as a policy-configured gate | Site/identity/time-out/checklist content and responsible sign-off require local adoption. Do not hardcode a guessed list. |
| Procedure start / completion | REQUIRED FOR V1 | Explicit transitions and authenticated attribution are needed to make perioperative timeline reliable. |
| Intraoperative events | OPTIONAL V1 only if local minimum documentation is approved | Existing anesthesia record ownership should remain Anesthesia; surgery event schema/content should be decided with clinicians. |
| Specimen collection/handoff | ALREADY OWNED BY ANOTHER MODULE | Lab owns custody/accession/result. Surgery needs only a linked handoff integration if approved. |
| Post-op handoff / disposition | REQUIRED FOR V1 | Requires named receiver and destination handoff; actual transfer/admission/ICU stay is owned elsewhere. |
| PACU / recovery | ANESTHESIA-OWNED, cross-domain integration required | Do not create another recovery ledger; reconcile existing anesthesia and surgical post-op foundations. |
| Cancellation / rescheduling | REQUIRED FOR V1 | Must be explicit, reasoned, permissioned, and audited; no generic status PATCH. |
| ICU or ward transfer | ALREADY OWNED BY ANOTHER MODULE | Admissions/Transfers and ICU own placement and stay; Surgery records recommendation and completed handoff. |
| Charge generation | DEFERRED / Billing-owned | No duplicate billing calculation; integration requires Billing-owned contract/policy. |
| Case history / audit | REQUIRED FOR V1 | Safety, accountability and amendment traceability require immutable events. |

## 7. Deferred scope

Defer a full anesthesia product, OR utilization analytics, preference cards, sterilization/equipment tracking, supply inventory, pharmacy dispensing, blood-bank workflow, lab/pathology workflow, automated billing, staffing rosters, scheduling optimization, and any unapproved checklist/threshold rules. Defer real-time device integration and automated clinical recommendations. Do not add a separate pathology domain or duplicate generic procedures/specimens.

## 8. Anesthesia boundary

Anesthesia is present as API foundations and dedicated tables in the schema snapshot, but current APIs write `clinical_notes` and there is no anesthesia workspace. Anesthesia must own its assessment, plan, administration/monitoring record, and recovery documentation. Surgery owns the surgical request, theatre session, operative episode and surgical handoff. Minimum interface: shared case/session/patient/encounter IDs; anesthesia assessment and readiness reference/status; explicit Anesthesia start/end and recovery handoff events; authenticated actor/time; versioned, auditable links. Exact clinical acceptance gates and which existing table is canonical must be approved before implementation.

## 9. Proposed lifecycle / state machine

This is a workflow proposal for review, not authorization to encode local clinical rules. Current APIs allow general PATCH/status fields rather than enforcing this lifecycle.

| Proposed state | Meaning and transition | Actor/evidence and reversal |
|---|---|---|
| `requested` | Authorized clinician submits indication and patient/encounter-linked request. | Server derives actor; reason and request evidence required. Amend/cancel through explicit event. |
| `accepted` | Service reviews request for scheduling queue. | Authorized surgical coordinator/clinician; acceptance criteria and emergency prioritization require local policy. |
| `scheduled` | Session, room/location, time and required team references reserved. | Scheduler permission; transactional conflict check and slot version. Reschedule/cancel via explicit audited action. |
| `readiness_pending` | Case scheduled but required checks are incomplete or a hold exists. | Readiness records owned by their clinical roles; never imply consent or clearance from blank fields. |
| `ready` | All locally approved start gates are satisfied and current. | Authorized sign-offs with timestamps and evidence; any material case/context change invalidates applicable readiness and returns to pending. |
| `in_progress` | Procedure is explicitly started. | Authorized surgical actor; approved time-out/start evidence and Anesthesia coordination required by local policy. No silent reversal. |
| `completed` | Operative episode is completed and handoff recorded. | Authorized surgeon; completion evidence, outcome and receiver/destination handoff; correction by amendment, not overwrite. |
| `cancelled` | Case will not proceed in this session. | Authorized actor, reason and timestamp; reopening creates an explicit reschedule/reopen event, not history deletion. |

Whether `accepted`, `ready`, emergency bypasses, mandatory evidence, start restrictions, restart/reopen and signatures are required is a **REQUIRES_LOCAL_CLINICAL_DECISION**. Every transition must be a named command with role checks, expected version and immutable event, not arbitrary status update.

## 10. Safety-critical decisions

Readiness, identity/site verification, consent validity, allergies, surgical checklist content, count/time-out responsibility, emergency overrides, procedure start, complication recording, post-anesthesia recovery criteria, receiving clinician, specimen handoff and ICU/ward destination need local clinical/legal policy. The system should display source and freshness of relevant allergies/diagnoses/medication context, require review evidence where policy says so, and invalidate stale review after context changes. It must not infer that consent is valid from a free-text status or accept a client-supplied signatory as authenticated evidence.

WHO materials provide general safe-surgery and multidisciplinary implementation guidance, not HGH protocols. WHO describes checklist phases around anesthesia, incision and leaving the operating room; the manual calls for local adaptation. WFSA anesthesia standards support a separately accountable anesthesia role and safe transfer of care. These references inform the design conversation only: [WHO Surgical Safety Checklist implementation manual](https://www.who.int/publications/i/item/9789241598590), [WHO Guidelines for Safe Surgery](https://iris.who.int/bitstream/handle/10665/44185/9789241598552_eng.pdf), [WHO-WFSA International Standards for a Safe Practice of Anesthesia](https://resources.wfsahq.org/standards-and-guidelines/who-wfsa-international-standards-for-a-safe-practice-of-anesthesia/).

## 11. Security and tenant scope

- Derive user and staff actor identity from the authenticated server session. Treat client organization, facility, department, requester, author, signer and performer IDs as untrusted references; validate eligibility and attribute the acting user server-side.
- Every read/write must scope organization and facility through authorized facility membership, then prove patient, encounter, admission, request, procedure, location, session and staff links refer to the same permitted episode and facility. Reject cross-patient/cross-facility combinations transactionally. Validate assigned staff and department scope.
- Existing endpoints call `requirePermission`, but do not show facility/department resource-scope options. Permission catalog includes namespaced `surgery_cases.*`, `surgery_procedures.*`, `operating_theatres.*`, `preop_assessments.*`, `postop_recoveries.*`, and anesthesia permissions, plus separate legacy `surgery.*`/`anesthesia.*` vocabulary. No Surgery permission migration was found. Historical 2026-09-30 report says no Hargeisa surgery grants; live grants unverified. Normalize vocabulary, seed migration/grants by least privilege, and test actual roles before enabling workflows.
- Store append-only event/history entries for transition, assignment, readiness review, sign-off, cancellation, amendment and handoff, including authenticated actor, timestamp, reason, previous/new version and correlation/idempotency key. Protect finalized clinical records from update/delete; correct by amendment with provenance. Ensure generic clinical-note/procedure/service-request write APIs cannot bypass these rules.
- Review sensitivity/consent access for perioperative notes, enforce least privilege, validate every identifier, rate-limit as appropriate, and avoid exposing clinical text in logs or error responses.

## 12. Concurrency, idempotency and immutable history

- Add expected-version checks for updates and explicit compare-and-swap transitions. Lock the room/session resource and enforce no overlapping active bookings transactionally; recheck conflict on reschedule, team assignment and cancellation races. Do not rely on client time or preflight uniqueness queries alone.
- Require an idempotency key for create/schedule/start/complete/cancel and other non-repeatable commands, scoped to tenant and actor/operation; persist result atomically and replay the original result without re-execution. Reject key reuse with a different payload.
- Audit/history requirements are listed in section 11. Protect finalized clinical records from update/delete; correct by amendment with provenance.

## 13. UI/workspace required

Minimum direct `/surgery` workspace (no navigation change in this audit): authorized request queue; filters scoped by facility and service; case detail/timeline; theatre schedule with conflict visibility; session/team assignment; readiness checklist generated from approved local configuration; explicit start/cancel/reschedule/complete actions; anesthesia status/handoff view; specimen handoff link into Lab; post-op disposition/receiver handoff; immutable history. Show current state, blockers, responsible role, evidence timestamps and stale-context warnings. Do not provide generic editable status fields. Reuse established HMS shell/components and support facility scoping, accessible keyboard operation and audit display.

## 14. Migration requirements

Before a migration is designed, reconcile the production schema with the 2026-10-01 artifact and decide canonical persistence. The migration source must match the existing deployment history; do not recreate or shadow generic `service_requests`, `procedures`, `clinical_notes`, Lab specimens, or Anesthesia records. Minimum likely deltas after that review: transactional parent/facility integrity; facility-scoped session numbering; room overlap protection; version columns; immutable event/history and idempotency records; explicit workflow constraints; indexes for scoped queues and schedules; and permission catalog/grant migration. Exact changes depend on the live schema and canonical Anesthesia/clinical-note ownership decision. No migration was created in this audit.

## 15. Clinical decisions requiring approval

Clinical, nursing, anesthesia, infection-prevention, legal/consent, Lab, Blood Bank, Admissions/ICU and facility leaders must settle: elective/emergency request authority and prioritization; checklist and required evidence; identity/site confirmation responsibilities; consent/signatory and amendment rules; readiness ownership and revalidation; acceptable allergy/medication/blood/lab evidence freshness; start/cancel/reopen rules; minimum operative note; complication and specimen handoff; recovery criteria and transfer acceptance; team credential requirements; and local roles/facility grants.

## 16. Implementation risks

Key implementation risks are dual persistence (dedicated tables versus generic notes), duplicate write surfaces, incomplete cross-parent/facility integrity, no OR concurrency control, client-supplied authorship/signatures, generic mutable status fields, missing append-only history, missing idempotency/versioning, permission namespace drift, and inability to verify the live database. Current schema snapshot may not describe production. These are blockers to a safe rollout, not proof that data should be migrated or deleted.

## 17. Exact next implementation phases and required tests

1. Obtain an authorized read-only live schema/catalog snapshot and compare it with `tests/artifacts/hms-reference-2026-10-01-schema.sql` and deployment migration history; resolve table ownership and existing data before proposing DDL.
2. Convene local clinical, Anesthesia, Nursing, Lab, Admissions/ICU, legal and facility stakeholders to approve V1 states, required safety evidence, consent and handoff policies.
3. Publish a canonical domain contract and role/permission matrix; decide how existing generic APIs are narrowed so they cannot bypass case workflow.
4. Design a migration plan with scoped relationships, immutable history, idempotency, optimistic concurrency and OR slot conflict enforcement; review it without deploying.
5. Implement backend commands and focused authorization/integration/database tests; validate migration behavior against a disposable copy of the supported schema.
6. Implement the `/surgery` workspace and workflow-level UI tests using existing HMS patterns; only then run full TypeScript, lint and production build verification.
7. Conduct role-based clinical acceptance/UAT and release review before enabling any facility workflow.

No dedicated Surgery/Anesthesia tests were found, and no tests were run as part of this read-only architecture audit. Before release, add focused rules/unit, service/API integration, database and UI tests for:

1. Role and permission matrix, server-derived actor attribution, organization/facility/department isolation, and forbidden cross-tenant ID combinations.
2. Patient/encounter/admission/request/procedure/session consistency, active encounter/admission policy, valid theatre location and staff eligibility.
3. Allowed and rejected lifecycle transitions, sign-off provenance, stale readiness/allergy/clinical context, hold behavior, amendments and immutability after finalization.
4. Double-booking under concurrent requests, stale expected versions, duplicate idempotency replay, conflicting key payloads, scheduling/cancellation/team/start/completion races.
5. Required local safety gates, emergency-policy paths, explicit anesthesia and nursing handoffs, Lab specimen handoff, and Admissions/ICU transfer boundary.
6. Generic endpoint bypass attempts, malformed IDs, unsafe status writes, audit/event completeness, and UI access/keyboard/state visibility.
7. Migration upgrade from the actual supported baseline, clean-install/replay where migration history permits, constraints/indexes and rollback policy.

## 18. Final readiness classification

**BLOCKED** — Do not start implementation against assumptions about the live database. The read-only remote schema check was blocked (`EACCES`), available baseline is non-production and empty, and the checked-in schema artifact has no corresponding Surgery migration chain. Resolve live schema reconciliation and the enumerated local clinical decisions first. External general clinical references are useful for discussion, but local clinical/policy approval is required to define executable workflow.

**Recommended next prompt:** “Perform a read-only, authorized reconciliation of the live Surgery/Operating Theatre and Anesthesia schema against the checked-in 2026-10-01 schema artifact and migration history. Report physical tables, constraints, records counts without patient identifiers, migration provenance, and mismatches. Make no changes; then submit the agreed clinical/policy questions to service leadership before drafting the implementation plan.”
