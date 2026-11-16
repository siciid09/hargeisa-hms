# Quality / Patient Safety â€” Local Policy Decision Gate

**Prepared:** 2026-10-04  
**Basis:** Quality / Patient Safety â€” V1 Architecture and Readiness Audit, tests/reports/quality-patient-safety-readiness-audit-2026-10-04.md  
**Purpose:** Governance review before any QPS implementation  
**Current gate status:** **POLICY_GATE_PENDING**

## How to use this gate

This document records questions, options and audit-based recommendations for hospital review. A recommendation is a non-binding starting point, not a selected policy. No local decision, legal duty, clinical taxonomy, migration strategy or canonical database model is assumed.

For every item, the status remains PENDING until the authorized hospital owner records an approved or rejected answer. Add the approving role/committee, decision date, and reference to the hospital policy or meeting record when resolving an item. Where the decision is not known, leave it pending.

For the clinical-approval field, YES means a selected option involving clinical definitions, findings, harm classification or judgment needs local clinical approval before implementation. The recommendation remains non-binding either way.

## 1. QPS ownership

### 1.1 Official Quality / Patient Safety owner

Decision:
Who is the official Quality / Patient Safety owner accountable for this workflow?

Options:
- A named Quality / Patient Safety lead
- A named executive or clinical governance owner
- A formally assigned committee with a named operational lead
- Other locally approved arrangement

Recommended default:
Name one accountable QPS lead and a delegate; keep executive/committee oversight distinct from day-to-day case handling.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Sets the accountable owner, case-level access, assignment controls and escalation path.

Status: PENDING
Decision must come from local policy/governance.

### 1.2 Department or unit that owns QPS cases

Decision:
Which hospital department or unit owns the QPS case queue and records?

Options:
- A dedicated Quality / Patient Safety unit
- A designated unit within Administration
- A different locally named department
- Shared governance with one clearly accountable operational unit

Recommended default:
Assign case ownership to the designated QPS function; keep Administration governance and general patient-relations ownership separate unless the hospital approves another arrangement.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Determines default case scope, queue visibility, organization roles and who receives referrals.

Status: PENDING
Decision must come from local policy/governance.

### 1.3 QPS triager

Decision:
Which roles may perform initial triage and change a report's triage disposition?

Options:
- Designated QPS staff
- QPS lead and designated delegates
- Another locally authorized clinical/administrative group
- A restricted combination of these roles

Recommended default:
Limit triage to named, trained QPS staff and delegates; define any urgent clinical escalation separately.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines triage permissions, assignment options, event history and escalation routing.

Status: PENDING
Decision must come from local policy/governance.

### 1.4 Investigators

Decision:
Who may investigate a QPS case, and what qualifications or assignment conditions apply?

Options:
- Designated QPS investigators
- Investigators assigned from the relevant clinical/operational department
- Joint QPS and source-department investigation
- Other locally approved investigator pool

Recommended default:
Use an assigned investigator authorized for the case, with QPS oversight and source-department participation where needed.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines investigator eligibility, case-detail/evidence access and assignment controls.

Status: PENDING
Decision must come from local policy/governance.

### 1.5 Corrective-action verifiers

Decision:
Which roles may verify completion and, if required, effectiveness of corrective/preventive actions?

Options:
- Designated QPS verifier
- Relevant department lead
- A separate operational/clinical reviewer
- A role selected according to action type

Recommended default:
Use an authorized verifier separate from the action owner where feasible; allow locally defined exceptions.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines verification permission, evidence requirements and whether owner/verifier separation is enforced.

Status: PENDING
Decision must come from local policy/governance.

### 1.6 Case closure authority

Decision:
Which role may close a QPS case after the required disposition and review?

Options:
- QPS lead
- Designated closure reviewer
- QPS committee or governance delegate
- Other locally authorized role

Recommended default:
Reserve closure to a designated QPS closure authority; allow no-action closure only with an approved disposition and recorded rationale.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines close permission, required review evidence and terminal-state controls.

Status: PENDING
Decision must come from local policy/governance.

### 1.7 Reopening authority

Decision:
Who may reopen a closed case, and which role decides the return point in the workflow?

Options:
- The QPS closure authority
- The QPS lead or delegate
- A committee/management reviewer
- Other locally approved role

Recommended default:
Restrict reopening to the QPS closure authority or delegate and require a reasoned, audited decision.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines reopen permission, state transition, version check and history requirements.

Status: PENDING
Decision must come from local policy/governance.

## 2. Reportability

For each category, choose whether it is approved for staff reporting, not approved for QPS reporting, or still needs a policy definition. Do not treat these category names as clinical or operational definitions.

### 2.1 Safety concern

Decision:
Should staff submit a report for a safety concern even when no specific incident or harm is established?

Options:
- APPROVED as reportable to QPS
- NOT APPROVED as a QPS report type
- NEEDS POLICY definition or routing decision

Recommended default:
Consider including safety concerns in the same intake, with triage deciding QPS ownership.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Controls accepted report types, triage routing and dashboard filters.

Status: PENDING
Decision must come from local policy/governance.

### 2.2 Near miss

Decision:
Should staff submit a report for an event classified locally as a near miss?

Options:
- APPROVED as reportable to QPS
- NOT APPROVED as a QPS report type
- NEEDS POLICY definition

Recommended default:
Consider a near-miss type in the same intake and investigation workflow, not a separate reporting subsystem.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines the accepted report type and locally approved event terminology.

Status: PENDING
Decision must come from local policy/governance.

### 2.3 Adverse event

Decision:
Should staff submit an adverse-event report, and which local definition determines that category?

Options:
- APPROVED as reportable to QPS under an approved local definition
- NOT APPROVED as a QPS report type
- NEEDS POLICY and clinical definition

Recommended default:
Consider including it as a report type linked to the relevant source-domain record; do not define harm levels through this gate.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines event-type validation and links to source workflows; any severity/harm mapping remains separately gated.

Status: PENDING
Decision must come from local policy/governance.

### 2.4 Patient harm event

Decision:
Should staff report a patient harm event to QPS, and what local criteria identify it?

Options:
- APPROVED as reportable under an approved clinical definition
- NOT APPROVED as a QPS report type
- NEEDS POLICY and clinical definition

Recommended default:
Consider including patient harm events in the common intake while leaving clinical facts in the source record.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines accepted event types and any required clinical review; no automatic inference is permitted.

Status: PENDING
Decision must come from local policy/governance.

### 2.5 Equipment hazard

Decision:
Should staff report equipment hazards to QPS, and which hazards should remain solely in Equipment/Maintenance/Medical Gas workflows?

Options:
- APPROVED for QPS reporting
- NOT APPROVED for QPS reporting
- NEEDS POLICY routing criteria

Recommended default:
Consider allowing a QPS report when patient safety is implicated while keeping asset faults and work orders with the technical owner.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines referral/link behavior between QPS and asset/maintenance workflows.

Status: PENDING
Decision must come from local policy/governance.

### 2.6 Medication-related safety event

Decision:
Should staff report medication-related safety events to QPS, and how should the QPS record relate to Pharmacy's source records?

Options:
- APPROVED for QPS reporting with a source-record link where available
- NOT APPROVED for QPS reporting
- NEEDS POLICY and clinical routing criteria

Recommended default:
Consider QPS reporting for system-level safety review while leaving orders, dispensing and administration records with Pharmacy and their existing owners.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines reportability, source-module referral and clinical identity/access rules.

Status: PENDING
Decision must come from local policy/governance.

### 2.7 Laboratory-related safety event

