# Dietary / Nutrition Readiness Audit

**Audit date:** 2026-10-04 (Africa/Nairobi)  
**Scope:** Current repository contents and configured HMS database; read-only discovery  
**Database changes / source changes / permission changes / navigation changes:** None. This report is the only file created.

## 1. Current Dietary/Nutrition schema

The current `hms` catalog contains 203 tables, one view, 540 indexes, 1,316 constraints, and 114 non-internal triggers. It has no RLS-enabled tables or RLS policies. A transaction explicitly marked `READ ONLY` confirmed **no Dietary/Nutrition/meal/menu/food/kitchen/waste table or view**, so there are no Dietary-owned constraints, indexes, or triggers. No Dietary migration was found in the checked-in migration directory. Aggregate counts in the inspected database: patients 6, encounters 7, admissions 4, allergies 3, nursing assessments 1, ICU assessments 0. No patient-identifying values were selected.

Related but non-equivalent fields are present:

- `nursing_assessments.nutrition_risk` and `icu_assessments.nutrition_status` are free-text clinical context, not diet orders or meal-service state.
- `newborn_records.feeding_method` / `feeding_status` and `postpartum_records.breastfeeding_status` are narrow maternity/newborn data, not a general dietary workflow.
- `allergies` has patient/optional encounter, substance name/code, allergy type, clinical and verification status, criticality, reaction summary, recorder and note. It is a generic allergy record; it does not model ingredients, cross-contact, food avoidance instructions, or meal restrictions.
- The patient-preferences API stores communication/accessibility fields and free-text religious/cultural notes. It is not a structured, clinically verified restriction or meal order.
- General inventory/stock, procurement, and billing tables exist, but none is Dietary-specific. No ingredient, menu-consumption, kitchen waste, or food-service charge relationship was found.

Patient, encounter, and admission are reusable anchors: an admission references a patient and encounter; an encounter references its patient, facility, and department; a patient carries `organization_id`. No Dietary foreign keys currently connect to them.

## 2. Existing backend, API, and UI

No Dietary/Nutrition module, controller, service, repository, validation, API route, workspace, page, or navigation entry was found. Existing adjacent APIs include patient allergies/preferences/clinical notes, Nursing assessments/intake-output, admissions, and shared inventory and billing workflows. These are integration points, not current diet-order write paths.

`src/lib/permission-codes.ts` defines both `nutrition.read/create/update` and `dietary.read/create/update`. These are source constants only: no current database permission rows or role assignments match either namespace, and no Dietary code consumes them. Do not treat these placeholders as an implemented RBAC system.

## 3. What is already usable

- Canonical patient, encounter, admission, facility, department, staff, authenticated-user, and organization models and APIs.
- Existing allergy chart and organization-scoped allergy service. Dietary can read this source; it should not create a second allergy record or silently convert an unverified allergy into a diet prescription.
- Nursing’s nutrition-risk field, intake/output records, corrections, and task workflow; Clinical Notes for general authored notes.
- Generic inventory/procurement and Billing charge flows, if later approved and invoked through their owning services.
- Established implementation patterns: service/repository/validation boundaries; authenticated organization scope; actor derived from auth; transaction-bound audit writes; explicit state actions; append-only correction/history; expected-version checks and idempotent requests. Nursing and Admissions provide scoped clinical workflows; Emergency/Triage and Blood Bank provide action/history/idempotency patterns; ICU provides database-enforced version, history, and tenant-integrity patterns. These are patterns to follow, not evidence of existing Dietary capability.

## 4. What is missing

There is no canonical diet order/plan, diet or restriction catalog, patient-specific food restriction record, structured nutrition assessment, Dietary note workflow, menu or meal plan, meal schedule, kitchen production state, meal dispatch/delivery record, patient meal status, Dietary staff role/grant, Dietary audit history, Dietary API, or Dietary UI. No workflow was found that connects an active order to an admission census or meal delivery. Generic notes/preferences and free-text risk fields cannot safely substitute for these records.

## 5. Recommended V1 workflow

Keep V1 to **inpatient diet orders and basic meal-service handoff**:

1. A locally authorized clinician or dietitian records an effective, time-bounded diet order against the existing patient, encounter, and active admission. Use one order with a locally approved diet type and explicit instructions/restrictions; do not create parallel “plan” and “order” sources of truth.
2. A Dietary queue shows currently admitted patients by facility/ward and the current order, with allergy verification/status and order freshness visible. It must make missing, conflicting, or unclear instructions explicit for clarification; it must not infer a diet from a diagnosis, free text, or allergy label.
3. For a locally configured meal window, Dietary records preparation/dispatch/delivery or a held/not-served outcome with a reason and actor. Tie the service record to the order version used so subsequent order changes do not rewrite past service.
4. Nursing remains responsible for bedside intake, consumption, and clinical intake/output documentation. Dietary may record handoff/delivery; it should not create a second consumption ledger.
5. Stop/correct/supersede orders through explicit actions with a reason and preserved history. Admission discharge/transfer handling and urgent order changes need a locally approved rule.

Do **not** include menu-cycle planning, recipe/ingredient production, food inventory, waste, costing, or a full dietitian assessment/goal system in V1 unless the hospital confirms that operational need. Use Nursing nutrition risk and existing Clinical Notes meanwhile; add a structured dietitian assessment only as a separately approved clinical requirement.

## 6. Database changes required

After policy approval, expect an additive migration for a small dedicated model, likely:

- A versioned `diet_orders` record linked to patient, encounter, admission, facility/organization, orderer user/staff, effective interval, status, approved diet type/instructions, and correction/supersession reference.
- A small organization/facility-scoped catalog for approved diet types and any structured restriction vocabulary required by policy. Keep food allergies in `allergies`; model preference, intolerance, clinical restriction, and allergy distinctly.
- A `dietary_meal_services` record keyed to the admission/order version, service date and approved meal slot, with fulfillment state, reason, event times, and authenticated actor. Add uniqueness/idempotency protection for duplicate service submissions.
- Append-only order/service event or correction history, appropriate audit linkage, optimistic version fields, and query indexes for organization/facility, active admission, status, effective time, and service date.

Use foreign/composite keys or equivalent database guards for patient/encounter/admission/facility/staff tenant consistency, valid intervals, allowed state transitions, and immutable history. Exact tables and constraints depend on the approved order cardinality, diet vocabulary, meal slots, and service-state policy. RLS is absent across `hms`; application tenant checks and relational guards are therefore essential.

## 7. Backend/API changes required

Add a dedicated Dietary module with validated list/read/create/update-or-correct and explicit order actions, meal-service actions/history, and catalog reads/management only if needed. Bind nested IDs to authenticated organization/facility and verify patient = encounter = admission; require an active matching admission for the proposed inpatient V1. Derive user and staff actors on the server. Perform parent validation, state transition, version update, history, and audit in one transaction. Do not write diet orders through generic patient preference, clinical-note, nursing-assessment, task, or care-plan APIs, or directly into inventory/billing tables.

## 8. UI/workspace required

Create a focused Dietary census/service workspace after the clinical contract is approved: facility/ward filters; active inpatients; current order, effective time and version; visible allergy verification/context; due meal window; prepare/dispatch/deliver/hold actions; clear reasons and action history; empty/loading/error states; and deep links to the patient chart and admission. Provide an order editor only to authorized orderers. Use small-screen and keyboard-accessible forms. Do not expose menu/recipe/ingredient management in V1.

## 9. Permissions required

Reconcile the existing `dietary.*` and `nutrition.*` constants into one canonical namespace for V1; do not activate both. A least-privilege matrix should distinguish read, order create/update/correct/stop, meal-service update, and catalog administration. Clinician/dietitian privileges to prescribe or modify orders require explicit clinical governance; Dietary service staff should fulfill but not prescribe unless explicitly authorized. Nursing receives only the access/actions needed for its handoff and existing intake/output responsibilities. Scope every permission check to organization/facility and, where supported, department. Add no automatic grants and no cross-tenant role assignments.

## 10. Audit, security, idempotency, and concurrency

- Scope every query through authenticated organization/facility and the linked patient/encounter/admission; bind route parent IDs to body records. `hms` has no RLS, so a permission check alone is insufficient.
- Derive actor IDs from the authenticated user/staff relationship; never accept them from client payloads. Record who ordered, changed, prepared, dispatched, held, and acknowledged each action.
- Write the audit event and append-only clinical/service history in the same transaction as each state change. No hard-delete of an order or completed service; corrections require a reason and preserve the prior version.
- Add a domain idempotency key with request fingerprint and replayable outcome for create/action calls; scope uniqueness to tenant, actor/operation as approved. Repeated keys with a different payload must conflict.
- Use expected-version compare-and-swap and row locks for order changes and service transitions; define duplicate active-order and same-meal-slot behavior explicitly. Enforce unique service slots at the database boundary. Keep audit, history, and idempotency completion atomic.
- Surface stale/unverified allergy information and unresolved orders for human clarification; do not implement inferred clinical warnings or automatic restrictions without approved rules.

