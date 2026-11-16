# Emergency / Triage Workflow Contract and Database Plan

**Status:** Planning proposal; not approved for implementation  
**Basis:** `tests/reports/emergency-triage-readiness-audit.md` (authoritative discovery)  
**Scope:** Workflow semantics, additive database plan, API/security plan, integration boundaries, tests, and approval gates.  
**Safety:** Read/plan only. No source or database changes were made. No migration was drafted or executed.

## 1. Executive summary

Emergency/Triage already has `hms.emergency_events` and `hms.triage_assessments`, CRUD APIs, services/repositories, and eight permission codes. Both tables currently have one row. They link to existing patients and encounters; organization scope is inherited from `encounters -> facilities -> organizations` and enforced by application queries. The existing schema has no workflow states, controlled disposition, revision history, audit-writer calls, creator/updater fields, database same-patient/tenant guards, or useful non-PK indexes. Nested create routes also fail to bind their URL parent to the body. The audit found no Emergency/Triage UI or dedicated tests.

This contract proposes an ED episode workflow that orchestrates existing patient, encounter, observation, nursing, order, admission, bed, transfer, discharge, referral, and billing domains. It does not create duplicate clinical domains, add RLS, introduce a generic units table, assume a fixed organization count, or grant permissions. All clinical vocabulary and role assignments remain subject to owner approval.

The implementation order is: approve clinical semantics; establish migration baseline and additive schema; implement transactional, actor-attributed backend and API corrections; prove behavior in disposable data with synthetic users in two organizations; then build the workspace and integrations. Navigation remains frozen.

## 2. Existing architecture facts

These are facts taken from the completed readiness audit; this document does not repeat its full inventory.

- `emergency_events` requires patient and encounter IDs and contains event type, optional free-text severity, start/end times, optional lead staff, summary, outcome, and metadata. Its patient and encounter FKs are independent.
- `triage_assessments` requires patient and encounter IDs and contains optional free-text triage level, complaint, arrival mode, staff assessor, pain score, consciousness, notes, and metadata. Its patient and encounter FKs are independent.
- Current organization scope is derived through encounter facility. Neither table has `organization_id`; do not add one by default. There is no RLS, and there are no database same-organization or patient/encounter guards.
- Current services perform scoped checks, but checks and writes use separate pool queries. Clients can choose same-organization `lead_staff_id` and `assessed_by_staff_id`; authenticated actor identity is not passed into domain writes.
- Current DELETE handlers physically delete records. Updates are in place with no revision history. No Emergency/Triage action calls the shared audit writer.
- Current permission catalog codes are `emergency_events.{read,create,update,delete}` and `triage_assessments.{read,create,update,delete}`. The shared `PERMISSIONS.TRIAGE` constants use `triage.*`, while the controller and database use `triage_assessments.*`.
- POST `/api/v1/encounters/[encounterId]/emergency-events` and POST `/api/v1/patients/[patientId]/triage-assessments` do not bind creation to the URL parent. Current service checks still scope body references to the caller's organization and require the patient/encounter pair to match.
- Existing patients and encounters must be reused. Observations, nursing, Laboratory, Radiology, pharmacy/medication, admissions, beds, transfers, discharge, referrals, billing, and the shared audit writer already have owning domains; Emergency currently does not call them.
- No Emergency/Triage workspace, navigation entry, dedicated tests, or checked-in Emergency/Triage migration was found. Live schema objects exist, so the migration baseline/replay strategy must be established before new DDL.

## 3. Proposed workflow contract

### 3.1 Operating principles

1. An Emergency episode is an orchestration record linked to one existing patient and one existing encounter. It is not a new patient, encounter, order, vital-sign, admission, bed, or billing system.
2. The encounter remains the shared clinical context. Existing modules own their records and APIs; Emergency stores references and coordination state only.
3. All organization scope comes from verified server auth and the encounter's facility. Never trust organization/facility IDs supplied by the browser.
4. A clinical action records the authenticated actor, event time, action, and reason where relevant. Client-selected staff can represent assignments, not the identity of the actor.
5. Finalized clinical facts are corrected by a retained amendment or void/replacement, not overwritten or physically deleted.
6. State names, acuity vocabulary, pain scale, and terminal disposition policy below are proposals and require the approvals listed at the end.

### 3.2 Arrival through closure