Decision:
Should staff report laboratory-related safety events to QPS, and how should QPS relate to Laboratory's order/result/critical-result records?

Options:
- APPROVED for QPS reporting with a source-record link where available
- NOT APPROVED for QPS reporting
- NEEDS POLICY and clinical routing criteria

Recommended default:
Consider QPS reporting for system-level review while Laboratory retains result, correction and notification documentation.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines reportability and cross-module access/referral behavior.

Status: PENDING
Decision must come from local policy/governance.

### 2.8 Blood/transfusion-related safety event

Decision:
Should staff report blood/transfusion-related safety events to QPS, and how should QPS relate to Blood Bank's transfusion/reaction records?

Options:
- APPROVED for QPS reporting with a source-record link where available
- NOT APPROVED for QPS reporting
- NEEDS POLICY and clinical routing criteria

Recommended default:
Consider QPS system review linked to the Blood Bank record; do not duplicate transfusion or reaction documentation.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines reportability, clinical source links and investigator access boundaries.

Status: PENDING
Decision must come from local policy/governance.

### 2.9 Infection-related safety event

Decision:
Should staff report infection-related safety events to QPS, and which existing department or workflow retains infection-related clinical records?

Options:
- APPROVED for QPS reporting with an identified source owner
- NOT APPROVED for QPS reporting
- NEEDS POLICY and clinical routing criteria

Recommended default:
Consider QPS reporting for system-level review only after the hospital names the source clinical/operational owner.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines report type, source link, owner and confidentiality scope.

Status: PENDING
Decision must come from local policy/governance.

### 2.10 Staff-related safety concern

Decision:
Should staff-related safety concerns be reported to QPS, and which matters must be referred to HR or Administration?

Options:
- APPROVED for QPS safety reporting with HR/Administration referral rules
- NOT APPROVED for QPS reporting
- NEEDS POLICY routing criteria

Recommended default:
Consider QPS handling only the safety/system aspect; keep employment and personnel matters with HR.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines staff identity visibility, case routing and separation from personnel files.

Status: PENDING
Decision must come from local policy/governance.

### 2.11 Environmental/facility safety concern

Decision:
Should staff report environmental/facility safety concerns to QPS, and which concerns remain with Administration, Facilities or Maintenance?

Options:
- APPROVED for QPS reporting with named technical referral owners
- NOT APPROVED for QPS reporting
- NEEDS POLICY routing criteria

Recommended default:
Consider QPS reporting when patient safety is implicated and preserve the technical owner for inspection/repair.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines routing and linkage to facility/maintenance work records.

Status: PENDING
Decision must come from local policy/governance.

### 2.12 Other safety concern

Decision:
May staff submit another safety concern not covered by the approved report types, and who decides its routing?

Options:
- APPROVED as an â€œotherâ€ intake choice with human triage
- NOT APPROVED
- NEEDS POLICY on what â€œotherâ€ covers and who routes it

Recommended default:
Consider a limited â€œother concernâ€ intake option routed to QPS triage without automatic classification.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines whether intake permits an uncategorized report and how it is triaged.

Status: PENDING
Decision must come from local policy/governance.

## 3. Complaint / grievance routing

### 3.1 Complaints that belong to QPS

Decision:
Which patient/family complaints are QPS cases rather than general service grievances?

Options:
- Only complaints locally determined to raise patient-safety concerns
- A broader locally defined set of complaints
- All complaints enter Administration/Patient Relations first, with safety referral
- Another approved routing rule

Recommended default:
Consider routing safety-related complaints to QPS and general grievances to the locally designated Administration/Patient Relations owner.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines intake routing and whether complaint records link to QPS cases or remain in a separate owner workflow.

Status: PENDING
Decision must come from local policy/governance.

### 3.2 What makes a complaint a patient-safety case

Decision:
What locally approved criteria make a complaint eligible for QPS review?

Options:
- A defined patient-safety trigger list
- Human review by an authorized QPS triager
- Both defined triggers and human triage
- Another locally approved method

Recommended default:
Use human triage under locally approved criteria; do not infer a safety case from complaint wording alone.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines triage rules, type changes, disposition history and access boundary.

Status: PENDING
Decision must come from local policy/governance.

### 3.3 Referral of complaints into QPS

Decision:
May Administration/Patient Relations refer a complaint into QPS, and which information may be transferred?

Options:
- APPROVED with a restricted referral and source-record link
- NOT APPROVED
- NEEDS POLICY on authorization, consent/notice and transferred fields

Recommended default:
Consider controlled referral when a complaint meets local QPS criteria; keep source ownership and reporter identity controls explicit.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines cross-owner referral, identity visibility, record linkage and audit events.

Status: PENDING
Decision must come from local policy/governance.

### 3.4 Referral of QPS reports to Administration

Decision:
May QPS refer a report back to Administration/Patient Relations when it is outside QPS scope?

Options:
- APPROVED with a reasoned disposition and restricted transfer
- NOT APPROVED
- NEEDS POLICY on destination, notification and ownership

Recommended default:
Consider referral with a recorded reason and confirmed receiving owner; do not erase or silently reassign the QPS history.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines disposition options, owner transfer and retained history/access.

Status: PENDING
Decision must come from local policy/governance.

## 4. Reporter access

### 4.1 Internal reporter eligibility

Decision:
Who may submit an internal report?

Options:
- All authenticated staff
- Named staff groups
- Staff and designated contractors/visitors
- Another locally approved population

Recommended default:
Consider submission by all authenticated staff, with case access restricted separately.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines create permission, actor resolution and reporter guidance.

Status: PENDING
Decision must come from local policy/governance.

### 4.2 Patient and family submissions

Decision:
Can patients or family members submit reports directly?

Options:
- YES, through an approved public-facing channel
- YES, through an approved staff-assisted channel
- NO direct submission; refer through an existing local intake process
- NEEDS POLICY

Recommended default:
Do not expose a public route until the hospital approves the channel, reporter follow-up, data handling and triage ownership.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Determines whether a separate external intake interface is required and how it links to the approved report workflow.

Status: PENDING
Decision must come from local policy/governance.

### 4.3 Approved patient/family channel

Decision:
If patient/family reporting is accepted, which channel is approved?

Options:
- A hospital web form
- A staff-assisted intake channel
- A designated patient-relations/public-report channel
- Another approved channel
- Not applicable if direct submissions are not accepted

Recommended default:
Use only a channel explicitly approved and staffed by the hospital; the legacy public_reports schema alone does not establish an operating channel.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Determines route, authentication/rate-limits, accessibility and data-transfer requirements.

Status: PENDING
Decision must come from local policy/governance.

### 4.4 Anonymous reports

Decision:
Are anonymous reports accepted, internally or through patient/family intake?

Options:
- ACCEPTED for specified reporter groups
- NOT ACCEPTED
- NEEDS POLICY by channel or reporter group

Recommended default:
Do not enable anonymity based solely on the legacy is_anonymous field; approve the operational and access model first.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Determines identity storage, display masking, follow-up capability and security audit design.

Status: PENDING
Decision must come from local policy/governance.

### 4.5 Contacting an anonymous reporter

Decision:
Can an anonymous reporter later be contacted, and by what mechanism?

Options:
- YES, through a protected anonymous reply channel
- YES, only if the reporter voluntarily leaves contact details
- NO
- NEEDS POLICY

Recommended default:
Do not promise follow-up unless the hospital approves a supported channel and explains what â€œanonymousâ€ means.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Determines whether a protected two-way communication capability is needed and who can use it.

