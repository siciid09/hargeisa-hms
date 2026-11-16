# ICU / Critical Care Architecture & Approval Decision Record

**Record status: ALL_OWNER_APPROVALS_RECORDED_IMPLEMENTATION_NOT_AUTHORIZED**  
**Project/Security/Database decisions A–F: APPROVED**  
**Technical pre-migration gate: PASSED**  
**Clinical decisions A–O: APPROVED**  
**ICU implementation authorized: NO**

## 1. Update and authority

This record contains explicit Project/Security/Database approval for decisions A–F and explicit Clinical Owner approval for decisions A–O, supplied in user instructions dated 2026-10-02. It preserves prior technical evidence. The clean-install approval remains scoped to clean-install migration infrastructure. ICU implementation remains unauthorized.

The prior record status was `APPROVAL_RECORD_READY`, with all owner and clinical decisions pending. This update supersedes that decision status only; the cited audit and technical reports are unchanged.

Owner approval source: explicit user instruction stating authority as Project Owner, Database Owner, and Security Owner. Individual names were not supplied. Approval date recorded from the project date: 2026-10-02.

## 2. Settled architecture boundaries

- `hms.icu_stays` is the ICU workflow root. Dedicated ICU and ventilator tables own ICU-specific state.
- Shared HMS domains remain authoritative for shared patient, encounter, hospital admission, physical-bed, medication, nursing, laboratory, radiology, procedure, transfer, billing, asset, and audit concepts.
- Do not dual-write ICU state to generic and dedicated tables. Preserve generic historical rows; do not silently reclassify or delete them.
- RLS remains disabled. Tenant safety must come from scoped services and approved relational integrity controls.
- Navigation remains frozen. Emergency/Triage remains unchanged.
- The pinned baseline and fingerprint architecture remain unchanged. The clean-install infrastructure is already established and remains unchanged for ICU; do not modify the runner for ICU absent a concrete, reviewed requirement.
- Use `src/modules/audit/audit.writer.ts` and `writeAuditEvent(client, event)` inside the same transaction as the ICU mutation. Do not use the separate-transaction audit helper for atomic ICU operations.
- No automatic ICU permission grants. Existing role grants were not verified and remain a separate deployment review.

## 3. Project / Security / Database decisions A–F

All six decisions below are **APPROVED**, based on the explicit owner approval above. Approval is limited to the stated architecture; exact DDL and implementation still require technical review.

| ID | Approved decision | Implementation consequence | Approval record |
|---|---|---|---|
| A. Wrapper cutover | Use compatibility adapters first; no dual writes. The four existing ICU route families may remain adapters during migration. Adapters write only to the canonical dedicated ICU model. Define client migration criteria before deprecation; preserve response contracts and document adapter behavior/deprecation criteria. `/api/v1/icu-beds` must never create duplicate physical beds. | Map only semantically clear operations. If an old payload cannot map unambiguously, do not write it into an arbitrary ICU table. | APPROVED by Project Owner, Database Owner, and Security Owner; 2026-10-02. |
| B. Tenant integrity | Keep RLS disabled. Use composite parent keys/FKs where appropriate and constraint triggers plus service validation where FKs cannot express joined organization/facility/patient/encounter/stay/unit/bed/staff/ventilator consistency. Do not weaken isolation to simplify DDL. | Scope all reads/writes to authenticated organization/facility and bind every nested child to its stay. Review exact constraints and triggers before migration. | APPROVED by Project Owner, Database Owner, and Security Owner; 2026-10-02. |
| C. Permissions | Reuse `icu_admissions.read/create/update`, `icu_beds.read/create/update`, `icu_monitoring.read/create/update`, and `icu_care.read/create/update`. Do not automatically grant them or invent broad permissions. A least-privilege finding that requires a new namespace becomes a separate approval item before any grant. | Reuse shared-domain permissions when invoking shared services. No role grant is part of the ICU migration. | APPROVED by Project Owner, Database Owner, and Security Owner; 2026-10-02. |
| D. Idempotency | No shared HMS idempotency facility was found. Create the minimal ICU-specific `hms.icu_action_requests` store with idempotency key, authenticated tenant binding, action/type, request fingerprint/hash, status, replayable outcome, timestamps, and appropriate uniqueness. Same key/hash returns the prior outcome; same key/different hash returns conflict. Do not build a generic framework. | Persist the request outcome atomically with the clinical operation; do not treat this table as an audit log. | APPROVED by Project Owner, Database Owner, and Security Owner; 2026-10-02. |
| E. Stay-specific care-team history | Create `hms.icu_stay_staff_assignments`, time-bounded and stay-specific, recording staff, role, effective interval, assigning actor, and relevant lifecycle information. Eligibility requires an active same-organization staff mapping. Care-team assignment is distinct from authorship. | Resolve authored actor from the authenticated principal; validate assignees independently. Exact clinical roles and eligibility vocabulary remain subject to clinical approval. | APPROVED by Project Owner, Database Owner, and Security Owner; 2026-10-02. |
| F. Unit/bed configuration | `hms.beds` remains physical-bed authority; `hms.icu_beds` remains ICU overlay/configuration; `hms.icu_bed_assignments` remains ICU occupancy history/authority. Do not create another physical-bed model. Keep ICU bed configuration tied to the correct facility/unit. | The `/icu-beds` compatibility route cannot create a physical bed and may only map overlay/configuration against an existing physical bed. | APPROVED by Project Owner, Database Owner, and Security Owner; 2026-10-02. |