| Step/state | Meaning and entry | Proposed actor / permission boundary | Required data and behavior | Next states / terminal | History and prohibited transitions |
|---|---|---|---|---|---|
| `awaiting_triage` (arrival registered) | Patient has arrived and an Emergency episode is opened against an existing encounter. | Intake staff with approved Emergency create permission. | Patient, encounter, arrival time, arrival mode if collected; episode ID generated server-side. Resolve an existing patient first; use the unknown-identity policy only if approved. | `triaged`, `cancelled`, `closed` with `left_without_being_seen` or approved other disposition. | Record arrival and actor. No direct jump to a clinical terminal outcome without required reason. Duplicate episodes are retained and linked, not deleted. |
| `triaged` | An initial triage assessment is finalized and linked to the episode/encounter. | Approved triage clinician; assessor derived from authenticated staff identity. | Acuity, complaint and approved required triage fields; assessment timestamp; vitals referenced from Observations rather than copied. | `awaiting_provider`, `in_care`, `observation`, `cancelled`, or a permitted terminal disposition. | Final assessment is immutable. Reassessment adds a new entry. No lowering/raising acuity by editing an old assessment. |
| `awaiting_provider` | Triage is complete and the episode awaits clinical evaluation. | Automatic transition on triage finalization or approved triage role. | Current finalized assessment reference; assignment queue criteria to be approved. | `in_care`, `observation`, or a permitted terminal disposition. | Queue changes and assignment changes are recorded. |
| `in_care` | A clinician has accepted the episode and is providing care. | Approved Emergency clinician; assignment selected from eligible staff, validated server-side. | Assigned lead/team where supported; encounter remains the clinical context. | `observation`, `disposition_pending`, or an approved terminal disposition. | Assignment changes retain old/new values and actor. An assigned clinician is not the authenticated actor unless independently verified. |
| `observation` | Ongoing monitoring is required. | Approved clinician/nursing roles. | Monitoring is recorded through existing Observations and Nursing APIs; Emergency may reference the related work. | `in_care`, `disposition_pending`, or approved terminal disposition. | Do not copy vitals or nursing task data into Emergency tables. Return to care is permitted and audited. |
| `disposition_pending` | Clinical evaluation is complete and a destination/outcome is being coordinated. | Approved clinician with disposition authority. | Proposed disposition, responsible actor, reason when required, and any existing-domain action needed (admission, transfer, discharge, referral). | `closed` with a valid disposition; back to `in_care` or `observation` if the plan changes. | Do not mark closed before the owning destination workflow succeeds. Keep disposition changes in history. |
| `closed` + `discharged` | Emergency episode ended with discharge; encounter/discharge domain remains authoritative for discharge documentation. | Approved clinician; required discharge workflow must succeed. | End time, disposition, actor, reason/instructions reference as appropriate. | Terminal for this Emergency episode. A new arrival creates a new episode/encounter as policy permits. | Reopen only through an audited correction/reopen action with reason and permission; never erase closure. |
| `closed` + `admitted` | ED phase ended and an existing admission workflow accepted the encounter. | Approved clinician; Admissions owns admission creation/status. | Admission reference or verified encounter relationship; end time and actor. | Terminal for ED episode; inpatient admission continues in Admissions. | Do not duplicate admission/bed state. Failed admission leaves episode pending or returns it to care. |
| `closed` + `transferred` | ED phase ended after transfer handoff is accepted by the existing Transfer workflow. | Approved clinician; Transfers owns transfer record. | Transfer reference/confirmation, receiving destination, end time, actor. | Terminal for this local ED episode. | A transfer intent alone is not completion. Cross-organization transfer follows the transfer module's explicit authorization. |
| `closed` + `left_without_being_seen` | Patient left before an approved clinical assessment. | Approved staff role; exact authority/required attempts are owner decisions. | End time, reason/attempts if approved, actor; do not fabricate a clinical assessment. | Terminal. | Preserve registration and departure facts. No transition to a clinical state without a separate, truthful event/reopen record. |
| `closed` + `left_against_medical_advice` | Patient leaves after clinical advice and documented decision. | Approved clinician; additional witness/consent requirements require clinical-owner decision. | End time, decision/counseling documentation reference, reason, actor. | Terminal. | Retain the original advice and patient decision; correction is append-only. |
| `closed` + `deceased` | Death is recorded under the hospital's approved policy. | Specifically authorized clinician; policy requires confirmation before implementation. | Required death workflow/reference in the owning domain, time, actor. | Terminal for Emergency episode. | Never infer death from free-text outcome. No Emergency-only patient status change that bypasses the patient/death domain. |
| `cancelled` | Erroneous, duplicate, or abandoned registration is voided before substantive clinical care. | Approved supervisor/registrar with correction/void permission. | Cancellation reason; duplicate link when applicable; actor and time. | Terminal. | Only before clinical care under policy. Never physical delete; if clinical content exists, correct/void it with retained history instead. |
| `legacy_unclassified` | Existing row whose old free-text/end-time fields cannot safely establish a new workflow state. | Migration backfill only; human reconciliation is separately permissioned. | Preserve all legacy values; no inferred acuity/disposition/actor. | Remains outside active queues until reviewed; then approved transition with reason. | Required compatibility state for additive rollout unless a verified safe mapping is approved. Never classify from free text alone. |

The seven workflow steps A–R are covered as follows: arrival/intake uses the existing patient and encounter domains; patient lookup/creation uses Patients; unknown identity follows section 5; triage follows section 4; provider assignment is an Emergency assignment only; treatment/monitoring/orders are owned by their clinical modules; admission/transfer/discharge/other terminal outcomes use their existing modules; closure/cancellation/correction retain history. Exact transition authority and clinical prerequisites require review.

## 4. Triage contract

### 4.1 Acuity and clinical fields