Status: PENDING
Decision must come from local policy/governance.

### 4.6 Reporter identity visibility

Decision:
Which roles may see reporter identity and contact information?

Options:
- QPS triagers only
- Assigned investigators and QPS lead
- Named roles with field-level masking for other users
- Another locally approved access matrix

Recommended default:
Restrict identity to roles with a defined operational need and keep identity separate from broadly visible case details.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines field-level authorization, record/API projections, exports and access logging.

Status: PENDING
Decision must come from local policy/governance.

### 4.7 Manager visibility of reporter identity

Decision:
Should managers see reporter identity by default?

Options:
- YES for defined managerial roles
- NO, except through an approved escalation
- Only when the manager is assigned and has a defined need
- NEEDS POLICY

Recommended default:
Do not expose identity through general management queues or dashboard summaries unless a specific approved need exists.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines manager role permissions and identity masking.

Status: PENDING
Decision must come from local policy/governance.

### 4.8 Investigator visibility of reporter identity

Decision:
Should an assigned investigator see reporter identity?

Options:
- YES for all assigned investigators
- Only when required for the investigation
- NO; QPS liaison handles reporter contact
- NEEDS POLICY

Recommended default:
Mask identity by default where operationally feasible and define how an investigator can request access.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines investigator projections, break-glass/request workflow and access audit.

Status: PENDING
Decision must come from local policy/governance.

### 4.9 Reporter confidentiality protections

Decision:
What confidentiality protections and limits must be explained to reporters?

Options:
- A locally approved confidentiality notice and restricted access model
- Separate notices for staff and patient/family channels
- Another approved protection/notice model
- NEEDS POLICY

Recommended default:
Approve a clear notice that describes identity visibility, follow-up and limits before enabling report intake.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Affects intake language, identity access controls, staff training and retention/disclosure rules.

Status: PENDING
Decision must come from local policy/governance.

## 5. Triage

### 5.1 Initial triage owner

Decision:
Who performs initial triage and owns the first disposition?

Options:
- Designated QPS triager
- QPS lead/delegate
- A defined joint QPS and source-department process
- Another locally approved role

Recommended default:
Use the designated QPS triager; source departments may advise without taking over QPS case governance.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines permissions, assignment and required triage fields.

Status: PENDING
Decision must come from local policy/governance.

### 5.2 Urgent review criteria

Decision:
Which locally defined conditions require urgent QPS review?

Options:
- An approved trigger list
- Case-by-case decision by a named authorized role
- Both approved triggers and human review
- NEEDS POLICY

Recommended default:
Use a locally approved trigger list with human review; this audit does not define triggers or response times.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines triage flags, queue ordering, escalation notifications and authorized actors.

Status: PENDING
Decision must come from local policy/governance.

### 5.3 Immediate escalation

Decision:
What conditions require immediate escalation, to whom, and through which existing channel?

Options:
- A locally approved clinical escalation path
- A locally approved administrative/operational path
- Different paths by event type
- NEEDS POLICY

Recommended default:
Keep immediate safety escalation in the locally designated clinical/operational chain and record QPS follow-up separately.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines urgent routing, notification targets and record of escalation. The HMS must not replace an existing emergency response path without approval.

Status: PENDING
Decision must come from local policy/governance.

### 5.4 Out-of-scope closure

Decision:
When may a report be closed as out of QPS scope, and which alternatives must be considered first?

Options:
- Only after QPS review and recorded rationale
- After referral to the proper receiving department
- Another approved disposition rule
- NEEDS POLICY

Recommended default:
Require authorized human review, reason and referral consideration before out-of-scope closure.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines disposition values, required reason, referral behavior and closure evidence.

Status: PENDING
Decision must come from local policy/governance.

### 5.5 Duplicate disposition

Decision:
Who may decide that reports are duplicates, and what happens to each report?

Options:
- Link reports while retaining separate source records
- Close one as duplicate with a link and reason
- Another locally approved handling
- NEEDS POLICY

Recommended default:
Use human-reviewed links; preserve original reports and histories, and do not merge solely by text similarity.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines relation type, audit history, case counts and duplicate reporting.

Status: PENDING
Decision must come from local policy/governance.

### 5.6 Referral to another department

Decision:
Which departments can receive a referral, and when does QPS retain oversight?

Options:
- Refer with a confirmed receiving owner while QPS retains the safety case
- Transfer ownership under a defined approval
- Refer and close QPS with a recorded reason
- NEEDS POLICY by referral type

Recommended default:
Keep QPS oversight for safety cases; transfer/close only under a locally approved rule and with retained history.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines owner changes, recipient access, linked source workflows and close/referral transitions.

Status: PENDING
Decision must come from local policy/governance.

### 5.7 Investigator assignment

Decision:
Who may assign an investigator, and may the investigator be from the department involved?

Options:
- QPS lead/authorized triager assigns
- A QPS committee/manager assigns
- Joint assignment with the source department
- Another locally approved rule

Recommended default:
Let an authorized QPS role assign and record the investigator; define conflict handling locally.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines assignment permissions, conflict declarations and investigator access.

Status: PENDING
Decision must come from local policy/governance.

### 5.8 Triage response targets

Decision:
What target times apply to acknowledgement, initial triage, escalation and follow-up?

Options:
- Hospital-approved targets by triage category
- One hospital-approved target
- No service target until policy is approved
- NEEDS POLICY

Recommended default:
PENDING LOCAL POLICY. No response times are proposed by this audit.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines due-time calculation, overdue views, escalation and operational dashboard interpretation.

Status: PENDING
Decision must come from local policy/governance.

### 5.9 Triage dispositions and referral closure

Decision:
Which final triage dispositions are allowed, and who approves the list?

Options:
- A limited locally approved disposition list
- A broader locally approved list
- NEEDS POLICY before implementation

Recommended default:
Keep the disposition set small and policy-defined; the audit does not prescribe values.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines state transitions, required reasons and reporting categories.

Status: PENDING
Decision must come from local policy/governance.

## 6. Severity / harm classification

**Required statement:** A clinical severity/harm taxonomy requires local clinical approval. This gate invents no severity levels or values. Until approval, implementation must not auto-classify incidents or infer harm from unrelated clinical data.

### 6.1 Whether classification is required

Decision:
Does the hospital require a severity/harm classification for every report, selected reports only, or no V1 reports?

Options:
- Required for every report
- Required only after triage for selected reports
- Not required in V1
- NEEDS POLICY

Recommended default:
Do not require a classification until the hospital approves its purpose and workflow.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Determines whether the field exists, when it is required and whether unclassified reports are allowed.

Status: PENDING
Decision must come from local policy/governance.

### 6.2 Approved terminology

Decision:
Which approved terminology describes severity/harm, if any?

Options:
- Hospital-approved existing terminology
- Hospital-approved newly defined terminology
- No taxonomy in V1
- NEEDS POLICY and clinical approval

Recommended default:
Use no taxonomy until the hospital approves one.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Controls field labels, validation, help text, historic mapping and reporting.

Status: PENDING
Decision must come from local policy/governance.

### 6.3 Approved values

Decision:
What exact values are approved for the severity/harm classification, if any?

Options:
- Record an approved value set supplied by the hospital
- Defer the value set and classification from V1
- NEEDS POLICY and clinical approval

Recommended default:
Do not create values in code or database before approval.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Determines configurable reference data, validation and migration of any existing free-text values.

Status: PENDING
Decision must come from local policy/governance.

### 6.4 Classification authority

Decision:
Who assigns or confirms a severity/harm classification?

