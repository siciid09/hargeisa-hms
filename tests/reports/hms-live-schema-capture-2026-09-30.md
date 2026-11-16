# HMS Live Schema Capture — 2026-09-30

**PHASE 1 GATE 1: PASS**

## A. Capture Timestamp

- 2026-09-30T15:56:27.050Z UTC

## B. Connection Identity

- Fresh PostgreSQL connection: PASS using existing `DATABASE_URL` (value withheld).
- Database: `postgres`; current user: `postgres`; current schema: `public`.
- Server address: `2a05:d014:700:dc02:8279:1622:a29d:c903/128`; port: `5432`.
- PostgreSQL version: `PostgreSQL 17.6 on x86_64-pc-linux-gnu, compiled by gcc (GCC) 15.2.0, 64-bit`.

## C. TLS Verification

PASS — existing bundled CA supplied; Node TLS certificate authorization succeeded with `rejectUnauthorized: true`.

## D. Project Identity Verification

- Expected project ref: `urcwaqwiqsoiomqovxrf`.
- Project-ref guard: PASS. The configured project-scoped pooler target matched; SQL identity matched database `postgres` and user `postgres`. Connection string and username are omitted.

## E. Read-Only Transaction Verification

- `BEGIN READ ONLY`: PASS.
- `SHOW transaction_read_only` during capture: `on`.
- `ROLLBACK`: PASS.
- `SHOW transaction_read_only` after rollback: `off` (original session setting restored).
- Total SQL statements, including identity and final state checks: 25.

## F. Live HMS Object Counts

| Object |Count |
| --- |--- |
| information_schema.tables entries 200 |
| pg_class ordinary tables (relkind r) |199 |
| Partitioned tables |0 |
| Foreign tables |0 |
| Columns |3004 |
| Primary key constraints |199 |
| Foreign key constraints |783 |
| Unique constraints |86 |
| Check constraints |182 |
| Exclusion constraints |0 |
| Indexes |518 |
| Sequences |3 |
| Views |1 |
| Materialized views |0 |
| Functions/window functions |42 |
| Procedures |0 |
| Aggregates |0 |
| Non-internal triggers |104 |
| Custom types (excluding automatic relation row/array types) |0 |
| Enum types |0 |
| Enum labels |0 |
| RLS-enabled HMS tables |0 |
| HMS policies |0 |
| Information-schema grant rows |13500 |
| Installed extensions |5 |

`information_schema.tables` reports 200 entries: 199 ordinary tables plus one view. `pg_class` relkind `r` counts only ordinary tables; partitioned and foreign tables, views and materialized views are broken out separately.

## G. Complete Object Inventory

The companion JSON contains the full structured inventory: relation metadata and comments; ordered columns, types, defaults and comments; constraints and FK actions/columns; indexes, expressions and predicates; sequences and ownership; view definitions; routine definitions/signatures/ACLs; trigger definitions; custom types and enum values; extension versions; RLS/policies; grants; and view/routine dependency links.

## H. Tables and Columns

Ordered column names and per-table metadata are listed below. The JSON also records data types, UDT schema/type, nullability, defaults, identity/generated fields, generation expressions, precision/length, and comments. `estimated_rows` is PostgreSQL planner metadata, not an exact row count.

