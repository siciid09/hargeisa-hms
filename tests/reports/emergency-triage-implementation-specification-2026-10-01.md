# Emergency / Triage Implementation Specification

**Status: BLOCKED_BY_DECISION**  
**Specification date:** 2026-10-01  
**Scope:** Design only. No source, database, migration, UI, or navigation changes were made.

## Gate summary

The HMS baseline prerequisite is complete for planning this feature. The first local replay passed; the second replay is recorded as `PASS_WITH_DOCUMENTED_DISCREPANCIES`, with its current catalog matching the 2026-09-30 reference and its section comparison matching the first replay. The documented serializer digest and redundant trigger-summary discrepancies do not show an Emergency/Triage schema difference. Phase 3 approved the HMS baseline boundary and standardized inclusion of the existing Emergency/Triage table definitions unchanged.

Those approvals do **not** approve the clinical/business proposals in the older Emergency/Triage workflow contract. That contract and the implementation-readiness report still identify open decisions for acuity and triage values, transitions and dispositions, unknown-patient identity, assessment correction/void/retention, actor and performer rules, action-to-role permissions, and owning-module completion semantics. No later approval record for those decisions was found in the requested sources. Safe database/backend implementation is therefore blocked until those exact decisions are recorded.

This document defines the existing behavior, a proposed target contract, additive schema plan, API and test contracts, and the remaining decision gates. Proposed values are not approvals.

## 1. Current state

### Database baseline and existing tables

The 2026-09-30 captured HMS schema contains 199 ordinary tables, 3,004 columns, 1,250 constraints, 518 indexes, 42 routines, 104 triggers, three sequences, one view, and no HMS RLS-enabled tables or policies. Phase 4 replayed the 2026-10-01 HMS schema locally twice. The Phase 1 reference contains the two Emergency/Triage tables below; the replay added no Emergency/Triage workflow changes.

`hms.emergency_events` currently has 11 columns: `id uuid` (generated primary key), `encounter_id uuid NOT NULL`, `patient_id uuid NOT NULL`, `event_type text NOT NULL`, `severity text`, `started_at timestamptz NOT NULL DEFAULT now()`, `ended_at timestamptz`, `lead_staff_id uuid`, `summary text`, `outcome text`, and `metadata jsonb NOT NULL DEFAULT '{}'`. It has a primary key and independent foreign keys to encounters, patients, and staff; one primary-key index; no workflow check, same-patient/encounter key, tenant guard, history, audit trigger, or RLS policy. `ended_at` and `outcome` have no controlled lifecycle meaning today.

`hms.triage_assessments` currently has 12 columns: `id uuid` (generated primary key), `patient_id uuid NOT NULL`, `encounter_id uuid NOT NULL`, nullable `triage_level text`, `chief_complaint text`, `arrival_mode text`, `assessed_by_staff_id uuid`, `assessed_at timestamptz NOT NULL DEFAULT now()`, `pain_score numeric`, `consciousness_level text`, `notes text`, and `metadata jsonb NOT NULL DEFAULT '{}'`. It has a primary key and independent foreign keys to patients, encounters, and staff; one primary-key index; no scale/range check, episode link, status, version, revision chain, history, tenant guard, or RLS policy. The database does not guarantee that its patient matches its encounter or that its staff is in the encounter organization.

The historical table definitions and counts are backed by the Phase 1 capture and both replay reports. Do not interpret the old row counts from the readiness audit as current counts; the Phase 4 schema capture/replay did not inspect application rows.

### Existing API and module code

| Method and current route | Existing behavior / code permission |
|---|---|
| `GET /api/v1/encounters/{encounterId}/emergency-events` | Search, encounter scoped; `emergency_events.read` |
| `POST /api/v1/encounters/{encounterId}/emergency-events` | Create; `emergency_events.create`. Current route does not pass `encounterId` to the handler, so the body controls the parent. |
| `GET /api/v1/emergency-events/{emergencyEventId}` | Get; `emergency_events.read` |
| `PATCH /api/v1/emergency-events/{emergencyEventId}` | Arbitrary supported-field update; `emergency_events.update` |
| `DELETE /api/v1/emergency-events/{emergencyEventId}` | Physical delete; `emergency_events.delete` |
| `GET /api/v1/patients/{patientId}/triage-assessments` | Search, patient scoped; controller uses literal `triage_assessments.read` through a type cast |
| `POST /api/v1/patients/{patientId}/triage-assessments` | Create; route does not pass `patientId` to the handler, so the body controls the parent |
| `GET /api/v1/triage-assessments/{triageAssessmentId}` | Get; `triage_assessments.read` |
| `PATCH /api/v1/triage-assessments/{triageAssessmentId}` | Mutable in-place update; `triage_assessments.update` |
| `DELETE /api/v1/triage-assessments/{triageAssessmentId}` | Physical delete; `triage_assessments.delete` |

The two modules each have controller, service, repository, validation, mapper, and types files under `src/modules/emergency-events/` and `src/modules/triage-assessments/`. Repositories use parameterized SQL, explicit selected columns, organization-scoped joins, and paginated newest-first search (default 20, maximum 100). Services check patient organization, encounter facility organization, patient/encounter equality, and staff organization. These checks and the later write currently use separate pool queries, not one transaction. There is no formal lifecycle, lock/version, idempotency, or Emergency/Triage audit write.