Options:
- Authorized QPS triager
- Authorized clinical reviewer
- Joint QPS and clinical review
- Another locally approved role

Recommended default:
Require an authorized, auditable human decision; the specific role must be approved locally.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines permissions, actor record and possible second review.

Status: PENDING
Decision must come from local policy/governance.

### 6.5 Changes and reassessment

Decision:
When may an existing severity/harm classification be changed, and is reassessment allowed?

Options:
- Reassessment allowed with reason and history
- Changes allowed only before a named workflow point
- No changes after confirmation; use a correction record
- NEEDS POLICY

Recommended default:
If classification is approved, preserve every change with actor, time and reason; do not overwrite history.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines edit/transition rules, history and concurrency checks.

Status: PENDING
Decision must come from local policy/governance.

### 6.6 Escalation effect

Decision:
Does severity/harm classification affect escalation or response priority?

Options:
- YES, under an approved clinical escalation rule
- NO; escalation uses separate approved criteria
- NEEDS POLICY

Recommended default:
Do not derive escalation from an unapproved classification; define urgent escalation separately.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines routing, queue priority and notification rules.

Status: PENDING
Decision must come from local policy/governance.

## 7. Investigation

### 7.1 Reports requiring investigation

Decision:
Which report types or triage outcomes require investigation?

Options:
- All QPS reports
- Selected locally defined categories/dispositions
- Case-by-case authorized QPS decision
- NEEDS POLICY

Recommended default:
Use an explicit triage decision with a recorded reason; do not assume every report requires a full investigation.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines transition eligibility, required fields and investigator workload reporting.

Status: PENDING
Decision must come from local policy/governance.

### 7.2 Investigator eligibility

Decision:
Which roles or staff may investigate QPS cases?

Options:
- Designated QPS investigators
- QPS plus approved source-department investigators
- A locally defined investigator panel
- NEEDS POLICY

Recommended default:
Use assigned, explicitly authorized investigators with QPS oversight; do not grant access to all department users.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines eligibility, case access and role assignment.

Status: PENDING
Decision must come from local policy/governance.

### 7.3 Investigator assignment authority

Decision:
Who assigns, changes or removes an investigator?

Options:
- QPS lead/triager
- Designated governance reviewer
- Joint QPS/source-department assignment
- NEEDS POLICY

Recommended default:
Restrict assignment changes to a named QPS authority and retain an attributed history.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines assignment permissions and notifications.

Status: PENDING
Decision must come from local policy/governance.

### 7.4 Minimum investigation information

Decision:
What minimum information must an investigation contain before it can be completed?

Options:
- Scope, findings, conclusion and relevant evidence references
- A hospital-approved investigation template
- Requirements that vary by investigation type
- NEEDS POLICY

Recommended default:
Use a short, methodology-neutral record of scope, attributed findings, evidence references and conclusion.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines validation and required evidence for the investigation-to-action/closure transitions.

Status: PENDING
Decision must come from local policy/governance.

### 7.5 Findings requirement

Decision:
Are findings required for every completed investigation, including a no-action outcome?

Options:
- YES, a finding or documented reason for no finding is required
- Required only for selected cases
- NO
- NEEDS POLICY

Recommended default:
Require a recorded finding or explicit no-action rationale before investigation completion.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines required fields and whether an investigation can move to action planning or closure.

Status: PENDING
Decision must come from local policy/governance.

### 7.6 Evidence references

Decision:
Must investigation findings cite evidence or source records, and which evidence types are permitted?

Options:
- Evidence references required where available
- Required for specified investigation types
- Not required
- NEEDS POLICY on evidence types and handling

Recommended default:
Allow source-record and evidence references; approve attachment access, retention and auditing before storing files.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines evidence links, attachment handling, privacy, retention and audit behavior.

Status: PENDING
Decision must come from local policy/governance.

### 7.7 When root-cause analysis is required

Decision:
Which reports require a root-cause analysis (RCA)?

Options:
- All investigations
- Selected locally defined case types
- Case-by-case decision by an authorized reviewer
- RCA not required in V1
- NEEDS POLICY

Recommended default:
Keep RCA optional and use it only when locally selected; V1 can remain methodology-neutral.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines required investigation fields and action-plan prerequisites.

Status: PENDING
Decision must come from local policy/governance.

### 7.8 RCA decision authority

Decision:
Who decides that RCA is required or that it can be omitted?

Options:
- QPS triager
- QPS lead/investigator
- A named clinical/governance reviewer
- Another locally approved role

Recommended default:
Record the selecting authority and rationale; do not infer RCA requirement from an unapproved severity value.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines permission and reason capture.

Status: PENDING
Decision must come from local policy/governance.

### 7.9 RCA methodology

Decision:
Does the hospital require a named RCA methodology?

Options:
- YES, name and approve the method
- NO, keep V1 methodology-neutral
- NEEDS POLICY

Recommended default:
Keep V1 methodology-neutral unless the hospital explicitly approves a method; do not embed an accreditation framework by assumption.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
May add a template, required fields, training and reporting requirements.

Status: PENDING
Decision must come from local policy/governance.

### 7.10 Interviews and sensitive investigation material

Decision:
Will the QPS workflow store interview records or other sensitive investigation material?

Options:
- NO, store only attributed notes/findings and controlled evidence references
- YES, under a separate restricted access rule
- NEEDS POLICY

Recommended default:
Do not add a dedicated interview-record subsystem in V1 without a defined confidentiality, retention and access model.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Determines data model, field-level access, audit and retention obligations.

Status: PENDING
Decision must come from local policy/governance.

## 8. Corrective / preventive actions

The readiness audit recommends one action model with action types. This section does not authorize a second CAPA subsystem.

### 8.1 Action creation authority

Decision:
Which roles may create, edit, cancel or supersede an action linked to a QPS case?

Options:
- Assigned investigator
- QPS triager/lead
- Designated action-plan approver
- A locally approved combination

Recommended default:
Allow authorized QPS investigators to propose actions and require a locally designated approval rule for action-plan changes.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines action permissions, approval history and case state changes.

Status: PENDING
Decision must come from local policy/governance.

### 8.2 Action owner types

Decision:
Which people or organizational units may own an action?

Options:
- Department/unit only
- Staff member only
- Department or staff member
- Other locally approved accountable owner

Recommended default:
Allow a department or named staff owner, with one accountable owner recorded for each action.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines owner references, assignment validation and queue routing.

Status: PENDING
Decision must come from local policy/governance.

### 8.3 Department ownership

Decision:
Can a department or unit be the accountable owner of an action?

Options:
- YES
- NO
- YES, with a named staff contact
- NEEDS POLICY

Recommended default:
Allow department ownership only if the hospital identifies who is accountable for updates and evidence.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines action assignment and overdue escalation behavior.

Status: PENDING
Decision must come from local policy/governance.

### 8.4 Staff ownership

Decision:
Can an individual staff member be the accountable owner of an action?

Options:
- YES
- NO
- YES, only with department oversight
- NEEDS POLICY

Recommended default:
Use staff ownership only under an approved role and privacy model; keep employment consequences in HR.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines assignee eligibility, notifications and staff identity access.

Status: PENDING
Decision must come from local policy/governance.

### 8.5 Due dates

Decision:
Is a due date required for every action, and how is it set?

Options:
- Required for all actions
- Required for selected action types
- Optional
- NEEDS POLICY

Recommended default:
Require an owner and due date for actions that are approved as required, but do not invent allowed time ranges.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines action validation, overdue queue and operational metrics.