- **Current fact:** `triage_level` is unrestricted nullable text. There is no approved scale evidenced by the audit.
- **Proposal for review:** use a stable numeric acuity code with a configured display label and sort order. A five-level model (1 highest acuity through 5 lowest) is a candidate only, not an approved HMS standard. The exact labels, urgency mapping, reassessment intervals, and who may change acuity must be approved by the clinical owner before constraints or UI are built.
- Persist a canonical code, not a translated/display label. Validate it against the approved catalog at service and database boundaries. Do not encode one hospital's labels in UI code. Do not add an organization-specific scale until the owner decides whether the scale is system-wide or facility-configurable.
- Chief complaint is recorded as triage narrative with bounded length and no diagnostic inference. Arrival mode and consciousness should use approved codes when owners define them; retain an optional explanatory note separately.
- Pain score is currently an unrestricted numeric field. **Proposed decision requiring approval:** a bounded integer scale (commonly 0–10) with the scale explicitly labeled and non-numeric/unassessable represented distinctly. No check constraint is specified until approved.
- Vitals are authored by the existing Observations module and associated to the same patient/encounter. Triage reads the relevant observation values/time and may retain references/snapshot provenance if needed; it must not create duplicate vitals. The observation link shape requires confirming the existing API before implementation.
- Allergies and conditions are read from the existing patient chart. Triage must show the source/currentness and avoid copying or silently amending them.

### 4.2 Assessor, status, reassessment, finalization, correction

- A triage entry begins as `draft`, may be edited while draft, and becomes `finalized` once an authorized assessor signs it. Finalization stamps server time and authenticated actor; final entries are immutable.
- Reassessment creates a new assessment entry linked to the preceding assessment in the same episode/encounter. It has its own assessed time, assessor, acuity and snapshot/reference to relevant observations. Do not overwrite the initial assessment.
- Correction of a finalized entry creates a new correction entry with a mandatory reason and a reference to the corrected entry. The old entry remains visible and marked superseded/voided through an audited status/link; no value is silently replaced.
- A void marks an entry invalid for clinical use while retaining it and its reason. It must not remove the episode's other assessment history.
- Store sequence/revision data with a unique constraint within the assessment chain and serialize updates with a row lock or compare-and-swap version. There must be one unambiguous current assessment for queue display; ties are not resolved by arbitrary timestamp sorting.
- Proposed status values: `draft`, `finalized`, `superseded`, `voided`, plus `legacy_unclassified` for unreviewed old rows. Confirm this set and whether reassessments are new assessment rows or revisions before DDL.
- Required finalized fields, mandatory observation values, triage reassessment cadence, and whether any clinician may correct another assessor's record remain clinical-owner decisions.

## 5. Unknown patient policy

**Current fact:** Emergency and triage require existing patient and encounter IDs; unidentified-patient registration is not supported. The audit does not describe enough of the Patients identity schema to prescribe exact patient columns or a merge operation.

**Proposed policy:**

1. Search existing patient records through the existing patient workflow before creating a provisional identity.
2. If identity cannot be established and the owner approves unknown-patient care, create a clearly marked provisional identity through the existing Patients service/table, with a server-generated temporary identifier scoped according to that domain. Store only observed facts; never invent name, date of birth, MRN, or demographics to satisfy required fields.
3. Create the normal encounter for that patient using the existing Encounters domain, then link Emergency/Triage and all clinical work to that encounter. No standalone unknown-patient or shadow encounter table.
4. Keep the provisional identity visibly provisional throughout downstream charting. Patient-facing labels and search behavior must not make it appear verified.
5. When identified, run the existing patient matching/merge workflow if it supports a reversible, audited merge. The provisional record remains traceable as a merged alias; preserve original IDs and all Emergency, encounter, observation, nursing, order, admission, billing, and audit references. Do not physically delete or bulk rewrite clinical history as an ad hoc Emergency operation.
6. If no safe existing merge facility exists, place reconciliation in a privileged review queue and do not auto-merge based on name/DOB similarity. A human with an approved identity-reconciliation permission confirms a match; record old/new identity, evidence/reason, actor, time, and affected references.
7. The identity registrar role, minimum evidence, two-person review requirement, patient notification, duplicate resolution, and whether provisional records may be merged across facilities are decisions for the patient-identity/data-governance owner.

Before implementation, inspect the existing Patients schema/service and any duplicate/merge support as a focused prerequisite. Add only an additive identity marker/alias capability if the current model cannot safely represent a provisional identity. Do not create a separate patient system.

## 6. Actor model

| Concept | Source / rule |
|---|---|
| Authenticated actor | Always derived server-side from the verified bearer token and current auth context. Record the authenticated application user ID on every mutation. Never accept it from JSON or headers. |
| Actor staff identity | Resolve through the canonical existing user-to-staff link on the server. If no unique active staff mapping exists, retain actor user ID and reject actions requiring clinical staff identity; do not guess. |
| Person performing the clinical action | Default to the authenticated actor's resolved staff ID. If a documented proxy/on-behalf workflow is approved, keep both actual authenticated actor and selected performer, require an explicit reason and permission, and audit both. |
| Assigned lead/provider/team | May be selected by an authorized user from an organization-scoped eligible-staff picker. Server verifies active status, organization, required qualification/role, and assignment validity. This is an assignment, not an actor attribution. |
| Supervising provider | May be selected only where a supervisor relationship is required by approved workflow; server validates same organization and eligibility. Do not substitute this for the performer. |
| `created_by` / `updated_by` | Server-derived authenticated application user IDs. `updated_by` changes only with a successful mutation. Retain previous values in audit/history. |
| Triage assessor | Server-derived staff by default, stamped on finalization. Draft author and final assessor may be different and must both be represented if policy allows. Never let client overwrite `assessed_by_staff_id`. |
| Emergency lead | Keep existing `lead_staff_id` as assignment only, or rename only in a forward-compatible API/schema plan. Record assignment changes in history. It is not proof that the lead performed the action. |

