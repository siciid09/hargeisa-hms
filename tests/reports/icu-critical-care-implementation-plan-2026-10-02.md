# HMS ICU / Critical Care Implementation Plan

**Planning result: REQUIRES_FURTHER_ARCHITECTURE_REVIEW**

The implementation plan is complete against the 2026-10-02 readiness audit, persistence specification, and legacy-data mapping audit. The implementation itself is not cleared to start: the source specification explicitly leaves project/security and clinical decisions pending. This report does not approve or perform a migration, permission grant, route cutover, schema change, or UI change.

## 1. Evidence and current-state summary

Sources reviewed:

- tests/reports/icu-critical-care-readiness-audit-2026-10-02.md and .json
- tests/reports/icu-critical-care-persistence-specification-2026-10-02.md and .json
- tests/reports/icu-critical-care-legacy-data-mapping-audit-2026-10-02.md and .json
- tests/artifacts/hms-reference-2026-10-01-schema.sql, read locally for schema definitions
- ICU route/controller/service/repository/validation modules, permission catalog, audit writer, database transaction helper, migration runner, and existing bed-assignment and Emergency workflow patterns

The database facts below are the latest captured evidence in the reviewed reports, dated 2026-10-02; no new remote database connection was made for this planning task. The prior read-only legacy audit verified three organizations: Hargeisa Group Hospital (two facilities), Test Hospital (one), and Test Hospital B (one). Do not assume a two-organization deployment.

The schema already has 15 dedicated relations: 11 ICU tables and four ventilator tables, totaling 227 columns. The captured ICU structure has 76 constraints (15 primary keys, 52 foreign keys, four unique constraints, five checks), 27 indexes (15 primary-key and 12 secondary), four updated_at triggers, no ICU-specific workflow/history triggers, and disabled RLS with zero policies. ICU single-column foreign keys establish that referenced IDs exist; they do not ensure that related patient, encounter, facility, organization, unit, bed, staff, and stay values agree.

The legacy mapping audit found zero ICU candidates in admissions, beds, observations, and care_plans; zero dedicated ICU units, ICU beds, ICU stays, and ICU bed assignments were reported at that audit time. No legacy backfill is identified from that snapshot. Re-run the aggregate read-only inventory immediately before a future cutover; records written after the audit must be preserved and mapped, never silently discarded or reclassified.

The current ICU wrappers do not use any of the dedicated ICU tables. There is no ICU workspace, ICU-specific test file, or navigation item. The shared audit writer exists but is not called by the ICU modules. ICU modules use authenticated organization context but do not pass the authenticated user through for clinical actor attribution; several actor-like DTO fields are client-supplied.

## 2. Canonical ownership

Use hms.icu_stays as the ICU episode and lifecycle root. Use the existing ICU and ventilator relations for ICU-specific clinical state. Keep shared HMS domains authoritative for their existing concepts:

- Patient identity: patients.
- Encounter and hospital admission: encounters and admissions.
- Physical bed: beds; ICU capability overlay: icu_beds; ICU occupancy history: icu_bed_assignments.
- Nursing assessment/task/fluid/handovers: nursing domain.
- Medication orders and administrations: medication domain.
- Laboratory, radiology, procedures, patient transfer, billing, assets, and audit: their current shared domains.

Do not create duplicate patient, encounter, hospital-admission, physical-bed, medication, laboratory, imaging, procedure, transfer, or billing models. Do not persist the same ICU-specific measurement in both observations and icu_monitoring_records or the same ICU fluid event in both nursing_fluid_entries and icu_fluid_records. Do not use generic care_plans as the ICU-specific care workflow. Do not dual-write old and new ICU pathways.

## 3. Exact database gaps and proposed additive changes

The changes below are a design plan, not DDL. One new forward-only migration is expected after approvals. Do not edit the 24 historical migrations, baseline, fingerprint tool, or migration runner. Migration DDL and ledger writes must remain separate from this planning task.