Status: PENDING
Decision must come from local policy/governance.

### 8.6 Due-date changes

Decision:
May an action due date change, and who may approve the change?

Options:
- Change allowed with reason and QPS approval
- Change allowed by action owner with approval
- No change after assignment; create a superseding action
- NEEDS POLICY

Recommended default:
Preserve the original date and require an attributed reason and authorized approval for any change.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines version/history, permission and overdue reporting behavior.

Status: PENDING
Decision must come from local policy/governance.

### 8.7 Completion evidence

Decision:
What evidence is required for an action owner to report completion?

Options:
- Completion statement only
- Statement plus source/evidence reference
- Requirements vary by action type
- NEEDS POLICY

Recommended default:
Require an attributed completion statement and evidence reference where applicable; let policy define acceptable evidence.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines completion validation and verification workspace.

Status: PENDING
Decision must come from local policy/governance.

### 8.8 Verification authority

Decision:
Which role verifies action completion and any required effectiveness?

Options:
- QPS verifier
- Department lead
- Independent clinical/operational reviewer
- Role determined by action type

Recommended default:
Use an authorized verifier who is not the action owner where feasible; define exceptions locally.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines verifier access, actor checks, evidence and status transition.

Status: PENDING
Decision must come from local policy/governance.

### 8.9 Verifier independence

Decision:
Must the verifier be independent from the action owner?

Options:
- YES, always
- YES, except for locally approved exceptions
- NO
- NEEDS POLICY

Recommended default:
Prefer a separate verifier; have policy specify feasible exceptions and how they are recorded.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines actor-separation validation and exception audit.

Status: PENDING
Decision must come from local policy/governance.

### 8.10 Failed verification

Decision:
What happens when verification does not accept the submitted completion?

Options:
- Return the action to its owner for rework
- Keep action complete but require additional action
- Escalate to QPS lead/management
- A locally approved combination

Recommended default:
Return the action to action-required status with a reason and preserved prior completion/verification history.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines action transitions, rework and incident state rollback.

Status: PENDING
Decision must come from local policy/governance.

### 8.11 Preventive action separation

Decision:
Are preventive actions required as a distinct action type, or should they use the same action model as corrective actions?

Options:
- Same action model, with action type
- Separate action workflow
- No separate preventive-action category in V1
- NEEDS POLICY

Recommended default:
Use one action model with action types if the hospital needs the distinction; do not create a second CAPA subsystem.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines action type values and whether reporting separates action types.

Status: PENDING
Decision must come from local policy/governance.

## 9. Closure

### 9.1 Closure authority

Decision:
Which role may close a QPS case?

Options:
- QPS lead
- Named closure reviewer
- Committee/governance delegate
- Another locally approved role

Recommended default:
Reserve closure to a designated QPS closure authority with recorded rationale.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines closure permission, reviewer actor and state transition.

Status: PENDING
Decision must come from local policy/governance.

### 9.2 Closure evidence

Decision:
What evidence and summary are required for closure?

Options:
- Closure rationale and final disposition
- Rationale plus verified required actions
- Requirements vary by disposition
- NEEDS POLICY

Recommended default:
Require a closure reason, final disposition and evidence that required actions are verified or were not required.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines closure validation and history/audit payloads.

Status: PENDING
Decision must come from local policy/governance.

### 9.3 Required actions before closure

Decision:
Must all required actions be verified before the case can close?

Options:
- YES, all required actions must be verified
- Some cases may close with approved open actions and oversight
- Actions are not a universal closure prerequisite
- NEEDS POLICY

Recommended default:
Block ordinary closure while required actions remain unverified; approve and record any exception path locally.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines closure guard and exception workflow.

Status: PENDING
Decision must come from local policy/governance.

### 9.4 No-action closure

Decision:
Can a case close with no corrective/preventive action?

Options:
- YES, with an approved no-action rationale
- NO
- Only for specified dispositions
- NEEDS POLICY

Recommended default:
Allow only a locally approved no-action disposition with recorded rationale and closure authority.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines allowed transitions and required findings.

Status: PENDING
Decision must come from local policy/governance.

### 9.5 Allowed dispositions

Decision:
Which case dispositions may be used at closure?

Options:
- A hospital-approved disposition list
- A minimal locally approved list
- Defer closure until dispositions are defined
- NEEDS POLICY

Recommended default:
Do not hard-code disposition values from the legacy free-text status fields; approve an explicit local list.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines validated closure reasons, reporting categories and legacy mapping.

Status: PENDING
Decision must come from local policy/governance.

### 9.6 Reopen authority and reason

Decision:
Who may reopen a closed case, and what reason is required?

Options:
- QPS closure authority with a documented reason
- QPS lead/delegate with a documented reason
- Committee/management approval
- Another locally approved rule

Recommended default:
Require an authorized QPS role and a reason; preserve the prior closure and reopen event.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines reopen permission, versioned transition and history.

Status: PENDING
Decision must come from local policy/governance.

### 9.7 Reopen destination

Decision:
After reopening, does the case return to triage or another state?

Options:
- Return to triaged
- Return to investigation
- Choose destination based on an approved reopen reason
- NEEDS POLICY

Recommended default:
Return to triage for a new scoped review, unless policy explicitly defines a narrower destination.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines legal state transitions, required evidence and role permissions.

Status: PENDING
Decision must come from local policy/governance.

## 10. Confidentiality / access

### 10.1 QPS queue access

Decision:
Which roles can see the QPS queue and its limited summary fields?

Options:
- Designated QPS roles only
- QPS plus specific managers
- Department-scoped QPS queue
- Another approved access matrix

Recommended default:
Restrict the full queue to designated QPS roles; expose only approved, scoped summaries to others.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines queue read permissions, facility/department scope and safe list projections.

Status: PENDING
Decision must come from local policy/governance.

### 10.2 Full case detail access

Decision:
Which roles can see full narratives, findings, actions and case history?

Options:
- Assigned QPS roles and investigators
- Assigned investigators plus named reviewers
- Other role/case-assignment rules
- NEEDS POLICY

Recommended default:
Limit full details to assigned QPS/investigation roles with case-level authorization.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines detail/history authorization and assignment enforcement.

Status: PENDING
Decision must come from local policy/governance.

### 10.3 Patient identity access

Decision:
Which roles may see linked patient identity and clinical references?

Options:
- QPS triagers and assigned investigators
- Roles with a case-specific need
- Separate approval for patient identity
- Another approved access matrix

Recommended default:
Show patient identity only to authorized users with a case-related need and preserve source-module access checks.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines patient-reference joins, API projections and access audit.

Status: PENDING
Decision must come from local policy/governance.

### 10.4 Staff identity access

Decision:
Which roles may see the identity of staff named in a QPS case?

Options:
- Designated QPS roles
- Assigned investigator only when needed
- HR and QPS under separate permissions
- Another approved access matrix

Recommended default:
Restrict staff identity to roles with a defined case need; keep personnel documentation in HR.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines staff identity projections and separation from HR records.

Status: PENDING
Decision must come from local policy/governance.

### 10.5 Reporter identity access

Decision:
Which roles may see reporter identity and contact details?

Options:
- Designated QPS triager
- Assigned investigator only when needed
- QPS lead and named privacy/access delegate
- Another approved access matrix

Recommended default:
Restrict identity separately from case narrative and define an approved, audited access path.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines field-level permissions, masked views and access logging.

Status: PENDING
Decision must come from local policy/governance.

### 10.6 Investigation evidence access