Current Zod schemas permit free-text acuity/severity, arrival mode, and consciousness; `painScore` accepts any finite number; client input can set assessor/lead references and clinical timestamps. Time validation does not validate the merged persisted `started_at`/`ended_at` pair on partial updates. Item-level updates can change parent IDs. Existing delete routes issue SQL `DELETE`.

### Authentication, permissions, transaction and audit infrastructure

`getAuthContext()` verifies the bearer token and resolves active user/role assignment and `organizationId` from the application-user/staff/role records. `AuthContext` currently provides auth user ID and organization/role data, but no staff ID. Request-body organization values are not authoritative. The current Emergency/Triage handlers call `requirePermission`; the create controllers currently parse JSON before permission checking.

The permission catalog already contains these exact codes:

- Emergency: `emergency_events.read`, `emergency_events.create`, `emergency_events.update`, `emergency_events.delete`.
- Triage: database/API family `triage_assessments.read`, `triage_assessments.create`, `triage_assessments.update`, `triage_assessments.delete`.

`src/lib/permission-codes.ts` currently defines `PERMISSIONS.TRIAGE` as the inconsistent `triage.read/create/update`; the Triage controller casts literal strings to the required permission type. Implementation must align the constants and type union to the existing `triage_assessments.*` codes and remove the cast. The earlier read-only catalog inspection reported no Emergency/Triage grants to Hargeisa roles; current grants were not re-read for this specification. No grant is implied here.

`src/lib/database.ts` exports `transaction(callback)` using one `PoolClient`, `BEGIN`, `COMMIT`, and `ROLLBACK`. `src/modules/audit/audit.writer.ts` exports `writeAuditEvent(client, event)`, which uses the caller's client and stores organization, resolved application user, action, entity, old/new JSON, reason, request ID, and timestamp. It also exports actor-staff resolution, but that resolver is a separate query and does not itself enforce active employment or clinical qualification. The existing shared writer is adequate for transactional Emergency lifecycle audit records; a separate generic audit system is not needed. A dedicated append-only triage clinical history is still needed because generic audit records are not the authoritative assessment snapshot/reassessment chain.

### Existing clinical relationships and modules

- **Patients / Encounters:** Emergency and Triage require existing patient and encounter UUIDs. Encounters require patient and facility; organization is derived through encounter facility. The encounter is the clinical context; there is no unknown-patient or Emergency-owned encounter model. Independent FKs do not enforce the patient/encounter pair.
- **Observations / vitals:** `hms.observations` stores patient/optional encounter, code/name/category, typed values, unit, observed time, status, and recorder. Emergency/Triage currently neither reads nor writes it. Triage must link to or read canonical observations, not copy vital values as a second source of truth.
- **Nursing:** nursing assessment/task/observation/correction workflows and transactional/audit patterns exist. Emergency/Triage currently has no service integration.
- **Laboratory:** order, specimen, result, item, and result-version workflows exist. Emergency/Triage currently does not create or duplicate these records.
- **Radiology:** imaging order/study/report/version and critical-event workflows exist. Emergency/Triage currently does not integrate with them.
- **Pharmacy:** medication request, dispense, and administration domains exist. Emergency/Triage currently does not integrate with them.
- **Admissions / beds / discharge / transfer:** admissions link to encounters; beds and bed assignments are separate; patient transfer and discharge are separate domains. Emergency/Triage has no direct admission, bed, transfer, or discharge relationship or orchestration today.
- **Billing:** encounter charge, invoice, payment, refund, and claim domains exist. Emergency/Triage must not copy financial records or infer charges from an episode.
- **Referrals:** a referral domain exists. Emergency/Triage currently has no integration; its existing transaction/audit/idempotency semantics need owner verification before a terminal action depends on it.
- **Audit:** the shared `hms.audit_logs` table and writer exist. Current Emergency/Triage services do not call the writer.

## 2. Target Emergency workflow

**Proposed architecture:** Emergency owns arrival/episode coordination, queue state, assignment references, and the Emergency episode's lifecycle. Patients and Encounters own identity and encounter creation; each clinical/operational module remains authoritative for its own records. An Emergency episode references one existing patient and one existing encounter. Until the unknown-patient decision is made, no provisional identity behavior can be specified as approved.

1. **Arrival / registration:** locate or register the patient through Patients, then create or reuse the correct unscheduled encounter through Encounters. Open an Emergency episode linked to that encounter and its patient. Record server time and authenticated actor. Do not create a shadow patient/encounter or accept a body patient/encounter pair that conflicts with the route parent.
2. **Triage:** create a draft assessment linked to the episode, encounter, patient, and server-resolved assessor. Read current relevant observations and chart context through their owning APIs. Finalize an assessment only after the approved required fields and acuity policy are known.
3. **Queue / provider assessment:** on finalization, move the episode to the approved post-triage queue state; assign a lead/provider only from same-organization eligible staff. Assignment is not actor attribution. Record all assignment changes.
4. **Care / treatment:** keep the encounter as shared clinical context. Route observations, Nursing work, laboratory/radiology orders, medication work, and referrals through those domain services/APIs. Emergency stores coordination state and references only.
5. **Observation:** if ongoing monitoring is needed, use Observations and Nursing. Emergency may show links/status, but must not duplicate vitals, notes, or task records. A return to active care is an audited episode transition.
6. **Disposition pending:** record a requested outcome and wait for the owning destination workflow where applicable. Do not close merely because a user selected an outcome. A failed or unacknowledged admission, transfer, discharge, bed assignment, or referral stays pending or returns to a valid active state.
7. **Disposition / closure:** close only after the approved disposition requirements and owning-module acknowledgment succeed. Emergency records disposition, actor, time, reason where required, and external resource references; Admissions/Transfers/Discharges remain authoritative for their records. LWBS, LAMA, and deceased paths require approved prerequisites and must not fabricate clinical facts or bypass the patient/death domain.
8. **Correction / cancellation:** never physically delete a clinical episode or finalized assessment. Cancel only under an approved pre-care rule. Correct or void through a retained, reasoned, actor-attributed action. Duplicates remain traceable and link to a canonical record if that behavior is approved.