Every mutation passes authenticated actor context to the service/repository. Organization comes only from verified auth and is cross-checked against encounter facility; client body organization fields are rejected or ignored. Staff references use server-validated scoped lookup within the same transaction as mutation.

## 7. Audit and history model

- Use the existing shared `audit_logs` writer for actor-attributed security/business events: arrival, create, assignment, transition, triage finalization/reassessment/correction/void, disposition, closure, cancellation, identity reconciliation, and denied correction attempts where the established audit policy allows. Include organization, resource ID, authenticated actor, action, timestamp, reason, and safe before/after summary. Do not log patient narrative or unnecessary PHI in generic metadata.
- The audit writer call must share the same transaction/client as the domain write. A committed clinical change without its audit record is not acceptable. Verify that the current writer supports transaction injection and the required fields before implementation; if it does not, extend that shared writer rather than creating a second generic audit system.
- Add a focused clinical history/revision table only for reconstructible clinical snapshots that generic audit records cannot reliably preserve. The triage assessment chain needs immutable clinical values and explicit correction/reassessment lineage. A compact `triage_assessment_history`/version ledger should store assessment ID, sequence, action type, previous/current snapshot or changed clinical fields, correction reason, authenticated actor, performer staff where applicable, event time, and request/idempotency ID. Make history append-only to application roles.
- Emergency lifecycle history may use `audit_logs` as the canonical transition record if it stores prior/new state and disposition durably. If not, add a domain-specific `emergency_event_history` containing transition/assignment/disposition snapshots; do not duplicate identical payloads in two stores. Decide this after a focused audit-writer capability review.
- Database constraints should prevent history updates/deletes by ordinary application paths. Corrections add entries; they do not mutate old snapshots.
- Retention, correction visibility, legal hold, and access to superseded triage values follow hospital records policy and require owner approval.

## 8. Delete, void, correction, duplicate policy

| Operation | Contract |
|---|---|
| Delete Emergency event | Remove physical DELETE from ordinary clinical API. Replace with `cancelled`/void action only when eligible, with reason, actor and immutable history. A closed/treated episode cannot be deleted. |
| Delete triage assessment | No physical delete. A draft may be voided with a reason; finalized assessment requires a correction/void action and retained values. |
| Reassessment | Append a new assessment linked to the preceding one; it is not a correction and must not replace the prior clinical fact. |
| Correction | Append a corrected entry with mandatory reason, reference to prior entry, actor, time, and before/after lineage. Mark old entry superseded or voided without altering its clinical values. |
| Cancellation | Operational cancellation of an episode before substantive care; retained terminal state with reason and actor. Not equivalent to correction or technical deletion. |
| Accidental duplicate | Keep both records. Authorized reviewer marks duplicate and links the surviving canonical episode; preserve both IDs and clinical/audit history. Do not merge/delete automatically. |
| Technical deletion | Not exposed in the clinical API. Only a separately approved records-retention/maintenance process may remove data when law/policy permits, with separate authorization and auditable evidence. |

The existing `delete` permission codes are not a reason to preserve hard-delete semantics. They require a reviewed mapping/deprecation plan; do not grant or automatically repurpose them.

## 9. Database migration specification

All changes are **proposed and additive**. No SQL is created in this task. Exact DDL must follow workflow approval and a verified migration baseline, because the live objects exist but the repository has no Emergency/Triage migration.