| Table or object | Current state | Proposed change | Classification / reason / dependency |
|---|---|---|---|
| hms.icu_stays | Has facility_id, patient_id, encounter_id, nullable admission_id, unit/bed pointers, status text, timestamps, unique (facility_id, stay_number), and updated_at trigger. No version column, approved status check, or composite relationship enforcement. | Add version integer NOT NULL DEFAULT 1. Use it for compare-and-swap on mutable stay state and placement. Add candidate composite parent keys/FKs for encounter-patient-facility, admission-patient-encounter, unit-facility, and stay-patient relationships where actual parent keys support them; use a constraint trigger for relationships that cross facility-to-organization joins. Add lifecycle status check only after clinical approval. A partial unique active-stay-per-patient index is conditional on approval of the at-most-one-active-stay policy and exact active-state set. | Version and relational integrity are REQUIRED. Status vocabulary/check and active-stay uniqueness are REQUIRED AFTER CLINICAL APPROVAL. Requires parent-key compatibility preflight and existing-row validation. |
| hms.icu_units | Has facility_id, department_id, location_id, code/name/type, capacity, active flag; unique (facility_id, code) and capacity >= 0. | Enforce that department and location belong to the same facility, and require active/valid facility scope. Use composite keys when the parent has a compatible unique key; otherwise a constraint trigger validates the joined facility relationships. Controlled icu_type vocabulary is conditional on approval. | Facility consistency is REQUIRED; controlled vocabulary is REQUIRED AFTER CLINICAL APPROVAL. |
| hms.icu_beds | Has icu_unit_id and physical bed_id, capabilities, status and active flag; unique (icu_unit_id, bed_number). No direct facility_id and no same-facility guarantee between ICU unit and physical bed. | Preserve bed_id as the physical-bed link. Add/confirm composite parent keys and enforce ICU-unit and physical-bed facility compatibility. Because beds derive facility through ward, use a database constraint trigger that checks the bed-to-ward facility against the ICU unit and prevents a later physical-bed/ward move from leaving an incompatible ICU overlay. Do not create a second physical bed. Treat occupied as derived from an active ICU bed assignment; do not independently edit it. | REQUIRED. Must cover changes on both the ICU overlay and the shared physical-bed location path, without changing shared bed ownership semantics. Operational status vocabulary is REQUIRED AFTER CLINICAL APPROVAL. |
| hms.icu_bed_assignments | Has stay_id, icu_bed_id, server-time candidate timestamps, app_user FKs for assigned_by/released_by, and released_at >= assigned_at check. No active occupancy uniqueness or version. | Add partial unique index icu_bed_assignments_one_open_per_bed_uq on icu_bed_id WHERE released_at IS NULL, and icu_bed_assignments_one_open_per_stay_uq on icu_stay_id WHERE released_at IS NULL. Bind assignment stay/patient/unit/facility through composite keys or a constraint trigger. Server sets assigned_at/released_at; do not accept backdated active placements. Close old assignment and insert destination assignment atomically. | REQUIRED. Existing indexes on these open predicates must be checked before adding. If retrospective overlapping intervals are ever required, review a range/exclusion strategy and extension prerequisite separately; it is not assumed in v1. |
| ICU child tables with both icu_stay_id and patient_id | icu_monitoring_records, icu_assessments, icu_fluid_records, icu_rounds, icu_clinical_events, icu_handovers, icu_discharge_summaries, and ventilator_assignments have independent stay and patient FKs. | Add a candidate unique key on icu_stays(id, patient_id) and composite child FKs (icu_stay_id, patient_id) so the child patient must match its stay. All child reads and writes also join through the tenant-scoped stay. | REQUIRED. Parent/child rows must be checked for compatibility before constraints are added. |
| Staff actor and assignee references | Existing ICU actor fields point to staff or app_users independently; no tenant equality check is enforced. | Derive author from authenticated principal -> app_users -> staff. Store app_users.id in app_user actor columns and staff.id in staff actor columns. Resolve exactly one eligible same-organization mapping in the mutation transaction; add composite constraints where available and a constraint trigger for organization equality that depends on the stay/facility join. The current audit writer joins app_users to staff but uses LIMIT 1, so implementation must add a uniqueness check or rely on a separately verified unique identity invariant; never take authorship from request fields. | REQUIRED. Fail closed if the authenticated principal has no unique, valid staff mapping. |
| hms.ventilators / ventilator_assignments | Ventilator has facility_id, optional asset_id and current_icu_bed_id. Assignments link device, stay, and patient but do not prevent two current assignments or enforce same facility/patient. | Add partial unique index (proposed name ventilator_assignments_one_open_per_ventilator_uq) on ventilator_id WHERE released_at IS NULL. Require assignment patient to match stay; validate device and asset facility against stay/bed facility. Treat current_icu_bed_id as a transactional projection of the assignment, not an independent source of truth. Preserve shared assets as authoritative. | REQUIRED. Do not limit the number of ventilators per stay without clinical approval. |
| hms.ventilator_settings and ventilator_events | Append-oriented tables under ventilator assignment; no correction chain or application workflow. | Bind through assignment -> stay -> facility. Keep settings/events append-only; where correction is clinically allowed, add a typed correction link/reason (or minimal self-reference) and keep original rows. | Relationship integrity REQUIRED; correction linkage REQUIRED for any correction-capable finalized setting. |
| hms.icu_monitoring_records, icu_assessments, icu_fluid_records, icu_discharge_summaries | Clinical records have timestamps and actor columns, but no explicit correction linkage/history. Assessment has no persisted draft/final state. | Add supersedes_id self-reference plus nonempty correction_reason for each finalized record type that may be corrected; enforce the same-stay link, preserve the original row and show the chain. Reuse existing actor and created_at columns as server-derived attribution. Do not add draft columns unless persisted drafts are clinically required. | Correction linkage REQUIRED where correction is permitted. Persisted draft/final columns OPTIONAL and only needed if drafts must survive server-side. Field-specific behavior needs clinical approval. |
| hms.icu_rounds, icu_clinical_events, icu_handovers | These are append/history records, but no ICU service enforces immutability or audit. | Keep immutable after create/acknowledgement; corrections become linked addenda or new events with reason and actor. Do not add free-form in-place update semantics. | REQUIRED backend behavior; new columns only if approved addendum linkage cannot be represented safely. |
| hms.icu_stay_staff_assignments | No stay-specific, time-bounded care-team roster table or API. Stay attending/admitting columns are not assignment history. | Add a minimal assignment-history relation: id, icu_stay_id, staff_id, role, starts_at, ends_at, assigned_by app_user/staff actor, reason, created_at. Add stay/staff FKs, tenant check, valid interval check, and an active-row uniqueness rule preventing duplicate active assignment of the same staff/role to the same stay. | REQUIRED unless a shared stay-specific assignment model is proven before migration. Roles and qualification rules require clinical/security approval. |
| hms.icu_action_requests | No ICU idempotency storage or shared idempotency service was found in the reviewed ICU infrastructure. Emergency uses a domain-specific action-request table and the migration runner has a separate schema ledger; neither should become ICU audit or be modified for ICU. | If no existing shared service is proven, add a minimal ICU command-idempotency relation with organization_id, actor_user_id, operation, idempotency_key, request_hash, status, minimal result/resource reference and timestamps; unique key over organization, actor, operation, key. Persist completion atomically with the clinical operation. Avoid storing full clinical payloads. | REQUIRED unless a shared idempotency facility is proven before migration. This is command retry state, not a second audit system. |
| ICU text status/type fields and timestamps | icu_stays.status and multiple unit/bed/assessment/fluid/device fields are text; there is no ICU lifecycle check. Existing checks cover capacity, nonnegative fluid amount and timestamp ordering. | Add state, unit/bed status, assessment type, fluid type/category/unit and timestamp consistency checks only for vocabularies and required fields approved by clinical/operational owners. | REQUIRED AFTER CLINICAL APPROVAL. Do not guess enum values. |
| ICU schedule/alert/line/device extensions | No due-reading schedule, alert threshold/acknowledgement, or structured line/tube/drain workflow. | Do not add to the first migration. Consider only after cadence, escalation, false-alert, equipment, and clinical requirements are approved. | OPTIONAL / FUTURE. |

