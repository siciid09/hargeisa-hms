# Quality / Patient Safety — V1 Architecture and Readiness Audit

**Repository:** D:\backup\web\hargeisa-hospital  
**Audit date:** 2026-10-04  
**Audit type:** Static architecture and repository audit only  
**Final classification:** **REQUIRES_LOCAL_POLICY**

## 1. Executive summary

The active application does not currently implement a Quality / Patient Safety workflow. The repository has no QPS API, service, validation/rules, workspace, route, navigation entry, or QPS workflow tests. The permission catalog contains five incidents.* codes, but no incident route or matching permission assignment/migration was found.

The database artifacts show older, overlapping foundations: a simple hms.incidents table and a considerably broader hms.public_reports / investigation / action / recurring-issue schema. These records are not backed by active application code in this repository. The schema artifacts are dated snapshots, so their presence does not prove which structures exist in the current target database. Before implementation, the team must inspect a specifically identified development database and reconcile legacy data and ownership. No live database was queried during this audit.

The repository already has useful infrastructure to build on: authenticated organization context, scoped RBAC, audit logging, patient/encounter/staff/facility records, reporting, and strong transaction/version/idempotency patterns in newer clinical and operational modules. Those foundations do not supply QPS confidentiality, incident transitions, severity definitions, or action verification by themselves.

A safe V1 can focus on one safety-report intake and triage path, investigation findings, assigned actions, independent verification, closure, and operational queue reporting. Keep clinical documentation and source-domain event records in their existing modules. Do not add a second audit log or a parallel incident/report model until the legacy schema and data have been reconciled.

Local policy is still needed for reportability, access and anonymity, complaint routing, investigation thresholds, severity taxonomy, closure authority, retention, committee escalation, and external reporting. Any clinical severity taxonomy also needs local clinical approval.

## 2. Existing implementation inventory

### Active application code

The repository scan found no active QPS or incident implementation in src:

- No Quality / Patient Safety module, incident controller/service/repository, QPS validation/rules, or API route.
- No quality or patient-safety page/workspace, dashboard, or navigation entry. Existing /audit and /reports pages are general facilities, not a QPS workflow.
- No complaint, grievance, public-report, investigation, CAPA, or risk-register API in the application source.
- No QPS-specific permission assignment migration or workflow tests.
- src/lib/permission-codes.ts defines incidents.read, incidents.create, incidents.update, incidents.assign, and incidents.close; no corresponding route/service use or assignment migration was found. Treat these as unused catalog entries until verified against the target RBAC database.

### Database and schema artifacts

The dated schema snapshot tests/artifacts/hms-reference-2026-10-01-schema.sql contains:

- hms.incidents: an incident number/type, free-text severity and description, facility/patient/encounter/department references, reporter/assignee users, a reported default status, one investigation summary, one corrective-action text field, and a closed timestamp.
- A broader public-report family: public_reports, categories/sources, communications, attachments, parties, investigations, actions, reviews, follow-ups, relationships, tags, and status history.
- recurring_issue_cases, recurring_issue_reports, and recurring_issue_actions, which resemble grouped/systemic issue tracking and follow-up.

For example, public_reports has patient-safety/immediate-danger flags, reporter fields and an anonymity flag; public_report_investigations has findings, root cause, contributing factors and evidence summary; action tables have owners, due/completion/verification fields. These are schema capabilities only. No active application implementation was found for them. Their definitions do not establish safe access rules or validated workflows.

The current versioned migration directory has no Quality / Patient Safety, incident, public-report, investigation, or CAPA migration. There is no dedicated QPS rules/service/controller/UI/test inventory elsewhere in the source tree. No table named complaints or grievances was found; public_reports is the closest legacy intake concept.

### Shared platform capabilities

- src/lib/auth.ts resolves authenticated users to an active organization and role through database assignments.
- src/modules/rbac provides organization and scoped permission checks.
- src/modules/audit writes and reads the existing hms.audit_logs history.
- src/modules/reports exposes permission-gated operational reports and CSV export. Its catalog contains no QPS measures.
- Newer workflows, including Medical Gas and Blood Bank, demonstrate transactions, idempotency keys, row locks, expected-version checks, actor resolution, and audit writes.