Decision:
Who may access attachments, interview notes or other investigation evidence?

Options:
- Same access as full case details
- More restricted evidence-specific access
- No stored attachments/interview records in V1
- NEEDS POLICY

Recommended default:
Do not store sensitive evidence until its audience, retention and access audit are approved.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines storage, authorization, download/export and retention controls.

Status: PENDING
Decision must come from local policy/governance.

### 10.7 QPS export authority

Decision:
Who may export QPS case-level or aggregate data?

Options:
- No export in V1
- Designated QPS roles only
- Named management roles for approved aggregates
- Another approved access matrix

Recommended default:
Restrict exports; audit every export and apply the same case/identity permissions as the source view.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines export permissions, field redaction, row limits and audit requirements.

Status: PENDING
Decision must come from local policy/governance.

### 10.8 Management dashboard de-identification

Decision:
Should management dashboards be de-identified by default?

Options:
- YES, aggregate and de-identify by default
- No, identified case access for named roles only
- Different view levels by role
- NEEDS POLICY

Recommended default:
Use aggregated, de-identified operational summaries; require case-level authorization for details.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines dashboard aggregation, small-cell handling if applicable, and role-specific drill-down.

Status: PENDING
Decision must come from local policy/governance.

### 10.9 Audit of sensitive-record access

Decision:
Should opening, searching, downloading or exporting a sensitive QPS record itself be audited?

Options:
- YES for all case-level reads and exports
- YES for restricted identity/evidence access and exports
- Existing audit behavior only
- NEEDS POLICY after access-audit capability review

Recommended default:
Audit sensitive identity/evidence reads and all exports if the platform can support this without exposing narratives in general logs.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
May require QPS-specific access events in the existing audit system.

Status: PENDING
Decision must come from local policy/governance.

### 10.10 Retention period

Decision:
How long are reports, investigations, evidence, actions and audit/history records retained?

Options:
- A hospital-approved retention schedule by record type
- Existing approved hospital schedule, explicitly referenced
- NEEDS POLICY

Recommended default:
Do not select a duration in this document; identify the applicable hospital-approved schedule for each record type before implementation.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines retention, deletion/archive controls, migration and backup policy.

Status: PENDING
Decision must come from local policy/governance.

### 10.11 Approved disclosure rules

Decision:
Under which hospital-approved conditions may QPS information be disclosed outside the assigned case team?

Options:
- A referenced hospital confidentiality/disclosure policy
- Case-by-case authorization by named role
- Different rules for reporter, patient, staff and external recipients
- NEEDS POLICY

Recommended default:
Require a documented, role-authorized disclosure decision; this gate makes no legal claim or disclosure rule.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines disclosure logging, export redaction and access procedures.

Status: PENDING
Decision must come from local policy/governance.

## 11. External / regulatory reporting

### 11.1 External reporting categories

Decision:
Does the hospital have categories of events that it must or chooses to report externally?

Options:
- YES, under an identified hospital-approved requirement
- NO external reporting in QPS V1
- NEEDS POLICY and authority review

Recommended default:
Do not infer any external reporting obligation; document the hospital's approved categories and source policy first.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines case flags, review path and whether external submission is in or out of V1.

Status: PENDING
Decision must come from local policy/governance.

### 11.2 Receiving authority

Decision:
Which authority or organization receives each approved external report?

Options:
- Name authority by report category
- One named receiving authority
- No external reporting in V1
- NEEDS POLICY

Recommended default:
Require the hospital to name the authority for each approved category before enabling tracking.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines destinations, submission records and access to external correspondence.

Status: PENDING
Decision must come from local policy/governance.

### 11.3 Responsible office or person

Decision:
Which office or named role prepares and tracks an external report?

Options:
- Administration
- QPS
- Another locally designated office
- Different office by category

Recommended default:
Keep QPS case coordination distinct from the hospital-designated submission owner.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines assignment, work queue and accountability.

Status: PENDING
Decision must come from local policy/governance.

### 11.4 Reporting triggers

Decision:
What hospital-approved condition triggers an external submission?

Options:
- An approved trigger list by category
- Review by a named authority
- No automated trigger; manual review
- NEEDS POLICY

Recommended default:
Do not derive a trigger from an unapproved severity value or clinical record.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines workflow flags and approval guards.

Status: PENDING
Decision must come from local policy/governance.

### 11.5 Submission approval

Decision:
Who reviews and approves an external submission before it is sent?

Options:
- QPS lead
- Administration/governance role
- Named clinical reviewer
- Joint approval or role by category

Recommended default:
Require an explicitly authorized human approver; do not automate sending in V1.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines approval permissions and audit trail.

Status: PENDING
Decision must come from local policy/governance.

### 11.6 Submission deadline

Decision:
What deadline applies to each approved external report category?

Options:
- Record the hospital-approved deadline per category
- No external reporting in V1
- NEEDS POLICY

Recommended default:
PENDING LOCAL POLICY. No deadline is proposed by this audit.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines due dates, reminders and escalation; no timer can be safely configured before approval.

Status: PENDING
Decision must come from local policy/governance.

### 11.7 Submission and confirmation record

Decision:
Should HMS record an external submission, approver, submission date, destination and confirmation?

Options:
- YES, as a restricted QPS/governance record
- NO; keep the external submission record in another approved system
- NEEDS POLICY

Recommended default:
If external reporting is approved, track a minimal restricted submission/confirmation reference without duplicating the full external report unnecessarily.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Determines whether a submission record and restricted evidence/history are needed.

Status: PENDING
Decision must come from local policy/governance.

## 12. Operational dashboard metrics

These are operational workflow measures only. Clinical quality indicators remain out of scope until separately defined and validated.

### 12.1 Open reports

Decision:
Is the count of open reports an approved dashboard metric, and what status definition is used?

Options:
- APPROVED with a locally defined open-state set
- NOT APPROVED
- NEEDS POLICY definition

Recommended default:
Consider an operational count after the workflow states are approved; do not infer â€œopenâ€ from legacy free-text status.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines dashboard query and status mapping.

Status: PENDING
Decision must come from local policy/governance.

### 12.2 Untriaged reports

Decision:
Is the number and age of untriaged reports an approved metric?

Options:
- APPROVED
- NOT APPROVED
- NEEDS POLICY on age calculation and filters

Recommended default:
Consider reporting the untriaged queue and age as operational workload, once triage targets and exclusions are defined.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines timestamp, filters, aging display and access scope.

Status: PENDING
Decision must come from local policy/governance.

### 12.3 Investigation backlog

Decision:
Is the investigation backlog an approved metric, and how is backlog defined?

Options:
- APPROVED with a locally defined set of investigation states
- NOT APPROVED
- NEEDS POLICY

Recommended default:
Consider a count/age view for cases in approved investigation states.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines case-state query and dashboard aggregation.

Status: PENDING
Decision must come from local policy/governance.

### 12.4 Overdue actions

Decision:
Are overdue actions an approved metric, and how are paused or changed due dates treated?

Options:
- APPROVED under an approved due-date rule
- NOT APPROVED
- NEEDS POLICY

Recommended default:
Consider reporting actions past their approved due date; do not invent due dates or pause rules.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines action deadline calculations, reassignment and escalation display.

Status: PENDING
Decision must come from local policy/governance.

### 12.5 Verification backlog

Decision:
Is the number/age of completed actions awaiting verification an approved metric?

Options:
- APPROVED
- NOT APPROVED
- NEEDS POLICY on start time and exclusions

Recommended default:
Consider an operational queue measure after verification states and owners are approved.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines action-state filter and backlog aging.