### Relational integrity contract

RLS remains disabled. Every repository query must scope by authenticated organization and facility. Nested child routes first load the stay under that scope and then load or mutate the child with both stay_id and child_id. A child whose stored stay differs from the path returns the same not-found behavior used for out-of-scope resources.

Use composite keys/FKs for relationships represented by columns on both sides: stay to encounter/patient/facility; nullable admission to the same patient/encounter; stay to ICU unit/facility; stay to patient; child to stay/patient; ventilator assignment to stay/patient. Candidate supporting unique keys include facilities(id, organization_id), patients(id, organization_id), encounters(id, patient_id, facility_id), admissions(id, patient_id, encounter_id), staff(id, organization_id), and ICU parent pairs, but only after validating existing keys and duplicate compatibility.

Facility-to-organization and physical-bed-to-facility involve joins (facility -> organization and bed -> ward -> facility). Enforce those with database constraint triggers on both the ICU-side relation and relevant parent-location changes, plus service checks in the same transaction. Do not add organization_id copies merely to avoid these joins unless the reviewed composite-key design proves they are necessary. Child patient equality uses composite FKs. Staff tenancy and active eligibility are checked against the stay's facility/organization in service code and by database constraint where a direct key permits it.

The ICU stay's current unit/bed columns are a read-optimized projection; active icu_bed_assignments rows are the occupancy/history authority. Service, uniqueness constraints, and an integrity check must keep the projection synchronized. Ventilator current-bed projection likewise cannot be edited independently of its active assignment.

## 4. ICU stay lifecycle

The following state names and meanings come from the persistence specification. They remain proposed clinical policy until approved. observation is not a stay status.

| From | To | Guard |
|---|---|---|
| planned | awaiting_admission | Authorized queue/request acceptance; retain reason and author. |
| planned | cancelled | Before arrival/acceptance; reason required. |
| awaiting_admission | admitted | Patient, encounter, hospital-admission policy, unit, accepting staff and placement verified. |
| awaiting_admission | cancelled | Before ICU acceptance; reason required. |
| admitted | active | Handover accepted, placement and care responsibility recorded. |
| admitted | cancelled | Only if no actual ICU acceptance/treatment; correction reason and audit required. |
| active | discharge_pending | Authorized clinician starts discharge/step-down/transfer reconciliation. |
| discharge_pending | active | Cancel an uncompleted disposition with reason and current expected version. |
| discharge_pending | discharged | Summary/destination complete; ICU bed released; close hospital admission only if leaving hospital. |
| active or discharge_pending | transferred | Accepted transfer/handover linked; close source ICU placement. |
| active or discharge_pending | deceased | Death workflow, time, disposition and required summary complete. |

