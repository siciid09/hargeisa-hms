# Medical Gas — Phase A Research, Architecture and Safety Baseline

**As of:** 2026-10-04  
**Scope:** Read-only repository/schema review and authoritative-source research. No implementation, migration, database write, permission change, or navigation change was made.

## 1. Executive conclusion

Medical Gas is a distinct, safety-critical facilities and clinical-support domain for the **site-specific infrastructure and its operational assurance**. It should not become an HMS control plane for the physical gas plant, valves, alarms, or clinical oxygen delivery.

The HMS already has partial backend foundations for gas types, cylinders and cylinder movements, plus generic assets, maintenance records, inventory, suppliers and procurement. It has no Medical Gas system registry, distribution/terminal map, structured inspections or tests, alarm/fault workflow, work-order workflow, or Medical Gas UI. The existing gas APIs are generic CRUD and do not provide the provenance, immutable records or engineering approval needed to assure a medical-gas system.

The current tree provides enough evidence for a bounded Phase B contract, but HGH-specific systems and acceptance rules are not known. A Somaliland Ministry of Health page reports that an oxygen-generation plant was installed at Hargeisa Group Hospital; the page does not establish its current configuration or operating state. Confirm this and inventory the actual source, storage, distribution, alarms, cylinders and gas services with HGH engineering before configuring the system. [Ministry of Health Development: Hargeisa Group Hospital oxygen generation plant](https://somalilandmohd.com/the-minister-of-health-cut-the-ribbon-of-an-oxygen-generation-plant-at-hargeisa-group-hospital/)

**Recommended V1:** a facility-scoped technical registry linked to existing assets; a structured, auditable inspection/test and fault/alarm record; integration with Facilities/Asset Maintenance for work execution; and cylinder traceability only for cylinders HGH confirms it manages. Use configured, approved site data. Do not hard-code pressures, alarm thresholds, purity limits, inspection intervals or emergency actions. Keep the physical alarm panel and approved on-site procedures authoritative.

## 2. Review method and evidence limits

- Inspected current source modules, routes, permission constants, UI/navigation, migration files and tests for facilities, assets, maintenance, gas, inventory, suppliers/procurement, Emergency/Triage, ICU, surgery/anesthesia, nursing, incidents, notifications and audit.
- Reviewed `tests/artifacts/hms-reference-2026-10-01-schema.sql` and the catalog-only `tests/reports/hms-live-schema-capture-2026-09-30.json`. The latter records a read-only catalog capture, no application-row reads, 200 HMS tables and zero RLS policies. It is a schema snapshot, not a current operational inventory.
- Reviewed the migration baseline and current migration filenames. The gas tables are in the schema snapshot/baseline; there is no standalone Medical Gas migration in the current migration directory. Later migrations do not establish system, alarm, inspection or test records.
- No live database connection or row-data inspection was performed. Permission constants and route checks were reviewed; actual role-to-permission assignments and present gas/cylinder records are not evidenced by the catalog-only capture.
- No tests were run because this phase is review only.

## 3. Current HMS architecture findings

| Capability | Current state | Evidence and implications |
|---|---|---|
| Organizations, facilities, departments, locations | **COMPLETE foundation** | Facility/organization/location relationships exist and are used by current services. Medical Gas records should scope to organization and facility; department should be optional context, not the ownership boundary for a shared plant. |
| Generic asset master | **PARTIAL / reusable** | `hms.assets` stores organization, facility, asset number/type/name, manufacturer/model/serial, department/location, purchase/warranty/life, free-text status/criticality and metadata. CRUD APIs and `assets.*` permission constants exist. It has no gas-system topology, engineering approval, version, dedicated audit history or gas safety lifecycle. Use it as the equipment master; do not duplicate compressors, generators, tanks, panels, valves or other equipment in a new asset table. |
| Asset maintenance | **FOUNDATION ONLY** | `hms.asset_maintenance` and `/api/v1/asset-maintenance` store type, scheduled/start/completion times, performer, vendor name, cost, findings, work performed and next due date. Status is limited in validation to scheduled/in-progress/completed/cancelled. There is no separate work-order request/authorization flow, inspection checklist/result model, test instrument/calibration record or attached evidence contract. Performer staff ID is accepted from the request body; changes are not versioned/audited through the shared writer. Reuse and harden this domain for work execution rather than creating parallel Medical Gas maintenance execution. |
| Gas-type catalog | **PARTIAL backend** | `hms.gas_types` is organization-scoped (`code`, `name`, optional `unit`, `active`) with CRUD/search APIs and `gas_types.*` permission constants. It is generic, not a facility-approved installed-system catalog and does not distinguish medicinal gas, medical-device gas, surgical utility gas or vacuum. No gas catalog UI/navigation or gas-specific tests were found. |
| Cylinder registry | **PARTIAL backend/database** | `hms.gas_cylinders` is facility-scoped and records gas type, cylinder number/serial, capacity/unit, current location, arbitrary text status, fill/inspection dates and metadata. Cylinder number is unique per facility. It is not linked to `hms.assets`, suppliers, a fill/product batch or inspection evidence; status/date fields can be edited as ordinary data. The APIs do not implement a controlled lifecycle. |
| Cylinder movements | **PARTIAL and unsafe as a ledger** | `hms.gas_cylinder_movements` records from/to locations, free-text movement type, optional patient/encounter, client-supplied `movedByStaffId`, timestamps and notes. POST creates a row; PATCH can rewrite it. A movement does not atomically update the cylinder's current location/status, so the movement history and current-location field can disagree. No server-derived actor, immutable ledger, version, idempotency or audit event is used. |
| Inventory, suppliers and procurement | **REUSABLE generic foundations** | Inventory item/batch/receipt/stock and supplier/procurement workflows exist. They can own product quantity, lot/batch/expiry, purchasing and vendor records. No Medical Gas linkage was found. A refill/product batch is not the same object as a reusable serialized cylinder or a fixed plant asset. |
| Pipeline/source/terminal/zone-valve/alarm/pressure models | **NOT PRESENT** | The inspected schema has no Medical Gas system, pipeline/area/terminal, source relationship, zone/isolation valve, alarm event, pressure observation, commissioning certificate or external monitoring model. The gas tables do not supply these capabilities. |
| Inspections, testing and calibration | **NOT PRESENT as structured domain workflow** | Cylinder date fields and generic maintenance records are not inspection/test records. No templates, results, evidence, instrument identity/calibration, independent review or approved acceptance criteria were found. |
| Incidents / quality / safety | **DATABASE ONLY / NOT USABLE as a workflow** | `hms.incidents` has facility, patient/encounter, type, severity, narrative, reporter/assignee, status, investigation/corrective action and close time. `incidents.*` permission constants exist, but no incident module/API/UI was found. `hms.public_reports` has patient-safety/immediate-danger fields, but it is not an equipment event model. Neither should be assumed to be an implemented engineering-safety workflow. |
| Emergency/Triage, ICU, surgery/anesthesia, nursing | **COMPLETE for their clinical boundaries; not gas infrastructure** | They contain patient-care workflows and clinical oxygen/ventilator/anesthesia context. They do not register plant, validate pipeline performance, manage engineering alarms or authorize gas isolation. Do not duplicate them or use clinical oxygen observations as a plant monitor. |
| Notifications | **FOUNDATION ONLY** | A `notifications` table and notification-preference UI exist. No general notification delivery/escalation API or Medical Gas recipient rules were found. This cannot be the safety alarm or the only escalation path. |
| Authentication, roles, permissions | **REUSABLE application layer** | API controllers use `requirePermission`; permission constants exist for gas types, cylinders, cylinder movements, assets, asset maintenance and incidents. Facility-specific permission behavior and role assignments need confirmation. The catalog capture has no RLS policies, so application scoping and database relationships are essential. |
| Audit and migration architecture | **REUSABLE** | `audit_logs` and `writeAuditEvent(client, …)` support authenticated app-user attribution and atomic audit writes in caller transactions. The current gas/asset/maintenance services do not use it. The approved baseline plus forward migrations and disposable clean-install tests are the established schema path; do not rewrite baseline/fingerprint artifacts. |
| Medical Gas UI and tests | **NOT PRESENT** | No Medical Gas route, workspace, navigation entry or focused gas/cylinder/maintenance tests were found. Existing APIs do not form a usable end-to-end Medical Gas workspace. |

## 4. Existing Medical Gas capabilities and concrete gaps

The current gas APIs are useful starting points for **organization gas labels and cylinder records**, but not for system assurance. `gas_types` has no per-facility enabled/approved configuration. `gas_cylinders.status` and `gas_cylinder_movements.movement_type` accept arbitrary text. Cylinder movement CRUD does not maintain a single source of truth for current location. Gas/cylinder/movement and maintenance writes lack action-specific transactions, idempotency, optimistic versions and audit events. Client-provided staff IDs are validated for organization membership but are not proof of the authenticated actor.

The current asset master is reusable, but a free-text `asset_type` or metadata blob cannot represent which approved Medical Gas system/component an asset serves, which areas are supplied, what drawing/configuration revision applies, or who accepted commissioning. Asset maintenance is a history form, not a controlled technical work order or compliance evidence system.

## 5. Domain ownership and boundaries

| Area | Recommended owner | V1 boundary |
|---|---|---|
| Fixed plant and equipment master | **Assets / Facilities** | One master asset record. Medical Gas keeps system role, gas/service, parent/area and engineering identifiers as linked operational configuration. |
| Medical Gas system and supply assurance | **Medical Gas** | Facility system inventory, approved source/distribution topology references, operational state as verified by authorized people, structured inspection/test evidence and technical fault/alarm records. |
| Maintenance scheduling, authorization and execution | **Asset Maintenance / Facilities** | Medical Gas raises or links work; execution and closure stay in the shared maintenance owner. The existing maintenance model needs an approved work-order/evidence extension before it can support safety-critical work end-to-end. |
| Medicinal oxygen quality and product batches | **Pharmacy / regulatory quality** | Oxygen for patient use is a medicine. Record/link approved supplier, batch/lot and quality evidence in inventory/pharmacy/procurement; Medical Gas must not certify purity or release product. WHO separates system equipment from medicinal oxygen quality control. [WHO oxygen guidance](https://www.who.int/teams/health-product-and-policy-standards/assistive-and-medical-technology/medical-devices/oxygen), [WHO medicinal oxygen monograph](https://digicollections.net/phint/en/d/Jb/6.1.225.html) |
| Purchasing, receipts, stock quantities and supplier | **Procurement / Inventory / Suppliers** | Reuse item, batch, supplier, PO and goods-receipt records. Do not represent stock quantities as plant topology or duplicate supplier records. |
| Individual cylinder identity and movement | **Existing gas-cylinder capability, aligned to Assets and Inventory** | Retain/extend `gas_cylinders` and append-only movements if local policy confirms scope. Link cylinder to asset master; inventory owns gas product/refill stock and batch. Do not maintain separate conflicting locations/statuses. |
| Patient orders, oxygen flow/FiO₂, saturation, ventilator settings | **Clinical modules** | Medical Gas records infrastructure events, not an oxygen prescription, bedside treatment decision or patient-monitoring substitute. |
| Technical fault / supply alarm | **Medical Gas + Facilities** | Structured fault/alarm record linked to affected system/asset and maintenance work. Not a remote shutoff command. |
| Patient harm or near miss investigation | **Quality / Patient Safety owner to be confirmed** | Do not create an independent patient-safety case workflow inside Medical Gas. The `incidents` table is schema-only in the reviewed tree; its intended owner and activation need a product decision. Link/route to that owner once usable. |
| Immediate clinical response | **Existing clinical/emergency procedures** | HMS can display approved contacts/documents and record notification; it must not invent response steps or replace the physical alarm panel, approved SOP or clinician judgment. |
| Alarm hardware/BMS/IoT | **Plant vendor / building system** | Defer live integration. HMS may later receive a monitored copy after vendor, interface, cybersecurity, failure-mode and responsibility review. |
| Anaesthetic gas scavenging (AGSS) | **Theatre/Anesthesia engineering boundary** | If installed, track as a distinct service/component relationship; do not treat waste scavenging as another medicinal-gas cylinder or conflate it with N₂O supply. ISO 7396-2 covers this system class. [ISO 7396-2](https://www.iso.org/standard/41945.html) |

## 6. Authoritative sources consulted and source-by-source findings

These references are technical baselines, not claims that Somaliland has adopted them. ISO previews are not the full standards; implementation requires the controlled text and a qualified engineer. UK HTM and HSE material is UK guidance and is not Somaliland law.

1. **ISO 7396-1:2016, Medical gas pipeline systems — Part 1.** ISO identifies Edition 3 as current after 2022 review, while its page also says replacement is expected in coming months. Its scope covers design, installation, function, performance, testing, commissioning, documentation, source/distribution/control, monitoring/alarms and gas-specific non-interchangeability for multiple gases and vacuum. It does not imply that every listed service is installed at HGH. Recheck the standard lifecycle and amendments at Phase B. [ISO current page](https://www.iso.org/standard/60061.html)
2. **ISO 7396-2:2007, Anaesthetic gas scavenging disposal systems.** ISO describes a separate AGSS system with design, installation, performance, documentation, testing and commissioning requirements and notes avoiding cross-connections with medical gas/vacuum. It was confirmed in 2022. [ISO page](https://www.iso.org/standard/41945.html)
3. **WHO, Technical specifications for health facility based medical oxygen systems (2024).** WHO describes product safety/performance specifications for oxygen sources, storage and distribution equipment inside health facilities. This informs equipment/specification procurement; it is not a current inventory of HGH assets or a local regulatory approval. [WHO publication](https://www.who.int/publications/i/item/9789240101616)
4. **WHO, Statement on access to quality and safe medical oxygen (2023), and WHO oxygen guidance.** WHO treats medicinal oxygen as a quality-controlled product and describes a source-to-patient system including source, storage, distribution, regulation/conditioning, delivery and patient monitoring. It emphasizes continuity, maintenance and quality assurance. Industrial oxygen must not be assumed interchangeable with medicinal oxygen. [WHO statement](https://www.who.int/publications/m/item/statement-on-access-to-quality-and-safe-medical-oxygen), [WHO oxygen guidance](https://www.who.int/teams/health-product-and-policy-standards/assistive-and-medical-technology/medical-devices/oxygen)
5. **WHO International Pharmacopoeia, Medicinal Oxygen.** The current online monograph specifies analytical tests and product limits for defined medicinal oxygen products. Those values must not be copied into HMS as generic plant alarms or assumed Somaliland law. WHO states the International Pharmacopoeia has legal effect where a national or regional authority expressly incorporates it. Confirm HGH/NRA applicability and have Pharmacy/regulatory staff own product quality. [Medicinal Oxygen monograph](https://digicollections.net/phint/en/d/Jb/6.1.225.html), [Pharmacopoeia scope](https://www.digicollections.net/phint/en/)
6. **WHO, Oxygen Cylinder Safety (2021).** WHO identifies medical oxygen, gas or liquid, as an oxidizing agent with fire/explosion hazard if handled improperly. It supports recording cylinder identity/status/location and training evidence, not inventing storage distances or handling SOPs. [WHO poster page](https://www.who.int/publications/m/item/oxygen-cylinder-safety)
7. **NHS England, HTM 02-01 (publication page updated 19 August 2026).** The current page describes Part A as design, installation, validation and verification, and Part B as operational management; it applies to MGPS in English healthcare premises. Use its system-lifecycle structure as a technical reference only. Roles and legal applicability must be selected locally. [NHS England HTM 02-01](https://www.england.nhs.uk/publication/health-technical-memorandum-02-01-medical-gas-pipeline-systems/)
8. **NFPA 99, Health Care Facilities Code.** The page consulted advertises the 2027 edition as pre-sale and summarizes its risk-based scope; it is not a Somaliland adoption notice. Do not call the advertised edition locally mandatory or use it instead of checking local adoption. [NFPA 99 page](https://www.nfpa.org/product/nfpa-99-standard-development/p0099code)
9. **UK HSE cylinder storage/handling guidance.** This guidance identifies hazards from movement, storage, damage, leak, poor maintenance and human error, and points to site risk assessment, suitable procedures/training and inspection under applicable rules. It supports traceability and evidence concepts, not its UK-specific distances, intervals or laws in HGH. [HSE cylinder handling](https://www.hse.gov.uk/comah/sragtech/techmeascylinder.htm)
10. **Somaliland Ministry of Health Development.** The Ministry’s hospital-services page describes responsibility for hospital policy/standards and supply-chain oversight but does not publish a Medical Gas engineering code in the material found. The Ministry also reports an oxygen-generation plant installed at Hargeisa Group Hospital; the item’s displayed date is incomplete and its current configuration/operational status is not established. These sources support local consultation and an oxygen-system site survey, not conclusions about current plant state. [Hospital-services remit](https://somalilandmohd.com/medical-services-and-health-facilities/), [HGH oxygen plant report](https://somalilandmohd.com/the-minister-of-health-cut-the-ribbon-of-an-oxygen-generation-plant-at-hargeisa-group-hospital/)

## 7. Safety-critical engineering requirements for Phase B

Requirements supported by the sources above:

- Maintain a controlled, facility-specific inventory of the actual source, storage, distribution, control, monitoring/alarm and terminal components in scope, linked to approved engineering documents and asset identities.
- Preserve gas/service identity and avoid cross-connection or misidentification. HMS records and labels approved by engineers; it does not establish pipeline compatibility from text entry.
- Record commissioning/verification and subsequent modification evidence as controlled, versioned documents signed by authorized personnel. A status change must not imply that engineering validation occurred.
- Record alarms/faults with source, location/system, reported time, observation as received, acknowledgment, who was contacted, linked work, evidence and resolution review. Do not set alarm thresholds or declare a safe state without an approved system configuration.
- Tie inspection/testing evidence to the specific system/asset, template/configuration revision, actor, time, result, instrument (where applicable), evidence and reviewer. Failed tests should create/require a corrective-work link under an HGH-approved process; do not invent its clinical response.
- Keep medicinal oxygen quality controls, certificates of analysis and product batches under Pharmacy/regulatory and supplier/inventory ownership. HMS infrastructure records cannot release a batch or state that gas is medically compliant.
- Track cylinders as pressure-containing, reusable objects separately from fill/product stock. Any inspection/retirement state and interval must come from the applicable manufacturer, regulator, pressure-vessel standard and approved HGH policy.
- Keep physical alarm panels and approved local procedures authoritative. HMS notifications, data outages or a software “active” value must never clear or suppress a physical alarm or direct valve operation.

The following **must not be invented**: pressure ranges, pressure/purity thresholds, alarm trigger values, leak limits, sampling/test acceptance criteria, cylinder inspection/retest dates, preventive intervals, competent-person qualifications, safe isolation sequences, system restoration checks or legal duties. Store a value only when its source, unit, configuration revision, approving authority and effective date are recorded; otherwise mark it `LOCAL_ENGINEERING_CONFIGURATION_REQUIRED` or `REQUIRES_ENGINEERING_APPROVAL`.

## 8. Gas/service catalog recommendation

Do not pre-seed all international gases as if HGH uses them. Configure services per facility from a verified system survey and approved drawings.

| Candidate | Phase A recommendation | Notes |
|---|---|---|
| Oxygen / Oxygen 93 | Include as a configurable service. Confirm exact source type, medical quality authorization, storage, pipeline and backup arrangement at HGH. | The Ministry source reports an oxygen-generation plant at HGH, but not its current state. Product quality belongs to Pharmacy/regulatory; plant assurance belongs to engineering. |
| Medical Air | Optional facility service only after engineering confirms plant/source and designated use. | Do not infer from compressor assets or clinical use. |
| Vacuum / suction | Model as a facility utility/service, not as a gas cylinder type. | Vacuum source, branches, alarm coverage and any clinical service depend on actual installation. |
| Nitrous Oxide | Optional only if HGH confirms it is procured/used and pipeline or cylinder model. | May have medicine, occupational exposure and AGSS implications; not default. |
| Carbon Dioxide | Optional, verified installation/use only. | May be a device gas for procedure-specific use; do not treat as a default central pipeline. |
| Nitrogen / tool air / other medical-device gases | Optional facility/service entries only when asset and engineering inventory confirms them. | Distinguish surgical-tool utility from patient medicinal gas. |
| AGSS | Separate system class, not a gas catalog item. | Track only if local anesthesia/theatre engineering confirms it is installed. |

Recommended data shape: controlled organization catalog (reuse `gas_types` where compatible), plus a facility-specific configuration/activation and system linkage. Stable codes and units should come from the adopted engineering/product vocabulary, not free-form UI text. Inactivate without deleting historical records. Keep vacuum and AGSS typed separately from medicinal gases.

## 9. Asset and infrastructure model

Keep the **asset master** in `hms.assets`. A Medical Gas operational record should identify how each asset participates in a real facility system and reference—not clone—the asset. The smallest useful conceptual model is:

1. **Facility medical-gas service/system:** approved system identifier, configured gas/utility, facility, lifecycle state, named engineering owner, applicable controlled drawing/configuration and commissioning evidence.
2. **System component relationship:** parent system/area, linked asset, engineer-assigned component identifier and role (for example, source, storage, manifold, compressor, pump, control/alarm, zone/isolation valve, distribution section or terminal). Only component classes found on site are enabled.
3. **Controlled location/area mapping:** link to existing facility/location/department data and record the authoritative drawing version. The HMS map is an index, never a substitute for as-built plans or the live panel.
4. **Operational record:** immutable inspection/test, alarm/fault and change/commissioning entries linked to the affected system/component and its configuration revision.

Do not create a second asset register for concentrators, bulk tanks, compressors, vacuum pumps, manifolds, regulators, alarm panels, valves or outlets. If the HGH survey shows individual outlets need asset-level maintenance, represent them as linked components/locations only after their authoritative identifier and maintenance responsibility are agreed. Detailed BIM/GIS, pressure-network simulation and valve control are outside V1.

## 10. Cylinder traceability

The current `gas_cylinders`/`gas_cylinder_movements` foundation makes a fresh duplicate cylinder subsystem unjustified. If HGH confirms cylinders are part of operational scope, Phase B should repair/extend that capability:

- Preserve unique cylinder ID/serial/number and gas designation; record ownership (HGH, supplier or leased), linked asset identity, facility/current verified location, current operational status, and source of that status.
- Keep movement as append-only events with from/to, event type, time, server-derived actor, optional receiving/issuing party, and any approved link to patient/encounter when the existing policy needs it. Apply movement and current location/status atomically; prevent cross-facility movement without an approved transfer process.
- Link fill/product batch, supplier and quality document to inventory/pharmacy/procurement rather than copying product stock into the engineering cylinder record.
- Record inspection/retest evidence and due date only when a qualified source defines it. Support quarantine/retirement with authorized, audited transitions; do not use generic status PATCH.
- Do not allow editing of a completed movement. Correct errors by an auditable correction/superseding event.

Do not introduce an assumed cylinder state such as “full” from a pressure value without a calibrated measurement, unit, local criterion and authorized user process. Separate content/lot state from cylinder asset state.

## 11. Maintenance, inspection, testing and calibration

Medical Gas should own the **technical context and evidence requirements**; Facilities/Asset Maintenance should own work authorization, assignment, performance and completion. The current `asset_maintenance` record is not a work order and cannot alone prove a safety-critical inspection.

Phase B needs one approved path for:

- A fault/defect or due-maintenance request linked to facility, system and asset.
- An authorized job/work order with work scope, responsible competent person/vendor, any interruption/permit reference required by HGH policy, start/completion, findings and corrective action.
- Structured inspection/test result that preserves the template and system/configuration revision used, observed values with explicit units, pass/fail/requires-action outcome, evidence/certificate, tester and reviewer identity, date and next-due source.
- Calibration or qualification evidence for measuring instruments/personnel only to the locally adopted scheme, linked to the result.
- A controlled return-to-service/recommissioning signoff where engineering policy requires it; no automatic status release when maintenance says “completed.”

Do not make Medical Gas a second work-order product. If the general Maintenance module cannot supply authorization, assignments, transactional status transitions, evidence, audit and concurrency, Phase B must first extend that shared owner or obtain an explicit decision to add a shared maintenance workflow. Frequencies and acceptance criteria are supplied by the equipment manufacturer, applicable adopted code/regulator and HGH competent engineer—not a global HMS default.

## 12. Alarms and monitoring

**V1: structured manual event/observation recording only. Defer real-time monitoring.** Record an alarm/fault report and subsequent acknowledgment/contacts/corrective work; optionally store the displayed reading and unit exactly as observed. Do not calculate alarm states from unapproved thresholds, poll unsupported sensors, silence/clear alarms or command any valve. Require a clear “manual report” source so it cannot be mistaken for live telemetry.

ISO 7396-1 covers monitoring and alarm systems, but HMS has no monitoring gateway, message delivery reliability, device identity/certificate/calibration model, failover design, deduplication contract or cybersecurity review. A vendor/BMS integration is a later slice after these are specified and tested. The physical alarm remains the operational alarm.

## 13. Fault, emergency and patient-safety ownership

- A **technical defect/supply alarm** belongs to Medical Gas + Facilities, with a linked maintenance job and documented acknowledgment/escalation.
- A **patient harm/near-miss investigation** belongs to the designated Quality/Patient Safety workflow. The schema has an `incidents` table and incident permission constants, but no usable module/API was found. Before Phase B adds a patient-safety link, HGH must name the owner and decide whether that table is intended to be implemented or replaced through its approved quality system.
- Existing Emergency/Triage and emergency events are encounter/patient-care workflows, not plant fault control. Use them only if a clinician separately initiates the appropriate patient workflow.
- A leak, loss of supply, isolation, switching or restoration plan is an **HGH engineering SOP** based on the actual system and patient/service dependency. HMS may store a versioned approved document and record who acknowledged it; it must not generate instructions or direct isolation.
- Notifications may support a configured contact tree only after responsibility, delivery channel, acknowledgement timeout and downtime fallback are agreed. Existing notifications are not currently a verified gas alarm/escalation service.

## 14. Security, tenancy, actors and audit

Phase B must follow these controls:

- Derive actor from the authenticated server context and resolve the staff identity server-side. Never accept `performedByStaffId`, `movedByStaffId`, confirmer or checker as actor truth from request data.
- Require explicit organization **and facility** scope for every query/mutation. Validate organization/facility consistency on gas type, asset, system, cylinder, location, supplier, evidence and linked maintenance records; add matching relational constraints where practical. Current snapshot has RLS disabled, so do not assume database policies provide isolation.
- Use the existing `requirePermission` authorization layer, but distinguish view, reporting/acknowledging an event, engineering configuration, and approving/releasing a system/test. Reuse existing asset/maintenance/cylinder permissions for their owned records and add only the minimum Medical Gas-specific permissions once workflow owners are approved.
- Write audit in the same transaction as state changes through `writeAuditEvent(client, …)`. Include actor, organization/facility, system/asset/event, action, before/after, reason/evidence reference and request ID. Do not put secrets or unnecessary patient details in audit JSON.
- Use expected-version checks for mutable system/asset relationships and lifecycle records; finalized inspection/test evidence and movement history should be immutable except through a linked correction.
- Use idempotency for retried create/action endpoints and transactional multi-row actions. Stable request hash and replay must occur before current-state validation for completed requests.
- Keep database constraints and service authorization aligned with organization/facility scope. Do not rely on unscoped UUID references or free-form organization IDs from the client.

## 15. Recommended conceptual lifecycle

These are candidate **recorded states**, not commands to the physical plant. HGH engineering must approve state names, transitions, authorization and evidence before implementation.

| Record | Minimal candidate states | Guardrails |
|---|---|---|
| System/component | `commissioning`, `active`, `out_of_service`, `decommissioned`; optionally an explicitly approved `isolated`/`maintenance` state if staff need to record it | `active` requires traceable commissioning/return-to-service approval. HMS cannot switch equipment or assert isolation. Changes are action-specific, versioned and audited. |
| Cylinder | `available`, `issued/in_use`, `quarantined`, `out_of_service`, `retired` | Add `full/empty/partial` only if site defines reliable evidence and actor. Movement changes location atomically; quarantine/retirement actions require reason/authority. |
| Inspection/test | `scheduled`, `in_progress`, `passed`, `failed/requires_action`, `cancelled` | A result is append-only/final once signed. A failure blocks “verified/available” status until an approved corrective/retest process is complete. No generic PATCH can rewrite a signed result. |
| Alarm/fault | `reported`, `acknowledged`, `work_open`, `resolved`, `closed` | Separate event acknowledgment from physical alarm clearing. Close only with approved evidence/reviewer; an event never changes equipment state automatically. |

Do not add every candidate status by default. “Isolated” is a report of verified physical state, not an instruction; the system must not make it easy to mark a dangerous action as complete without the approval/evidence policy HGH chooses.

## 16. Configurable versus fixed

| Fixed in application | Configured/approved by facility | Never hard-coded without authoritative source and HGH approval |
|---|---|---|
| Tenant isolation, authenticated actor, audit, append-only signed results, controlled action endpoints, request replay, version checks, unit labels, source/evidence provenance | Installed gases/services; plant/source type; asset/component links; location and drawing revision; named responsible/authorized/competent roles; alert routing; approved test templates; vendor/service relationships; supported lifecycle states | Pressure limits; alarm thresholds; quality/purity/contaminant limits; leak thresholds; sampling/testing acceptance; inspection/calibration/retest intervals; supply reserve thresholds; emergency contacts/response steps; permissible isolation sequence; return-to-service acceptance values; legal obligations |

## 17. Engineering decision matrix

| Decision | Research-supported baseline | HMS recommendation | HGH engineering approval? | Configurable? | Source |
|---|---|---|---|---|---|
| Gas/services | Standards describe a broad set; not all sites use all services. | Facility-enabled catalog. Current evidence supports discovering an oxygen generation plant; verify actual list. | Yes | Yes, per facility | ISO 7396-1; Ministry plant report |
| Source equipment | Oxygen sources/storage/distribution form one system. | Link each verified source to asset master and system. Do not assume PSA/LOX/cylinder backup details. | Yes | Yes | WHO oxygen system specifications; ISO 7396-1 |
| Cylinder tracking | Cylinders are reusable pressure vessels with oxygen-specific handling hazards. | Reuse existing cylinder tables; link to asset, supplier/batch and append-only movement events if site confirms. | Yes | Yes | WHO cylinder safety; HSE handling |
| Pipeline/outlets | Pipeline systems require gas identity, distribution, components and system documentation. | Model system/area/critical component IDs only as supported by verified as-builts. | Yes | Yes | ISO 7396-1; HTM 02-01 |
| Pressure monitoring | Monitoring/alarm capability belongs to the engineered system. | Manual observation/alarm report in V1; defer live telemetry. | Yes | Reading fields/source configurable; limits not prefilled | ISO 7396-1; WHO |
| Alarm handling | System alarms are a safety function, not ordinary application notifications. | Record/acknowledge events; physical panel remains authoritative. | Yes | Event classes/escalation configurable | ISO 7396-1; HTM 02-01 |
| Maintenance | Regular effective maintenance is needed; exact schedule depends on system/equipment. | Shared Maintenance owns work execution; Medical Gas links technical scope/evidence. | Yes | Yes | WHO oxygen statement; HTM 02-01 |
| Inspection | Systems/equipment require inspection and appropriate evidence under the adopted scheme. | Structured signed inspection/test record linked to template/config revision. | Yes | Templates configurable after approval | ISO 7396-1; WHO specs; HSE cylinder guidance |
| Testing/commissioning | Design, testing, commissioning, verification and documentation are core pipeline assurance topics. | Store signed report/certificate and explicit approval transition; no self-certification by generic status update. | Yes | Approved test protocol only | ISO 7396-1; HTM 02-01 |
| Calibration | Measurement evidence needs traceable instrument status. No universal interval was established for HGH. | Link instrument/certificate and result; intervals from approved scheme. | Yes | Yes | Adopted standard/manufacturer/engineer required |
| Leak/fault event | Hazards include leak, handling error, damage, maintenance fault and human error. | Structured technical fault record linked to asset/system and maintenance; patient event remains quality owner. | Yes | Event taxonomy and routing | HSE; WHO |
| Emergency isolation | Site-specific system and service dependency matter. | Store approved SOP/drawing revision only; never direct valve operation. | Yes | Document/revision only | HTM 02-01; ISO 7396-1 |
| Service intervals | No safe universal interval for unknown HGH plant was established. | No default. Derive due dates from approved manufacturer/engineer/regulatory requirement. | Yes | Yes | HTM 02-01; equipment instructions |
| Competent persons | Facility should assign clear responsibility; exact role titles vary by source/jurisdiction. | Local role/qualification register and independent review where HGH requires. Do not copy UK role names as law. | Yes | Yes | ISO 7396-1; NHS HTM 02-01 |
| External integration | No current HMS device integration foundation was found. | Defer; later review vendor protocol, device identity, cyber risk, downtime, duplicate events and test evidence. | Yes | Per vendor/system | ISO 7396-1; local engineering/security |
| Cylinder/product quality | Oxygen is medicinal product; quality testing/authorization is distinct from equipment registry. | Pharmacy/regulatory quality owns certificate/lot release; link records without duplicating product inventory. | Yes | Supplier/product setup | WHO oxygen statement; WHO Pharmacopoeia |

## 18. Bounded V1 recommendation

The smallest meaningful, auditable V1 is:

1. A facility Medical Gas system/service registry using the approved site inventory, source/assets, service areas and controlled engineering-document references.
2. Existing `assets` as the sole equipment master; existing `gas_types` as a base catalog only if their semantics are approved; facility-specific service configuration and gas/component relationships.
3. Existing cylinder registry extended only for cylinders confirmed in use, with asset linkage, server-attributed movement ledger, coherent current location/status, supplier/inventory evidence and controlled quarantine/retirement.
4. Structured, immutable inspection/test records with approved templates, evidence, actor, reviewer and due-date provenance.
5. Structured manually reported alarm/fault events, acknowledgment, escalation record and linked corrective maintenance. No threshold engine or device integration.
6. Reuse Facilities/Asset Maintenance for work execution, extending that shared domain first if work authorization/evidence is required. Do not build duplicate Medical Gas work orders.
7. Atomic audit, tenant/facility checks, version concurrency, idempotent action handling, role separation, history and tests from the first implementation slice.
8. In-app notifications only as a supplemental notification path after recipient/delivery/downtime behavior is approved.

V1 is an **assurance and traceability record**, not a design tool, BMS, gas quality release tool or emergency response system.

## 19. Defer or exclude from V1

- Real-time sensor/BMS/IoT alarms, control/acknowledge commands to hardware, remote valve actions or automatic incident clearing.
- Hard-coded pressure/purity/leak/alarm limits, test intervals, cylinder retest intervals, emergency steps or safe-isolation recipes.
- A full CAD/BIM/GIS pipeline graph or hydraulic simulation; use controlled drawing references and a bounded index first.
- Gas systems not verified at HGH, including default medical air, nitrous oxide, CO₂, nitrogen, helium, other gases or AGSS.
- New medicinal oxygen manufacturing/release or clinical prescribing/administration features.
- A second asset, procurement, inventory, supplier, clinical emergency or patient-safety investigation system.
- Automated “safe/unsafe” judgments based on free text, uncalibrated readings or stale integrations.
- Universal role titles and global maintenance/checklist templates before local engineering signoff.

## 20. Local HGH decisions required before Phase B

1. Conduct and approve a current survey of all HGH Medical Gas services, systems, sources, backups, cylinders, zones/areas, outlets, alarm panels, contractors, as-built drawings and current lifecycle state. Verify the Ministry-reported oxygen plant and its source technology, ownership, operation, backup and quality assurance.
2. Identify the applicable Somaliland Ministry/regulatory rules and which international/national standards and editions HGH formally adopts. The Ministry material located describes general standards responsibilities but no public Medical Gas-specific code; confirm with the Ministry and legal/regulatory advisers.
3. Name the accountable Medical Gas engineering owner, operators, competent service people, independent commissioning/test approver and Pharmacy/quality owner. Decide qualifications, authorization and separation-of-duties rules.
4. Approve gas catalog and whether V1 needs pipeline areas/outlets, cylinders, medical air/vacuum, N₂O, CO₂, tool gases or AGSS.
5. Approve numeric engineering configurations and provenance: design/operating ranges, alarm mappings, units, measurement source/calibration, test/pass criteria, supply continuity/backup criteria and version management. Nothing in this report selects numbers.
6. Approve maintenance, inspection, testing, calibration, cylinder inspection/quarantine/retirement frequencies and return-to-service evidence by system/vendor/regulator.
7. Confirm cylinder ownership, tracking responsibilities, fill/batch evidence, supplier/operator movements, storage locations and who may issue/receive/retire.
8. Decide how Medical Gas faults escalate; who gets calls outside HMS, response acknowledgment expectations, downtime process, and which system owns patient harm/near misses.
9. Decide whether the schema-only `incidents` table is the intended Quality/Patient Safety owner and whether/when it will have a workflow.
10. Approve evidence retention, privacy for any patient-linked event, external alarm integration policy and HMS availability expectations.

## 21. Phase B implementation requirements

After the decisions above, Phase B should:

- Add only forward migrations based on the approved baseline. Reuse `gas_types`, `gas_cylinders`, `gas_cylinder_movements`, `assets`, `asset_maintenance`, suppliers and inventory where ownership fits; do not duplicate tables for the same real-world object.
- Add the minimum missing Medical Gas system/component configuration and immutable inspection/test plus fault/alarm event records. Any tables are conditional on approved V1 scope; avoid separate thresholds or gas catalog copies.
- Use facility and organization foreign keys/consistent composite validation for every linked object. Use existing auth/permission services, server-resolved actor, shared audit writer, transaction handling, stable idempotency keys and optimistic concurrency.
- Expose action-specific endpoints and controlled lifecycle transitions; no generic free-text status PATCH on safety-relevant state. Preserve historical/finalized evidence through correction events, not overwrite.
- Build a focused facility workspace that makes system status, due/failed evidence, open faults and linked work discoverable. UI labels must identify manual reports versus live integrations and show evidence/configuration revision.
- Treat a “completed” work order, “passed” inspection or “active” system as separate states and require the approval rules decided by HGH engineering.

## 22. Required Phase B tests

- Clean-install migration and schema guard/rollback on failure, using the disposable local PostgreSQL harness.
- Organization/facility isolation for every list, item, linked asset, gas type, cylinder, movement, test, event and maintenance relation.
- Authentication, each permission boundary, server-derived actor and rejection of body-supplied actor IDs.
- Cylinder movement transaction updates its ledger/current-location representation consistently; replay and conflicts; no movement rewrite; wrong-facility location rejected.
- Controlled status transitions; failure/quarantine and approved return-to-service conditions; stale-version rejection; concurrent update/dispatch/movement behavior.
- Inspection/test immutability, template/config revision preservation, performer/reviewer audit, failure corrective-action linkage and no acceptance values when not configured.
- Alarm/fault event creation/acknowledgment/history, dedupe/idempotency, auditable escalation, no threshold inference or physical-system control.
- Maintenance linking, failures/transaction rollback, no duplicate asset/work order, supplier/inventory links and evidence retention.
- Navigation/UI route permissions, manual-versus-live-source indication, loading/error/empty states and role-based views.

## 23. Final status

**REQUIRES_LOCAL_ENGINEERING_DECISION** — The research supports a safe, bounded V1 architecture, but Phase B must wait for the HGH equipment survey, locally adopted standards/authority, system-specific limits and intervals, responsible/competent roles, cylinder policy, incident ownership and escalation procedures. No implementation was made.