Status: PENDING
Decision must come from local policy/governance.

### 12.6 Closure throughput

Decision:
Is closure throughput an approved metric, and which closure event/date is counted?

Options:
- APPROVED with an approved definition
- NOT APPROVED
- NEEDS POLICY

Recommended default:
Consider a count by recorded closure date after dispositions and reopen behavior are defined.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines date boundaries, reopened-case handling and aggregation.

Status: PENDING
Decision must come from local policy/governance.

### 12.7 Time from report to triage

Decision:
Is elapsed time from report submission to triage an approved operational metric?

Options:
- APPROVED with defined start/end timestamps and exclusions
- NOT APPROVED
- NEEDS POLICY

Recommended default:
Consider only after acknowledgement, triage completion, paused-state and duplicate rules are approved.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines timestamps, calculation and comparisons.

Status: PENDING
Decision must come from local policy/governance.

### 12.8 Time from report to closure

Decision:
Is elapsed time from report submission to closure an approved operational metric?

Options:
- APPROVED with defined start/end timestamps, reopen handling and exclusions
- NOT APPROVED
- NEEDS POLICY

Recommended default:
Consider only after closure and reopen rules are approved; do not present as a clinical quality measure.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines date calculation, reopened-case handling and dashboard labels.

Status: PENDING
Decision must come from local policy/governance.

## 13. Areas to keep deferred

The readiness audit recommends deferring the following unless they receive separate approval. Each item remains pending for governance confirmation.

### 13.1 Clinical quality indicators

Decision:
Should clinical quality indicators remain deferred from the initial QPS implementation?

Options:
- APPROVED to defer
- NOT APPROVED to defer; initiate a separately governed indicator design
- NEEDS POLICY

Recommended default:
Keep deferred until definitions, denominators, ownership, validation and clinical approval exist.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Keeps V1 reporting operational and prevents unsupported clinical metrics.

Status: PENDING
Decision must come from local policy/governance.

### 13.2 Preventable-harm rates

Decision:
Should preventable-harm rates remain deferred?

Options:
- APPROVED to defer
- NOT APPROVED to defer; require a separate validated methodology
- NEEDS POLICY

Recommended default:
Keep deferred; the audit found no approved taxonomy, denominator or preventability method.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Prevents automatic or unsupported preventability scoring in V1.

Status: PENDING
Decision must come from local policy/governance.

### 13.3 Mortality indicators

Decision:
Should mortality indicators remain deferred?

Options:
- APPROVED to defer
- NOT APPROVED to defer; start a separate clinical-governance definition process
- NEEDS POLICY

Recommended default:
Keep deferred; do not derive a QPS indicator from death records without approved definitions and validation.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Excludes mortality analytics from initial QPS scope.

Status: PENDING
Decision must come from local policy/governance.

### 13.4 Comparative facility rankings

Decision:
Should comparative facility rankings remain deferred?

Options:
- APPROVED to defer
- NOT APPROVED to defer; require validated comparability and disclosure rules
- NEEDS POLICY

Recommended default:
Keep deferred until case mix, event definitions, completeness and interpretation are approved.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Prevents unvalidated facility comparisons.

Status: PENDING
Decision must come from local policy/governance.

### 13.5 Morbidity/mortality review

Decision:
Should morbidity/mortality review remain outside the initial QPS workflow?

Options:
- APPROVED to defer
- NOT APPROVED to defer; define clinical governance and confidentiality separately
- NEEDS POLICY

Recommended default:
Keep deferred until case selection, attendees, records and confidentiality are approved.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Avoids adding a committee-style clinical review workflow to V1.

Status: PENDING
Decision must come from local policy/governance.

### 13.6 Committee workflow

Decision:
Should committee review and committee decision records remain deferred?

Options:
- APPROVED to defer
- NOT APPROVED to defer; approve committee mandate/access/workflow first
- NEEDS POLICY

Recommended default:
Keep deferred until mandate, membership, access and record ownership are defined.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Keeps committees out of V1 workflow and avoids premature permissions.

Status: PENDING
Decision must come from local policy/governance.

### 13.7 Risk register

Decision:
Should a hospital-wide risk register remain separate/deferred from incident reporting?

Options:
- APPROVED to defer
- NOT APPROVED to defer; separately define scope, ownership and scoring
- NEEDS POLICY

Recommended default:
Keep deferred; the audit found no established QPS risk-register method.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Avoids conflating report intake with prospective risk tracking.

Status: PENDING
Decision must come from local policy/governance.

### 13.8 Cross-hospital safety alerts

Decision:
Should cross-hospital QPS safety alerts remain deferred?

Options:
- APPROVED to defer
- NOT APPROVED to defer; define content owner, approval and recipients
- NEEDS POLICY

Recommended default:
Keep deferred; existing specialty alerts remain in their source modules unless a separate alert governance process is approved.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Excludes system-wide alert authoring/distribution from V1.

Status: PENDING
Decision must come from local policy/governance.

### 13.9 External reporting automation

Decision:
Should automated external/regulatory submission remain deferred?

Options:
- APPROVED to defer automation
- NOT APPROVED to defer; define authority, trigger, approval, deadline and confirmation first
- NEEDS POLICY

Recommended default:
Keep automation deferred; any approved reporting can be tracked manually before considering submission integration.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Excludes external transmission and automated reporting from initial scope.

Status: PENDING
Decision must come from local policy/governance.

## 14. Legacy data / database decision

This gate does not select a migration strategy or canonical database model. The audit found schema snapshots and a production-backup archive, but did not inspect live database rows. Resolve ownership and retention before deciding how to handle legacy records.

### 14.1 Legacy incidents retention

Decision:
Should existing hms.incidents records be retained?

Options:
- Retain in place
- Retain read-only
- Migrate after an approved mapping
- Archive under another approved process
- NEEDS POLICY after target-database inventory

Recommended default:
Preserve records pending a read-only inventory and ownership decision; do not delete or change them as part of this gate.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Determines migration/backfill and compatibility requirements.

Status: PENDING
Decision must come from local policy/governance.

### 14.2 Legacy public_reports retention

Decision:
Should existing hms.public_reports records be retained?

Options:
- Retain in the existing owner workflow
- Retain read-only
- Migrate after an approved mapping
- Archive under another approved process
- NEEDS POLICY after ownership/data review

Recommended default:
Preserve pending a read-only inventory; do not assume every public report is a QPS record.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Determines owner, access and migration scope.

Status: PENDING
Decision must come from local policy/governance.

### 14.3 Relationship between incidents and public_reports

Decision:
Do legacy incidents and public_reports represent the same QPS workflow, separate workflows, or overlapping workflows?

Options:
- Same workflow after verified mapping
- Separate incident and public-feedback workflows
- Partial overlap with explicit referral/linking
- NEEDS POLICY after schema and record review

Recommended default:
Do not merge or select a canonical model until the target schema, data and ownership are reconciled.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Controls model selection, identifiers, history preservation and duplicate handling.

Status: PENDING
Decision must come from local policy/governance.

### 14.4 Historical record migration

Decision:
Should historical records be migrated into a future QPS workflow?

Options:
- YES, after approved record mapping and data validation
- NO, retain them in the existing system
- Keep read-only access and migrate only selected records
- NEEDS POLICY

Recommended default:
Do not migrate until source ownership, sensitive fields, identity handling and history preservation are approved.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Determines migration mapping, backfill, audit preservation and cutover plan.

Status: PENDING
Decision must come from local policy/governance.

### 14.5 Historical records read-only