transferred, discharged, deceased, and cancelled are terminal. No reopen or silent edit. A later readmission creates a new stay, normally linked to the same hospital admission if it is the same hospitalization. A temporary theatre trip does not end the stay. General admission requirements, the admitted-versus-active meaning, same-facility unit moves, and cancellation after acceptance need clinical approval before check constraints or state actions are finalized.

## 5. Bed occupancy and placement

- A physical bed remains one hms.beds row. hms.icu_beds is an ICU capability/unit overlay; hms.icu_bed_assignments records ICU occupancy history.
- A current placement is an assignment with released_at IS NULL. Database partial unique indexes enforce at most one open assignment per ICU bed and at most one open assignment per ICU stay.
- Service validation additionally requires an active stay, active/available ICU bed, matching unit and facility, and compatible physical bed/ward/facility.
- Placement and unit transfer lock the stay and source/destination bed rows in stable ID order. Close the old assignment, create the new one, update the stay projection/version and write audit in one transaction. Never mirror the same ICU placement into generic bed_assignments without a separately approved shared-bed invariant.
- The existing release timestamp check remains. Active placement timestamps are server-generated; backdated placement is rejected. If retrospective interval overlaps are later required, review an exclusion/range constraint and its extension prerequisite separately.
- Bed availability/status vocabulary and theatre bed-hold policy require clinical/operations approval. Occupied is derived, not independently changed.
- Ventilator placement uses the same locking pattern and an open-assignment uniqueness guard per ventilator. Do not assume one ventilator per stay.

## 6. Transactions, concurrency, and idempotency

Use the existing src/lib/database.ts transaction helper or an equivalent transaction-aware repository boundary. The business change, relevant shared-domain action, idempotency outcome, and src/modules/audit/audit.writer.ts event must use the same PoolClient and commit or roll back together. Do not call recordAuditEvent for an operation that already owns a transaction; it starts a separate transaction.

| Operation | Transaction/locking | Version / idempotency |
|---|---|---|
| Create stay / accept / general admission orchestration | Lock/validate patient, encounter, facility, unit, admission and candidate bed; create or link shared admission only under approved policy; insert stay/assignment and audit atomically. | Idempotency-Key required. Version starts at 1. |
| Stay state transition / cancel / discharge / death | SELECT stay FOR UPDATE; compare expectedVersion; lock current bed/device assignments; update state, summary/shared disposition, releases, audit and key outcome atomically. | expectedVersion required; Idempotency-Key required for terminal disposition/cancel. |
| Bed placement / ICU-unit transfer / release | Lock stay and all source/destination beds in stable ID order; verify assignment constraints; close/create rows and update stay projection/version/audit atomically. | expectedVersion and Idempotency-Key required. |
| Ventilator assign/release | Lock ventilator and stay; check facility, patient, active assignment and capability; mutate plus audit atomically. | Idempotency-Key required. |
| Team assignment/handover acknowledgement | Lock stay and relevant assignment/handover rows; close prior interval and add/acknowledge atomically. | expectedVersion for roster/state update; key for retryable assignment/ack command. |
| Monitoring, assessment, fluid, round, event, handover, ventilator settings/events | Append record and audit atomically; never overwrite finalized values. | Require stable event ID or Idempotency-Key on retryable append writes. A reused key with same hash returns original resource; different hash returns 409. |
| GET/list/detail | Read-only tenant-scoped query, deterministic pagination and ordering. | No mutation key. |

Use version integer compare-and-swap on icu_stays and any independently mutable placement/configuration resource. updated_at alone is not concurrency control. Return 409 for a stale expected version, occupied resource, or same key with a different request. If a shared-domain service cannot accept the caller's transaction client, refactor its transaction-aware boundary before cross-domain orchestration; avoid partial commits.

## 7. Clinical immutability, correction, and audit

Clinical records are retained. Monitoring snapshots, finalized assessments, fluids, ventilator settings, rounds, clinical events, handovers, and discharge summaries are never silently edited or physically deleted. Draft editing is allowed only if persisted draft behavior is approved; otherwise submit an assessment as a finalized append. Corrections create a new linked record with reason and authenticated actor/time, retaining the original and a navigable correction chain. Void/reversal is an explicit append-only clinical event, not DELETE. A terminal stay is read-only except for separately authorized amendment records.