These capabilities can support a future QPS implementation, but require domain-specific access, confidentiality, and state-transition rules.

## 3. Existing database foundations

The dated schema artifact contains the following reusable structures. Confirm every item against the target database before implementation.

| Area | Existing structures | Reuse boundary |
| --- | --- | --- |
| Incident intake | hms.incidents | Legacy candidate only. It lacks an organization column, version, dedicated action history, and validated state model. |
| Patient/family/public reports | hms.public_reports and related public-report tables | Legacy intake/investigation/action candidate. organization_id and facility_id are nullable in the snapshot. No active service or access model was found. |
| Systemic/recurring issue tracking | hms.recurring_issue_cases, report links, and actions | Candidate for recurring/system-level follow-up only after ownership, tenant, data, and workflow review. |
| Patient and encounter context | hms.patients, hms.encounters, hms.admissions | Link only when relevant and authorized. Do not copy clinical records or infer harm from them. |
| Staff and organizational scope | hms.staff, hms.departments, hms.facilities, organizations and assignments | Reuse authenticated staff/org/facility references; verify cross-organization and cross-facility relationships. |
| Audit | hms.audit_logs | Reuse the existing event log; do not create a competing generic audit system. |
| Clinical and operational records | Emergency, ICU, surgery, maternity, laboratory, pharmacy, blood, nursing, equipment/maintenance and medical-gas records | Source-domain owners retain the underlying event and care documentation. QPS may reference a source record and track a separate investigation/action. |

The snapshot's hms.audit_logs records organization, user, patient/encounter references, action/entity, old/new JSON, reason, request metadata, and timestamp. It is an application audit foundation, not an incident history or a complete confidentiality policy.

The incident/public-report structures have substantial overlap but different shapes. The snapshot's incidents table is facility-scoped; public_reports allows nullable organization/facility scope and includes reporter/public-feedback fields. The legacy investigation/action tables have useful fields, but no repository workflow validates their statuses, permissions, ownership, or transitions. Do not choose a canonical model from these snapshots alone.

No quality-indicator, accreditation, quality-audit, morbidity/mortality, or QPS risk-register table was identified in the reviewed schema artifact.

## 4. Ownership boundaries

| Domain | Owns | QPS boundary |
| --- | --- | --- |
| Quality / Patient Safety | Safety-report intake, triage, investigation coordination, system findings, action tracking, independent verification, closure, operational QPS reporting | Does not become the source of clinical documentation, maintenance work orders, or HR records. |
| Clinical Records | Diagnoses, clinical notes, orders, results, treatment, encounter records | QPS links to relevant patient/encounter/source records; it does not rewrite them. |
| Nursing | Nursing assessments, observations, medication administration, handover and care plans | Nurses may report events; QPS investigates system issues while nursing owns the nursing record and clinical correction. |
| Emergency | Emergency encounters, triage and emergency events | Emergency owns the clinical episode and triage data. An incident report references them. |
| ICU | ICU stays, assessments, monitoring, rounds and clinical events | ICU owns critical-care documentation; QPS handles cross-unit review and system actions. |
| Surgery | Cases, procedures, pre-op assessments and post-op recovery | Surgery owns operative and recovery documentation; QPS records a linked safety investigation. |
| Maternity | Labor, postpartum and maternity documentation, including recorded complications | Maternity owns maternal/newborn care records; QPS owns the separate quality/safety review. |
| Laboratory | Orders, specimens, results, corrected results and critical-result workflow | Laboratory owns result quality and notification records; QPS may investigate a linked process or safety event. |
| Pharmacy | Medication orders, dispensing and administration records | Pharmacy owns medication workflow records. QPS does not create a duplicate medication record. |
| Blood Bank | Blood issue/transfusion workflow and transfusion reaction records, including reaction investigation/closure | Blood Bank owns transfusion-reaction clinical records; QPS can link and investigate wider system factors. |
| Equipment / Maintenance / Medical Gas | Assets, faults, inspection, maintenance requirements and repair disposition | These teams own technical fault and work-order resolution; QPS can track a patient-safety case and verify a separate system action. |
| HR / Staff | Employment, credentialing, staff relations and personnel records | QPS may reference the staff member involved when necessary; personnel action and confidential HR documentation stay with HR. |
| Administration | Hospital policy, governance, general patient relations, executive decisions and official submissions | Administration sets local escalation, committee, external-reporting and general-grievance ownership. |

