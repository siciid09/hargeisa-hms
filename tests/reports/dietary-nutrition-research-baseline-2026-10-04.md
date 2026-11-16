# Dietary / Nutrition Research Baseline

**Research date:** 2026-10-04 (Africa/Nairobi)  
**Technical foundation:** [`dietary-nutrition-readiness-audit-2026-10-04.md`](./dietary-nutrition-readiness-audit-2026-10-04.md)  
**Policy classification:** `RESEARCH_BASELINE_PENDING_LOCAL_CLINICAL_VALIDATION`  
**Implementation:** None. No source, database, permission, navigation, or production changes were made.

## 1. Executive conclusion

The research supports a small inpatient meal-order and handoff workflow. It does not support encoding a universal hospital diet catalog, local prescribing rights, fasting durations, food-allergen rules, nutrition scores, or an HGH menu. International and national guidance describes clinical nutrition, hospital food service, and specialist populations; it does not define the exact software states or HGH policy.

Recommended baseline: adult general-ward inpatients receiving oral meals, with a current locally authorized order, visible canonical allergy context, an explicit hold check, and traceable meal preparation/dispatch/delivery or hold. Dietary records service and handoff; Nursing records actual intake when clinically relevant. A missing, unclear, stale, conflicting, or unsafe-to-verify order goes to human clarification, not inferred menu selection.

Defer ICU, maternity/newborn, and pre-procedure workflow from automatic V1 fulfillment. A post-procedure patient can re-enter only after the responsible clinical team has explicitly released any hold and issued a current order. Excluding a population from this Dietary queue does not imply that the population needs no nutrition care; its existing specialty team remains responsible.

The external references do not settle HGH clinical governance, Somaliland professional scope, the authorized orderers, local food/allergen controls, or meal operations. Those require local decisions. **Research status: `REQUIRES_FURTHER_CLINICAL_DECISION`.**

## 2. Sources consulted