## 3. State model

The following values and transition graph are **proposals in the workflow contract, not approved clinical policy**. They are the implementation design target pending a signed state/disposition matrix.

### Emergency episode states

| State | Proposed meaning |
|---|---|
| `awaiting_triage` | Arrival registered; no finalized initial triage yet. |
| `triaged` | Initial triage finalized; transition may be transient before queueing. |
| `awaiting_provider` | Awaiting clinical evaluation. |
| `in_care` | Clinician has accepted and care is underway. |
| `observation` | Ongoing monitoring is required through existing observation/nursing domains. |
| `disposition_pending` | Care plan is complete and destination/outcome is awaiting confirmation. |
| `closed` | Episode ended with a controlled disposition. |
| `cancelled` | Erroneous/duplicate/abandoned registration voided before substantive care. |
| `legacy_unclassified` | Existing row retained without inferring status from old free text or `ended_at`. Excluded from active queues pending review. |

Proposed transitions: `awaiting_triage → triaged → awaiting_provider`; `awaiting_provider → in_care | observation | disposition_pending`; `in_care → observation | disposition_pending`; `observation → in_care | disposition_pending`; `disposition_pending → closed` only after destination confirmation, or back to `in_care | observation` when the plan changes. `awaiting_triage` may become `cancelled` or close as LWBS if approved conditions are met. Other direct terminal paths, reopening, and transition actors/prerequisites require the clinical matrix. `closed`, `cancelled`, and `legacy_unclassified` are non-active; `closed` and `cancelled` are terminal absent an approved audited correction/reopen rule.

Proposed closed dispositions are `discharged`, `admitted`, `transferred`, `left_without_being_seen`, `left_against_medical_advice`, and `deceased`. These labels, eligibility and evidence are not approved. `cancelled` is a workflow state, not a disposition. A duplicate relation is metadata/history, not an outcome.

### Triage states and rules

Proposed states: `draft`, `finalized`, `superseded`, `voided`, and `legacy_unclassified`. A draft can be edited under version control. Finalization stamps server time and authenticated actor and makes that assessment immutable. Reassessment creates a new linked assessment; it does not edit the finalized values. Correction creates a new linked correction entry with a mandatory reason and marks the prior entry superseded/voided without changing its original fields. Voiding retains the entry and reason. The chain has positive, unique sequence values and one unambiguous current assessment. Which fields are required, which values may be corrected, who may correct/void another clinician's assessment, and whether this append-only model is approved remain unresolved.

### Value policies still gated

No acuity scale, label/order, urgency interval, pain scale, arrival-mode code, consciousness code, required triage fields, or reassessment interval is approved in the decision records reviewed. A five-level scale and 0–10 pain range are examples in the old contract only; do not encode them as accepted HMS values. Do not infer a value from old `severity`, `triage_level`, `outcome`, `ended_at`, or notes.

## 4. Additive data model plan (not implemented)

Exact checks/allowed values and `NOT NULL` timing must follow the approved clinical decisions and an additive migration preflight. Existing columns/values must remain unchanged. No DDL should recreate the existing tables.