Use the existing audit writer. For each mutation call writeAuditEvent(client, ...) with authenticated authUserId, organizationId, stable requestId/idempotency correlation, entity/stay identity, patient/encounter where relevant, and minimal before/after values. The writer resolves auth user to an HMS app_user joined to same-organization staff, but its current LIMIT 1 lookup does not prove uniqueness. Implementation must fail closed unless exactly one eligible staff mapping is established in the same transaction (or enforce and verify an equivalent unique identity invariant). Populate app_user-typed actor columns with app_users.id and staff-typed actor columns with staff.id. Do not copy full PHI unnecessarily and do not create a second audit log.

Audit at minimum: stay create/accept/cancel/transition; general admission link; unit/bed assignment/release/transfer; team assignment; monitoring/assessment/fluid/round/event creation and correction; escalation acknowledgement/resolution; handover/acknowledgement; ventilator assignment/settings/event/release; patient transfer; discharge/step-down/death; and shared admission closure when invoked. Every application-authored staff field is derived server-side. Client may request an assignee where allowed, but the service validates that staff member's organization, facility, active dates, and role; authored-by fields are never accepted from the client.

## 8. Permission plan

Reuse the existing domain-specific permission codes:

- icu_admissions.read/create/update for census, stay intake, accept, lifecycle and disposition commands.
- icu_beds.read/create/update for unit/bed overlay configuration, placement and transfer.
- icu_monitoring.read/create/update for monitoring and permitted corrections.
- icu_care.read/create/update for assessments, fluids, rounds, events, handovers, ventilator/respiratory care and summaries.
- When invoking shared domains, also require their existing admission, patient-transfer, medication, nursing, laboratory, radiology, procedure, and billing permissions as applicable.

The generic icu.read/create/update constants exist but the current ICU controllers use the four domain groups above. Use one of these existing groups per operation and do not grant anything automatically. Existing role grants were not verified. Security owner approval is required to decide whether the broad ICU_CARE group is sufficient or whether least privilege requires new discharge, ventilator, or history permissions. Add only a permission that is necessary to separate access safely; do not rename codes or seed grants in this plan.

## 9. API implementation plan

All routes require authentication, organization context and endpoint permission. All child queries are bound to the path stayId and child ID. Body patient_id, encounter_id, icu_stay_id, organization_id, or actor fields cannot override the loaded parent. Use existing Zod conventions, bounded pagination, deterministic ordering, stable response envelopes, and opaque not-found behavior for out-of-scope resources.

| Canonical route | Tables / operation | Permission | Transaction, actor, audit, retry/version |
|---|---|---|---|
| GET /api/v1/icu/units | Read icu_units scoped to organization/facility; optionally include bed capability and derived occupancy. | icu_beds.read | Read-only. |
| GET, POST /api/v1/icu/stays | Paginated census; create planned/awaiting stay linked to existing patient/encounter and admission policy. | read / icu_admissions.create | POST transaction; actor from authenticated principal; audit; Idempotency-Key. |
| GET, PATCH /api/v1/icu/stays/[stayId] | Detail; PATCH only approved non-lifecycle administrative fields. | read / icu_admissions.update | Scoped stay first; PATCH expectedVersion, audit. Lifecycle uses action endpoints. |
| POST /api/v1/icu/stays/[stayId]/accept | Accept handover/admission and record placement/responsibility. | icu_admissions.update plus shared admission/transfer permission when used | One transaction; server actor; audit; Idempotency-Key and expectedVersion. |
| POST /api/v1/icu/stays/[stayId]/bed | Assign, transfer, or release ICU bed; only ICU bed ID and reason are client inputs. | icu_beds.update | Lock stay/source/destination; one transaction; audit; key and expectedVersion. |
| GET, POST /api/v1/icu/stays/[stayId]/monitoring | Read/append icu_monitoring_records. | read / icu_monitoring.create | Child parent binding; actor derived; append and audit atomic; stable event ID/key on retry. |
| GET, POST /api/v1/icu/stays/[stayId]/assessments | Read/append icu_assessments; explicit finalize/correction action if the approved draft model needs it. | read / icu_care.create or update for correction | Append and audit atomic; drafts/finalization and correction rights need clinical approval; expectedVersion only for persisted draft edits. |
| GET, POST /api/v1/icu/stays/[stayId]/fluids | Read/append icu_fluid_records, including linked corrections/reversals. | read / icu_care.create | Append and audit atomic; approved units/categories; stable event ID/key. |
| GET, POST /api/v1/icu/stays/[stayId]/rounds | Read/append icu_rounds. | read / icu_care.create | Append and audit atomic; actor server-derived. |
| GET, POST /api/v1/icu/stays/[stayId]/events | Read/append icu_clinical_events; separate acknowledge/resolve action as approved. | read / icu_care.create or update | Transaction and audit; use key on retryable create/ack. |
| GET, POST /api/v1/icu/stays/[stayId]/handovers | Read/create icu_handovers; acknowledge with explicit action. | read / icu_care.create or update | Sender is auth-derived; receiver/assignee validated; audit and idempotency for acknowledgement. |
| GET, POST /api/v1/icu/stays/[stayId]/ventilator-assignments | Read/assign/release ventilator_assignments. Settings/events are nested below a scoped assignment. | icu_care read/create/update plus shared asset permission if applicable | Lock stay/device; transaction, audit, Idempotency-Key; enforce active-device unique guard. |
| GET, POST /api/v1/icu/stays/[stayId]/ventilator-assignments/[assignmentId]/settings | Read/append ventilator_settings. | icu_care.read/create | Verify assignment belongs to path stay; append/audit atomic; correction linkage only if approved. |
| GET, POST /api/v1/icu/stays/[stayId]/ventilator-assignments/[assignmentId]/events | Read/append ventilator_events. | icu_care.read/create | Verify assignment parent; append/audit atomic. |
| POST /api/v1/icu/stays/[stayId]/transfer | Orchestrate existing patient_transfers and ICU stay/bed/handover. | icu_admissions.update, icu_beds.update, and shared patient-transfer permission | Single transaction only if shared service accepts same client; idempotency and expectedVersion required. |
| POST /api/v1/icu/stays/[stayId]/discharge | Step-down, hospital discharge, transfer completion or death under approved semantics; write icu_discharge_summaries. | icu_admissions.update plus shared discharge/admission permission when leaving hospital | Lock stay/bed/device; atomic summary, status, release, shared action and audit; key and expectedVersion required. |