| Relation |Kind |Planner row estimate |Column count |Ordered columns |RLS |
| --- |--- |--- |--- |--- |--- |
| admissions |ordinary_table |-1 |16 |id, encounter_id, patient_id, admission_number, admitted_by_staff_id, admission_type, admission_source, admission_reason, admitted_at, expected_discharge_at, discharged_at, discharge_disposition, status, metadata, created_at, updated_at |disabled |
| allergies |ordinary_table |-1 |15 |id, patient_id, encounter_id, substance_code, substance_name, allergy_type, clinical_status, verification_status, criticality, reaction_summary, onset_at, recorded_by, recorded_at, note, metadata |disabled |
| ambulance_checks |ordinary_table |-1 |19 |id, ambulance_id, check_datetime, check_type, performed_by, fuel_status, tires_status, lights_status, brakes_status, oxygen_status, medical_equipment_status, communication_status, cleanliness_status, overall_status, problems_found, corrective_action, passed, notes, created_at |disabled |
| ambulance_crew_assignments |ordinary_table |-1 |9 |id, ambulance_id, staff_id, role, assigned_from, assigned_until, is_lead, notes, created_at |disabled |
| ambulance_dispatches |ordinary_table |-1 |10 |id, ambulance_request_id, ambulance_id, dispatch_number, dispatched_at, dispatch_staff_id, accepted_at, crew_notes, status, created_at |disabled |
| ambulance_equipment |ordinary_table |-1 |12 |id, ambulance_id, asset_id, equipment_name, equipment_code, quantity, condition_status, last_checked_at, next_check_at, checked_by, notes, created_at |disabled |
| ambulance_events |ordinary_table |-1 |13 |id, ambulance_id, ambulance_request_id, ambulance_transport_id, event_datetime, event_type, severity, description, action_taken, reported_by, resolved_at, notes, created_at |disabled |
| ambulance_handovers |ordinary_table |-1 |19 |id, ambulance_transport_id, patient_id, handover_datetime, handed_over_by, received_by, receiving_department_id, receiving_facility_id, clinical_summary, condition, vital_summary, medications_given, interventions, devices_transferred, pending_actions, documents_transferred, acknowledgement, notes, created_at |disabled |
| ambulance_requests |ordinary_table |-1 |26 |id, facility_id, patient_id, encounter_id, admission_id, request_number, requested_at, requested_by, request_source, transport_type, priority, reason, clinical_information, pickup_location, pickup_facility_id, destination_location, destination_facility_id, requested_pickup_time, special_requirements, oxygen_required, ventilator_required, medical_escort_required, status, cancellation_reason, created_at, updated_at |disabled |
| ambulance_transports |ordinary_table |-1 |20 |id, ambulance_dispatch_id, patient_id, started_at, pickup_arrival_at, patient_loaded_at, departed_pickup_at, arrived_destination_at, patient_handover_at, completed_at, pickup_location, destination_location, distance_km, travel_notes, clinical_condition_at_departure, clinical_condition_at_arrival, complications, status, created_at, updated_at |disabled |
| ambulance_usage_logs |ordinary_table |-1 |9 |id, ambulance_id, recorded_at, odometer_km, fuel_added, fuel_unit, recorded_by, reason, notes |disabled |
| ambulances |ordinary_table |-1 |20 |id, facility_id, asset_id, ambulance_code, registration_number, vehicle_type, make, model, year, capacity, base_location_id, status, oxygen_available, ventilator_available, cardiac_monitor_available, defibrillator_available, notes, is_active, created_at, updated_at |disabled |
| anesthesia_assessments |ordinary_table |-1 |49 |id, patient_id, encounter_id, surgery_request_id, procedure_id, theatre_session_id, assessment_number, assessed_by_staff_id, assessment_at, planned_anesthesia_type, indication, diagnosis, airway_assessment, mallampati_class, mouth_opening, neck_mobility, dentition_notes, previous_anesthesia_history, anesthesia_complications_history, cardiovascular_assessment, respiratory_assessment, neurological_assessment, renal_assessment, hepatic_assessment, endocrine_assessment, pregnancy_status, fasting_status, allergy_summary, medication_summary, laboratory_summary, blood_product_plan, aspiration_risk, thromboembolic_risk, infection_risk, asa_class, anesthesia_risk_level, airway_plan, monitoring_plan, analgesia_plan, postoperative_disposition, special_requirements, consent_status, consent_at, consent_by_staff_id, status, notes, metadata, created_at, updated_at |disabled |
| anesthesia_records |ordinary_table |-1 |39 |id, patient_id, encounter_id, surgery_request_id, procedure_id, theatre_session_id, anesthesia_assessment_id, record_number, anesthetist_staff_id, anesthesia_type, start_at, end_at, induction_at, airway_device, airway_placement_notes, ventilation_mode, oxygen_concentration, oxygen_unit, anesthetic_agents, analgesic_agents, sedative_agents, muscle_relaxants, reversal_agents, iv_fluids, blood_products, estimated_blood_loss_ml, urine_output_ml, hemodynamic_support, vasoactive_agents, intraoperative_vital_summary, anesthesia_complications, intervention_summary, pain_management_plan, postoperative_plan, status, notes, metadata, created_at, updated_at |disabled |
| anesthesia_recoveries |ordinary_table |-1 |34 |id, patient_id, encounter_id, anesthesia_record_id, procedure_id, theatre_session_id, recovery_number, recovery_location_id, assessed_by_staff_id, started_at, completed_at, consciousness_level, airway_status, respiratory_status, cardiovascular_status, neurological_status, pain_score, nausea_score, oxygen_support, oxygen_flow, oxygen_unit, vital_summary, airway_intervention, analgesia_given, antiemetics_given, complications, postoperative_instructions, discharge_criteria, disposition, status, notes, metadata, created_at, updated_at |disabled |
| antenatal_records |ordinary_table |-1 |50 |id, patient_id, encounter_id, antenatal_number, gravida, para, living_children, abortions, lmp_date, edd_date, gestational_age_weeks, gestational_age_days, pregnancy_type, high_risk, high_risk_reasons, blood_group, rhesus_factor, prenatal_risk_notes, past_obstetric_history, medical_history, surgical_history, medication_history, allergy_summary, family_history, social_history, antenatal_exam_summary, fundal_height_cm, fetal_heart_rate, fetal_movement_status, fetal_presentation, fetal_position, blood_pressure_systolic, blood_pressure_diastolic, weight_kg, hemoglobin_g_dl, urine_summary, ultrasound_summary, laboratory_summary, supplements, immunizations, antenatal_plan, danger_signs_education, next_visit_at, status, completed_at, attending_staff_id, notes, metadata, created_at, updated_at |disabled |
| app_users |ordinary_table |7 |11 |id, auth_user_id, username, email, phone, status, last_login_at, locale, metadata, created_at, updated_at |disabled |
| appointments |ordinary_table |-1 |21 |id, facility_id, patient_id, department_id, provider_staff_id, location_id, appointment_type, service_code, reason, status, priority, scheduled_start, scheduled_end, arrived_at, checked_in_at, cancelled_at, cancellation_reason, created_by, metadata, created_at, updated_at |disabled |
| asset_maintenance |ordinary_table |-1 |14 |id, asset_id, maintenance_type, status, scheduled_at, started_at, completed_at, performed_by_staff_id, vendor_name, cost, findings, work_performed, next_due_at, created_at |disabled |
| assets |ordinary_table |-1 |18 |id, organization_id, facility_id, asset_number, asset_type, name, manufacturer, model, serial_number, department_id, location_id, purchase_date, purchase_cost, warranty_expiry_date, expected_life_years, status, criticality, metadata |disabled |
| attendance |ordinary_table |-1 |9 |id, staff_id, facility_id, attendance_date, check_in_at, check_out_at, source, status, notes |disabled |
| audit_logs |ordinary_table |-1 |15 |id, organization_id, user_id, patient_id, encounter_id, action, entity_type, entity_id, old_values, new_values, reason, ip_address, user_agent, request_id, occurred_at |disabled |
| authority_report_access |ordinary_table |-1 |17 |id, authority_id, facility_id, department_id, category_id, report_type, access_level, can_view_individual_reports, can_view_patient_identity, can_view_reporter_identity, can_view_attachments, can_request_action, can_create_review, valid_from, valid_until, is_active, created_at |disabled |
| authority_report_submissions |ordinary_table |-1 |15 |id, authority_id, report_id, recurring_issue_id, submitted_by, submitted_at, submission_type, reference_number, period_start, period_end, payload, status, response, responded_at, notes |disabled |
| bed_assignments |ordinary_table |-1 |10 |id, admission_id, patient_id, bed_id, assigned_by_staff_id, starts_at, ends_at, status, reason_for_change, metadata |disabled |
| beds |ordinary_table |-1 |9 |id, ward_id, room_id, location_id, bed_number, bed_type, operational_status, active, metadata |disabled |
| billing_discounts |ordinary_table |-1 |16 |id, organization_id, invoice_id, discount_type, requested_value, calculated_amount, reason, status, idempotency_key, requested_by_user_id, approved_by_user_id, approved_at, rejected_by_user_id, rejected_at, rejection_reason, created_at |disabled |
| billing_number_sequences |ordinary_table |-1 |3 |organization_id, document_type, next_value |disabled |
| blood_crossmatches |ordinary_table |-1 |8 |id, blood_request_id, blood_unit_id, tested_by_staff_id, tested_at, result, compatible, notes |disabled |
| blood_donations |ordinary_table |-1 |10 |id, donor_id, facility_id, donation_number, donation_type, collected_at, collected_by_staff_id, volume_ml, screening_status, notes |disabled |
| blood_donors |ordinary_table |-1 |13 |id, organization_id, donor_number, full_name, sex_at_birth, date_of_birth, blood_group, rhesus_factor, phone, address, eligibility_status, last_donation_at, metadata |disabled |
| blood_issues |ordinary_table |-1 |13 |id, blood_request_id, blood_unit_id, patient_id, encounter_id, issued_by_staff_id, received_by_staff_id, issued_at, status, returned_at, return_reason, transfused_at, reaction_note |disabled |
| blood_requests |ordinary_table |-1 |15 |id, patient_id, encounter_id, requested_by_staff_id, requested_at, component_type, blood_group, rhesus_factor, quantity_units, priority, reason, status, approved_by_staff_id, approved_at, metadata |disabled |
| blood_units |ordinary_table |-1 |14 |id, donation_id, facility_id, unit_number, component_type, blood_group, rhesus_factor, volume_ml, collected_at, expires_at, storage_location_id, status, quarantine_reason, metadata |disabled |
| care_plan_goal_revisions |ordinary_table |-1 |8 |id, goal_id, version_number, prior_state, correction_reason, changed_by_user_id, changed_by_staff_id, changed_at |disabled |
| care_plan_goals |ordinary_table |-1 |10 |id, care_plan_id, description, target_value, target_date, status, outcome, created_at, created_by_user_id, created_by_staff_id |disabled |
| care_plan_interventions |ordinary_table |-1 |10 |id, care_plan_id, description, status, assigned_to_staff_id, due_at, created_by_user_id, created_by_staff_id, created_at, updated_at |disabled |
| care_plan_revisions |ordinary_table |-1 |8 |id, care_plan_id, version_number, prior_state, correction_reason, changed_by_user_id, changed_by_staff_id, changed_at |disabled |
| care_plans |ordinary_table |-1 |15 |id, patient_id, encounter_id, title, description, status, intent, starts_at, ends_at, author_staff_id, metadata, created_at, updated_at, owner_staff_id, review_due_at |disabled |
| charge_catalog |ordinary_table |-1 |10 |id, organization_id, code, name, category, department_id, default_price, taxable, active, metadata |disabled |
| claims |ordinary_table |-1 |31 |id, patient_id, encounter_id, coverage_id, invoice_id, claim_number, status, claimed_amount, approved_amount, submitted_at, responded_at, rejection_reason, metadata, organization_id, claim_date, submitted_amount, rejected_amount, notes, created_by_user_id, updated_by_user_id, submitted_by_user_id, accepted_by_user_id, approved_by_user_id, rejected_by_user_id, cancelled_by_user_id, approved_at, accepted_at, cancelled_at, cancelled_reason, created_at, updated_at |disabled |
| clinical_handovers |ordinary_table |-1 |16 |id, patient_id, encounter_id, department_id, from_staff_id, to_staff_id, handover_type, handed_over_at, situation, background, assessment, recommendation, pending_items, acknowledged_at, metadata, admission_id |disabled |
| clinical_notes |ordinary_table |-1 |15 |id, patient_id, encounter_id, author_staff_id, note_type, title, body, status, signed_at, signed_by, amended_from_note_id, confidential, metadata, created_at, updated_at |disabled |
| conditions |ordinary_table |-1 |16 |id, patient_id, encounter_id, code_system, code, name, category, clinical_status, verification_status, severity, onset_at, abatement_at, diagnosed_by, recorded_at, note, metadata |disabled |
| consents |ordinary_table |-1 |14 |id, patient_id, encounter_id, consent_type, status, granted_by_name, relationship_to_patient, granted_at, expires_at, withdrawn_at, witness_staff_id, document_id, notes, metadata |disabled |
| delivery_records |ordinary_table |-1 |35 |id, patient_id, encounter_id, antenatal_id, labor_id, delivery_number, delivery_at, delivery_mode, indication, place_of_delivery, delivering_staff_id, assistant_staff_id, anesthesia_type, analgesia_given, episiotomy, perineal_tear_degree, placenta_delivery_at, placenta_complete, estimated_blood_loss_ml, maternal_complications, maternal_condition, postpartum_hemorrhage, hemorrhage_management, cord_clamping, cord_complications, cord_blood_collected, number_of_newborns, birth_summary, immediate_maternal_plan, newborn_plan, status, notes, metadata, created_at, updated_at |disabled |
| departments |ordinary_table |6 |11 |id, facility_id, parent_department_id, code, name, department_type, description, active, metadata, created_at, updated_at |disabled |
| discharges |ordinary_table |-1 |15 |id, admission_id, patient_id, encounter_id, discharged_by_staff_id, discharged_at, disposition, final_diagnosis_summary, treatment_summary, discharge_instructions, follow_up_plan, medication_summary, condition_at_discharge, metadata, created_at |disabled |
| documents |ordinary_table |-1 |16 |id, organization_id, patient_id, encounter_id, document_type, title, storage_provider, storage_bucket, storage_path, mime_type, file_size, checksum, status, uploaded_by_user_id, uploaded_at, metadata |disabled |
| emergency_events |ordinary_table |-1 |11 |id, encounter_id, patient_id, event_type, severity, started_at, ended_at, lead_staff_id, summary, outcome, metadata |disabled |
| encounter_charges |ordinary_table |-1 |25 |id, patient_id, encounter_id, charge_id, source_type, source_id, description, quantity, unit_price, discount_amount, tax_amount, total_amount, status, created_by, created_at, organization_id, admission_id, currency, charged_by_user_id, charged_by_staff_id, reserved_invoice_id, idempotency_key, reversed_at, reversed_by_user_id, reversal_reason |disabled |
| encounter_locations |ordinary_table |-1 |6 |id, encounter_id, location_id, status, starts_at, ends_at |disabled |
| encounter_participants |ordinary_table |-1 |7 |id, encounter_id, staff_id, participant_role, starts_at, ends_at, is_primary |disabled |
| encounters |ordinary_table |-1 |20 |id, facility_id, patient_id, appointment_id, encounter_number, encounter_type, service_type, department_id, location_id, attending_staff_id, status, priority, reason_for_visit, started_at, ended_at, discharge_disposition, created_by, metadata, created_at, updated_at |disabled |
| expense_events |ordinary_table |-1 |11 |id, organization_id, expense_id, event_type, actor_user_id, occurred_at, reason, old_values, new_values, related_expense_id, request_id |disabled |
| expense_number_sequences |ordinary_table |-1 |3 |organization_id, document_year, next_value |disabled |
| expenses |ordinary_table |0 |37 |id, organization_id, facility_id, department_id, expense_number, category, description, supplier_id, currency, amount, expense_date, payment_method, reference_number, created_by, approved_by, approved_at, status, metadata, updated_at, submitted_by, submitted_at, rejected_by, rejected_at, rejection_reason, cancelled_by, cancelled_at, cancellation_reason, paid_by, paid_at, paid_via, paid_reference, voided_by, voided_at, void_reason, corrected_from_expense_id, correction_reason, created_at |disabled |
| external_identifiers |ordinary_table |-1 |7 |id, organization_id, entity_type, entity_id, external_system, external_identifier, metadata |disabled |
| facilities |ordinary_table |4 |18 |id, organization_id, code, name, facility_type, phone, email, address_line1, address_line2, city, region, country_code, latitude, longitude, active, metadata, created_at, updated_at |disabled |
| form_definitions |ordinary_table |-1 |10 |id, organization_id, code, name, module, version, schema_json, active, published_at, created_at |disabled |
| form_submissions |ordinary_table |-1 |10 |id, form_definition_id, patient_id, encounter_id, submitted_by_user_id, data_json, status, submitted_at, amended_from_submission_id, metadata |disabled |
| gas_cylinder_movements |ordinary_table |-1 |11 |id, cylinder_id, from_location_id, to_location_id, movement_type, patient_id, encounter_id, moved_by_staff_id, moved_at, returned_at, notes |disabled |
| gas_cylinders |ordinary_table |-1 |13 |id, facility_id, gas_type_id, cylinder_number, serial_number, capacity, capacity_unit, current_location_id, status, last_filled_at, last_inspected_at, next_inspection_at, metadata |disabled |
| gas_types |ordinary_table |-1 |6 |id, organization_id, code, name, unit, active |disabled |
| goods_receipt_items |ordinary_table |-1 |14 |id, goods_receipt_id, item_id, batch_id, quantity_received, quantity_rejected, unit_cost, rejection_reason, organization_id, purchase_order_item_id, batch_number, lot_number, manufactured_date, expiry_date |disabled |
| goods_receipts |ordinary_table |-1 |18 |id, purchase_order_id, supplier_id, inventory_location_id, receipt_number, received_by_user_id, received_at, supplier_invoice_number, notes, organization_id, status, created_by_user_id, posted_by_user_id, posted_at, cancelled_by_user_id, cancelled_at, cancellation_reason, updated_at |disabled |
| icu_assessments |ordinary_table |-1 |20 |id, icu_stay_id, patient_id, assessment_datetime, assessment_type, assessed_by, airway_status, breathing_status, circulation_status, neurological_status, renal_status, gastrointestinal_status, infection_status, skin_status, mobility_status, nutrition_status, fluid_status, assessment_summary, clinical_plan, created_at |disabled |
| icu_bed_assignments |ordinary_table |-1 |10 |id, icu_stay_id, icu_bed_id, assigned_at, released_at, reason, assigned_by, released_by, notes, created_at |disabled |
| icu_beds |ordinary_table |-1 |15 |id, icu_unit_id, bed_id, bed_number, bed_type, monitoring_level, has_cardiac_monitor, has_ventilator, has_oxygen, has_suction, status, notes, is_active, created_at, updated_at |disabled |
| icu_clinical_events |ordinary_table |-1 |11 |id, icu_stay_id, patient_id, event_datetime, event_type, severity, description, intervention, outcome, staff_id, created_at |disabled |
| icu_discharge_summaries |ordinary_table |-1 |17 |id, icu_stay_id, patient_id, summary_datetime, prepared_by, admission_summary, major_events, procedures, treatments, medications, clinical_course, condition_at_transfer, outstanding_issues, follow_up_plan, destination, notes, created_at |disabled |
| icu_fluid_records |ordinary_table |-1 |12 |id, icu_stay_id, patient_id, record_datetime, record_type, category, amount, unit, source_description, recorded_by, notes, created_at |disabled |
| icu_handovers |ordinary_table |-1 |18 |id, icu_stay_id, patient_id, handover_datetime, from_staff_id, to_staff_id, shift, clinical_summary, current_condition, active_problems, medications, devices, pending_tasks, risks, escalation_plan, notes, acknowledged_at, created_at |disabled |
| icu_monitoring_records |ordinary_table |-1 |24 |id, icu_stay_id, patient_id, recorded_at, recorded_by, heart_rate, respiratory_rate, systolic_bp, diastolic_bp, mean_arterial_pressure, oxygen_saturation, temperature, glucose, consciousness_level, pain_score, oxygen_support, oxygen_flow, oxygen_unit, neurological_status, respiratory_status, cardiovascular_status, other_findings, source, created_at |disabled |
| icu_rounds |ordinary_table |-1 |14 |id, icu_stay_id, patient_id, round_datetime, round_type, lead_staff_id, participants, clinical_summary, assessment, plan, pending_actions, escalation_required, escalation_notes, created_at |disabled |
| icu_stays |ordinary_table |-1 |22 |id, facility_id, patient_id, encounter_id, admission_id, icu_unit_id, icu_bed_id, stay_number, admission_datetime, admission_source, admission_reason, primary_diagnosis, acuity_level, attending_staff_id, admitting_staff_id, discharge_datetime, discharge_destination, discharge_reason, status, created_by, created_at, updated_at |disabled |
| icu_units |ordinary_table |-1 |12 |id, facility_id, department_id, location_id, code, name, icu_type, description, capacity, is_active, created_at, updated_at |disabled |
| imaging_critical_events |ordinary_table |-1 |9 |id, organization_id, imaging_report_id, event_type, recipient, contact_method, event_note, recorded_by_user_id, occurred_at |disabled |
| imaging_orders |ordinary_table |1 |10 |id, service_request_id, patient_id, encounter_id, modality, body_site, status, scheduled_at, performed_at, organization_id |disabled |
| imaging_report_versions |ordinary_table |-1 |19 |id, organization_id, imaging_report_id, version_number, status, imaging_order_id, imaging_study_id, patient_id, encounter_id, radiologist_staff_id, findings, impression, issued_at, verified_at, is_critical, metadata, changed_by_user_id, changed_at, correction_reason |disabled |
| imaging_reports |ordinary_table |1 |15 |id, imaging_order_id, patient_id, encounter_id, radiologist_staff_id, findings, impression, status, issued_at, verified_at, metadata, organization_id, imaging_study_id, is_critical, current_version |disabled |
| imaging_studies |ordinary_table |1 |12 |id, imaging_order_id, patient_id, accession_number, study_instance_uid, modality, study_date, external_pacs_url, storage_reference, metadata, organization_id, status |disabled |
| incidents |ordinary_table |-1 |18 |id, facility_id, patient_id, encounter_id, department_id, incident_number, incident_type, severity, description, occurred_at, reported_at, reported_by_user_id, assigned_to_user_id, status, investigation_summary, corrective_action, closed_at, metadata |disabled |
| insurance_claim_items |ordinary_table |-1 |15 |id, organization_id, claim_id, invoice_id, invoice_item_id, encounter_charge_id, service_date, description, quantity, billed_amount, submitted_amount, approved_amount, patient_responsibility_amount, status, created_at |disabled |
| insurance_eligibility_checks |ordinary_table |-1 |13 |id, organization_id, coverage_id, checked_at, status, source, checked_by_user_id, reference_number, notes, effective_from, effective_to, metadata, created_at |disabled |
| insurance_number_sequences |ordinary_table |-1 |3 |organization_id, document_type, next_value |disabled |
| integration_endpoints |ordinary_table |-1 |9 |id, organization_id, name, integration_type, base_url, status, configuration, last_sync_at, created_at |disabled |
| integration_messages |ordinary_table |-1 |12 |id, integration_endpoint_id, direction, message_type, external_message_id, payload, status, error_message, attempts, received_at, sent_at, created_at |disabled |
| inventory_batches |ordinary_table |-1 |9 |id, item_id, supplier_id, batch_number, lot_number, manufactured_date, expiry_date, unit_cost, metadata |disabled |
| inventory_items |ordinary_table |1 |15 |id, organization_id, code, name, item_type, category, unit_of_measure, medication_id, reorder_level, minimum_level, maximum_level, track_batch, track_expiry, active, metadata |disabled |
| inventory_locations |ordinary_table |-1 |8 |id, facility_id, location_id, department_id, code, name, inventory_location_type, active |disabled |
| invoice_items |ordinary_table |-1 |13 |id, invoice_id, encounter_charge_id, charge_id, description, quantity, unit_price, discount_amount, tax_amount, line_total, organization_id, created_by_user_id, created_at |disabled |
| invoices |ordinary_table |0 |29 |id, organization_id, facility_id, patient_id, encounter_id, patient_account_id, invoice_number, invoice_date, due_date, currency, subtotal, discount_amount, tax_amount, total_amount, paid_amount, balance_amount, status, created_by, finalized_by, finalized_at, notes, metadata, idempotency_key, issued_by_user_id, cancelled_at, cancelled_by_user_id, cancellation_reason, corrects_invoice_id, updated_at |disabled |
| lab_order_items |ordinary_table |-1 |14 |id, lab_order_id, test_id, legacy_test_id_snapshot, test_was_active_snapshot, test_code_snapshot, test_name_snapshot, specimen_type_snapshot, reference_range_snapshot, unit_snapshot, legacy_status_snapshot, status, created_at, updated_at |disabled |
| lab_orders |ordinary_table |2 |13 |id, service_request_id, patient_id, encounter_id, test_id, status, ordered_at, specimen_required, instructions, submitted_at, completed_at, cancelled_at, cancellation_reason |disabled |
| lab_result_items |ordinary_table |-1 |13 |id, lab_result_id, analyte_code, analyte_name, value_numeric, value_text, unit, reference_low, reference_high, reference_text, interpretation, abnormal_flag, sort_order |disabled |
| lab_result_versions |ordinary_table |-1 |7 |id, lab_result_id, version_number, snapshot, correction_reason, actor_staff_id, created_at |disabled |
| lab_results |ordinary_table |2 |28 |id, lab_order_id, specimen_id, patient_id, encounter_id, result_status, result_text, conclusion, performed_by_staff_id, verified_by_staff_id, resulted_at, verified_at, critical_result, critical_notified_at, critical_notified_to_staff_id, metadata, created_at, updated_at, lab_order_item_id, version_number, correction_reason, corrected_at, corrected_by_staff_id, cancelled_at, cancellation_reason, critical_notified_by_staff_id, critical_notification_method, critical_notification_notes |disabled |
| lab_test_catalog |ordinary_table |-1 |12 |id, organization_id, code, name, category, specimen_type, unit, reference_range_text, turnaround_minutes, price, active, metadata |disabled |
| labor_records |ordinary_table |-1 |44 |id, patient_id, encounter_id, antenatal_id, labor_number, admitted_at, onset_type, admission_source, gestational_age_weeks, cervical_dilation_cm, cervical_effacement_percent, station, fetal_presentation, fetal_position, membrane_status, rupture_of_membranes_at, rupture_of_membranes_type, contractions_frequency, contractions_duration, contractions_strength, fetal_heart_rate, maternal_bp_systolic, maternal_bp_diastolic, maternal_temperature, maternal_pulse, maternal_respiratory_rate, pain_score, oxytocin_used, oxytocin_details, epidural_used, analgesia_given, fetal_monitoring, labor_progress_summary, complications, labor_plan, expected_delivery_mode, actual_delivery_mode, delivered_at, status, attending_staff_id, notes, metadata, created_at, updated_at |disabled |
| leave_requests |ordinary_table |-1 |11 |id, staff_id, leave_type, start_date, end_date, reason, status, requested_at, approved_by_staff_id, approved_at, rejection_reason |disabled |
| locations |ordinary_table |-1 |12 |id, facility_id, department_id, parent_location_id, code, name, location_type, floor, active, metadata, created_at, updated_at |disabled |
| login_events |ordinary_table |-1 |7 |id, user_id, event_type, success, ip_address, user_agent, occurred_at |disabled |
| medication_administration_revisions |ordinary_table |-1 |8 |id, medication_administration_id, version_number, prior_state, correction_reason, changed_by_user_id, changed_by_staff_id, changed_at |disabled |
| medication_administrations |ordinary_table |-1 |15 |id, medication_request_id, patient_id, encounter_id, medication_id, administered_by_staff_id, administered_at, dose_quantity, dose_unit, route, site, status, not_given_reason, note, scheduled_at |disabled |
| medication_dispenses |ordinary_table |-1 |15 |id, medication_request_id, patient_id, medication_id, encounter_id, dispensed_by_staff_id, dispensed_at, quantity, unit, days_supply, lot_number, expiry_date, instructions, status, metadata |disabled |
| medication_requests |ordinary_table |-1 |29 |id, patient_id, encounter_id, medication_id, prescription_number, status, intent, priority, requested_by_staff_id, authored_at, dose_text, dose_quantity, dose_unit, route, frequency_text, frequency_per_day, duration_days, quantity_prescribed, refills_allowed, start_at, end_at, as_needed, as_needed_reason, instructions, reason, discontinued_at, discontinued_by_staff_id, discontinuation_reason, metadata |disabled |
| medications |ordinary_table |-1 |12 |id, organization_id, code, generic_name, brand_name, dosage_form, strength, route, manufacturer, controlled_class, active, metadata |disabled |
| newborn_records |ordinary_table |-1 |53 |id, mother_patient_id, newborn_patient_id, encounter_id, delivery_id, labor_id, newborn_number, birth_order, sex_at_birth, birth_at, gestational_age_weeks, gestational_age_days, birth_weight_g, birth_length_cm, head_circumference_cm, apgar_1_minute, apgar_5_minute, apgar_10_minute, presentation, delivery_mode, resuscitation_required, resuscitation_summary, respiratory_status, cardiovascular_status, neurological_status, temperature, heart_rate, respiratory_rate, oxygen_saturation, feeding_method, feeding_status, glucose_mmol_l, vitamin_k_given, eye_prophylaxis_given, immunizations_given, congenital_anomalies, birth_injuries, infection_risk, maternal_complications, newborn_condition, nicu_required, nicu_reason, newborn_location_id, attending_staff_id, pediatric_staff_id, discharge_at, discharge_destination, discharge_instructions, status, notes, metadata, created_at, updated_at |disabled |
| notifications |ordinary_table |-1 |19 |id, organization_id, recipient_user_id, recipient_department_id, patient_id, encounter_id, notification_type, title, body, priority, channel, status, scheduled_at, sent_at, read_at, reference_type, reference_id, metadata, created_at |disabled |
| number_sequences |ordinary_table |-1 |9 |id, organization_id, facility_id, sequence_key, prefix, next_value, padding, reset_period, last_reset_at |disabled |
| nursing_assessment_revisions |ordinary_table |-1 |8 |id, assessment_id, version_number, prior_state, correction_reason, changed_by_user_id, changed_by_staff_id, changed_at |disabled |
| nursing_assessments |ordinary_table |-1 |17 |id, patient_id, encounter_id, admission_id, assessment_type, assessed_by_staff_id, assessed_at, summary, fall_risk, pressure_injury_risk, nutrition_risk, mobility_status, care_needs, metadata, workflow_status, finalized_at, finalized_by_staff_id |disabled |
| nursing_fluid_entries |ordinary_table |-1 |14 |id, organization_id, patient_id, encounter_id, admission_id, flow_type, category, amount, unit, recorded_at, recorded_by_user_id, recorded_by_staff_id, note, created_at |disabled |
| nursing_fluid_entry_revisions |ordinary_table |-1 |8 |id, entry_id, version_number, replacement_state, correction_reason, changed_by_user_id, changed_by_staff_id, changed_at |disabled |
| nursing_observation_revisions |ordinary_table |-1 |8 |id, observation_id, version_number, prior_state, correction_reason, changed_by_user_id, changed_by_staff_id, changed_at |disabled |
| nursing_task_events |ordinary_table |-1 |12 |id, organization_id, task_id, event_type, from_status, to_status, previous_assignee_staff_id, next_assignee_staff_id, actor_user_id, actor_staff_id, reason, occurred_at |disabled |
| nursing_tasks |ordinary_table |-1 |14 |id, patient_id, encounter_id, assigned_to_staff_id, created_by_staff_id, task_type, description, priority, status, due_at, completed_at, result_note, created_at, admission_id |disabled |
| nursing_wound_records |ordinary_table |-1 |16 |id, organization_id, patient_id, encounter_id, admission_id, wound_identifier, location, assessment, dimensions, appearance, dressing_intervention, status, assessed_by_user_id, assessed_by_staff_id, assessed_at, created_at |disabled |
| nursing_wound_revisions |ordinary_table |-1 |8 |id, wound_record_id, version_number, prior_state, correction_reason, changed_by_user_id, changed_by_staff_id, changed_at |disabled |
| observations |ordinary_table |-1 |23 |id, patient_id, encounter_id, requested_service_id, code_system, code, name, category, value_numeric, value_text, value_boolean, value_datetime, unit, reference_range_low, reference_range_high, interpretation, status, observed_at, recorded_by, body_site, method, note, metadata |disabled |
| operating_theatre_sessions |ordinary_table |-1 |30 |id, facility_id, theatre_location_id, surgery_request_id, procedure_id, patient_id, encounter_id, session_number, scheduled_start_at, scheduled_end_at, actual_start_at, actual_end_at, operating_department_id, lead_surgeon_staff_id, assistant_staff_ids, anesthetist_staff_id, circulating_nurse_staff_id, scrub_nurse_staff_id, procedure_name, planned_procedure, theatre_type, urgency, priority, status, cancellation_reason, delay_reason, notes, metadata, created_at, updated_at |disabled |
| organizations |ordinary_table |-1 |16 |id, parent_organization_id, name, legal_name, organization_type, registration_number, tax_number, phone, email, website, timezone, default_currency, active, metadata, created_at, updated_at |disabled |
| patient_accounts |ordinary_table |-1 |10 |id, organization_id, patient_id, account_number, status, currency, credit_limit, metadata, created_at, updated_at |disabled |
| patient_addresses |ordinary_table |-1 |14 |id, patient_id, address_type, line1, line2, district, city, region, country_code, postal_code, is_primary, valid_from, valid_until, created_at |disabled |
| patient_contacts |ordinary_table |-1 |8 |id, patient_id, contact_type, contact_value, label, is_primary, active, created_at |disabled |
| patient_coverages |ordinary_table |-1 |25 |id, patient_id, payer_id, policy_number, member_number, plan_name, valid_from, valid_to, coverage_percent, status, metadata, organization_id, group_number, subscriber_name, subscriber_relationship, priority, coverage_type, copay_amount, deductible_amount, coinsurance_percent, annual_limit, created_by_user_id, updated_by_user_id, created_at, updated_at |disabled |
| patient_flags |ordinary_table |-1 |11 |id, patient_id, flag_type, severity, title, details, starts_at, ends_at, active, created_by, created_at |disabled |
| patient_identifiers |ordinary_table |-1 |10 |id, patient_id, identifier_type, identifier_value, issuer, valid_from, valid_until, is_primary, active, created_at |disabled |
| patient_preferences |ordinary_table |-1 |10 |patient_id, communication_language, communication_method, accessibility_needs, religious_or_cultural_notes, privacy_notes, consent_to_sms, consent_to_email, metadata, updated_at |disabled |
| patient_related_people |ordinary_table |-1 |12 |id, patient_id, relationship_type, full_name, phone, email, address, is_emergency_contact, is_guardian, is_next_of_kin, active, created_at |disabled |
| patient_report_actions |ordinary_table |-1 |8 |id, report_id, action_type, status_from, status_to, note, performed_by_user_id, performed_at |disabled |
| patient_reports |ordinary_table |-1 |24 |id, organization_id, facility_id, patient_id, encounter_id, report_number, report_type, category, subject, description, severity, anonymous, submitted_by_name, submitted_by_contact, submitted_at, assigned_department_id, assigned_to_user_id, status, due_at, resolved_at, closed_at, resolution_summary, management_visible, metadata |disabled |
| patient_transfers |ordinary_table |-1 |33 |id, facility_id, patient_id, encounter_id, admission_id, transfer_number, transfer_type, priority, from_facility_id, to_facility_id, from_department_id, to_department_id, from_location_id, to_location_id, from_bed_id, to_bed_id, requested_by_staff_id, requested_at, reason, clinical_summary, transport_requirements, status, accepted_by_staff_id, accepted_at, departed_at, arrived_at, completed_at, cancelled_at, cancellation_reason, external_destination_name, metadata, created_at, updated_at |disabled |
| patient_user_links |ordinary_table |-1 |8 |id, organization_id, user_id, patient_id, relationship_type, active, created_at, updated_at |disabled |
| patients |ordinary_table |6 |25 |id, organization_id, medical_record_number, first_name, middle_name, last_name, preferred_name, sex_at_birth, gender_identity, date_of_birth, date_of_birth_estimated, marital_status, nationality, occupation, preferred_language, blood_group, rhesus_factor, deceased, deceased_at, photo_storage_path, status, merged_into_patient_id, metadata, created_at, updated_at |disabled |
| payers |ordinary_table |-1 |15 |id, organization_id, name, payer_type, phone, email, address, active, provider_code, contact_person, payer_identifier, created_by_user_id, updated_by_user_id, created_at, updated_at |disabled |
| payment_allocations |ordinary_table |-1 |8 |id, payment_id, invoice_id, amount, organization_id, idempotency_key, created_by_user_id, allocated_at |disabled |
| payments |ordinary_table |-1 |19 |id, organization_id, facility_id, patient_id, invoice_id, payment_number, payment_method, provider_reference, currency, amount, status, received_by_user_id, paid_at, reversed_at, reversal_reason, metadata, idempotency_key, created_by_user_id, reversed_by_user_id |disabled |
| permissions |ordinary_table |313 |5 |id, code, name, module, description |disabled |
| postpartum_records |ordinary_table |-1 |43 |id, patient_id, encounter_id, antenatal_id, labor_id, delivery_id, postpartum_number, assessed_at, postpartum_day, assessed_by_staff_id, maternal_condition, blood_pressure_systolic, blood_pressure_diastolic, pulse, temperature, respiratory_rate, pain_score, bleeding_status, lochia_status, uterine_involution, perineal_status, cesarean_wound_status, breast_status, breastfeeding_status, bladder_status, bowel_status, mobility_status, emotional_status, depression_screening, contraception_counseling, discharge_medications, discharge_instructions, danger_signs_education, newborn_care_education, follow_up_plan, discharge_criteria, discharge_at, status, complications, notes, metadata, created_at, updated_at |disabled |
| price_list_items |ordinary_table |-1 |7 |id, price_list_id, charge_id, price, organization_id, created_by_user_id, created_at |disabled |
| price_lists |ordinary_table |-1 |9 |id, organization_id, name, currency, effective_from, effective_to, active, created_by_user_id, created_at |disabled |
| procedures |ordinary_table |-1 |17 |id, patient_id, encounter_id, service_request_id, code_system, code, name, status, performed_start, performed_end, performer_staff_id, location_id, reason, outcome, complications, note, metadata |disabled |
| procurement_document_counters |ordinary_table |-1 |4 |organization_id, document_type, period, last_value |disabled |
| provider_schedules |ordinary_table |-1 |12 |id, staff_id, department_id, location_id, weekday, starts_time, ends_time, effective_from, effective_to, slot_minutes, active, metadata |disabled |
| public_report_actions |ordinary_table |-1 |19 |id, report_id, investigation_id, action_number, action_type, action_description, responsible_department_id, responsible_staff_id, assigned_by, assigned_at, due_at, completed_at, verified_at, verified_by, verification_notes, status, effectiveness, notes, created_at |disabled |
| public_report_assignments |ordinary_table |-1 |11 |id, report_id, assigned_department_id, assigned_staff_id, assigned_by, assigned_at, due_at, unassigned_at, reason, status, notes |disabled |
| public_report_attachments |ordinary_table |-1 |9 |id, report_id, document_id, attachment_type, description, uploaded_by, uploaded_at, is_visible_to_reporter, is_confidential |disabled |
| public_report_categories |ordinary_table |-1 |11 |id, code, name, description, parent_category_id, default_priority, default_department_id, requires_investigation, requires_management_review, is_active, created_at |disabled |
| public_report_communications |ordinary_table |-1 |11 |id, report_id, communication_datetime, communication_type, direction, sender_user_id, recipient_name, recipient_contact, message, visible_to_reporter, created_at |disabled |
| public_report_followups |ordinary_table |-1 |13 |id, report_id, recurring_issue_id, followup_date, conducted_by, method, findings, issue_resolved, issue_recurred, new_report_id, action_required, notes, created_at |disabled |
| public_report_investigations |ordinary_table |-1 |17 |id, report_id, investigation_number, started_at, completed_at, lead_investigator_id, investigation_type, scope, findings, root_cause, contributing_factors, evidence_summary, risk_assessment, conclusion, status, notes, created_at |disabled |
| public_report_parties |ordinary_table |-1 |10 |id, report_id, party_type, patient_id, staff_id, department_id, name, contact, notes, created_at |disabled |
| public_report_relationships |ordinary_table |-1 |7 |id, report_id, related_report_id, relationship_type, confidence, created_by, created_at |disabled |
| public_report_reviews |ordinary_table |-1 |14 |id, report_id, recurring_issue_id, reviewer_user_id, reviewer_role_id, review_level, reviewed_at, decision, findings, instructions, requested_action, deadline, confidential, notes |disabled |
| public_report_sources |ordinary_table |-1 |5 |id, code, name, description, is_active |disabled |
| public_report_status_history |ordinary_table |-1 |8 |id, report_id, old_status, new_status, changed_at, changed_by, reason, notes |disabled |
| public_report_tag_links |ordinary_table |-1 |4 |id, report_id, tag_id, created_at |disabled |
| public_report_tags |ordinary_table |-1 |4 |id, name, description, is_active |disabled |
| public_reports |ordinary_table |-1 |45 |id, organization_id, facility_id, department_id, patient_id, encounter_id, category_id, source_id, report_number, report_type, submitted_at, channel, reporter_type, reporter_name, reporter_contact, reporter_email, is_anonymous, subject, description, incident_datetime, incident_location, severity, priority, patient_safety_risk, immediate_danger, requested_action, preferred_response_method, status, assigned_department_id, assigned_staff_id, assigned_at, due_at, acknowledged_at, resolved_at, closed_at, closed_by, closure_reason, management_review_required, management_reviewed_at, management_reviewed_by, ministry_review_required, confidential, created_by, created_at, updated_at |disabled |
| purchase_order_items |ordinary_table |-1 |14 |id, purchase_order_id, item_id, quantity, unit_cost, discount_amount, tax_amount, line_total, organization_id, quantity_received, item_code_snapshot, item_name_snapshot, unit_snapshot, created_at |disabled |
| purchase_orders |ordinary_table |-1 |27 |id, organization_id, facility_id, supplier_id, po_number, status, ordered_at, expected_at, currency, subtotal, discount_amount, tax_amount, total_amount, created_by, approved_by, approved_at, notes, department_id, submitted_by_user_id, submitted_at, rejected_by_user_id, rejected_at, rejection_reason, cancelled_by_user_id, cancelled_at, cancellation_reason, updated_at |disabled |
| queue_entries |ordinary_table |-1 |13 |id, queue_id, patient_id, appointment_id, encounter_id, ticket_number, priority, status, joined_at, called_at, service_started_at, completed_at, metadata |disabled |
| queues |ordinary_table |-1 |6 |id, facility_id, department_id, location_id, name, active |disabled |
| recurring_issue_actions |ordinary_table |-1 |15 |id, recurring_issue_id, action_type, description, responsible_department_id, responsible_staff_id, assigned_at, due_at, completed_at, verified_at, verified_by, effectiveness, status, notes, created_at |disabled |
| recurring_issue_cases |ordinary_table |-1 |27 |id, organization_id, facility_id, department_id, category_id, issue_number, title, description, detection_method, detected_at, detected_by, occurrence_count, first_report_at, latest_report_at, severity, priority, root_cause, systemic_issue, management_attention_required, ministry_attention_required, status, owner_department_id, owner_staff_id, resolved_at, resolution_summary, created_at, updated_at |disabled |
| recurring_issue_reports |ordinary_table |-1 |6 |id, recurring_issue_id, report_id, added_at, added_by, relationship_notes |disabled |
| reference_codes |ordinary_table |-1 |10 |id, code_system, code, display, description, parent_id, active, external_system, external_code, metadata |disabled |
| referrals |ordinary_table |-1 |16 |id, patient_id, encounter_id, service_request_id, referral_type, from_department_id, to_department_id, to_organization_name, referred_by_staff_id, reason, priority, status, referred_at, accepted_at, completed_at, notes |disabled |
| refunds |ordinary_table |-1 |19 |id, payment_id, patient_id, amount, reason, status, requested_by, approved_by, processed_by, requested_at, approved_at, processed_at, organization_id, idempotency_key, rejected_by_user_id, rejected_at, rejection_reason, updated_at, invoice_id |disabled |
| report_definitions |ordinary_table |-1 |11 |id, organization_id, code, name, module, description, query_key, parameter_schema, allowed_role_codes, active, created_at |disabled |
| report_runs |ordinary_table |-1 |10 |id, report_definition_id, requested_by_user_id, parameters, status, started_at, completed_at, output_storage_path, error_message, created_at |disabled |
| reporting_authorities |ordinary_table |-1 |9 |id, organization_id, name, authority_type, code, contact_email, contact_phone, is_active, created_at |disabled |
| role_permissions |ordinary_table |619 |2 |role_id, permission_id |disabled |
| roles |ordinary_table |-1 |7 |id, organization_id, code, name, description, is_system_role, active |disabled |
| rooms |ordinary_table |-1 |6 |id, ward_id, location_id, room_number, room_type, active |disabled |
| service_requests |ordinary_table |-1 |27 |id, facility_id, patient_id, encounter_id, request_number, request_type, category, service_code, service_name, status, intent, priority, requested_by_staff_id, requested_department_id, performer_department_id, performer_staff_id, requested_at, scheduled_at, reason, clinical_information, instructions, completed_at, cancelled_at, cancellation_reason, metadata, created_at, updated_at |disabled |
| specimens |ordinary_table |2 |24 |id, patient_id, encounter_id, lab_order_id, accession_number, specimen_type, body_site, collected_by_staff_id, collected_at, received_by_staff_id, received_at, status, rejection_reason, container_type, volume, metadata, processing_by_staff_id, processing_at, processed_by_staff_id, processed_at, rejected_by_staff_id, rejected_at, created_at, updated_at |disabled |
| staff |ordinary_table |-1 |23 |id, organization_id, user_id, employee_number, first_name, middle_name, last_name, display_name, sex_at_birth, date_of_birth, phone, email, national_id, passport_number, hire_date, termination_date, employment_status, professional_title, license_number, license_expiry_date, metadata, created_at, updated_at |disabled |
| staff_department_assignments |ordinary_table |-1 |9 |id, staff_id, department_id, job_title, is_primary, starts_at, ends_at, active, created_at |disabled |
| staff_shifts |ordinary_table |-1 |11 |id, staff_id, department_id, location_id, shift_type, scheduled_start, scheduled_end, actual_start, actual_end, status, notes |disabled |
| stock_balances |ordinary_table |-1 |7 |id, item_id, inventory_location_id, batch_id, quantity_on_hand, quantity_reserved, updated_at |disabled |
| stock_requisition_items |ordinary_table |-1 |6 |id, requisition_id, item_id, quantity_requested, quantity_approved, quantity_issued |disabled |
| stock_requisitions |ordinary_table |-1 |11 |id, requesting_department_id, from_inventory_location_id, requested_by_staff_id, status, priority, requested_at, approved_by_staff_id, approved_at, fulfilled_at, notes |disabled |
| stock_transactions |ordinary_table |-1 |14 |id, item_id, batch_id, from_location_id, to_location_id, transaction_type, quantity, unit_cost, reference_type, reference_id, reason, performed_by_user_id, performed_at, metadata |disabled |
| suppliers |ordinary_table |-1 |15 |id, organization_id, code, name, contact_person, phone, email, address, tax_number, status, metadata, created_at, updated_at, created_by, updated_by |disabled |
| surgery_postop_recoveries |ordinary_table |-1 |40 |id, patient_id, encounter_id, surgery_request_id, procedure_id, theatre_session_id, recovery_number, recovery_location_id, assessed_by_staff_id, recovery_start_at, recovery_end_at, airway_status, breathing_status, circulation_status, neurological_status, consciousness_level, pain_score, nausea_vomiting, oxygen_support, oxygen_flow, oxygen_unit, vital_summary, wound_or_site_status, bleeding_status, drains_status, urine_output, fluid_balance_summary, complications, medications_given, postoperative_orders, discharge_criteria, discharge_status, transferred_to_location_id, transferred_at, transfer_notes, status, notes, metadata, created_at, updated_at |disabled |
| surgery_preop_assessments |ordinary_table |-1 |41 |id, patient_id, encounter_id, surgery_request_id, procedure_id, assessed_by_staff_id, assessment_number, assessment_date, surgical_indication, planned_procedure, diagnosis, medical_history, surgical_history, current_medications, allergies_summary, vital_summary, airway_assessment, cardiovascular_assessment, respiratory_assessment, neurological_assessment, renal_assessment, laboratory_summary, imaging_summary, anesthesia_risk_class, surgical_risk_level, fasting_status, blood_available, blood_units_required, pregnancy_status, consent_status, consent_obtained_at, consent_obtained_by, clearance_status, clearance_notes, contraindications, special_requirements, status, completed_at, metadata, created_at, updated_at |disabled |
| system_settings |ordinary_table |-1 |7 |id, organization_id, facility_id, setting_key, setting_value, updated_by_user_id, updated_at |disabled |
| tasks |ordinary_table |-1 |17 |id, organization_id, patient_id, encounter_id, department_id, assigned_to_user_id, assigned_to_role_id, task_type, title, description, priority, status, due_at, completed_at, created_by_user_id, created_at, metadata |disabled |
| transfer_handovers |ordinary_table |-1 |14 |id, transfer_id, handed_over_by_staff_id, received_by_staff_id, handover_at, situation, background, assessment, recommendation, pending_tasks, medications_summary, equipment_summary, note, created_at |disabled |
| triage_assessments |ordinary_table |-1 |12 |id, patient_id, encounter_id, triage_level, chief_complaint, arrival_mode, assessed_by_staff_id, assessed_at, pain_score, consciousness_level, notes, metadata |disabled |
| user_roles |ordinary_table |-1 |8 |id, user_id, role_id, facility_id, department_id, starts_at, ends_at, active |disabled |
| ventilator_assignments |ordinary_table |-1 |10 |id, ventilator_id, icu_stay_id, patient_id, assigned_at, released_at, assigned_by, released_by, reason, notes |disabled |
| ventilator_events |ordinary_table |-1 |10 |id, ventilator_assignment_id, event_datetime, event_type, severity, description, action_taken, staff_id, resolved_at, created_at |disabled |
| ventilator_settings |ordinary_table |-1 |19 |id, ventilator_assignment_id, recorded_at, recorded_by, mode, fio2, peep, pressure_support, tidal_volume, respiratory_rate, inspiratory_pressure, inspiratory_time, flow_rate, target_saturation, actual_saturation, other_settings, clinical_reason, notes, created_at |disabled |
| ventilators |ordinary_table |-1 |13 |id, facility_id, asset_id, equipment_code, manufacturer, model, serial_number, ventilator_type, status, current_icu_bed_id, notes, created_at, updated_at |disabled |
| wards |ordinary_table |-1 |9 |id, facility_id, department_id, location_id, code, name, ward_type, sex_restriction, active |disabled |