| Object | Proposed additive change | Purpose / integrity | Requirement |
|---|---|---|---|
| `hms.emergency_events` | `workflow_status text` nullable for expand phase; legacy rows set only to `legacy_unclassified`; later `NOT NULL` and CHECK of approved states | Persist episode lifecycle without inferring old clinical state. | Required; allowed values gated. |
| `hms.emergency_events` | `disposition text` nullable; approved-value CHECK and closed/disposition consistency check | Controlled outcome separate from legacy free text `outcome`. | Required for controlled closure; value policy gated. |
| `hms.emergency_events` | `closed_at timestamptz` nullable | New unambiguous close time; do not reinterpret `ended_at`. | Required unless a reviewed meaning/compatibility decision explicitly approves reuse of `ended_at`. |
| `hms.emergency_events` | `version integer NOT NULL` after backfill to 1; positive CHECK | Optimistic concurrency/CAS on episode edits and transitions. | Required. |
| `hms.emergency_events` | `cancellation_reason text`; `duplicate_of_event_id uuid` self-FK if duplicate-link behavior approved | Preserve cancellation rationale and duplicate lineage; reject self-reference/cycles. | Reason required for cancellation; duplicate link behavior gated. |
| `hms.triage_assessments` | `emergency_event_id uuid` nullable for legacy, FK to event; required for new Emergency-linked entries after compatibility window | Bind each assessment to one episode as well as the same patient/encounter. | Required for target workflow. |
| `hms.triage_assessments` | `assessment_status text`, `assessment_type text`, `supersedes_assessment_id uuid`, `revision_sequence integer`, `version integer` | Draft/final/void lifecycle, initial/reassessment/correction lineage, serialization and current-assessment selection. Add CHECKs, positive version/sequence, and unique chain sequence after preflight. | Required; lifecycle values and correction policy gated. |
| `hms.triage_assessments` | `finalized_at timestamptz`, `voided_at timestamptz`, `void_reason text`, `correction_reason text` | Server action time and required rationale; enforce state/action consistency. | Required for corresponding operations; who/when may use them gated. |
| `hms.triage_assessment_history` (new) | UUID PK; assessment and episode references; chain sequence; action type; immutable clinical before/after snapshot or changed-field snapshot; correction reason; authenticated `app_users` actor; performer/assessor staff when applicable; event time; request ID/idempotency key | Reconstruct initial/final/reassessment/correction/void history and attribute each action. Unique assessment/sequence and idempotency key. No fabricated legacy rows. | Required for clinical assessment history. Exact actor/retention visibility gated. |
| `hms.emergency_action_requests` (new, minimal idempotency ledger) | Organization, operation, parent scope, idempotency key, request hash, result resource ID, created/completed time; unique `(organization_id, operation, scope_id, idempotency_key)`; store no PHI/body snapshot | Claim/replay a create or lifecycle command safely; detect same-key/different-payload conflict without duplicating a clinical action. Validate scope against encounter/episode and organization in the same transaction. | Required if the API uses idempotent command retries, as specified below. |
| HMS relational keys | Candidate `UNIQUE(encounters.id, encounters.patient_id)` and same-pair composite FKs from Emergency/Triage; candidate `UNIQUE(emergency_events.id, encounter_id, patient_id)` and triage composite FK `(emergency_event_id, encounter_id, patient_id)` | Enforce patient/encounter and episode/patient/encounter pairing with database constraints. | Required after count-only mismatch preflight; stop if existing data prevents validation. |
| HMS tenant integrity | Constraint trigger or equivalent enforceable design for encounter facility organization = patient organization, assigned/assessor staff organization = encounter organization, and safe parent organization/facility changes | Close the cross-table tenant gap not representable by independent FKs; keep application checks too. Do not add RLS (Phase 3 D7 approved preserve-disabled state). | Required for database-enforced invariant; exact trigger/key design requires technical review and zero-violation preflight. |
| Indexes | Episode queue `(encounter_id, workflow_status, started_at DESC)`; approved active-queue index only if query plan warrants; triage episode/chain `(emergency_event_id, revision_sequence DESC)`, encounter and patient history ordering; history `(assessment_id, sequence)`; idempotency unique key indexes | Keep queue and history queries scoped/indexed. Do not create speculative indexes. | Required indexes for final query shape; exact set verified in migration plan. |

`audit_logs` remains the authoritative generic audit record for Emergency state/assignment/disposition changes. The shared writer already accepts the caller transaction and persists before/after/reason/request ID. Do not add a duplicate Emergency history table unless implementation review demonstrates a specific reconstructibility gap. The idempotency ledger is a request-deduplication record, not a second clinical history.

### Safe rollout and legacy compatibility

1. Count-only preflight for patient/encounter mismatches, patient/facility organization mismatches, staff organization mismatches, duplicate/ambiguous triage links/sequences, and inconsistent event times. Do not return identifiers in reports and do not auto-repair.
2. Add nullable fields/tables/keys first. Preserve current event and assessment values; backfill only the `legacy_unclassified` marker and version `1` where safe. Do not infer state, disposition, acuity, assessor, correction lineage, or finalized status.
3. Deploy compatible backend writers, then validate and enforce constraints after all writers use the new fields. Keep historical DELETE out of clinical paths. No drop/rename or destructive down migration.
4. Prove upgrade/recovery behavior on the approved disposable full-schema target before any operational deployment.

## 5. Audit and history contract

- Every successful mutation records the authenticated actor, organization, resource, action, event time, and request ID. Include old/new lifecycle state, assignment IDs, disposition, and a reason where required. Avoid patient narratives and unnecessary PHI in generic audit JSON.
- Resolve the authenticated `app_users` actor from the verified auth identity inside the same transaction. Resolve staff separately under an approved active-employment/qualification policy. Client `createdBy`, `updatedBy`, `assessedBy`, performer, organization, or facility fields never establish who acted.
- Record assignment as assignment, not as performer or actor. If on-behalf performance is allowed, keep the authenticated actor and performer distinct, require reason/permission, and audit both.
- Episode transition/assignment/disposition write and shared `writeAuditEvent(client, ...)` commit or roll back together. The audit writer is already injectable with the transaction client.
- Triage clinical values and lineage live in the dedicated append-only assessment history; every create/finalize/reassess/correct/void is recorded with snapshots, chain links, actor, time, reason, and idempotency reference in the same transaction.
- Finalized assessments are immutable. Reassessment is a new assessment; correction is a new correction entry; void marks clinical invalidity while preserving the prior record. Draft edits use version/CAS and remain audited.
- Emergency cancellation is a reasoned retained state, only before substantive care under the proposed contract. Duplicate episodes are retained and linked if that policy is approved. Closed episodes are not silently reopened or edited; any approved reopen/correction is a new audited action with reason.
- Ordinary API deletion is removed. Existing `.delete` catalog codes are not permission to hard-delete clinical records. Retention, legal hold, amendment visibility, and exceptional technical deletion remain owner decisions; no physical-delete API is specified.

## 6. Tenant and relational integrity