Return 401 unauthenticated, 403 missing permission, 404 out-of-scope or nested-parent mismatch, 409 stale version/occupied resource/idempotency conflict, 422 invalid transition or clinical validation, and 400 malformed input. Do not return raw SQL or out-of-tenant record details.

### Unit/bed configuration route boundary

The proposed canonical route list exposes unit reads and stay placement but does not define a new unit/bed administration API. The current /api/v1/icu-beds wrapper writes generic physical beds, so it cannot be retained as-is. During compatibility, it may adapt only ICU overlay operations against an already-existing shared physical bed; it must never create a duplicate physical bed. Unit configuration must remain on an approved administrative/deployment path unless the project owner explicitly adds a scoped unit/overlay administration route. Resolve this boundary before UI/configuration work.

## 10. Legacy wrapper cutover

The read-only mapping snapshot is clear, but repeat it before cutover and preserve any records written since that audit.

| Existing route family | Current persistence | Planned transition | Shared route that remains authoritative |
|---|---|---|---|
| /api/v1/icu-admissions and detail | admissions with ICU metadata | Compatibility adapter to stay create/read/update commands, invoking shared admissions only when policy requires. Deprecate after clients move. Never create an ICU-specific duplicate hospital admission. | /api/v1/admissions remains general hospital-admission API. |
| /api/v1/icu-beds and detail | physical beds under ICU wards | Temporary adapter only for ICU overlay/configuration referencing an existing beds row. Stop creating physical beds through this wrapper; deprecate after clients use canonical ICU placement/configuration. | /api/v1/beds remains physical-bed API; /bed-assignments remains shared admission placement. |
| /api/v1/icu-monitoring and detail | observations with ICU category/metadata | Adapter to icu_monitoring_records after explicit DTO mapping; do not dual-write. Preserve general observations route. Deprecate after clients move. | /api/v1/observations remains general coded/shared observations. |
| /api/v1/icu-care and detail | care_plans with ICU metadata | No single safe one-to-one mapping: split into assessments, fluids, rounds, events, handovers, summaries, and other appropriate stay endpoints. Adapter only for payloads with an unambiguous target; otherwise deprecate after clients move. | /api/v1/care-plans remains longitudinal/general care plans. |

The exact adapter response shape and deprecation window require project-owner approval. Do not dual-write, silently reclassify, or physically delete old generic rows.

## 11. Reuse of shared integrations

Reuse shared patient and encounter reads; admissions for hospital admission; beds for physical bed inventory; patient_transfers and handovers for inter-unit/facility movement; nursing for nursing assessment/tasks/handovers; medication request/administration services; laboratory orders/results; imaging orders/reports and critical-result notification; procedures and theatre sessions; billing; assets and maintenance; and the audit writer. ICU owns only its stay-linked, ICU-specific snapshot/assessment/fluid/round/event/ventilator placement and handover context. Integrate by linking existing IDs and transaction-aware services; do not copy another module's clinical record into an ICU-specific duplicate.

## 12. Test plan (planned; not run)