## I. Constraints

Counts and all constraint names/definitions are in the JSON. Foreign keys record source and referenced columns in ordinal order, update/delete actions, deferrability, validation, and referenced schema/table.

## J. Indexes

518 indexes were captured. The JSON includes full definitions, key and included expressions, partial predicates, uniqueness, primary/valid/ready flags, and access methods.

## K. Functions and Procedures

42 routines were captured. The JSON includes definitions where applicable, signatures, result types, language, volatility, security mode, configuration, owner, ACL, and comments.

## L. Triggers

104 non-internal triggers were captured with table, event, timing, orientation, enabled state, trigger function, deferrability, definition, and comment.

## M. Views

One view and zero materialized views were captured with definitions and ownership.

## N. Types and Extensions

Zero standalone custom types relevant to `hms` and five installed extensions were captured. No enum types or labels were present. PostgreSQL-generated relation composite types and their array types were excluded from the custom-type count; HMS column structure is captured separately.

## O. RLS and Policies

RLS enabled: 0 HMS tables; policies: 0. Enabled and forced-RLS flags are present per table in JSON.

## P. Grants

13,500 information-schema grant rows were captured across tables, columns, routines, and usage. Object owners and explicit ACLs are included alongside schemas, relations, sequences, routines, and types.

## Q. Emergency and Triage Exact Live Structure