1. Derive `organizationId` only from the verified authentication context. Reject or ignore body organization/facility fields; repositories must scope by encounter facility organization before returning rows. A scoped resource outside the tenant returns 404 without leaking existence.
2. In every create/update/action transaction, lock or otherwise protect the encounter, facility, patient, staff, and episode rows as appropriate. Assert patient belongs to the encounter; facility organization equals patient organization; event and triage rows share the same patient/encounter; assigned lead and assessor belong to that organization and satisfy approved eligibility.
3. Enforce patient/encounter pairing by composite key/FK where supported. Enforce multi-table organization relationships with a validated constraint trigger or reviewed equivalent; preserve application checks as defense in depth. Guard parent moves that would invalidate existing Emergency/Triage links.
4. Resolve authenticated actor to `app_users` and staff within the same transaction and organization. Require an unambiguous eligible staff mapping for actions that require clinical staff identity; actor user ID remains the authenticated identity even when a staff mapping is absent.
5. All list/get/update/history queries bind organization scope in SQL, including child history. No RLS is added because the approved baseline decision preserves the current disabled RLS state.
6. Nested route parent IDs are authoritative. Encounter route creates use that encounter; patient route creates use that patient; episode triage routes use that episode. A conflicting body parent is rejected. Item mutations verify route item ID and parent relationship in one scoped query/transaction; they must not accept an unrelated same-organization resource.
7. Preflight current rows before validating relational constraints. Any mismatch blocks validation and migration; this specification authorizes no data repair.

## 7. Permission contract

Use only the existing canonical permission codes until an owner approves a different catalog design. Fix the TypeScript constant/type drift to `triage_assessments.*`; do not seed duplicate `triage.*` names. The exact role-to-code assignments remain unapproved, and no code is automatically granted to Hargeisa roles or any default administrator.

| Operation | Existing permission code to check | Notes |
|---|---|---|
| List/read Emergency queue, episode, history | `emergency_events.read` | Organization-scoped. |
| Register Emergency episode | `emergency_events.create` | Encounter route parent authoritative. |
| Edit permitted non-final episode fields, assignment, transition, cancel, disposition, reopen/correct if approved | `emergency_events.update` | This broad code is the only existing non-create mutation code. Whether it is sufficiently least-privilege for terminal/correction actions is unresolved. |
| Read triage assessment/history | `triage_assessments.read` | Fix `PERMISSIONS.TRIAGE.READ` to this exact string. |
| Create initial assessment or reassessment entry | `triage_assessments.create` | Reassessment remains a new row, if approved. |
| Edit draft, finalize, correct, or void assessment | `triage_assessments.update` | Finalized values are never patched in place. Role/action separation remains unresolved. |
| Physical delete | None | No clinical DELETE route. Do not use `emergency_events.delete` or `triage_assessments.delete` for void/correction. Catalog entries may remain unused; no grant/repurposing is implied. |

Any finer-grained disposition/finalize/correct/void permissions would be new policy and are not invented in this specification. The role/action matrix and the acceptability of mapping high-risk commands to existing `.update` codes must be approved before implementation. Existing catalog presence does not prove current Hargeisa grants.

## 8. Transactions and concurrency

- Use the existing `transaction(callback)`/`PoolClient`; no new transaction framework. Move the related-record validation and write into one service-owned transaction.
- **Episode create:** validate/lock encounter and patient scope; resolve actor/assignment; claim idempotency key; insert episode; write audit; store result reference; commit all or none.
- **Episode mutation:** lock episode `FOR UPDATE` or use `version = expectedVersion` CAS. Validate current state and target transition, validate assignment/disposition references, update version/state, write audit, and finalize idempotency result in one transaction.
- **Triage draft/finalize/reassess/correct/void:** lock episode and relevant assessment/current chain head; validate scope/status/version; allocate unique sequence; append assessment/history and audit; commit all or none. Stale version or concurrent chain-head change returns 409, not last-write-wins.
- **Idempotency:** require an `Idempotency-Key` for create and non-idempotent lifecycle commands. Same key and same canonical request hash returns/reconstructs the original result. Same key with a different hash returns 409. A second distinct key representing a possible duplicate arrival is retained and surfaced for review, not silently dropped.
- **Cross-module actions:** if an owning service can accept the same `PoolClient`, invoke it in the same transaction only under an agreed module contract. Otherwise commit an idempotent pending/outbox command and leave the episode `disposition_pending` until owner acknowledgment. Never hold a DB transaction open across HTTP/network calls. On owner failure, do not mark Emergency closed.
- Generic audit writes, triage history, idempotency bookkeeping, and domain mutation are atomic. Audit/history failure prevents domain commit.

## 9. Module integrations

Emergency orchestrates and references these domains; it does not write their tables directly or duplicate their records.