General service complaints and safety-related complaints need a defined routing rule. A patient-safety concern may enter QPS; a non-safety grievance should go to the locally designated patient-relations/administrative owner. The repository does not establish that assignment today.

## 5. Proposed V1 workflow scope

Each entry below has one primary classification. Where policy or clinical approval is a prerequisite, it is called out in the decision.

| Item | Classification | V1 decision |
| --- | --- | --- |
| A. Safety incident reporting | **REQUIRED V1** | One attributable report intake, with patient/encounter links only when relevant. |
| B. Near-miss reporting | **REQUIRED V1** | A report type within the same intake and investigation model; do not create a separate duplicate workflow. |
| C. Adverse-event reporting | **REQUIRED V1** | Include as an event type and link to the owning clinical workflow. Any harm taxonomy requires local clinical approval. |
| D. Patient/family complaint | **OPTIONAL V1** | Include safety-related concerns or a controlled referral only. General grievance intake/ownership requires local policy and reconciliation with legacy public_reports. |
| E. Safety concern/report | **REQUIRED V1** | Include hazards and concerns even where no patient harm or care event is established. |
| F. Incident triage | **REQUIRED V1** | Assign a QPS disposition, owner and next step; define criteria locally. |
| G. Severity/classification | **REQUIRES_LOCAL_POLICY** | Do not define values in software until approved. Any clinical severity taxonomy is **REQUIRES_CLINICAL_APPROVAL**. |
| H. Investigation | **REQUIRED V1** | Bounded investigation record with scope, findings, evidence references and conclusion. |
| I. Root cause analysis | **OPTIONAL V1** | Use plain contributing-factor/root-cause findings when indicated. Do not embed a named accreditation methodology. |
| J. Corrective action | **REQUIRED V1** | Track the actions selected from findings. |
| K. Preventive action | **OPTIONAL V1** | Model as an action type when locally useful; avoid a second action subsystem. |
| L. Action assignment | **REQUIRED V1** | Assign an accountable staff member or department and due date. |
| M. Action verification | **REQUIRED V1** | Record completion evidence and a verifier decision; define independence/effectiveness criteria locally. |
| N. Closure | **REQUIRED V1** | Close only after authorized review, disposition and required actions/evidence. |
| O. Safety alerts | **DEFERRED** | Existing specialty alerts/critical-result notifications remain owned by source modules. Cross-hospital QPS alerts need policy and governance. |
| P. Quality audits | **DEFERRED** | No audit-program model or criteria identified. Application audit logs are not clinical quality audits. |
| Q. Quality indicators | **DEFERRED** | No approved definitions, denominators, ownership or validation found. |
| R. Morbidity/mortality review | **DEFERRED** | Clinical governance, case-selection and confidentiality rules are not defined here. |
| S. Committee review | **DEFERRED** | Requires local committee mandate, access and decision-record policy. |
| T. Risk register | **DEFERRED** | Distinct from incident intake; scope and scoring method are not established. |
| U. Patient safety dashboard | **REQUIRED V1** | Operational workflow dashboard only: queue, aging, assignments and outstanding actions. |
| V. External/regulatory reporting | **REQUIRES_LOCAL_POLICY** | Identify applicable authority, responsible office, trigger and deadline locally; do not infer legal duties. |

## 6. Proposed incident lifecycle

The database snapshots contain generic statuses such as reported, submitted, and open, but no active transition rules. The following is a proposed minimal V1 workflow, not a claim about existing behavior. Role names below are actor responsibilities; actual permission codes and role assignments require local policy.