## 4. Clinical decisions A–O

All decisions below are **APPROVED** by the authorized clinical owner. Approval date: **2026-10-02**. The owner is recorded as supplied; no personal name was provided. This approval does not authorize ICU implementation. Values intentionally left unspecified remain deferred for explicit clinical configuration and must not be guessed or hardcoded.

| ID / topic | Approved V1 rule | Status | Clinical owner | Approval date | Implementation consequence |
|---|---|---|---|---|---|
| A. ICU lifecycle | Use planned, awaiting_admission, admitted, active, discharge_pending, transferred, discharged, deceased, and cancelled; enforce explicit transition guards. Observation is not an ICU-stay state. | APPROVED | Authorized Clinical Owner | 2026-10-02 | Use this state vocabulary and explicit guarded transitions; represent observation through its unit/admission classification. |
| B. Observation | Observation is not an ICU-stay lifecycle state. If an observation service/unit is required, represent it through the appropriate approved unit/admission classification. | APPROVED | Authorized Clinical Owner | 2026-10-02 | Do not add observation as a stay status. |
| C. Terminal states | Terminal ICU states cannot be reopened. A later ICU admission/readmission creates a new ICU stay. | APPROVED | Authorized Clinical Owner | 2026-10-02 | Block terminal-state reopening; create a new stay for readmission. |
| D. Readmission | A later ICU admission creates a new stay linked to the appropriate patient, encounter, and general hospital admission. Do not duplicate patient, encounter, or hospital admission records. | APPROVED | Authorized Clinical Owner | 2026-10-02 | Link to shared entities and create only a new ICU stay. |
| E. Same-facility unit move | Moving between ICU units within the same facility keeps the same ICU stay. Close the source bed-assignment interval and create the destination assignment in one transaction; preserve assignment history. | APPROVED | Authorized Clinical Owner | 2026-10-02 | Perform an atomic assignment change without creating another stay. |
| F. Temporary theatre transfer | A temporary operating-theatre/procedure transfer does not automatically terminate the ICU stay. The stay remains the clinical episode; represent bed hold/release and return explicitly and transactionally. Do not create another stay for the temporary transfer. | APPROVED | Authorized Clinical Owner | 2026-10-02 | Model temporary departure/return on the same stay and retain placement history. |
| G. ICU-to-ward transfer | ICU-to-ward transfer ends the ICU placement/stay according to the approved lifecycle transition. The hospital admission may remain active. Release the ICU bed assignment transactionally and preserve transfer/handover history. | APPROVED | Authorized Clinical Owner | 2026-10-02 | Close ICU placement atomically without automatically closing the hospital admission. |
| H. ICU discharge/death | Discharge closes appropriate ICU placement/resources and creates/finalizes the required ICU discharge summary. Close the hospital admission only when the patient leaves hospital. Death closes ICU resources under the terminal transition, preserves mortality documentation, and uses the existing shared hospital death/admission workflow where applicable; do not duplicate it. | APPROVED | Authorized Clinical Owner | 2026-10-02 | Coordinate ICU summary/resources and shared hospital disposition in one workflow. |
| I. Bed occupancy | Active hms.icu_bed_assignments are authoritative. Enforce at most one open assignment per ICU bed and per ICU stay. Derive occupied status from active assignment. Use shared hms.beds plus the hms.icu_beds overlay. | APPROVED | Authorized Clinical Owner | 2026-10-02 | Enforce assignment uniqueness and derive occupancy; retain the shared physical-bed model. |
| J. Monitoring | Store ICU monitoring in the dedicated model as append-only clinical records. Do not write the same ICU vital event to generic observations. General observations remain authoritative for general/non-ICU observations. Record the authenticated actor. Cadence and required measurements are configurable/validated according to the approved workflow. Do not invent alert thresholds; unspecified alert values remain deferred configuration. | APPROVED | Authorized Clinical Owner | 2026-10-02 | Implement persistence/API structure without guessed thresholds; require explicit configuration before enabling threshold behavior. |
| K. Assessments | Support draft, finalized, and amendment/correction. Finalized assessments are immutable; corrections are append-only linked records with actor, timestamp, and reason. Medical/critical-care assessments remain separate from nursing-owned assessments. | APPROVED | Authorized Clinical Owner | 2026-10-02 | Preserve finalized records and correction chain; do not duplicate nursing assessment authority. |
| L. Fluids | Use the dedicated ICU fluid model. Record intake/output category, quantity, unit, timestamp, authenticated actor, and stay context. Do not silently convert units without an explicit conversion rule. Corrections/voids preserve history. Do not duplicate non-ICU nursing fluid records. | APPROVED | Authorized Clinical Owner | 2026-10-02 | Validate explicit units/rules and use append-only corrections without mirrored nursing rows. |
| M. Ventilator | Assignment is transactional and separate from the shared asset master; do not assume one ventilator per stay. Assignments/settings/events preserve history; corrections are append-only and linked. Theatre/transfer movement preserves assignment history and device identity. Shared assets remain asset authority; ventilator tables own ICU workflow state. | APPROVED | Authorized Clinical Owner | 2026-10-02 | Keep device master and ICU workflow separate; retain linked correction and movement history. |
| N. Care team | Use time-bounded ICU stay assignments recording stay, staff, clinical role, effective start/end, assigning actor, reason/context, and creation time. Eligibility requires an active same-organization staff mapping. Assignment is distinct from authorship; actor is server-resolved. Use approved role vocabulary; do not accept arbitrary client strings. | APPROVED | Authorized Clinical Owner | 2026-10-02 | Validate assignment eligibility and controlled role values separately from actor attribution. |
| O. Transfer/discharge/death/handover | Preserve explicit history and actor attribution. Handover identifies stay and transferring/receiving context. Discharge carries the approved summary and disposition. Death preserves mortality documentation and uses shared hospital workflow where applicable. Transfers identify destination and preserve source/destination history. Mutations are auditable in the same transaction. | APPROVED | Authorized Clinical Owner | 2026-10-02 | Implement disposition and handover payloads with transactional history/audit and shared-domain reuse. |