Decision:
Should historical incidents/public reports remain read-only after any transition?

Options:
- YES, historical source remains read-only
- NO, records move into the new workflow
- Different handling by source table/status
- NEEDS POLICY

Recommended default:
Preserve historical source values and history; any edit/migration behavior must be specifically approved.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines record permissions, correction behavior and migration compatibility.

Status: PENDING
Decision must come from local policy/governance.

### 14.6 Historical public-report owner

Decision:
Who owns historical public reports that are not QPS safety cases?

Options:
- Administration/Patient Relations
- QPS
- Shared ownership with distinct case types
- Another named department
- NEEDS POLICY

Recommended default:
Assign general grievances to the locally designated Administration/Patient Relations owner and QPS safety cases to QPS, subject to actual record review.

Requires local policy: YES
Requires clinical approval: NO
Implementation impact:
Defines historical access, referrals, retention and ownership transfer.

Status: PENDING
Decision must come from local policy/governance.

### 14.7 Recurring-issue records

Decision:
Should recurring_issue records become part of QPS, remain separate, or be linked only?

Options:
- Include after verified mapping and ownership approval
- Keep in their existing owner workflow
- Link selected records to QPS cases
- NEEDS POLICY after live data review

Recommended default:
Do not convert recurring-issue cases into QPS cases without mapping their meaning, owner and history.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Determines linkage/model scope and historical action handling.

Status: PENDING
Decision must come from local policy/governance.

### 14.8 Records owned by Administration/Patient Relations

Decision:
Which historic/current records must remain under Administration/Patient Relations rather than QPS?

Options:
- All general grievances remain with Administration/Patient Relations
- Define a safety-related referral subset
- Another approved split of ownership
- NEEDS POLICY

Recommended default:
Preserve Administration/Patient Relations ownership for non-safety grievances and approve a controlled referral path for safety concerns.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines referral, access and retention behavior without selecting a database model.

Status: PENDING
Decision must come from local policy/governance.

## 15. Canonical workflow decision record

Complete these summary decisions after the detailed sections above are approved. This section records the approved policy needed before a workflow and persistence design can be selected. It does not choose a database model.

### 15.1 Approved QPS scope

Decision:
What is the approved QPS V1 scope after reportability, complaints and deferred areas are resolved?

Options:
- Record the locally approved scope from sections 2, 3 and 13
- Keep scope pending
- Another formally approved scope

Recommended default:
Use only the bounded workflow proposed by the readiness audit after explicit local approval; keep analytics and governance extensions deferred unless separately approved.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Sets the product/workflow boundary for later design.

Status: PENDING
Decision must come from local policy/governance.

### 15.2 Approved ownership

Decision:
Which named office, department and roles own QPS triage, investigation, action verification, closure and reopening?

Options:
- Record approved owners from section 1
- Keep ownership pending
- Another formally approved responsibility matrix

Recommended default:
Use a named QPS owner and distinct, explicit role assignments for triage, investigation, verification and closure.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines future role and assignment model.

Status: PENDING
Decision must come from local policy/governance.

### 15.3 Approved report types

Decision:
Which reportability categories are approved, rejected or still pending?

Options:
- Record decisions from section 2
- Keep all types pending
- Another approved type list

Recommended default:
Use only report types explicitly approved in section 2; retain all others as unavailable or pending, according to the hospital's decision.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines accepted type values and routing.

Status: PENDING
Decision must come from local policy/governance.

### 15.4 Approved confidentiality model

Decision:
Which approved roles can see the queue, full case, identities, evidence, exports and audit/access history?

Options:
- Record the approved access matrix from sections 4 and 10
- Keep confidentiality model pending
- Another formally approved access matrix

Recommended default:
Use least-privilege, case-assigned access with separately controlled reporter/patient/staff identities and de-identified management summaries.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines authorization, field projection, export and audit behavior.

Status: PENDING
Decision must come from local policy/governance.

### 15.5 Approved severity model, if any

Decision:
Is there an approved severity/harm model for V1, or is classification explicitly deferred?

Options:
- Approve a named terminology and value set with clinical authorization
- Explicitly defer severity/harm classification
- Keep decision pending

Recommended default:
No severity values or automated classification until local clinical approval is recorded.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines validated values, assignment/reassessment behavior and escalation rules, or omits the field from V1.

Status: PENDING
Decision must come from local policy/governance.

### 15.6 Approved investigation rules

Decision:
Which reports require investigation, who investigates, and when is RCA required?

Options:
- Record approved rules from section 7
- Keep investigation/RCA rules pending
- Another formally approved rule set

Recommended default:
Use explicit human triage and methodology-neutral investigation rules; make RCA conditional on a local decision.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines investigation states, required evidence and assignments.

Status: PENDING
Decision must come from local policy/governance.

### 15.7 Approved action and verification rules

Decision:
Which action owners, due-date rules, completion evidence, verifier and independence rules are approved?

Options:
- Record approved rules from section 8
- Keep action/verification rules pending
- Another formally approved action policy

Recommended default:
Use one action model with action types, named accountable owner, due date as locally defined, evidence and separately authorized verification.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines action records, transitions, ownership and verification guard.

Status: PENDING
Decision must come from local policy/governance.

### 15.8 Approved closure rules

Decision:
Which closure evidence, dispositions, no-action conditions and reopen rules are approved?

Options:
- Record approved rules from section 9
- Keep closure rules pending
- Another formally approved closure policy

Recommended default:
Require authorized review, recorded disposition/rationale and verification of all required actions; define exceptions explicitly.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines terminal transition and reopen behavior.

Status: PENDING
Decision must come from local policy/governance.

### 15.9 Approved external-reporting responsibility

Decision:
Which approved office owns external reporting, approvals, deadlines and confirmations?

Options:
- Record approved rules from section 11
- State that no external reporting is in V1
- Keep external reporting pending
- Another formally approved responsibility

Recommended default:
No external transmission or automation until the authority, trigger, responsible office, approver and deadline are documented.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Determines whether a restricted submission-tracking record is needed.

Status: PENDING
Decision must come from local policy/governance.

### 15.10 Approved operational metrics

Decision:
Which operational dashboard measures from section 12 are approved, and what are their definitions?

Options:
- Record each approved metric and definition
- Keep dashboard metrics pending
- Another formally approved set of operational measures

Recommended default:
Limit V1 to approved workflow counts/aging and action backlog; do not add clinical indicators here.

Requires local policy: YES
Requires clinical approval: YES
Implementation impact:
Defines dashboard queries, timestamps, filters and export behavior.

Status: PENDING
Decision must come from local policy/governance.

## 16. Approval and implementation gate

No implementation is authorized by this decision document. Once all required policies have been approved, the team must still identify the target development database and reconcile legacy incident/public-report ownership and data before selecting a persistence model.

QUALITY / PATIENT SAFETY IMPLEMENTATION GATE

[ ] QPS owner approved
[ ] Reportability approved
[ ] Complaint routing approved
[ ] Reporter/anonymity policy approved
[ ] Triage rules approved
[ ] Severity/harm taxonomy approved OR explicitly deferred
[ ] Investigation rules approved
[ ] Action ownership approved
[ ] Verification rules approved
[ ] Closure/reopen rules approved
[ ] Confidentiality/access policy approved
[ ] Retention policy approved
[ ] External reporting responsibility approved
[ ] Operational dashboard metrics approved
[ ] Legacy incident/public-report ownership reconciled
[ ] Target development database identified
[ ] Canonical persistence model can now be selected

Final status: **POLICY_GATE_PENDING**