### hms.emergency_events

- Exists: YES
- RLS enabled: False; forced: False.
- Columns:
  - `id`: uuid; nullable=NO; default=`gen_random_uuid()`.
  - `encounter_id`: uuid; nullable=NO; default=none.
  - `patient_id`: uuid; nullable=NO; default=none.
  - `event_type`: text; nullable=NO; default=none.
  - `severity`: text; nullable=YES; default=none.
  - `started_at`: timestamp with time zone; nullable=NO; default=`now()`.
  - `ended_at`: timestamp with time zone; nullable=YES; default=none.
  - `lead_staff_id`: uuid; nullable=YES; default=none.
  - `summary`: text; nullable=YES; default=none.
  - `outcome`: text; nullable=YES; default=none.
  - `metadata`: jsonb; nullable=NO; default=`'{}'::jsonb`.
- Constraints:
  - `emergency_events_encounter_id_fkey` (foreign_key): `FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id)`
  - `emergency_events_lead_staff_id_fkey` (foreign_key): `FOREIGN KEY (lead_staff_id) REFERENCES hms.staff(id)`
  - `emergency_events_patient_id_fkey` (foreign_key): `FOREIGN KEY (patient_id) REFERENCES hms.patients(id)`
  - `emergency_events_pkey` (primary_key): `PRIMARY KEY (id)`