- Migration: disposable full-schema application, apply exactly one additive migration; verify new columns/constraints/indexes/functions, checksums, rollback-on-failure, and unchanged 15-table baseline definitions outside approved deltas.
- Repository: scope every query to organization/facility; nested child ID must match stay; patient, encounter, admission, unit, physical bed, staff, asset and ventilator mismatches fail closed.
- Service: happy path for planned -> awaiting_admission -> admitted -> active; invalid transition matrix; cancellation boundary; same-stay unit move; readmission creates a new stay; terminal stays immutable.
- Bed concurrency: two simultaneous placements for one bed; one stay racing for two beds; source/destination lock order; unavailable bed; facility/unit mismatch; both DB uniqueness and API conflict response.
- Ventilator concurrency: concurrent assignment of one device; incompatible facility/asset; release then reassignment; multiple device policy for one stay only after approval.
- Tenant security: all three organizations, cross-organization and cross-facility reads/writes, patient/encounter mismatch, facility/organization mismatch, staff outside organization, opaque 404 parent mismatch, and no reliance on RLS.
- Permissions: each route's read/create/update gate, shared-domain permission checks, no automatic role grant, no leaking through hidden UI actions.
- Idempotency: duplicate same key/request returns original result, same key/different request is 409, concurrent duplicate commands create one stay/assignment/disposition, append stable event ID duplicate rejection.
- Version/concurrency: stale expectedVersion fails with 409; simultaneous state/placement updates serialize; updated_at alone cannot pass the test.
- Clinical integrity/history: finalized monitoring/assessment/fluid/settings cannot update/delete; corrected records retain originals/reasons/actor and valid links; handover/round/event immutability; state-specific required fields after approval.
- Actor/audit: spoofed actor IDs are ignored/rejected; app_user-to-staff mapping is unique and same organization; audit row is committed with mutation or both roll back; audit captures minimal old/new values, actor, entity, reason and request correlation.
- Shared integration/workflow: Emergency-to-ICU, ward-to-ICU, ICU-to-ward, temporary theatre trip, cross-facility transfer, discharge/step-down, death, admission close only when leaving hospital, lab/radiology/procedure/medication links, and synthetic-data end-to-end workflow.
- Legacy cutover: repeat aggregate inventory; if any new generic ICU rows exist, stop cutover until an approved mapping/preservation plan covers them.
- UI/browser: role-scoped census, unit/bed board, patient/stay context, care team, monitoring, assessments, rounds, I/O, medication, labs, imaging, procedures, ventilator, events, handover, transfer/discharge, terminal read-only correction chain, pagination and error states.

## 13. UI/workspace plan

Build an authenticated ICU workspace without changing navigation in this plan: organization/facility scoped census; unit selector and bed board; patient/stay summary; attending and time-bounded care team; monitoring trend and any approved due-reading state; assessments; rounds; intake/output; shared medication administration; laboratory, radiology and procedures; ventilator and device details; escalation/events; handover; transfer; discharge/death. Each observation-like value must show source and timestamp. ICU monitoring and shared observations are not shown as duplicate measurements. Terminal stays are read-only except for authorized correction history. Enforce permissions in APIs whether or not controls are hidden.

## 14. Migration and implementation order

1. Resolve only the project/security and clinical approvals listed in section 16. Confirm unit/bed administration ownership and route deprecation window.
2. Before any migration, make a fresh identity-checked, read-only aggregate scan of generic ICU markers and the current ICU tables. Validate parent-key uniqueness and all existing relationship anomalies without exporting patient details. The 2026-10-02 zero-count result is a snapshot, not a permanent guarantee.
3. Finalize the minimal additive DDL: candidate supporting unique keys/composite FKs and join-based consistency triggers; version; open occupancy/device unique indexes; correction links; care-team and idempotency relations only if no shared equivalent exists; approved checks. Review lock/scan impact and provide a separate migration rollback/recovery plan.
4. Add one new forward-only transaction-wrapped migration with dependencies ordered parent keys -> ICU constraints/triggers/indexes -> new support relations. Do not edit or replay historical migrations. Do not create data backfill unless a new preflight finds records and a separately approved mapping plan is completed.
5. Apply and verify only in a disposable HMS environment through the current runner. Verify migration checksum/ledger behavior, tenant constraints, occupancy guards, audit atomicity, and application-schema fingerprint comparison under the already approved fingerprint scope. No baseline/fingerprint/runner changes are in this plan.
6. Implement transaction-aware repositories and services on dedicated ICU tables, shared-domain adapters, expectedVersion, idempotency, actor resolution, audit writer, immutable correction chains, and tenant scope.
7. Implement canonical APIs and required shared permissions. Do not create grants. Keep legacy wrappers as explicitly scoped adapters during the approved compatibility window; no dual writes.
8. Add and run repository, service, API, security, concurrency, audit, history, idempotency, migration, and synthetic workflow tests in disposable environments.
9. Build and verify the ICU UI without navigation edits. Navigation requires a separate approval.
10. Repeat the legacy aggregate scan; perform a reviewed API cutover; observe API and data integrity; deprecate wrappers only after client migration and owner approval.
11. Use protected release approval and post-deployment read-only verification. No remote application or production cutover is authorized by this plan.

## 15. Explicit non-goals