- WHO Regional Office for Europe, *Disease-related malnutrition: a time for action* (2023); WHO/UNICEF, *Implementation guidance on the management of wasting and nutritional oedema in children under 5* (2026).
- NICE CG32, *Nutrition support for adults* (last updated 2017).
- ESPEN, *Guideline on hospital nutrition* (2021); ESPEN ICU nutrition guideline (2023, checked against ESPEN's guideline index).
- IDDSI, current framework and detailed definitions v2.2 and testing methods v2.0 (current version page checked 2026).
- EAACI food-allergy diagnosis and management guidelines (2024).
- UK Food Standards Agency, *Allergen guidance for food businesses* (last updated 2026).
- American Society of Anesthesiologists (ASA), 2023 modular preoperative fasting guideline; PubMed record and scope checked.
- Somaliland Ministry of Health Development (MoHD), public Community Health Services and National Health Policy III material.
- HMS technical foundation: the 2026-10-04 read-only readiness audit.

## 3. Source-by-source findings

| Source | What it supports | Limit / V1 consequence |
|---|---|---|
| [WHO Europe malnutrition technical document](https://www.who.int/europe/publications/i/item/WHO-EURO-2023-8931-48703-72392) | Strengthening nutritional care for hospital inpatients and training health professionals; it summarizes ESPEN recommendations for policymakers. | It is not an HGH menu, order-authority, meal-status, or database standard. Use as context and seek local policy approval. |
| [WHO/UNICEF 2026 child guidance](https://www.who.int/publications/i/item/9789240122840) | A separate clinical framework for wasting/nutritional oedema in specified under-five populations, including infants and mother/caregiver considerations. | Its narrow acute-malnutrition scope is not a routine newborn, maternity, or general hospital meal standard. Do not extend adult V1 to newborns based on it. |
| [NICE CG32 recommendations](https://www.nice.org.uk/guidance/cg32/chapter/Recommendations) | Adult hospital nutritional support, trained staff, multidisciplinary care, inpatient malnutrition screening, adequate food/fluid support, and referral for swallowing concerns. The guideline has a specific screening schedule and optional tool example. | UK guidance is not HGH policy. Its screening recommendation identifies a separate clinical-care responsibility; this Dietary service workflow should not invent a tool, score, or schedule. |
| [ESPEN hospital nutrition guideline](https://www.espen.org/files/ESPEN-Guidelines/ESPEN_guideline_on_hospital_nutrition.pdf) | Hospital catering organization, diet prescription/indications, patient perspective, food allergy/intolerance, cultural aspects, food-intake monitoring, and caution that restrictive/modified diets can impair intake. It explicitly excludes surgical ICU from its scope. | It does not prescribe the HMS event names or local catalog. It supports clinical governance and tailored care, not hardcoded universal diet names. |
| [ESPEN guideline index](https://www.espen.org/guidelines-home/espen-guidelines) | Lists a separate clinical nutrition in ICU guideline (2023), in addition to hospital and surgery guidance. | This supports treating ICU nutrition as specialist scope, not assuming the general meal queue covers ICU feeding. It does not say an ICU needs a kitchen ERP. |
| [IDDSI framework documents](https://www.iddsi.org/resources/framework-documents) | Current shared terminology and testing framework for food texture and drink thickness; the page reports framework v2.2 and testing methods v2.0. | IDDSI is a vocabulary/testing standard, not a diagnosis, an indication, or authority to choose a patient's level. Use only if HGH adopts a version and trains/validates its preparation process. |
| [EAACI diagnosis of IgE-mediated food allergy](https://eaaci.org/guidelines-position-papers/eaaci-guidelines-on-the-diagnosis-of-ige-mediated-food-allergy/) and [management guideline](https://eaaci.org/guidelines-position-papers/eaaci-guidelines-on-the-management-of-ige-mediated-food-allergy/) | Clinician-led diagnosis; for confirmed IgE-mediated allergy, culprit-allergen avoidance and specialist dietary advice are part of management. | These guidelines cover defined food-allergy contexts; they do not equate an intolerance, preference, or unverified chart entry with a confirmed allergy, and do not establish the HMS status vocabulary. |
| [Food Standards Agency allergen guidance](https://www.food.gov.uk/business-guidance/allergen-guidance-for-food-businesses) | Accurate allergen information and kitchen allergen/cross-contamination management are food-service safety concerns. | Its legal rules apply to named UK jurisdictions, not Somaliland. Use the process concepts only; local food law and HGH controls govern. It does not require a digital ingredient inventory. |
| [ASA 2023 modular guideline record](https://pubmed.ncbi.nlm.nih.gov/36629465/) | A modular preoperative fasting update whose stated base guideline concerns healthy patients undergoing elective procedures; it addresses selected topics and pediatric durations. | It is not a general inpatient NPO policy and does not establish an all-purpose fasting interval. Do not encode durations or automatically release holds from it. |
| [Somaliland MoHD Community Health Services](https://somalilandmohd.com/community-health-services/) and [National Health Policy III](https://somalilandmohd.com/wp-content/uploads/2023/03/Somaliland_New_HP_Final-1.pdf) | Public MoHD material assigns nutrition-related policy, maternal/child and infant-feeding work, nutrition monitoring, and food-production/service oversight to health-sector functions. | The public material reviewed did not settle HGH inpatient diet-order authority, meal workflow, or the independent prescribing scope of dietitians. Refer those decisions to HGH clinical governance and the responsible Somaliland authorities; do not infer them from general policy text. |

The exact statuses and decision rules below are **research-informed design recommendations**, not verbatim mandates from these sources. Where a source does not set a rule, the table says so and the recommendation is marked for local configuration or validation.

## 4. V1 clinical/workflow baseline

Use the proposed sequence:

`authorized inpatient diet order -> Dietary due queue -> prepare -> dispatch -> delivery / handoff`

or

`order / meal held or not served -> reason -> human resolution`

The active order is the source for the food request. The service event records what Dietary did against the order version it saw. A separate current hold overrides routine meal fulfillment. An order or service correction preserves prior state and actor history. Exact labels, service windows, roles, exception reasons, and acknowledgment requirements are local configuration; tenant checks, actor attribution, history, and preventing fulfillment against a stale order are technical invariants if V1 is built.

ESPEN supports organized hospital catering and safe diet supply, but does not prescribe this precise event vocabulary. The event chain is an operational baseline, not a clinical standard.

## 5. Patient-scope decision

| Population / event | Research baseline for V1 | Status and reason |
|---|---|---|
| Adult general-ward inpatient | Include only after an active admission and explicit current oral diet order; do not derive a diet from diagnosis or ward. | **Include**, with HGH approval of the eligible wards and definition of adult status. NICE/ESPEN are adult hospital sources, but neither defines HGH eligibility. |
| ICU | Exclude from the automatic Dietary queue and meal fulfillment. Maintain clinical review through ICU/clinical nutrition owners. | **Defer.** ESPEN has a distinct ICU nutrition guideline; the general hospital guideline excludes surgical ICU. A future oral-meal handoff can be added only after ICU clinical validation. |
| Maternity/postpartum | Do not auto-include until obstetric, postpartum, and maternal food rules are agreed. A locally approved adult maternal order could later reuse the order/service path. | **Defer/configurable.** WHO/MoHD material treats maternal/child nutrition as a specific policy area; adult general-diet guidance alone does not settle it. |
| Newborn/infant | Exclude from adult V1. Preserve the existing newborn feeding workflow and assign a separate owner/pathway. | **Defer.** WHO/UNICEF child nutrition guidance is population- and condition-specific; no newborn meal menu or infant-feed prescription is proposed here. |
| Surgical/perioperative | A patient with an active procedure-related oral-intake hold is not due for a routine meal. Resume only after an explicit authorized release and current diet order. Pre-op, intra-procedure, and recovery transitions are outside automatic V1 fulfillment. | **Defer/configure.** ASA guidance is procedural and population-specific. No fasting time is inferred. General-ward post-op patients may enter once the responsible team documents release/order under approved local policy. |
| Internal transfer | Preserve the order/history on the same admission, but require destination acknowledgment/revalidation before the next meal if ward/catering context changes. | **Configurable.** No external source defines this HMS transfer behavior. Do not silently drop or silently reinterpret an order. |
| Cross-facility transfer | Hold service until the receiving facility accepts/reconfirms the order and its local catalog mapping. | **Configurable.** Facility menus and policies may differ; no automatic code mapping. |
| Discharge | Close future meal eligibility from the admission discharge event; retain order and completed service history. | **Required workflow invariant if adopted.** Does not create or replace discharge records. |
| Temporary leave/absence | Record a service exception/hold for the affected meal. Reconfirm eligibility on return if clinical context/order changed; do not erase or clinically discontinue the order just because a meal was missed. | **Configurable.** Exact leave, cancellation, and resumption behavior is HGH operations policy. |
| Isolation | Keep the clinical diet order unchanged. Apply the current infection-prevention and food-delivery procedure; if the safe delivery route is unclear, hold and escalate. | **Configurable.** Dietary should not invent isolation precautions or create an Infection Control workflow. |
| Enteral/parenteral feeding or therapeutic product | Not an ordinary meal service item. Refer to the authorized medical nutrition / Nursing / Pharmacy workflow according to product and administration ownership. | **Exclude from Dietary V1.** Existing owner and product classification must be confirmed locally. |

## 6. Order-authority baseline

ESPEN and NICE describe multidisciplinary nutritional care involving clinicians, dietitians, nurses, and other relevant professionals. They do **not** establish Somaliland legal scope or say that every dietitian may independently prescribe. The ASA fasting source likewise does not define Dietary prescribing rights.

- **Create:** allow a clinician with local ordering authority, or a credentialed dietitian only to the extent HGH has approved independent or delegated authority. Dietary kitchen/service staff do not author clinical diet orders by virtue of their service role.
- **Modify/discontinue:** require the same locally authorized role or an explicitly approved delegate. Changes create a new effective version; do not overwrite the order used for a previous meal.
- **Correction/amendment:** author a reasoned, actor-attributed correction/superseding version. Do not silently backdate or delete the prior order.
- **Urgent change:** an authorized clinical actor enters or confirms the urgent order. Dietary can place an operational service hold and contact the responsible clinician when data conflict, but cannot release NPO, choose a diet, or alter a clinical prescription.
- **Authority control:** permission comes from HGH credentialing/role policy and organization scope, not a hardcoded assumption based on title text. The specific lawful scope and supervision/signature rules remain unresolved.

This is a **local-authorization baseline**, not a claim about local law. It must be approved by HGH Medical/Nutrition governance and checked with the appropriate Somaliland professional regulator before implementation.

## 7. Diet / restriction vocabulary

Keep distinct concepts and local catalogs; do not hardcode a universal hospital menu:

| Concept | Baseline representation | V1 handling |
|---|---|---|
| Therapeutic diet | Locally coded, versioned diet type plus effective period and authorized instructions. | Catalog configurable by organization/facility after clinical approval. Do not infer from diagnosis. ESPEN cautions that restrictive diets can reduce intake. |
| Food texture | Separate texture dimension. If HGH adopts IDDSI, store the adopted standard/version and ordered level; do not choose from a diagnosis. | Configurable. IDDSI v2.2 is a candidate shared vocabulary, not an assumed HGH standard. |
| Liquid consistency | Separate from food texture and from fluid-volume limits. If adopted, use the local IDDSI-compatible catalog/version. | Configurable; order by an appropriately authorized clinician after assessment. The app does not calculate or prescribe a level. |
| NPO / fasting | A time-bounded oral-intake hold associated with the responsible order/procedure, separate from a normal diet code. | Use explicit start, scope, orderer, source, release/cancel event, and reason. No default duration; see Section 9. |
| Food allergy | Reference the canonical HMS allergy record and its charted verification/clinical status. | No second allergy table and no inferred ingredient mapping in V1. |
| Intolerance | Separate reported/clinically assessed intolerance concept with provenance; not an allergy status. | Local vocabulary and clinical documentation owner required. |
| Cultural/religious restriction | Separate patient/cultural restriction or preference, with source and patient/representative confirmation as locally approved. | Not a clinical allergy; do not place sensitive narrative on broad kitchen displays. |
| Patient preference | Choice or dislike, distinct from a medical requirement. | May affect selection where menu options exist; it must not override an authorized clinical order. |
| Other clinical restriction | Explicit ordered restriction such as a local therapeutic constraint; retain author and rationale. | Do not derive from conditions, medication, labs, or free-text notes. |
| Oral supplements / enteral products | Distinguish normal meal components from prescribed products or tube feeds. | Product/formulary and dispense/administration records stay with Pharmacy/Nursing/medical nutrition owners. Dietary may only record the meal handoff if explicitly included in policy. |

No specific diet names, clinical indications, fasting durations, nutritional targets, or texture levels are proposed as HGH values.

## 8. Allergy / restriction safety model

The technical audit found a canonical `allergies` table with substance, type, verification/clinical status, criticality, reaction, note, and recorder fields, but no ingredient catalog or food-allergen mapping. EAACI supports clinician-led diagnosis for IgE-mediated food allergy and avoidance of confirmed culprit allergens. FSA guidance supports accurate allergen information and cross-contact controls in food service; its legal duties are UK-specific and are not imported as Somaliland law.

1. **Verified/clinically confirmed allergy:** show the canonical allergy record and its source status. Dietary consumes a projection/reference; only the Clinical Records/allergy owner changes its clinical status.
2. **Unverified, unknown, or incomplete allergy record:** show the exact charted status and label it for review. Do not represent missing verification or missing entries as “no allergy.”
3. **Intolerance:** display/document separately; do not relabel as allergy or lower/raise severity algorithmically.
4. **Preference or cultural/religious restriction:** keep separate from allergy and clinical restriction. A preference is not allergy evidence.
5. **Clinical restriction:** comes from a current authorized order, not an allergy or preference field.

The Dietary queue should show only the minimum needed for safe food handling: current allergy/restriction indicator, source status, substance/reaction details needed by the approved process, the current diet order/version, and unresolved review state. Restrict detail to authorized staff; do not expose unrelated diagnoses or full clinical notes to kitchen roles.

**Human clarification is required** when the chart status is unknown/unverified or conflicting; a food allergy is recorded but the meal's ingredient/allergen and cross-contact status cannot be checked; an order conflicts with an allergy/restriction; the patient reports an additional restriction; or the order is stale/unclear. V1 must not mark a meal “allergy safe” from the chart alone. If HGH has no reliable manual kitchen allergen check, affected service must remain on hold until a safe local process exists. A full digital recipe/ingredient inventory is not mandated by these sources, but a real point-of-preparation allergen verification process is essential to any claim of safe service.

## 9. NPO / fasting semantics

ASA's 2023 document is a modular update to elective preoperative fasting guidance; it is not a general inpatient oral-intake policy. No general fasting time is encoded here.

- Represent a hold separately from a diet choice, with explicit scope (for example, which oral meal/service is blocked), start time, order source/authorized actor, and a release/cancellation event. Optional planned end time is informational; it does not itself prove clinical release.
- Associate a procedure-related hold with the procedure/encounter when that relationship is available. The responsible perioperative/clinical team owns creating and releasing it.
- An active hold blocks meal due/preparation/dispatch. Recheck it transactionally before dispatch/handoff; an order change or new hold after preparation requires human revalidation before service.
- Never auto-release on elapsed time, return from theatre, a meal-window boundary, transfer, shift change, or presumed procedure completion. Require explicit release by the approved responsible role. Stale/indefinite holds go to a clarification queue.
- For urgent holds, stop unserved meals and immediately route to the locally defined clinical escalation path. Whether an already dispatched meal can be recalled and who acknowledges a hold are local procedures.
- Medication, water, oral care, enteral feeding, and other exceptions are not inferred from a dietary “NPO” flag; the order must specify its scope or be clarified by the clinical owner.

The “active hold blocks oral meal service” behavior is a **mandatory system safety invariant if adopted**. Who may place/release a hold, what its scope means, procedures covered, notification path, and any duration remain local clinical policy. The ASA source does not support a universal duration or automatic release rule.

## 10. Meal-service lifecycle

| Event | Recommended V1 meaning/data | Policy status |
|---|---|---|
| Ordered | Current authorized order, patient/admission, effective interval, diet code/instructions, orderer, version. | Required record; vocabulary and authority locally approved. |
| Due | Projection for a configured facility meal window where an eligible admission has a current order and no hold. | Meal windows and due-generation/cutoff rules configurable. |
| Prepared | Dietary actor records that meal preparation began/completed against a specific order version. | Include a simple service state; no recipe or production batch ERP. |
| Dispatched | Dietary actor/time, service window, destination, and order version. | Include if needed for handoff traceability. |
| Delivered / handed off | Delivery location and actor/time. If local policy requires a Nursing receiver, capture receiver and acknowledgment time. | Acknowledgment requirement is configurable. Delivery does not equal consumption. |
| Held / not served | Reason, actor/time, current order version, and resolution/escalation status. | Required exception path; approved reason catalog configurable. |
| Refused / absent | Service outcome/time and minimal reason when known. | Do not imply intake or create an intake ledger. Nursing records clinical intake/refusal when relevant. |
| Corrected | Append-only correction with reason, actor, time, prior event reference. | Required audit/history behavior; no hard delete or mutation that hides prior service. |

Derive patient meal status from the current eligible order plus service events; do not maintain a conflicting free-standing status. Record order version at each service transition. Duplicate submissions need idempotency protection, and stale-version transitions must be rejected for human review. ESPEN addresses catering and food-intake monitoring but does not specify these software statuses; exact lifecycle labels and operational timing require HGH approval.

## 11. Nursing / Dietary ownership boundary

- **Dietary owns:** order-to-food-service queue projection, preparation/dispatch/delivery, operational holds and reasons, and handoff traceability.
- **Nursing owns:** bedside care, actual patient intake/consumption when clinically relevant, refusal/feeding observations in the existing Nursing intake-output workflow, and bedside escalation.
- **Handoff payload:** patient/admission identity, current order and version, meal window, destination, active hold, and approved allergy/texture information needed for safe service. No unrelated clinical note or diagnosis dump.
- **Not equivalent:** “delivered” or “nurse received” does not mean “patient ate.” Dietary must not create a second intake-output ledger. Whether every meal requires positive nurse acknowledgment is an HGH workflow decision.

ESPEN/NICE support multidisciplinary nutrition care and monitoring. The exact module ownership split above follows the current HMS architecture audit and is an application boundary, not an external clinical rule.

## 12. Nutrition-assessment decision

**Defer a structured nutrition assessment from Dietary V1.** An order-to-meal handoff can operate from an authorized diet order; adding screening scores, anthropometry, goals, diagnoses, or monitoring would turn it into a second clinical-assessment system.

This does **not** mean nutritional screening is unnecessary. NICE CG32 recommends inpatient screening by appropriately trained professionals; WHO Europe highlights nutritional care and training. The HMS `nursing_assessments.nutrition_risk` field is free text and is not evidence of a locally approved screening instrument or complete nutrition-assessment workflow. HGH must identify the current owner and approved process separately. This report selects no tool, score, threshold, timing, or goal system.

## 13. Inventory / kitchen / billing decision

V1 does **not** require ingredient stock, recipes, full menu-cycle planning, food inventory, kitchen ERP, waste tracking, food costing, or per-meal billing. ESPEN supports organized hospital catering and patient-appropriate foods; it does not require these functions to be implemented as a new HMS subsystem. The audit found shared inventory/procurement and billing owners but no food-specific ledger.

The minimum service workflow does require staff to know what meal was prepared and whether it was delivered or held. For allergy safety, ingredient/allergen confirmation and cross-contact controls must exist operationally; that may use current kitchen records/manual procedures rather than an HMS recipe system. If HGH cannot verify food allergens reliably with its current process, the clinical owner must decide whether a narrow allergen catalog/integration is a go-live prerequisite. Do not create a duplicate inventory/procurement, Pharmacy, or Billing ledger. Any approved future ingredients/stock/waste belongs to Inventory/Procurement; prescribed nutrition products belong with the appropriate Pharmacy/clinical workflow; charges remain Billing-owned.

## 14. Configurable versus hardcoded rules

| Hardcoded technical invariants | Versioned organization/facility policy configuration |
|---|---|
| Auth-derived actor; tenant/facility and parent-record validation; patient/encounter/admission consistency; no stale-version service; active oral-intake hold blocks service; append-only audit/corrections; idempotency and duplicate protection; no automatic clinical inference. | Eligible wards/populations; locally authorized orderer/delegate roles; catalog codes/labels and translations; whether IDDSI is adopted and which current version; meal windows/cutoffs; hold/refusal/absence reason catalog; urgency/escalation recipients; destination handoff/acknowledgment; transfer/leave/discharge/isolation procedures; local allergen verification process; any approved billing/service fee. |

Clinical configuration must carry an owner, version/effective date, review/approval record, and audit history. Facility configuration must not disable tenant isolation, clinical history, stale-order rejection, or the active-hold block. Do not hardcode an old IDDSI version, universal menu, or external legal allergen list.

## 15. Explicit assumptions

1. V1 is a service workflow for ordinary oral meals, not a complete clinical nutrition-support system.
2. “Adult,” eligible ward, and current admission status follow locally approved HMS definitions; this report sets no legal age cutoff.
3. Every served diet requires an authorized current order; no default “regular” diet is inferred when an order is absent.
4. Existing allergies remain canonical. Existing free-text preferences, Nursing nutrition risk, and notes are context only, not orders.
5. A kitchen allergen verification procedure exists or will be approved before service of a patient with a recorded food allergy; HMS must not claim safety from missing chart data.
6. External guidance is a research baseline, not HGH policy and not a substitute for local legal/regulatory review.

## 16. Items requiring later local clinical validation

- Scope matrix for adult general wards, ICU, maternity/postpartum, newborns, surgical/perioperative, enteral/parenteral support, transfers, leave, isolation, and discharge.
- Who may independently sign, co-sign, change, suspend, release, and discontinue diet/NPO orders; credentialing, delegation, supervision, and emergency escalation.
- Approved diet catalog, clinical restriction vocabulary, allergy/intolerance/preferences distinctions, IDDSI adoption/version/training, local foods and language.
- NPO/fasting order scope, procedure link, start/release owner, urgent response, after-procedure release, stale-hold escalation, and whether exceptions are documented elsewhere.
- Meal windows, menu choices, preparation/delivery roles, handoff recipient/acknowledgment, refusal/absence, late order, unavailable meal, and meal correction process.
- Current HGH kitchen allergen/ingredient information and cross-contact procedure; what the HMS may safely display or assert.
- Where nutrition screening and structured nutrition assessment occur today; whether current Nursing documentation is adequate; approved instrument/process owner if not.
- Whether special supplements or therapeutic products are Pharmacy/clinical orders and whether any ordinary/special meal is billable.
- Required local MoHD, NHPC, and hospital approvals. Public MoHD material reviewed does not settle these hospital-level choices.

## 17. Recommended final V1 scope

Proceed to a master implementation prompt only after the HGH clinical owner signs off on the policy items that affect patient eligibility, order authority, diet vocabulary, allergy handling, holds, and service handoff. The bounded V1 should then contain:

- Adult general-ward oral meal orders linked to the existing patient, encounter, and active admission.
- A locally approved and versioned diet catalog; no algorithmic diet selection.
- A Dietary due/hold queue with canonical allergy context and human clarification states.
- Simple per-meal preparation, dispatch, delivery/handoff, hold/not-served/refusal/absence events tied to the order version.
- Explicit NPO/clinical hold protection with responsible clinical release; no fasting durations or timed auto-release.
- Nursing handoff and existing intake/output integration without a duplicate consumption ledger.
- Transactional audit/history, actor attribution, tenant/parent integrity, idempotency, and expected-version concurrency controls from the technical audit.

Exclude full menus/recipes, ingredient stock, costing, food waste, structured nutrition screening/assessment, enteral/parenteral feeding, infant feeding, and meal billing from Dietary V1 unless a separate approved requirement expands it.

## 18. Inputs required for the eventual master implementation prompt

The implementation prompt should include explicit approved values/decisions for:

1. Included facility, wards, eligible adult definition, and excluded/specialty patient groups.
2. Named clinical and operational owners; orderer, modifier, release, fulfillment, and acknowledgment role matrix; applicable credentialing/legal confirmation.
3. Diet/restriction catalog, allergy-review rule, preference/privacy handling, and whether IDDSI v2.2 is adopted and by whom.
4. NPO/hold semantics, order source and procedure link, start/release policy, urgent escalation, and no-auto-release requirement.
5. Meal slots, service states/reasons, delivery receiver, refusal/absence handling, and response to order changes after preparation.
6. Existing kitchen allergen verification process and the exact point at which an unsafe/unknown meal is held.
7. Confirmation that structured nutrition assessment, ingredients, inventory, waste, costing, and billing are excluded or separately approved with named owning domains.
8. Organization/facility configuration and least-privilege permission grants, audit retention/correction expectations, idempotency scope, and version conflict behavior from the technical readiness audit.
9. HGH clinical governance sign-off and any MoHD/NHPC review required before production use.

## Final status

**REQUIRES_FURTHER_CLINICAL_DECISION**

The research establishes a bounded baseline, but it cannot settle HGH's eligible populations, prescribing authority, catalog, allergy verification process, NPO release authority, meal acknowledgments, or independent screening ownership. This report remains `RESEARCH_BASELINE_PENDING_LOCAL_CLINICAL_VALIDATION`; it does not represent WHO, ESPEN, NICE, or other source material as Hargeisa Group Hospital policy.