- Indexes:
  - `emergency_events_pkey`: `CREATE UNIQUE INDEX emergency_events_pkey ON hms.emergency_events USING btree (id)`
- Triggers:
- Policies: 0. Exact policy fields are in JSON.

### hms.triage_assessments

- Exists: YES
- RLS enabled: False; forced: False.
- Columns:
  - `id`: uuid; nullable=NO; default=`gen_random_uuid()`.
  - `patient_id`: uuid; nullable=NO; default=none.
  - `encounter_id`: uuid; nullable=NO; default=none.
  - `triage_level`: text; nullable=YES; default=none.
  - `chief_complaint`: text; nullable=YES; default=none.
  - `arrival_mode`: text; nullable=YES; default=none.
  - `assessed_by_staff_id`: uuid; nullable=YES; default=none.
  - `assessed_at`: timestamp with time zone; nullable=NO; default=`now()`.
  - `pain_score`: numeric; nullable=YES; default=none.
  - `consciousness_level`: text; nullable=YES; default=none.
  - `notes`: text; nullable=YES; default=none.
  - `metadata`: jsonb; nullable=NO; default=`'{}'::jsonb`.
- Constraints:
  - `triage_assessments_assessed_by_staff_id_fkey` (foreign_key): `FOREIGN KEY (assessed_by_staff_id) REFERENCES hms.staff(id)`
  - `triage_assessments_encounter_id_fkey` (foreign_key): `FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id)`
  - `triage_assessments_patient_id_fkey` (foreign_key): `FOREIGN KEY (patient_id) REFERENCES hms.patients(id)`
  - `triage_assessments_pkey` (primary_key): `PRIMARY KEY (id)`