### Clinical configuration values intentionally left unspecified

- No medical alert thresholds, drug/treatment protocols, staffing ratios, or clinical guidelines are approved by this record.
- Monitoring cadence and required measurements must be represented as validated/configurable workflow data; no threshold behavior may be enabled until values are explicitly configured and approved.
- Care-team role vocabulary must come from an approved project/clinical vocabulary; do not invent arbitrary role strings.
- Fluid conversion rules must be explicit before conversion is performed. Do not silently convert units.

## 5. Technical gate and retained requirements

**Technical pre-migration gate: PASSED**, per `tests/reports/icu-critical-care-technical-pre-migration-validation-2026-10-02.md`. The validation reported PostgreSQL compatibility, candidate parent-tuple uniqueness, zero rows in the 15 dedicated ICU/ventilator tables at that capture, runner/checksum readiness, and same-transaction audit-writer feasibility. These results are time-bounded and do not replace implementation tests or the pre-cutover checks below.

The legacy mapping report and technical validation found zero generic ICU candidates in the four audited tables at their snapshots. Repeat the aggregate scan immediately before cutover. Recheck parent-key uniqueness and relationship integrity, review exact composite FKs and constraint triggers, partial unique indexes, lock ordering, transaction rollback, and recovery strategy. Verify authenticated user → exactly one eligible same-organization staff mapping for each ICU mutation. Use `writeAuditEvent(client, event)` with the same transaction client. Use expected-version/CAS and return 409 for stale mutations; use `Idempotency-Key` for approved retryable commands; derive actors server-side. Finalized records remain immutable; corrections are linked append-only records.

The established runner is transactional, so `CREATE INDEX CONCURRENTLY` is prohibited in the ICU migration. The final DDL review must name the transaction-compatible index strategy and expected lock behavior. An ICU-specific migration/replay and application test suite remain future gates; the technical pre-migration result does not claim those have run.

## 6. Clean-install and migration boundary