| Table/object | Proposed column / constraint / index | Purpose | Null/default | FK / validation | Migration safety / backfill |
|---|---|---|---|---|---|
| `hms.emergency_events` | `workflow_status` text | Persist the episode state above. | Add nullable, backfill legacy rows as `legacy_unclassified`, then enforce NOT NULL; default new API inserts to `awaiting_triage` only after old writers are accounted for. | CHECK approved states, including legacy state. | Add column only; preserve all existing columns/values. Never infer a terminal state from free text or `ended_at`. Validate constraints after data scan. |
| `hms.emergency_events` | `disposition` text | Controlled terminal outcome, separate from free-text `outcome`. | Nullable; no default. | CHECK against owner-approved disposition catalog; closed-state consistency constraint. | Do not backfill from old `outcome`. Keep old `outcome` unchanged. |
| `hms.emergency_events` | `closed_at` timestamptz, if `ended_at` cannot safely carry the new meaning | Unambiguous close time without reinterpreting legacy end times. | Nullable; server-stamped. | Closed-state consistency check. | Prefer reusing `ended_at` only if owner/audit establishes its semantics; otherwise new column. No backfill from ambiguous legacy values. |
| `hms.emergency_events` | `version` integer | Optimistic concurrency token. | NOT NULL after backfill to 1; default 1. | CHECK `version >= 1`. | Additive; existing records start at version 1. Increment atomically on each mutation. |
| `hms.emergency_events` | `duplicate_of_event_id` UUID and `void_reason` text, if duplicate/cancel contract approved | Retained duplicate/cancellation linkage and reason. | Nullable. | Self-FK to `emergency_events(id)`; reject self-link/cycles in service/trigger. | No backfill. Do not relabel old records. |
| `hms.triage_assessments` | `emergency_event_id` UUID | Link triage to the Emergency episode as well as its encounter. | Nullable for legacy; required for new Emergency-created triage after compatibility window. | FK to event; enforce that event, patient, and encounter are the same pair and in same org. | Existing rows remain NULL unless a verified exact link exists; do not guess based only on encounter if multiple events can share it. |
| `hms.triage_assessments` | `assessment_status` text | Draft/finalized/superseded/voided lifecycle. | Add nullable, legacy backfill to `legacy_unclassified`, then NOT NULL; new rows explicitly set `draft`. | CHECK approved status set. | No inference that old rows were finalized. Keep old clinical values unchanged. |
| `hms.triage_assessments` | `assessment_type` text and `supersedes_assessment_id` UUID | Distinguish initial, reassessment, and correction entries and link lineage. | Type NOT NULL for new rows; legacy marked `legacy_unclassified`; supersedes nullable. | Self-FK; same patient/encounter/event guard; unique sequence per chain. | No backfill lineage unless exact. Never synthesize revisions. |
| `hms.triage_assessments` | `revision_sequence` integer; `version` integer | Order immutable entries and protect draft edits/CAS. | Existing entries backfill sequence 1 only where no known chain; version 1. | Unique appropriate chain/sequence key; CHECK positive. | Preflight duplicates/ambiguous rows; stop if an unambiguous key cannot be assigned without changing meaning. |
| `hms.triage_assessments` | `correction_reason`, `finalized_at`, `voided_at`, `void_reason` | Require correction/void rationale and server finalization timestamps. | Nullable; populated only for matching action. | State/action consistency checks. Actor and action recorded in audit/history. | No backfill from notes. Preserve notes exactly. |
| Clinical history table | `hms.triage_assessment_history` or version-ledger equivalent | Immutable clinical snapshots/action lineage. | UUID PK; sequence/timestamp defaults server-side; actor required for new actions. | FK assessment; unique assessment/sequence; approved action CHECK. | Create additively; no fabricated history rows for legacy records. Application writes history in same transaction. |
| Emergency history | Shared `audit_logs`, or `hms.emergency_event_history` only if shared writer cannot hold transition snapshots | Reconstruct state/assignment/disposition history without a second generic audit system. | Actor/action/time required. | FK to event; immutable. | First verify writer supports transaction and before/after detail. No false actor for backfilled rows. |
| Actor fields | Prefer history/audit actor IDs; optional `created_by_user_id`/`updated_by_user_id` only if canonical FK model supports them | Record authenticated actor; distinct from assigned lead/assessor. | Nullable for legacy; required for new actions. | FK to canonical user identity only after resolving actual HMS user table and auth linkage. | Do not invent table names/FKs. Legacy actor remains unknown. |
| Parent relationship keys | Unique candidate on `encounters(id, patient_id)` and composite FKs from Emergency/Triage | Enforce patient belongs to the linked encounter. | No added data if key proves unique. | Preflight existing mismatch count; constraint must validate before new writes rely on it. | If parent key or existing rows prevent it, stop and use reviewed guard; never auto-repair. |
| Tenant/staff relationship guard | Scoped constraint trigger/function on Emergency/Triage writes, or equivalent enforceable relational key design | Ensure encounter facility organization equals patient organization and assigned/actor staff organization. | No `organization_id` added by default. | Check facility->organization and staff->organization in the same transaction; enforce event/triage references match. | Add only after zero-violation preflight; validate legacy rows; no RLS. Keep app-layer checks too. |
| `emergency_events` indexes | `(encounter_id, workflow_status, started_at DESC)` and any approved partial active-queue index | Scoped episode lookups and queue ordering. | N/A. | Ordinary indexes. | Build after queue query contract; use concurrent/index deployment strategy supported by migration runner. |
| `triage_assessments` indexes | `(encounter_id, assessed_at DESC)`, `(patient_id, assessed_at DESC)`, and `(emergency_event_id, assessed_at DESC)` when column is added | Encounter/patient history and episode timeline. | N/A. | Ordinary indexes; FK columns indexed where query/parent-delete behavior warrants. | Add after query review; no speculative broad indexes. |
| History indexes | `(resource_id, occurred_at DESC)` plus unique chain sequence/idempotency keys | Timeline and concurrent duplicate protection. | N/A. | Unique constraints only after duplicate preflight. | New table is empty; additive. |

#### Migration preflight and compatibility rules

1. Confirm migration baseline/replay behavior and exact current DDL before writing SQL. Do not bootstrap or recreate existing live tables in this migration.
2. Preflight all current rows for encounter/patient mismatch, facility/patient organization mismatch, staff organization mismatch, duplicate/ambiguous sequence, and invalid time relationships. Report counts only. Any violations block constraint validation; do not repair automatically.
3. Existing Emergency/Triage rows are retained byte-for-byte in current clinical columns. Backfill only the explicit `legacy_unclassified` marker and version metadata; do not infer clinical facts or historical actors.
4. Use expand/contract sequencing: additive nullable columns and new tables; deploy compatible backend; backfill safe defaults; validate checks/FKs; enforce required fields only after all writers use them. No DROP/rename or destructive backfill.
5. Use `NOT VALID` then validate constraints where supported and safe. Migration must be transactionally tested on a disposable copy containing the current two records and synthetic edge cases.
6. A rollback is a reviewed forward repair or restore plan, not a fabricated DOWN migration deleting clinical history. Retain all data and audit artifacts.