| Domain | Contract |
|---|---|
| Encounters | Reuse/create the unscheduled encounter through Encounters after patient registration; every Emergency/Triage resource binds to its encounter/patient/facility organization. Encounter remains the common clinical context. |
| Observations | Read relevant current encounter/patient observations for triage; create/update vitals through the Observation owner with measured time and performer. Store observation IDs/provenance only if an approved assessment snapshot needs references. Never add duplicate vitals columns. |
| Nursing | Invoke Nursing assessment, task, handover, note, and monitoring workflows through their APIs/services. Show links/status; do not create nursing-owned rows from Emergency repositories. |
| Laboratory | Create/view orders, specimens, and results through Laboratory; keep catalog/order/result/version authority there. |
| Radiology | Create/view imaging orders, studies, reports, critical notifications through Imaging; keep all imaging records there. |
| Pharmacy | Use medication request/prescription/dispense/administration domains and permissions; Emergency does not create a second medication ledger. |
| Admissions | Request admission against the same encounter and wait for admission owner success before `closed/admitted`. Do not duplicate admission state. |
| Beds | Query/assign via existing bed assignment, coordinated with admission; do not store a second bed assignment in Emergency. |
| Transfers | Use Transfer workflow and require accepted/confirmed handoff before `closed/transferred`; cross-organization permission remains with Transfer. |
| Discharge | Use discharge/encounter workflow as source of truth; close Emergency only after its success. Do not store a second discharge disposition/instruction source. |
| Billing | Allow existing encounter billing/finance to own charges, invoices, payments, refunds, claims. No duplicate charges or automatic billable inference from Emergency event type. |
| Referrals | Create/track only through Referral domain; require owner-defined success, idempotency, and retry behavior before disposition depends on a referral. |

The readiness report identifies terminal module acknowledgment/retry semantics as unresolved for admissions, transfer, discharge, beds, and referrals. Billing remains a reuse boundary, not a proposed Emergency terminal dependency.

## 10. API contract

All paths below are the proposed final contract. Existing paths are marked. Use the standard `ApiResponse`: success `{success:true,data,meta?}` and error `{success:false,error:{message,code,details?}}`. Authenticate and authorize before parsing/using command bodies where practical. `Idempotency-Key` and `expectedVersion` (or equivalent `If-Match`) are required for writes as specified above.

| Method / path | Status | Permission | Contract |
|---|---|---|---|
| `GET /api/v1/emergency-events` | New | `emergency_events.read` | Tenant queue; filters for state, encounter, patient, assignment, time and approved acuity/priority; stable order and pagination. |
| `GET /api/v1/encounters/{encounterId}/emergency-events` | Existing | `emergency_events.read` | Encounter history; parent and organization scope enforced. |
| `POST /api/v1/encounters/{encounterId}/emergency-events` | Existing, corrected | `emergency_events.create` | Register against route encounter; derive patient from locked encounter or require exact body match. Never ignore path ID. Returns 201. |
| `GET /api/v1/emergency-events/{eventId}` | Existing | `emergency_events.read` | Episode, current approved state/disposition, version and safe related-domain references. |
| `PATCH /api/v1/emergency-events/{eventId}` | Existing, narrowed | `emergency_events.update` | Draft/active non-final fields only; reject parent/tenant IDs and direct lifecycle/disposition field patching. Require expected version. |
| `POST /api/v1/emergency-events/{eventId}/transitions` | New | `emergency_events.update` | Named validated transition with target/action, expected version, reason as required, idempotency key. |
| `POST /api/v1/emergency-events/{eventId}/assignments` | New | `emergency_events.update` | Assign/reassign eligible lead/team; records before/after and actor. |
| `POST /api/v1/emergency-events/{eventId}/disposition` | New | `emergency_events.update` | Request controlled outcome and owner-domain action; remains pending until acknowledged. |
| `POST /api/v1/emergency-events/{eventId}/cancel` | New | `emergency_events.update` | Retained cancellation with reason and pre-care eligibility check. |
| `POST /api/v1/emergency-events/{eventId}/reopen` | New, gated | `emergency_events.update` | Only if approved reopen rule exists; reason, actor, expected version, full audit. |
| `GET /api/v1/emergency-events/{eventId}/history` | New | `emergency_events.read` | Ordered lifecycle audit/history projection; tenant-scoped. |
| `GET /api/v1/emergency-events/{eventId}/triage-assessments` | New canonical parent | `triage_assessments.read` | Assessment chain for this episode. |
| `POST /api/v1/emergency-events/{eventId}/triage-assessments` | New canonical parent | `triage_assessments.create` | Create initial draft/reassessment entry; patient and encounter derived from episode; approved vocab only. Returns 201. |
| `GET /api/v1/patients/{patientId}/triage-assessments` | Existing | `triage_assessments.read` | Compatibility history search; patient route is enforced. |
| `POST /api/v1/patients/{patientId}/triage-assessments` | Existing, corrected/compatibility | `triage_assessments.create` | Require body patient to equal route; new Emergency workflow should use episode parent route. |
| `GET /api/v1/triage-assessments/{assessmentId}` | Existing | `triage_assessments.read` | Scoped current assessment and lineage metadata. |
| `PATCH /api/v1/triage-assessments/{assessmentId}` | Existing, narrowed | `triage_assessments.update` | Draft-only edit with expected version; finalized/superseded/voided values cannot be patched. |
| `POST /api/v1/triage-assessments/{assessmentId}/finalize` | New | `triage_assessments.update` | Validate required approved fields; server-stamp actor/time; append snapshot/audit. |
| `POST /api/v1/triage-assessments/{assessmentId}/reassessments` | New | `triage_assessments.create` | Append new assessment linked to chain head; no overwrite. |
| `POST /api/v1/triage-assessments/{assessmentId}/corrections` | New | `triage_assessments.update` | New corrected entry with mandatory reason and lineage; never patch finalized clinical values. |
| `POST /api/v1/triage-assessments/{assessmentId}/void` | New | `triage_assessments.update` | Retain row, require reason and approved authority; audit/history. |