The clean-install infrastructure is approved and ready. The user-confirmed clean-install replay passed for the chain: approved baseline → separately versioned synthetic RBAC prerequisite seed → existing Emergency/Triage RBAC migration → existing Emergency/Triage workflow migration. Preserve that chain and the existing-target adoption semantics. Do not rerun or change the Emergency/Triage RBAC SQL on an existing target; do not change the baseline fingerprint. No production migration is authorized during ICU implementation or disposable replay.

After clinical decisions are recorded and final DDL is reviewed, the ICU scope is one new additive migration through the established runner. It may contain only approved tenant/relationship integrity, parent composite uniqueness, composite FKs, required relationship constraint triggers, stay version/CAS support, open bed-assignment uniqueness per bed and stay, open ventilator-assignment uniqueness, correction/history links, `icu_action_requests`, `icu_stay_staff_assignments`, and clinical/lifecycle constraints explicitly approved by the clinical owner. No RLS, navigation, Emergency/Triage change, generic units table, duplicate physical beds, unrelated cleanup, automatic grants, or historical backfill is included. Backfill requires a fresh scan finding records and a separate approved mapping decision.

The final ICU migration must be replayed twice deterministically in newly verified disposable targets from the full clean-install chain. Verify migration checksum/ledger, schema fingerprint, constraints, tenant relationships, and synthetic workflow cases. Keep disposable provisioning outside the migration runner. Do not modify the clean-install runner, baseline, fingerprint, or Emergency/Triage migrations for ICU absent a separately reviewed concrete requirement.

## 7. Implementation scope after the clinical gate

- **Backend:** stay-centered repositories/services over dedicated ICU tables; shared-domain calls for shared concepts; organization/facility scope and nested-parent binding; unique server-derived actor resolution; audit in the same transaction; transaction-aware shared integrations; expected-version/CAS; idempotency; row/resource locking; lifecycle guards; immutable correction chains.
- **API:** canonical unit/stay census and detail, stay create/update/accept, ICU bed placement/transfer/release, monitoring, assessments, fluids, rounds, clinical events, handovers, ventilator assignments/settings/events, transfer, and discharge actions. Use the approved existing ICU namespaces and shared-domain permissions as needed; no grants. Preserve the four wrappers as documented adapters during the approved period, with no dual writes or silent response-contract changes.
- **UI:** authenticated organization/facility-scoped ICU census, unit/bed board, stay summary, care team, monitoring, assessments, rounds, intake/output, shared medication/lab/radiology/procedure links, ventilator/device state, events/escalation, handover, transfer/discharge, and correction history. Navigation remains frozen.
- **Tests:** migration/replay; repository/service/API behavior; all three organizations and cross-organization/facility rejection; parent binding and relational mismatches; permission checks/no automatic grants; lifecycle and disposition; bed/ventilator concurrency; idempotency and stale versions; actor spoofing and unique same-org staff mapping; audit atomicity; immutability/correction; shared integrations; legacy cutover; synthetic end-to-end and browser checks.

## 8. Status and remaining blockers

| Gate / decision set | Current status | Remaining requirement |
|---|---|---|
| Project/Security/Database A–F | **APPROVED** | No further A–F approval is required within this decision scope. A new permission namespace/grant remains separately reviewed if least-privilege analysis requires it. |
| Clinical A–O | **APPROVED** | Authorized Clinical Owner approved A–O on 2026-10-02. Unspecified clinical configuration values remain explicit configuration requirements; do not hardcode assumptions. |
| Technical pre-migration gate | **PASSED** | Retain its requirements; repeat freshness/integrity checks, complete exact DDL/lock/recovery review, and run migration-specific replay/tests before any cutover. |
| ICU implementation authorization | **FALSE** | Remains false as explicitly directed. These approvals do not authorize implementation, migration creation, database changes, permission changes, navigation, or production cutover. |

**Decision approval blocker:** none remains for A–O; clinical approval is recorded.  
**Next gate:** separate explicit authorization to begin ICU implementation. Before migration, complete the retained technical DDL, lock, rollback/recovery, fresh legacy scan, two disposable replay, and implementation-test requirements. No production migration is authorized here.

## 9. Safety record for this update

This was a local document-only update. Database connections: **0**; SQL statements: **0**; database writes: **0**; migrations created/executed: **0 / 0**; source-code changes: **0**; permission/grant changes: **0**; RLS changes: **0**; navigation changes: **0**; Emergency/Triage changes: **0**; ICU implementation changes: **0**. Only this Markdown decision record and its JSON companion were updated.

**Final status: PROJECT_SECURITY_DATABASE_AND_CLINICAL_APPROVALS_RECORDED_IMPLEMENTATION_NOT_AUTHORIZED**