## 11. Cross-domain ownership boundaries

| Domain | Owns | Dietary integration |
|---|---|---|
| Dietary | Inpatient diet-order operationalization, approved diet catalog, meal queue and fulfillment/handoff state | Does not own patient/admission, allergy, inventory, clinical note, or billing ledgers |
| Clinical Records / authorized prescriber | Canonical diagnoses, encounter chart, allergies, authored clinical notes, and authorization for clinical diet restrictions | Dietary reads chart context and links the order to the source encounter; nutrition-specific assessment needs a separate ownership decision |
| Nursing | Nutrition-risk screening in Nursing assessments, bedside receipt/consumption and intake/output, care tasks | Dietary sends order/meal handoff context; Nursing retains clinical intake documentation |
| Pharmacy | Medicines, prescribed oral supplements/enteral products when classified and dispensed as formulary products | Dietary does not create duplicate medication, supplement, or dispensing records |
| Inventory / Procurement | Stock catalog, lots, balances, requisitions, purchases, valuation, and stock adjustments | V1 tracks no food ingredients; any later kitchen stock/waste flow must use the owning inventory/procurement model |
| Billing | Service catalog, charge eligibility, invoices, payments, and refunds | V1 adds no meal charge. If local policy requires one, Dietary invokes the Billing owner flow; it does not create charges directly |

## 12. Required tests (not run)

- Migration/catalog invariants: tenant-aware parent references, valid/effective intervals, allowed transitions, immutable history, indexes, and duplicate active-order/service-slot policy.
- Service/API rules: patient/encounter/admission mismatch, discharged or cross-organization admission, unauthorized orderer/fulfiller, forged actor, route-parent mismatch, stale order, allergy visibility, correction reason, and forbidden delete.
- Idempotency and race tests: exact replay, same key/different payload, concurrent order versions, duplicate meal delivery, and concurrent stop/change versus fulfillment.
- Transaction tests: order/service action, event history, audit, and idempotency outcome all commit or roll back together.
- Authenticated cross-organization/facility/department isolation and least-privilege role matrix, including no unintended Nursing, Pharmacy, Inventory, or Billing mutation.
- Workflow integration: admission/ward census → order → meal handoff → Nursing intake/output ownership → order correction/transfer/discharge behavior.
- UI checks for accessible actions, safe missing/unverified data states, duplicate-submit feedback, and responsive Dietary queue. No tests were run during this audit.

## 13. Clinical/policy questions requiring owner decisions

1. Is V1 limited to admitted inpatients, and how do ICU, newborn, maternity, day-surgery, transfer, discharge, isolation, and temporary leave cases behave?
2. Which roles may initiate, approve, change, suspend, and discontinue a diet order? Is a dietitian permitted to prescribe independently or only under a clinician’s order?
3. What local diet-type/restriction vocabulary is approved? How are allergy, intolerance, preference, cultural/religious restriction, texture/liquid consistency, supplement, and NPO/fasting represented and prioritized?
4. Who owns procedural fasting/NPO instructions, how are effective times and release documented, and what prevents meal service during a hold?
5. Which meal windows, fulfillment statuses, exception reasons, patient refusal/absence handling, and escalation path are required? Who acknowledges bedside receipt?
6. Are structured nutrition screening, assessment, goals, or dietitian notes in V1? If so, which approved instrument, role, frequency, and correction/signature workflow?
7. Are meals included in admission charges, and is any special diet billable? Are ingredients/stock/waste a confirmed local requirement?

## 14. External clinical/research references

No external reference was needed to establish this architecture and ownership inventory. Before implementing any clinical diet catalog, screening instrument, threshold, texture/fasting rule, or automated allergy/restriction logic, use the hospital’s approved policy and have the clinical owner validate it against appropriate authoritative clinical references. This audit does not prescribe clinical criteria.

## 15. Final status

**REQUIRES_CLINICAL_APPROVAL** — the current system has no Dietary workflow, and safe order vocabulary, prescribing authority, allergy/restriction handling, meal-service states, and NPO/fasting behavior cannot be inferred from schema. The narrow inpatient order-to-handoff V1 is technically scannable, but those clinical and operational decisions must be approved before implementation.

**Evidence note:** Prior repository audits are historical. The 2026-09-30 HMS architecture audit reported Dietary absent; the present live catalog was rechecked on 2026-10-04. This directory did not resolve as a Git worktree, so no Git status/diff was available; the current filesystem contents were inspected directly.