- Indexes:
  - `triage_assessments_pkey`: `CREATE UNIQUE INDEX triage_assessments_pkey ON hms.triage_assessments USING btree (id)`
- Triggers:
- Policies: 0. Exact policy fields are in JSON.

## R. Capture Limitations

- Capture timestamp normalization: PostgreSQL returned the UTC timestamp without a time zone. node-postgres parsed it in the verified UTC+03:00 runner timezone; the UTC timestamp was corrected offline by that offset. No additional database query was made.
- Catalog/schema metadata only. No application table rows or patient records were queried. Planner row estimates are approximate.
- HMS FK and selected view/routine dependencies are recorded; dynamic SQL dependencies cannot be inferred from catalogs. External schemas are outside this hms-only inventory.
- This capture has not been restored or replayed.

## S. JSON Artifact Checksum

- File: `tests/reports/hms-live-schema-capture-2026-09-30.json`
- Size: 6446510 bytes.
- SHA-256: `462364891f099fc736464c13f195ba51870cec650211b9d62cb4539159f348f8`.

## Safety Record

- Database writes/schema changes: none.
- DDL/DML, grants/revokes, migrations, reset/restore: none.
- All catalog reads occurred inside `BEGIN READ ONLY`; the transaction was rolled back.
- Credentials, tokens, certificate contents, and patient records: not included.

**PHASE 1 GATE 1: PASS**