This plan does not change RLS, navigation, Emergency/Triage, migration baseline, migration runner, schema fingerprint architecture, historical migrations, or shared patient/encounter/admission ownership. It does not start ICU implementation, create a migration, modify permissions/grants, connect to a database, or run tests.

## 16. Exact decisions that still block implementation

These are pending items already named in the persistence specification, not new requirements invented by this plan.

### Project owner / security / database approval

- Approve wrapper cutover, historical metadata mapping/no-delete policy, and the compatibility/deprecation window for the four current ICU route families. Resolve the unit/bed configuration boundary as part of this route decision: the proposed canonical route list has unit reads but no administration route, and the old ICU-beds wrapper cannot keep creating physical beds.
- Approve the composite tenant constraint strategy after parent-key and existing-data compatibility review while RLS remains disabled.
- Decide whether current ICU permission groups provide sufficient least privilege or whether discharge, ventilator, or history permissions are needed. Existing role grants are unverified; do not grant automatically.
- Decide whether a shared idempotency or stay-assignment facility exists and should be reused; otherwise approve the minimal ICU-owned support relations in the proposed schema matrix.

### Clinical workflow approval

- Approve lifecycle names and transitions, especially admitted versus active, cancellation boundary, meaning of transferred, and that observation is not a stay state.
- Approve general-admission requirements for ICU activation, Emergency/ED intake, sequential readmission, and same-stay ICU-unit moves.
- Approve bed readiness/occupancy statuses and theatre bed-hold behavior.
- Approve monitoring cadence, required measurements, alert thresholds, escalation/rapid-response acknowledgement, and whether monitor values ever project to general observations.
- Approve assessment draft/finalization/amendment rules and medical-versus-nursing ownership.
- Approve fluid categories, units/conversions, shift/day balance boundaries, and correction permissions.
- Approve ventilator correction rules, device carry during transport, care-team roles/intervals, and who can assign/finalize.
- Approve ward/theatre/facility transfer semantics, ICU versus hospital discharge, death documentation, required handover fields, and discharge-summary requirements.

No migration should be written or applied until those decisions are recorded and database/security and clinical owners review the final additive DDL. The legacy-data gate is clear for the audited snapshot, but a new pre-cutover scan remains mandatory.

## 17. Final implementation checklist

### REQUIRED BEFORE MIGRATION

- Record the project/security and clinical approvals in section 16.
- Re-run read-only legacy ICU inventory and check all parent-key/data compatibility.
- Review exact composite-key and trigger design, including physical-bed relocation integrity.
- Decide whether shared idempotency/team-assignment facilities exist; approve minimal support relations otherwise.
- Approve unit/bed configuration ownership and wrapper compatibility/deprecation window.
- Review additive DDL, expected lock behavior, rollback and disposable replay.

### REQUIRED IN MIGRATION

- Add approved composite keys/FKs and join-based same-facility/organization enforcement.
- Add version/CAS support and approved lifecycle/field constraints.
- Add unique open ICU bed assignment per bed and per stay; unique open ventilator assignment per device.
- Add approved immutable-record correction links and minimal care-team/idempotency relations if no shared equivalent exists.
- Preserve all existing data; no backfill unless separately approved and required by a fresh scan.

### REQUIRED IN BACKEND

- Stay-centered repositories/services, organization/facility scoping, nested route binding, server-derived actors, transaction-aware shared integrations, audit writer, idempotency, locking, expected-version checks, lifecycle guards, append-only corrections and permission checks.
- Adapters for legacy routes with no dual write and explicit deprecation behavior.

### REQUIRED IN TESTS

- Disposable migration/replay, tenant/facility integrity, permissions, workflow, conflicts/concurrency, idempotency, actor spoofing, audit atomicity, immutability/correction, all transfer/disposition cases, and synthetic end-to-end/browser checks.

### REQUIRED IN UI

- ICU census/unit/bed board and stay-centered clinical workspace with shared data links, scoped controls, correction history, and terminal read-only behavior. No navigation changes without separate approval.

### REQUIRED BEFORE REMOTE CUTOVER

- Fresh legacy data scan; owner-approved adapter/deprecation plan; verified migration and synthetic workflow tests; approved permissions with no automatic grants; backup/recovery and release plan; independent database/security and clinical sign-off; staged monitoring and read-only post-cutover checks.

## 18. Safety record and final status

This task used local report/source inspection only. No database connection was made and no SQL was executed; database writes, migrations, permission changes/grants, RLS changes, source changes, navigation changes, Emergency/Triage changes, baseline/fingerprint changes, and tests run are all zero. Only the planning report pair is created.

**FINAL STATUS: REQUIRES_FURTHER_ARCHITECTURE_REVIEW**

The plan identifies the changes and implementation sequence. Implementation remains blocked by the exact project/security and clinical approvals in section 16; those were explicitly pending in the source persistence specification. No ICU implementation has begun.