| State | Meaning and allowed transition | Authorized actor | Required evidence | Terminal / correction / audit |
| --- | --- | --- | --- | --- |
| **reported** | A report has been submitted and awaits screening. Next: **triaged**. | Authenticated staff reporter; patient/family intake only through an approved channel. | Report narrative, reported/occurred time if known, source, facility and optional patient/encounter references. | Non-terminal. Preserve original submission; later corrections are reasoned amendments. Audit creator, time, tenant, source and report ID. |
| **triaged** | QPS has checked scope, urgency, duplicates/related records and assigned a disposition. Next: **under investigation**, **action required**, or **closed** with a no-action/out-of-scope/duplicate rationale. | QPS triager. | Triage decision, rationale, assigned owner, urgency/next step; severity only if approved taxonomy exists. | Non-terminal. Re-triage is an audited decision with reason. |
| **under investigation** | A named investigator is gathering and recording facts. Next: **action required** or **closed** with an approved no-action rationale. | Assigned investigator or authorized QPS investigator. | Investigation scope, investigator, dated notes/findings and evidence references; root-cause field only when indicated. | Non-terminal. Add notes/evidence as attributed entries; do not silently replace prior findings. |
| **action required** | Findings require one or more tracked actions. Next: **action completed** when all required actions are submitted complete. | QPS investigator/triager records actions; designated QPS lead approves the plan if policy requires. | Finding-to-action link, action description, accountable owner, due date and completion criteria. | Non-terminal. Changes to owner/scope/due date require an audited reason. |
| **action completed** | Owners have reported all required actions complete; independent verification is pending. Next: **verified**, or back to **action required** if evidence is inadequate or work must be redone. | Action owners submit completion; QPS verifier controls the incident transition. | Completion evidence and date for each action. | Non-terminal. Rework is not erased; retain completion and return decision in history. |
| **verified** | Required actions and evidence have been checked and accepted. Next: **closed**. | Authorized verifier, preferably not the action owner where feasible; local policy sets separation. | Verification result, verifier, date, effectiveness/acceptance rationale and no outstanding required actions. | Non-terminal until closure. Failed verification returns to **action required** with reason. |
| **closed** | Authorized QPS closure authority has accepted the disposition and record. | QPS closure authority or locally designated reviewer. | Closure summary/reason, review actor/time, final disposition and evidence that required actions are verified or that no action was required. | Terminal for normal workflow. Reopen only through a separately authorized, reasoned, version-checked action to **triaged**. Corrections append an amendment; never erase history. |

State changes, assignments, investigation edits, action completion/verification, closure and reopen must be written atomically with audit/history. A new report may be linked as a related/duplicate report after human review; duplicate content alone must not automatically merge or suppress reports.

## 7. Investigation and RCA boundary

V1 should capture investigation scope, attributed notes/findings, evidence references, conclusion and linked actions. The schema snapshots already include investigation/findings/root-cause/contributing-factor/evidence fields, plus action ownership and verification-like fields. They do not prove that records are permissioned, append-only, versioned or safe to expose.

Use a simple, locally approved investigation template. Do not require an interview-record subsystem, a fixed RCA methodology, or an accreditation framework without policy justification. Store attachments only after defining access, retention and audit behavior. Keep interviews or personnel-sensitive material out of broadly visible case summaries; HR owns employment records.

A clinical record remains the source for clinical facts and care delivered. The QPS case should reference that record and document the safety investigation and system actions, not duplicate or silently amend it.

## 8. Confidentiality and access model

Quality/safety reports can contain patient identifiers, staff identifiers, allegations, health details, evidence, witness/interview material and sensitive operational findings. The legacy public_reports shape includes reporter identity/contact, anonymity and confidentiality fields. That confirms sensitivity in the data model; it does not establish who may see those fields.

Recommended minimum access boundary for V1:

- **Create:** authenticated staff can submit a safety report; patient/family submission is available only through a locally approved intake channel. Do not accept client-supplied reporter user/staff IDs as authoritative.
- **View:** QPS staff with case access see case details. Reporters and action owners receive only the information needed for their part, subject to policy. General staff do not get a hospital-wide incident list. Management dashboards should be aggregated and de-identified by default.
- **Investigate:** assigned investigators and designated QPS roles only; access to patient/staff-linked records is separately checked.
- **Close:** designated QPS closure authority or local reviewer, not an ordinary reporter or action owner.
- **Reporter identity:** disclose only to roles with a defined need. Anonymous reporting is not enabled merely because a legacy table has an is_anonymous column. Local policy must decide if anonymous reports are accepted, who can contact the reporter, and how identity is withheld from investigators/managers while keeping a protected security audit.
- **Patient identity:** use patient/encounter references when needed; avoid duplicating names, MRNs or clinical narratives into summaries, exports and audit payloads.
- **Staff identity:** use staff references with narrow display; keep disciplinary/personnel files in HR.
- **History/audit:** preserve who read or changed sensitive QPS content if the existing audit/access-log design supports it; otherwise define this as a prerequisite. Do not copy full report narratives into general audit old/new JSON.

The repository's generic audit viewer redacts credential-like keys but is not a QPS field-level confidentiality boundary. No QPS-specific privacy rule was found. Retention, disclosure, access-review and anonymous-report handling are **REQUIRES_LOCAL_POLICY** decisions. No legal requirements are asserted by this audit.

## 9. Severity and classification decisions

The legacy incidents.severity and public_reports.severity snapshot fields are free-text; no QPS taxonomy or validated value set was found. emergency_events.severity has a different clinical-event meaning and must not be reused by assumption. Existing triage acuity and clinical outcome fields are not incident-harm classifications.

Do not invent levels or infer harm from diagnoses, admissions, ICU stays, death records, treatment changes, or other clinical data. If the facility wants a severity/harm scale, values and decision rules must be configurable and approved locally, with the clinical taxonomy marked **REQUIRES_CLINICAL_APPROVAL**. Until then, permit narrative description and an unclassified/pending-review disposition only if approved; do not force an unsupported numeric score or auto-classify.

## 10. Multi-tenant security and actor resolution

Current foundations:

- src/lib/auth.ts validates the authenticated token and resolves user, organization and role from active database assignments rather than trusting JWT metadata or browser actor values.
- RBAC authorization checks organization membership and scoped facility/department assignments.
- Medical Gas/Blood Bank workflows demonstrate facility-scoped resource lookups and server-resolved staff/user actors.

Required QPS behavior:

1. Resolve the actor from the authenticated request and active staff/user assignment. Ignore body fields that claim actor, organization, facility, reporter, investigator, verifier or closure identity.
2. Resolve organization from AuthContext. A requested organization header is only a context selector checked against a valid assignment; it does not authorize itself.
3. Check organization, facility and, when applicable, department scope on every read, write, export, attachment and history query.
4. Validate that patient, encounter, admission, staff, department and facility references all belong to the same authorized organization/facility relationship. Do not trust a valid UUID alone.
5. Restrict investigator and management access through explicit permission/assignment checks. A broad organization-level incidents.read grant must not expose every confidential case by default.
6. Reconcile legacy schema limits: in the snapshot incidents has no organization column and public_reports has nullable organization/facility columns. A facility FK or patient FK alone does not establish tenant consistency.

The five incidents.* constants are not a complete or verified access model. Do not seed or insert permissions until role mappings and row-level access boundaries are approved.

## 11. Concurrency and idempotency

The legacy snapshot has no version field on incidents, public reports, investigations or action records. A public-report status-history table exists structurally, but no repository code was found to write or enforce it. The old schemas therefore do not provide enough concurrency protection for a new workflow.

Follow patterns already used by newer workflows:

- Store a request idempotency key with actor, operation and request hash; a retry of the same request returns/reuses the same result, while a key reused with different content conflicts.
- Use expectedVersion with a conditional update and/or SELECT ... FOR UPDATE for triage, investigation, action, verification, closure and reopen mutations.
- Save the state transition, append-only domain history, audit event and idempotency result in one transaction.
- Require an expected current version for closure so a stale screen cannot close over a new finding or action.
- Give each action creation a retry-safe key. Treat semantic duplicate actions as a human review/link decision; do not auto-delete actions based on similar text.
- Record reasoned amendments and reopening events. Do not overwrite final/closed history in place.

Examples are src/modules/medical-gas/medical-gas.service.ts and src/modules/blood-workflow/blood-workflow.service.ts; these are implementation patterns, not QPS functionality already present.

## 12. Minimum V1 UI

After policy and data decisions, the minimum UI can be a direct /quality or /patient-safety route without changing navigation:

1. **Operational dashboard:** counts/aging by permitted facility and status, overdue/open actions, urgent queue requiring review.
2. **Incident queue:** scoped filters, assignment, status, age and safe de-identified list fields.
3. **Report creation:** event/source, narrative, time/location, optional linked patient/encounter, immediate-safety concern, and reporter handling per policy.
4. **Incident detail:** timeline, source links, restricted identities, triage disposition, evidence references and audit/history.
5. **Investigation workspace:** assigned investigator, scope, attributed findings and evidence.
6. **Action workspace:** owner, due date, completion evidence, verification result and rework path.
7. **Review/closure:** required evidence and outstanding-action checks, reasoned closure/reopen.
8. **History/audit:** authorized access only; distinguish domain history from general system audit.

Reuse the HMS visual system. Do not add navigation as part of the future first implementation unless separately approved.

## 13. Reporting and analytics

### Operational workflow reporting — V1

Safe workflow measures include number of reports by current workflow state, untriaged age, open-investigation age, assigned/overdue actions, verification backlog, time from report to triage, and closure throughput. Define timestamps, paused states, report filters, duplicate handling, and facility/department attribution before using them as performance measures. Exports must use QPS permissions and be audited.

### Clinical quality analytics — deferred

Do not build event rates, harm rates, comparative facility rankings, preventable-harm scores, or mortality indicators from the current data. They require approved event taxonomy, denominators, case inclusion/exclusion rules, attribution, completeness checks and clinical validation. Existing reports provide operational activity counts and some workflow timings, not validated QPS measures. No new metric should be presented as a clinical quality indicator without local definition and approval.

## 14. Existing data and migration safety

The repository contains production-backup-2026-09-27/schema.sql and data.sql. The data dump has COPY sections for hms.public_reports, hms.recurring_issue_cases, and hms.incidents; this audit did not inspect row payloads or counts. The folder is explicitly a production backup and is not treated as development/test data.

No QPS-specific test suite or incident/public-report fixture was found. The schema artifact under tests/artifacts is a schema snapshot; it is not a test dataset. Whether a running local development database contains QPS records was not verified because no live database was queried. Do not interpret absence from test fixtures as proof that production or a developer database has no records.

Before any migration or reuse:

- Identify the exact target database and its environment using an approved read-only inspection.
- Compare the live catalog and table counts to the migration baseline, dated schema snapshots and backup.
- Inspect sensitive data only under an approved, least-privilege process; initially report counts, null/scope gaps and status distributions rather than exporting narratives or identities.
- Preserve IDs, timestamps, reporter attribution, related reports, history and attachments if a migration is approved.
- Produce an explicit mapping/deduplication plan for incidents, public_reports and recurring-issue structures. Do not silently merge semantically different reports.
- Add any required changes through reviewed versioned migrations compatible with both clean-install and upgrade paths. No migration or data change was made in this audit.

## 15. Local policy and approval decisions

Before implementation, the hospital must decide and document:

- What is reportable: safety concern, near miss, adverse event, complaint, equipment hazard, staff event, and urgent danger.
- Who may submit internally and through patient/family channels; how reports are routed to QPS versus administration/patient relations.
- Whether anonymous reports are accepted and who can see or contact the reporter.
- Triage criteria, response targets, escalation and assignment authority.
- Severity/harm taxonomy and classification rules — **REQUIRES_CLINICAL_APPROVAL**.
- Which cases require investigation, root-cause analysis, leadership or committee review.
- Who owns actions, allowable due dates, acceptable completion evidence, verifier independence and effectiveness checks.
- Who can close/reopen cases and what dispositions/evidence closure requires.
- Patient/staff identity visibility, confidentiality labels, access logging, correction behavior, retention and approved disclosure.
- Committee mandate, QPS alerts and any external/regulatory submission owner, triggers and deadlines.
- Operational reporting definitions, denominators and approved clinical quality indicators.

## 16. Risks

1. **Legacy duplication:** separate incident and public-report schemas overlap and may contain historic records.
2. **Schema drift:** snapshots are dated and do not prove the current database state.
3. **Sensitive records:** reporter, patient, staff and investigation content can cause harm if a generic list/export exposes it.
4. **Tenant leakage:** legacy incident/public-report tables do not show consistently required organization/facility columns.
5. **Unsupported severity:** free-text legacy severity could be mistaken for an approved clinical taxonomy.
6. **Clinical ownership drift:** QPS could duplicate or contradict source clinical records.
7. **False analytics:** unvalidated reports and denominators could make misleading comparisons.
8. **Weak history if legacy tables are reused directly:** fields and status history exist, but active transactional/versioned enforcement was not found.

## 17. Exact implementation phases

1. **Policy and ownership decisions:** assign QPS owner; approve reportability, complaint routing, confidentiality, severity, investigation/closure and external reporting rules.
2. **Target database and data reconciliation:** read-only catalog/data inventory of the named development target; compare live state to snapshots and determine whether legacy records exist and which workflow owns them.
3. **Persistence and security specification:** choose the canonical existing intake/report model only after reconciliation; define scope constraints, append-only history, status/action states, permission matrix, patient/staff references, retention, idempotency and version behavior. Identify the smallest necessary schema delta.
4. **Migration and permission design:** prepare versioned upgrade and clean-install migrations, compatibility/backfill plan, authorized role assignments, indexes/constraints, rollback/recovery plan and a data verification checklist. Review before applying to any environment.
5. **Domain service/API:** implement authenticated scoped intake, triage, investigation, action assignment/completion, verification, closure/reopen and history with transactions, audit, idempotency and concurrency guards.
6. **Isolated verification:** add rules, API authorization, migration replay/upgrade, cross-tenant denial, concurrency, duplicate retry and audit tests against disposable/test databases only.
7. **UI and reporting:** build the minimum queue/detail/investigation/action/review screens and operational dashboard using the existing visual system; keep navigation unchanged.
8. **Pilot and operational readiness:** test with approved synthetic cases, train reporters/investigators, validate privacy and recovery, then follow the hospital's controlled deployment/data-migration process.

## 18. Evidence and audit limits

Key inspected sources:

- src/lib/auth.ts, src/modules/rbac/authorization.service.ts
- src/modules/audit/audit.writer.ts, src/modules/audit/audit.service.ts
- src/lib/permission-codes.ts
- src/modules/reports/reporting.service.ts, src/modules/reports/report-rules.mjs
- src/modules/medical-gas/medical-gas.service.ts, src/modules/blood-workflow/blood-workflow.service.ts
- tests/artifacts/hms-reference-2026-10-01-schema.sql
- database/migrations/
- production-backup-2026-09-27/schema.sql and table-level COPY declarations in data.sql
- QPS/incident-related source and test searches across src, database, and tests

This was a repository/static-schema audit. No source, migration, permission, navigation, workflow, or data files other than this report were changed. No tests were run and no live database connection or row-level data inspection was performed.

## 19. Final readiness classification

**REQUIRES_LOCAL_POLICY**

The repository has enough general infrastructure to support a bounded V1, but there is no active QPS implementation and the legacy schema/data state must be confirmed before choosing what to reuse. Local workflow, privacy, reporter handling, complaint routing, closure, reporting and external-submission decisions remain open. A clinical severity taxonomy additionally requires local clinical approval. Implementation should begin only after those decisions and the target database reconciliation are complete.