## 10. API corrections

### Parent binding

- In the encounter-scoped POST route, pass `encounterId` from the URL into the controller/service as authoritative parent context. In patient-scoped POST, do the same with `patientId`.
- Prefer deriving the parent from the route and removing it from the create body. For compatibility if body parent remains, require exact equality and return a validation error on mismatch.
- Inside the transaction, verify the parent is visible in the authenticated organization and that patient/encounter pair matches. A different same-org URL/body parent must fail; a foreign-org ID must return a scoped not-found response without leaking existence.
- Authorize before JSON parsing/validation where practical; all repository access remains behind `requirePermission`.

### Permission naming

- Canonicalize Triage on the existing database/API family `triage_assessments.*`, because those are the existing catalog values and controller strings. Align `PERMISSIONS.TRIAGE`, its TypeScript union, route/controller guards, migration references, and tests to those exact values. Remove the type escape cast.
- Do not rename current catalog entries or seed duplicates. Proposed finer-grained action codes in section 11 require an explicit catalog migration only after approval.
- Preserve server-derived organization context and explicit role grants. No generic Administrator bypass and no automatic Hargeisa grants.

## 11. Permission model

Current eight codes and grants are described in section 2. The audit found no Hargeisa Emergency/Triage grants; all eight current codes were assigned to Test Hospital B `b-admin`. This report proposes no grants or role changes.

| Action | Existing code / candidate policy |
|---|---|
| Read Emergency episodes | Existing `emergency_events.read`. |
| Register episode | Existing `emergency_events.create`. |
| Update non-final episode fields/assignment | Existing `emergency_events.update`; future split may be appropriate. |
| Disposition / close / reopen | Candidate finer permission `emergency_events.disposition` or `.close`; choose one canonical name before adding. Existing `.update` is too broad for final disposition unless policy explicitly accepts that. |
| Correct / void / mark duplicate | Candidate `emergency_events.correct` and/or `.void`; do not use physical-delete permission for a clinical amendment. |
| Read triage | Existing `triage_assessments.read`. |
| Initial assessment | Existing `triage_assessments.create`. |
| Edit draft assessment | Existing `triage_assessments.update`. |
| Reassess | Candidate `triage_assessments.reassess`. |
| Finalize | Candidate `triage_assessments.finalize`. |
| Correct / void finalized assessment | Candidate `triage_assessments.correct` and/or `.void`. |
| Identify/merge patient | Use existing patient-domain permission if it covers this action; otherwise propose a narrowly scoped patient identity reconciliation permission after reviewing the canonical patient catalog. Do not grant Emergency roles patient merge by implication. |

Candidate names are not present catalog codes. Final names and role matrix require owner approval. Do not grant to Administrator, Doctor, Nurse, Laboratory, Radiology, or any other role automatically. Recommended role families to consider (not existing grants) are intake registrar, triage clinician/nurse, Emergency clinician, supervising clinician, and identity registrar; map to existing roles only if their approved duties fit. Least-privilege and organization scope apply.

## 12. Clinical integrations

Emergency owns arrival/episode coordination and its state transitions. It calls the owning module/API and stores a reference; it must not directly insert into another module's tables.

| Domain | Emergency consumes / creates through owner | Emergency must not duplicate |
|---|---|---|
| Patients | Search existing identity; use patient registration and approved provisional-identity workflow. | Patient demographics, MRN generation, identity merge rules. |
| Encounters | Create/reuse an unscheduled encounter through Encounters and use its patient/facility scope. | A parallel ER encounter table or second clinical encounter. |
| Observations / vitals | Read encounter-linked observations; create/update through Observations with measured time and performer. | Vitals columns or copied measurements in Emergency. |
| Allergies / conditions / chart | Read the canonical patient chart with source/currentness. | Allergy/condition records or alternate chart state. |
| Nursing | Request/use Nursing assessment, task, and monitoring flows. | Nursing task or nursing-note tables. |
| Laboratory | Submit and view lab orders/results through Laboratory APIs. | Test catalog, lab order/result/item/version tables. |
| Radiology | Submit and view imaging orders/reports through Radiology APIs. | Imaging order/study/report tables. |
| Pharmacy / medication | Use medication request/prescribe/dispense workflows and their permissions. | Medication/order/dispense ledger. |
| Admissions | Request admission against the same encounter through Admissions; wait for success. | Admission records or admission status. |
| Beds / wards | Query/assign through existing bed assignment workflow, normally coordinated with admission. | Bed inventory, ward/room, assignment state. |
| Transfers | Create/track through Transfer domain; use confirmed handoff as the Emergency outcome. | Transfer records or destination workflow. |
| Discharge | Use discharge/encounter workflow, with Emergency closure coordinated only after it succeeds. | Discharge disposition/instructions as an independent source of truth. |
| Referrals | Create/track through Referrals when the approved disposition needs one. | Referral records or referral status. |
| Billing | Let encounter billing/finance own charge capture and invoices. | Charges, invoice/payment ledger, or assumed billable events. |

If a module API cannot share an internal transaction, use an idempotent orchestration/outbox pattern and visible pending state. Never report a destination completed until the owning module confirms it.

## 13. Transaction and concurrency model

Transactions are mandatory for:

- Related patient, encounter, facility/organization, and staff validation plus create/update. Lock or otherwise protect the relevant rows so scope cannot change between check and write.
- Emergency state transition, disposition/closure, transition-history row, shared audit record, and any same-database disposition reference. Commit all or none.
- Triage finalize, reassessment, correction, void, sequence allocation, snapshot/history, and audit event.
- Patient identity reconciliation and all approved reference changes, handled by the Patient domain rather than Emergency.
- Idempotency-key claim plus create/action result.

Use a transaction client through repository and shared audit writer. Lock the emergency/assessment row for state-changing commands or use an optimistic `version` condition (`WHERE id = … AND version = expected`); conflict returns a retryable conflict, never silent last-write-wins. Enforce unique idempotency keys within their parent scope. Repeating the same key returns the original result; a different key for a true duplicate may be flagged for review, not silently discarded.

For cross-module disposition, prefer an in-process service accepting the same transaction client when the modules share the database and contract. Otherwise commit an idempotent outbox command and keep the Emergency episode `disposition_pending` until the owning module confirms. Do not hold a DB transaction open over a network request. Roll back local finalization if a same-transaction owner operation fails.

## 14. Test strategy

All write/integration tests below run only in a disposable database with synthetic data. Tests requiring tenant contrast use **two synthetic organizations and one or more synthetic users/roles in each**, regardless of the number of real organizations. Do not use real patient records. Permission grants are fixtures in disposable scope only.

1. **Migration:** upgrade from the audited schema containing one legacy emergency row and one triage row; assert existing columns/values/counts are preserved, rows become `legacy_unclassified`, no actor/acuity/disposition is fabricated, additive constraints/indexes exist, and failure rolls back. Test replay/baseline path.
2. **Repository:** parameterization, explicit columns, pagination totals, scoped queries, parent locks, status CAS, unique idempotency behavior, and no hard delete.
3. **Service:** every allowed transition and required field; failed validation creates no domain/history/audit partial writes.
4. **API:** each method's auth-before-data behavior, response envelope, path-parent binding, mismatch response, and no existence leak.
5. **Permission matrix:** read/create/update/disposition/finalize/reassess/correct/void per approved role; no automatic admin bypass or grants.
6. **Same-organization:** own encounter/patient/staff/event succeeds only with permission; assignment eligibility is enforced.
7. **Cross-organization:** Org A cannot read/write Org B episode, encounter, patient, staff, event, triage, or linked history; wrong org header/body is rejected. Requires two synthetic organizations/users.
8. **Patient/encounter mismatch:** reject pair mismatch in API and database guard; include mismatch on update and parent route.
9. **Actor spoofing:** forged actor/assessor/creator IDs ignored or rejected; assigned lead selection remains separately validated; on-behalf flow requires permission, reason, and records both actors.
10. **State transition:** reject skipped/terminal/reopen transitions not in the approved graph, invalid disposition/state combinations, and invalid timestamps.
11. **Duplicate/idempotency:** same request key creates one action and returns same result; conflicting duplicate registration is linked/reviewed, never deleted.
12. **Concurrency:** simultaneous transition/finalize/correction attempts yield one winner and a conflict for stale version; sequence/idempotency unique constraints hold.
13. **History/audit:** every successful clinical mutation has exactly one corresponding domain history event and audit event in the same commit; failure rolls both back; prior snapshots stay unchanged.
14. **Unknown patient:** approved provisional identity is explicitly marked, has no fabricated demographic values, links to ordinary encounter, and later reconciliation retains aliases and references. Requires synthetic patient fixtures.
15. **Triage reassessment:** immutable initial and reassessment chain, ordering, actor/timestamp, acuity validation, finalization lock, correction reason, void retention.
16. **Disposition:** discharged/admitted/transferred/LWBS/LAMA/deceased/cancelled paths have required owner-module acknowledgement, actors, reasons and terminal semantics; integration failure remains pending/rolls back as specified.

Also test zero cross-tenant data in error bodies, three-organization assumptions absent, request size/rate safeguards, and no PHI in generic logs. Authenticated browser checks happen only after backend tests and use synthetic users from both test organizations.

## 15. Implementation phases

### Phase 0 — Contract approval

Approve acuity, states/transitions, disposition conditions, unknown-patient identity/merge, assessor/on-behalf rules, correction/retention, role permissions, and integration success semantics. No implementation starts before gates pass.

### Phase 1 — Additive database migration

Establish schema baseline; preflight legacy consistency; add workflow/version/history/relationship/index objects additively; test upgrade and rollback behavior in a disposable copy of the current schema/data shape. No production migration in this planning task.

### Phase 2 — Backend domain/service/repository

Introduce transactional scoped commands, actor context, state validation, immutable triage chain, correction/void retention, optimistic concurrency and idempotency. Preserve existing APIs during any compatibility window; never allow old writers to bypass required state/audit fields.

### Phase 3 — API/security corrections

Bind nested parent IDs; align Triage permission constants to catalog; remove casts; derive actors; enforce route and body validation; add explicit permission checks for approved actions; keep application-layer authorization, no RLS.

### Phase 4 — Automated tests

Implement the tests in section 14 before UI rollout. Use disposable database, synthetic records, and two synthetic organizations/users for tenant/auth cases. All tests must pass before proceeding.

### Phase 5 — Emergency workspace UI