No clinical DELETE route is provided. Existing DELETE endpoints must be removed/retired before UI access; physical deletion is prohibited by this contract. Query `page` defaults to 1 and `limit` to 20, maximum 100, with stable timestamp-plus-ID ordering and standard `meta` totals. Filter values may only use approved enumerations. Reject unknown command fields, invalid UUID/time/value, mismatched parents, missing reason, invalid state/disposition, or missing idempotency/version data. Return 400/422 for invalid input, 401 unauthenticated, 403 permission denied, scoped 404 for resources outside organization/parent, 409 for stale version, duplicate idempotency key with different payload, illegal transition, or state conflict; unexpected failures return generic 500 without SQL or PHI leakage.

## 11. UI contract (future only)

The eventual Emergency workspace should have an active arrival/triage/provider/observation/disposition queue, search/registration handoff to Patients and Encounters, episode detail with status and event timeline, triage draft/finalized/reassessment history, current observation/vital context, allergy/condition chart links, assignment display, and links to Nursing, Laboratory, Radiology, Pharmacy, Admissions/Beds, Transfers, Referrals, Discharge, and Billing. Actions are shown only when the user's existing permission and approved role/action matrix allow them. Show `legacy_unclassified` outside active queues for a separately authorized reconciliation flow; never present guessed acuity or disposition.

Use explicit loading, empty, error, conflict/reload, pending-owner-acknowledgment, and terminal states. Preserve actor, timestamp, source, units, correction reason, and prior versions in the clinical timeline according to the eventual records policy. Unknown-patient flow is not designed until identity policy is approved. **No page, component, UI, or navigation change is part of this task. Navigation remains frozen.**

## 12. Test plan

All write-enabled and integration tests use a disposable full-schema database, synthetic patients/staff/users, and at least two synthetic organizations. Never run these against the main project or production patients.

1. **Migration:** additive upgrade from the captured schema shape; preserve existing Emergency/Triage columns and values; legacy markers only; no fabricated actor/acuity/disposition/history; constraints validate; rollback/recovery behavior; repeatable baseline plus forward migration path.
2. **Repository:** parameterized SQL, explicit columns, tenant-scoped queue/detail/history, stable pagination, parent binding, composite FK/trigger guards, no hard DELETE, indexes, idempotency claim/replay.
3. **Service/state:** every approved transition, prohibited skip/terminal transitions, disposition consistency, required reasons/fields, timestamp ordering on merged state, state/version conflict, failures roll back domain plus audit/history.
4. **API:** each route's auth-before-command behavior; response envelope/status; exact parent ID binding; body/path mismatch; validation; scoped 404; pagination; no PHI in errors/logs; no DELETE behavior.
5. **Tenant isolation:** Org A can access only own event, assessment, patient, encounter, staff, observations and history; Org A cannot read/write Org B IDs; organization header/body forgery rejected; parent move/organization mismatch guards tested.
6. **Patient/encounter integrity:** mismatched patient and encounter rejected in service and database; facility organization and staff organization mismatch rejected; linked triage must match episode patient/encounter.
7. **Actor attribution:** forged actor/assessor/creator ignored or rejected; authenticated actor correctly recorded; unresolved staff mapping blocks actions requiring staff identity; on-behalf performer behavior tested only if approved.
8. **Permissions:** every operation against exact existing code; no bypass, automatic admin grant, or Hargeisa role grant; unauthenticated/forbidden status; tests run with synthetic role assignments only.
9. **Idempotency/concurrency:** same key/hash returns original result; same key/different hash conflicts; distinct duplicate arrivals preserved; simultaneous transitions/finalizations/corrections produce one winner and a stale-version conflict; unique chain sequences hold.
10. **Audit/history:** one audit event per successful Emergency mutation in same commit; triage snapshot/history and audit atomic; failed writes leave no orphan history/audit; prior finalized snapshots unchanged; actors/reasons/request IDs present without unnecessary narrative PHI.
11. **Triage behavior:** draft edit, finalize lock, reassessment append, correction lineage/reason, void retention, one current chain head, acuity/pain/vocabulary constraints after approval, observation references stay canonical.
12. **Disposition/cancellation:** discharge/admit/transfer/LWBS/LAMA/deceased/cancel/reopen paths obey approved rules; owner failure remains pending or rolls back; retries do not duplicate; cancellation rejected after substantive care; closed records cannot be silently edited.
13. **Unknown identity:** only after an explicit policy is approved; provisional records remain flagged and linked to ordinary encounter; no invented demographics; reconciliation/merge preserves every ID/reference and records authorized evidence.
14. **Browser/UI:** after schema/backend/security/integration/API suites pass, test synthetic users in both organizations for queue filtering, permissions, empty/error/conflict/pending states, finalized immutability, and history visibility. No navigation test until its release is separately authorized.

## 13. Implementation order

The baseline/replay phase is complete; do not repeat replay work. The feature implementation sequence is:

1. **Preflight:** record approvals for the open clinical/business decisions below; inspect current live schema/legacy relationships only through the separately authorized safe operational process if implementation begins later; run count-only mismatch checks; inspect current permissions and actor/observation service contracts; review additive DDL and affected parent-table guards.
2. **Additive migration:** create a versioned migration on the approved baseline; add lifecycle, triage linkage/history, idempotency, relational guards, and indexes; no old-table recreation or destructive rewrite.
3. **Migration verification:** apply only to the authorized disposable full-schema target; test legacy preservation, constraints, rollback/recovery and exact schema diff; no main database write.
4. **Backend:** transactional repositories/services, actor resolution, audited state commands, immutable triage history, version/CAS, idempotency, scoped reads and parent binding; align Triage constants with `triage_assessments.*`; retire physical deletes.
5. **Security tests:** exact permission checks, two-organization isolation, parent mismatch, actor spoof, staff eligibility, no existence leaks, and no automatic grants.
6. **Integration tests:** same-encounter observations/nursing/lab/radiology/pharmacy and owner acknowledgment/retry paths for admission, beds, transfer, discharge, referral; billing remains owner-controlled.
7. **API tests:** route/status/envelope/validation/pagination/concurrency/history/idempotency and all approved lifecycle actions.
8. **UI:** build workspace only after migration/backend/security/integration/API gates pass; no navigation edits while frozen.
9. **Browser verification:** synthetic permitted and read-only users in two disposable organizations; verify end-to-end states, owner-pending/error paths, no cross-tenant visibility, and retained clinical history.

## 14. Open decisions and implementation blockers

The following decisions are genuinely unresolved in the reviewed approval records. Proposals below come from the workflow contract; they are not approvals.

| Decision | Why it matters | Current proposal (not approved) | Approval status | What it blocks |
|---|---|---|---|---|
| Acuity scale, labels/order, urgency mapping, pain scale, arrival-mode/consciousness vocabulary, required assessment fields, and reassessment cadence | Determines persisted values, checks, validation, queue ordering, and safe clinical timing. | Stable canonical codes with configurable labels; do not hard-code the example five-level/0–10 proposal. | UNRESOLVED; clinical owner approval absent. | Triage schema checks, validation, queue logic, triage UI. |
| Emergency state/transition matrix and terminal disposition rules, including LWBS, LAMA, death, cancellation, and reopening prerequisites | Determines which lifecycle commands may close or move a clinical episode and which evidence/roles are required. | Use the explicit candidate graph in section 3; close only after owner-domain success. | UNRESOLVED; clinical owner approval absent. | Emergency state/disposition constraints and transition API/commands. |
| Unknown-patient first-release scope and provisional identity/reconciliation rules | Current patient schema requires normal identity/MRN fields; unsafe invention or merge can corrupt linked history. | Reuse Patients; either approved provisional identity plus audited reconciliation or explicitly defer unknown patients. | UNRESOLVED; patient identity/data-governance approval absent. | Arrival/intake scope and any Patient schema/API dependency. |
| Triage reassessment/correction/void model, authority, allowed fields, retention, amendment visibility, legal hold, and technical deletion exception | Determines immutable row lineage, role controls, audit visibility and retention behavior. | Append a new reassessment/correction record; retain originals; no physical clinical deletion. | UNRESOLVED; clinical records owner approval absent. | Triage history schema, finalize/correct/void API, visibility and retention behavior. |
| Authenticated actor versus on-behalf performer; active staff/qualification and assignment/supervisor eligibility | Client-selected staff cannot serve as actor; clinical action attribution and queue assignment need precise eligibility. | Actor from verified auth; performer defaults to actor staff; assignment is separate; any proxy requires reason and dual attribution. | UNRESOLVED; security/clinical owner approval absent. | Actor/assessor fields, command authorization and assignment/finalization behavior. |
| Emergency/Triage action-to-role matrix and whether current broad `.update` codes are sufficient for disposition/finalize/correction/void | Existing codes are canonical but broad; no current approved Hargeisa grants were evidenced in the last catalog inspection. | Reuse existing `emergency_events.*` and `triage_assessments.*`; do not create duplicate `triage.*` codes or grant roles automatically. | UNRESOLVED; security/operations owner approval absent. | Final permission map, any new catalog code decision, and role fixtures/grants. |
| Owning-domain acknowledgment, transaction composition, idempotency and retry semantics for admission, beds, transfer, discharge and referral | Emergency must not report completion before the domain that owns the destination operation confirms it. | Same-client service call where supported; otherwise idempotent pending/outbox until owner acknowledgment. | UNRESOLVED; affected module owners have not supplied the contract. | Exposing each disposition integration/action; does not prevent isolated base read/search work. |
| Navigation release | A workspace may be specified and later built, but the sidebar/nav freeze remains explicit. | Keep navigation unchanged until owner releases the freeze. | UNRESOLVED for a future navigation change. | Navigation/sidebar entry only; does not block database/backend implementation or a standalone route if separately allowed. |

The following technical item is **resolved by code inspection**, not an open decision: `writeAuditEvent` accepts the transaction `PoolClient` and stores actor/org/action/old/new/reason/request ID. Use it for Emergency lifecycle audit. It does not replace the required triage clinical snapshot ledger or idempotency uniqueness. The approved Phase 3 baseline decisions and Phase 4 replay are prerequisites already complete and are not repeated as blockers here.

## 15. Safety record and final gate

- Database connections / SQL / writes in this specification task: **0 / 0 / 0**.
- Supabase connections / writes: **0 / 0**.
- Historical migrations executed: **0**.
- Local replay/reset performed: **No**.
- Source, schema, Emergency/Triage implementation, UI, and navigation changes: **0**.
- Files created: this Markdown specification and its JSON companion only.

**Final status: BLOCKED_BY_DECISION.** Do not start the Emergency/Triage database/backend workflow implementation until the unresolved clinical and operational decisions in section 14 have recorded decisions. The Phase 4 replay completion does not substitute for those approvals.