Build an Emergency queue and episode/triage workspace using approved states and existing shared shell/components. Navigation is still frozen; add no sidebar item until the owner releases that freeze. Avoid hospital-specific IDs/config in UI.

### Phase 6 — Clinical integrations

Integrate Observations, Nursing, Laboratory, Radiology, pharmacy, Admissions, beds, Transfers, discharge, Referrals and Billing through their owning APIs/services. Add idempotent pending/acknowledgement handling and same-encounter checks.

### Phase 7 — Authenticated/browser verification

Verify with approved synthetic users in two disposable organizations; cover role actions, tenant isolation, identity policy, complete disposition, history and UI states. Do not claim production verification from static tests.

## 16. Open decisions requiring human approval

1. The exact triage acuity scale, labels/order, facility configurability, and reassessment expectations.
2. The exact allowed arrival modes, consciousness vocabulary, required triage fields, and pain scale.
3. Which transitions and terminal dispositions require clinician, nurse, supervisor, witness, consent, or other clinical prerequisites—especially LWBS, LAMA, and deceased.
4. Whether unidentified patients are supported; provisional identifier and demographic rules; identity matching evidence; merge/reconciliation authority and review requirements.
5. Whether triage uses a new row per reassessment and correction, and which finalized values can be superseded/voided, by whom, and with what reason.
6. Emergency/Triage role families and exact least-privilege mapping to the existing organization-scoped roles; whether any new roles or permission codes are needed. No grants are presumed.
7. Whether the shared audit writer can preserve required transactional before/after detail; whether an Emergency transition-history table is therefore necessary.
8. Which owning module confirms admission, external transfer, discharge, and other terminal outcomes, including failure/retry semantics.
9. Retention, amendment visibility, legal hold, and technical deletion policy for clinical history.

## 17. Risks

- **Clinical semantics guessed in code:** unresolved scale/disposition rules could make queues unsafe. Gate implementation on clinical-owner approval.
- **Legacy rows misclassified:** current free text/end times cannot reliably infer state. Preserve them as `legacy_unclassified` until human review.
- **Tenant boundary:** no RLS by design; application checks currently span separate queries, and DB has no same-patient/organization guards. Retain app authorization and add transaction/DB invariants without adding RLS.
- **Identity/merge damage:** duplicate-patient reconciliation can affect all linked clinical domains. Use the Patients owner and immutable merge audit; no emergency-local merge.
- **Attribution spoofing:** current client-selected assessor/lead fields are not the authenticated actor. Separate action actor from assignment and validate both.
- **History loss:** current hard deletes/in-place updates are unacceptable for finalized clinical facts. Disable this behavior before UI use.
- **Migration baseline:** live objects have no checked-in migration in this repo. Establish reproducible baseline before relying on new DDL in clean environments.
- **Cross-module partial completion:** admission/transfer/discharge can fail independently. Use same-transaction service calls or idempotent outbox/pending state.
- **Permission drift:** `triage.*` constants disagree with catalog/API. Align before assigning roles; do not grant permissions as part of schema work.
- **Navigation freeze:** even a complete workspace must not alter navigation until the planned modules are complete and the owner releases the freeze.

## HUMAN APPROVAL REQUIRED

- Clinical owner: acuity scale and labels, triage/pain/arrival vocabularies, reassessment timing and required fields.
- Clinical owner: allowed state transitions and evidence/authorization required for LWBS, LAMA, death, cancellation, reopening, and disposition.
- Patient identity/data-governance owner: whether unknown patients are supported, temporary identity rules, matching/merge evidence, and reconciliation authority.
- Clinical records owner: immutable assessment/correction/void rules, retention, amendment visibility, and any technical deletion exceptions.
- Security/operations owner: approved Emergency/Triage role matrix and final permission-code granularity; no automatic grants.
- Module owners: admission, transfer, discharge, bed, referral, and billing acknowledgement/rollback semantics.

## IMPLEMENTATION MUST NOT START UNTIL

1. Each approval above has a recorded decision or explicit deferral that does not block the first schema/API slice.
2. Patient identity and existing patient merge capability are reviewed; unknown-patient requirements are either approved with a safe path or explicitly out of scope.
3. The exact current DDL and migration baseline/replay strategy are documented; legacy row integrity is checked without exposing patient identifiers.
4. A reviewed state/acuity/disposition matrix, actor matrix, and permission mapping are approved. No permission grants are implied by this contract.
5. The shared audit writer's transaction behavior and clinical history ownership are technically verified.
6. Additive migration design passes disposable upgrade tests against the current schema shape and preserves all legacy rows and values.
7. Repository/service/API and two-organization synthetic security tests pass before UI; hard-delete paths, route-parent binding, actor spoofing, and check/write races are addressed.
8. Integrations use the owning domains and define success/failure/idempotency behavior. Emergency does not directly duplicate or mutate their records.
9. Navigation remains unchanged until the planned HMS modules are complete and separately authorized.

## Execution report

SOURCE FILES CHANGED: 0 (planning report only)  
DATABASE WRITES: 0  
MIGRATIONS CREATED: 0  
MIGRATIONS EXECUTED: 0  
API CHANGES: 0  
UI CHANGES: 0  
NAVIGATION CHANGES: 0  
PERMISSION CHANGES: 0  
TESTS ADDED: 0  
DEPENDENCIES CHANGED: 0
