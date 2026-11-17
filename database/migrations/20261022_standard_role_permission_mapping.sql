-- Standard role -> permission mapping for Hargeisa Group Hospital (additive).
--
-- Generated from database/role-permission-mapping.json by scripts/generate-role-mapping-migration.mjs;
-- tests/role-permission-mapping-migration.test.mjs keeps this file and the spec in sync.
--
-- 1. Creates the missing standard roles (midwife, radiology, pharmacist, receptionist)
--    in the Hargeisa organization, active and non-system, with no users assigned.
-- 2. Grants the mapped permissions to doctor, nurse, midwife, laboratory-technician,
--    laboratory-verifier, radiology, pharmacist, receptionist and billing-officer.
-- Additive only (405 role-permission pairs): no grant removed, no *.delete permission,
-- no role/user/permission/organization administration, no user-role assignment changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE hms.organizations IN SHARE MODE;
LOCK TABLE hms.roles IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.permissions IN SHARE MODE;
LOCK TABLE hms.role_permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.user_roles IN SHARE MODE;

CREATE TEMP TABLE role_mapping_new_roles (code text PRIMARY KEY, name text NOT NULL, description text NOT NULL) ON COMMIT DROP;
INSERT INTO role_mapping_new_roles (code, name, description) VALUES
  ('midwife', 'Midwife', 'Midwifery care: nursing documentation and maternity pathway (maternity permissions added when the maternity module ships).'),
  ('radiology', 'Radiology', 'Radiographer / radiologist: schedule and perform imaging, report and verify.'),
  ('pharmacist', 'Pharmacist', 'Dispensing and pharmacy stock.'),
  ('receptionist', 'Receptionist', 'Registration, appointments, queues and coverage checks.');

CREATE TEMP TABLE role_mapping_grants (role_code text NOT NULL, permission_code text NOT NULL, PRIMARY KEY (role_code, permission_code)) ON COMMIT DROP;
INSERT INTO role_mapping_grants (role_code, permission_code) VALUES
  ('doctor', 'admissions.create'),
  ('doctor', 'admissions.read'),
  ('doctor', 'admissions.update'),
  ('doctor', 'allergies.create'),
  ('doctor', 'allergies.read'),
  ('doctor', 'allergies.update'),
  ('doctor', 'appointments.read'),
  ('doctor', 'appointments.update'),
  ('doctor', 'bed_assignments.read'),
  ('doctor', 'beds.read'),
  ('doctor', 'blood_requests.cancel'),
  ('doctor', 'blood_requests.create'),
  ('doctor', 'blood_requests.read'),
  ('doctor', 'blood_requests.update'),
  ('doctor', 'blood_transfusions.read'),
  ('doctor', 'care_plan_goals.create'),
  ('doctor', 'care_plan_goals.read'),
  ('doctor', 'care_plan_goals.update'),
  ('doctor', 'care_plans.create'),
  ('doctor', 'care_plans.read'),
  ('doctor', 'care_plans.update'),
  ('doctor', 'clinical_handovers.acknowledge'),
  ('doctor', 'clinical_handovers.create'),
  ('doctor', 'clinical_handovers.read'),
  ('doctor', 'clinical_notes.create'),
  ('doctor', 'clinical_notes.read'),
  ('doctor', 'clinical_notes.update'),
  ('doctor', 'conditions.create'),
  ('doctor', 'conditions.read'),
  ('doctor', 'conditions.update'),
  ('doctor', 'departments.read'),
  ('doctor', 'dietary.order.create'),
  ('doctor', 'dietary.order.discontinue'),
  ('doctor', 'dietary.order.update'),
  ('doctor', 'dietary.read'),
  ('doctor', 'discharges.create'),
  ('doctor', 'discharges.read'),
  ('doctor', 'discharges.update'),
  ('doctor', 'emergency_events.create'),
  ('doctor', 'emergency_events.read'),
  ('doctor', 'emergency_events.update'),
  ('doctor', 'encounter_locations.read'),
  ('doctor', 'encounter_participants.create'),
  ('doctor', 'encounter_participants.read'),
  ('doctor', 'encounter_participants.update'),
  ('doctor', 'encounters.create'),
  ('doctor', 'encounters.read'),
  ('doctor', 'encounters.update'),
  ('doctor', 'facilities.read'),
  ('doctor', 'icu_admissions.create'),
  ('doctor', 'icu_admissions.read'),
  ('doctor', 'icu_admissions.update'),
  ('doctor', 'icu_beds.read'),
  ('doctor', 'icu_care.create'),
  ('doctor', 'icu_care.read'),
  ('doctor', 'icu_care.update'),
  ('doctor', 'icu_monitoring.read'),
  ('doctor', 'imaging_orders.cancel'),
  ('doctor', 'imaging_orders.create'),
  ('doctor', 'imaging_orders.read'),
  ('doctor', 'imaging_orders.update'),
  ('doctor', 'imaging_reports.read'),
  ('doctor', 'imaging_studies.read'),
  ('doctor', 'lab_orders.cancel'),
  ('doctor', 'lab_orders.create'),
  ('doctor', 'lab_orders.read'),
  ('doctor', 'lab_orders.submit'),
  ('doctor', 'lab_orders.update'),
  ('doctor', 'lab_result_items.read'),
  ('doctor', 'lab_results.read'),
  ('doctor', 'locations.read'),
  ('doctor', 'medication_administrations.read'),
  ('doctor', 'medication_requests.cancel'),
  ('doctor', 'medication_requests.create'),
  ('doctor', 'medication_requests.discontinue'),
  ('doctor', 'medication_requests.read'),
  ('doctor', 'medication_requests.update'),
  ('doctor', 'medications.read'),
  ('doctor', 'notifications.read'),
  ('doctor', 'notifications.update'),
  ('doctor', 'nursing_workspace.read'),
  ('doctor', 'observations.create'),
  ('doctor', 'observations.read'),
  ('doctor', 'observations.update'),
  ('doctor', 'patient_transfers.accept'),
  ('doctor', 'patient_transfers.cancel'),
  ('doctor', 'patient_transfers.complete'),
  ('doctor', 'patient_transfers.create'),
  ('doctor', 'patient_transfers.read'),
  ('doctor', 'patient_transfers.update'),
  ('doctor', 'patients.read'),
  ('doctor', 'procedures.create'),
  ('doctor', 'procedures.read'),
  ('doctor', 'procedures.update'),
  ('doctor', 'queue_entries.read'),
  ('doctor', 'queues.read'),
  ('doctor', 'referrals.accept'),
  ('doctor', 'referrals.complete'),
  ('doctor', 'referrals.create'),
  ('doctor', 'referrals.read'),
  ('doctor', 'referrals.update'),
  ('doctor', 'rooms.read'),
  ('doctor', 'service_requests.create'),
  ('doctor', 'service_requests.read'),
  ('doctor', 'service_requests.update'),
  ('doctor', 'specimens.read'),
  ('doctor', 'staff.read'),
  ('doctor', 'triage_assessments.create'),
  ('doctor', 'triage_assessments.read'),
  ('doctor', 'triage_assessments.update'),
  ('doctor', 'wards.read'),
  ('nurse', 'admissions.read'),
  ('nurse', 'allergies.read'),
  ('nurse', 'appointments.read'),
  ('nurse', 'bed_assignments.create'),
  ('nurse', 'bed_assignments.read'),
  ('nurse', 'bed_assignments.update'),
  ('nurse', 'beds.read'),
  ('nurse', 'blood_reactions.create'),
  ('nurse', 'blood_reactions.read'),
  ('nurse', 'blood_transfusions.complete'),
  ('nurse', 'blood_transfusions.create'),
  ('nurse', 'blood_transfusions.read'),
  ('nurse', 'blood_transfusions.start'),
  ('nurse', 'blood_transfusions.update'),
  ('nurse', 'care_plan_goals.create'),
  ('nurse', 'care_plan_goals.read'),
  ('nurse', 'care_plan_goals.update'),
  ('nurse', 'care_plans.create'),
  ('nurse', 'care_plans.read'),
  ('nurse', 'care_plans.update'),
  ('nurse', 'clinical_handovers.acknowledge'),
  ('nurse', 'clinical_handovers.create'),
  ('nurse', 'clinical_handovers.read'),
  ('nurse', 'clinical_handovers.update'),
  ('nurse', 'clinical_notes.read'),
  ('nurse', 'conditions.read'),
  ('nurse', 'departments.read'),
  ('nurse', 'dietary.read'),
  ('nurse', 'discharges.read'),
  ('nurse', 'emergency_events.read'),
  ('nurse', 'emergency_events.update'),
  ('nurse', 'encounter_locations.read'),
  ('nurse', 'encounter_participants.read'),
  ('nurse', 'encounters.read'),
  ('nurse', 'facilities.read'),
  ('nurse', 'housekeeping.create'),
  ('nurse', 'housekeeping.read'),
  ('nurse', 'icu_admissions.read'),
  ('nurse', 'icu_beds.read'),
  ('nurse', 'icu_care.create'),
  ('nurse', 'icu_care.read'),
  ('nurse', 'icu_care.update'),
  ('nurse', 'icu_monitoring.create'),
  ('nurse', 'icu_monitoring.read'),
  ('nurse', 'icu_monitoring.update'),
  ('nurse', 'imaging_orders.read'),
  ('nurse', 'imaging_reports.read'),
  ('nurse', 'imaging_studies.read'),
  ('nurse', 'intake_output.create'),
  ('nurse', 'intake_output.read'),
  ('nurse', 'lab_orders.read'),
  ('nurse', 'lab_result_items.read'),
  ('nurse', 'lab_results.read'),
  ('nurse', 'locations.read'),
  ('nurse', 'medication_administrations.create'),
  ('nurse', 'medication_administrations.read'),
  ('nurse', 'medication_administrations.update'),
  ('nurse', 'medication_requests.read'),
  ('nurse', 'medications.read'),
  ('nurse', 'notifications.read'),
  ('nurse', 'notifications.update'),
  ('nurse', 'nursing_assessments.create'),
  ('nurse', 'nursing_assessments.read'),
  ('nurse', 'nursing_assessments.update'),
  ('nurse', 'nursing_notes.create'),
  ('nurse', 'nursing_notes.finalize'),
  ('nurse', 'nursing_notes.read'),
  ('nurse', 'nursing_notes.update'),
  ('nurse', 'nursing_tasks.assign'),
  ('nurse', 'nursing_tasks.create'),
  ('nurse', 'nursing_tasks.read'),
  ('nurse', 'nursing_tasks.update'),
  ('nurse', 'nursing_workspace.read'),
  ('nurse', 'observations.create'),
  ('nurse', 'observations.read'),
  ('nurse', 'observations.update'),
  ('nurse', 'patient_transfers.read'),
  ('nurse', 'patient_transfers.update'),
  ('nurse', 'patients.read'),
  ('nurse', 'procedures.read'),
  ('nurse', 'queue_entries.create'),
  ('nurse', 'queue_entries.read'),
  ('nurse', 'queue_entries.update'),
  ('nurse', 'queues.read'),
  ('nurse', 'referrals.read'),
  ('nurse', 'rooms.read'),
  ('nurse', 'service_requests.read'),
  ('nurse', 'specimens.create'),
  ('nurse', 'specimens.read'),
  ('nurse', 'specimens.update'),
  ('nurse', 'staff.read'),
  ('nurse', 'triage_assessments.create'),
  ('nurse', 'triage_assessments.read'),
  ('nurse', 'triage_assessments.update'),
  ('nurse', 'wards.read'),
  ('nurse', 'wounds.create'),
  ('nurse', 'wounds.read'),
  ('midwife', 'admissions.read'),
  ('midwife', 'allergies.read'),
  ('midwife', 'appointments.read'),
  ('midwife', 'bed_assignments.create'),
  ('midwife', 'bed_assignments.read'),
  ('midwife', 'bed_assignments.update'),
  ('midwife', 'beds.read'),
  ('midwife', 'care_plan_goals.create'),
  ('midwife', 'care_plan_goals.read'),
  ('midwife', 'care_plan_goals.update'),
  ('midwife', 'care_plans.create'),
  ('midwife', 'care_plans.read'),
  ('midwife', 'care_plans.update'),
  ('midwife', 'clinical_handovers.acknowledge'),
  ('midwife', 'clinical_handovers.create'),
  ('midwife', 'clinical_handovers.read'),
  ('midwife', 'clinical_handovers.update'),
  ('midwife', 'clinical_notes.read'),
  ('midwife', 'conditions.read'),
  ('midwife', 'departments.read'),
  ('midwife', 'dietary.read'),
  ('midwife', 'discharges.read'),
  ('midwife', 'encounter_locations.read'),
  ('midwife', 'encounter_participants.read'),
  ('midwife', 'encounters.read'),
  ('midwife', 'facilities.read'),
  ('midwife', 'housekeeping.create'),
  ('midwife', 'housekeeping.read'),
  ('midwife', 'imaging_orders.read'),
  ('midwife', 'imaging_reports.read'),
  ('midwife', 'imaging_studies.read'),
  ('midwife', 'intake_output.create'),
  ('midwife', 'intake_output.read'),
  ('midwife', 'lab_orders.read'),
  ('midwife', 'lab_result_items.read'),
  ('midwife', 'lab_results.read'),
  ('midwife', 'locations.read'),
  ('midwife', 'medication_administrations.create'),
  ('midwife', 'medication_administrations.read'),
  ('midwife', 'medication_administrations.update'),
  ('midwife', 'medication_requests.read'),
  ('midwife', 'medications.read'),
  ('midwife', 'notifications.read'),
  ('midwife', 'notifications.update'),
  ('midwife', 'nursing_assessments.create'),
  ('midwife', 'nursing_assessments.read'),
  ('midwife', 'nursing_assessments.update'),
  ('midwife', 'nursing_notes.create'),
  ('midwife', 'nursing_notes.finalize'),
  ('midwife', 'nursing_notes.read'),
  ('midwife', 'nursing_notes.update'),
  ('midwife', 'nursing_tasks.assign'),
  ('midwife', 'nursing_tasks.create'),
  ('midwife', 'nursing_tasks.read'),
  ('midwife', 'nursing_tasks.update'),
  ('midwife', 'nursing_workspace.read'),
  ('midwife', 'observations.create'),
  ('midwife', 'observations.read'),
  ('midwife', 'observations.update'),
  ('midwife', 'patient_transfers.read'),
  ('midwife', 'patient_transfers.update'),
  ('midwife', 'patients.read'),
  ('midwife', 'procedures.read'),
  ('midwife', 'queue_entries.create'),
  ('midwife', 'queue_entries.read'),
  ('midwife', 'queue_entries.update'),
  ('midwife', 'queues.read'),
  ('midwife', 'referrals.read'),
  ('midwife', 'rooms.read'),
  ('midwife', 'service_requests.read'),
  ('midwife', 'specimens.create'),
  ('midwife', 'specimens.read'),
  ('midwife', 'specimens.update'),
  ('midwife', 'staff.read'),
  ('midwife', 'triage_assessments.create'),
  ('midwife', 'triage_assessments.read'),
  ('midwife', 'triage_assessments.update'),
  ('midwife', 'wards.read'),
  ('midwife', 'wounds.create'),
  ('midwife', 'wounds.read'),
  ('laboratory-technician', 'encounters.read'),
  ('laboratory-technician', 'lab_orders.read'),
  ('laboratory-technician', 'lab_orders.update'),
  ('laboratory-technician', 'lab_result_items.create'),
  ('laboratory-technician', 'lab_result_items.read'),
  ('laboratory-technician', 'lab_results.create'),
  ('laboratory-technician', 'lab_results.read'),
  ('laboratory-technician', 'lab_results.update'),
  ('laboratory-technician', 'lab_test_catalog.read'),
  ('laboratory-technician', 'notifications.read'),
  ('laboratory-technician', 'notifications.update'),
  ('laboratory-technician', 'patients.read'),
  ('laboratory-technician', 'service_requests.read'),
  ('laboratory-technician', 'service_requests.update'),
  ('laboratory-technician', 'specimens.create'),
  ('laboratory-technician', 'specimens.process'),
  ('laboratory-technician', 'specimens.read'),
  ('laboratory-technician', 'specimens.reject'),
  ('laboratory-technician', 'specimens.update'),
  ('laboratory-verifier', 'encounters.read'),
  ('laboratory-verifier', 'lab_orders.complete'),
  ('laboratory-verifier', 'lab_orders.read'),
  ('laboratory-verifier', 'lab_orders.update'),
  ('laboratory-verifier', 'lab_result_items.read'),
  ('laboratory-verifier', 'lab_results.correct'),
  ('laboratory-verifier', 'lab_results.critical_notify'),
  ('laboratory-verifier', 'lab_results.read'),
  ('laboratory-verifier', 'lab_results.update'),
  ('laboratory-verifier', 'lab_results.verify'),
  ('laboratory-verifier', 'lab_test_catalog.read'),
  ('laboratory-verifier', 'notifications.read'),
  ('laboratory-verifier', 'notifications.update'),
  ('laboratory-verifier', 'patients.read'),
  ('laboratory-verifier', 'service_requests.read'),
  ('laboratory-verifier', 'specimens.read'),
  ('radiology', 'allergies.read'),
  ('radiology', 'encounters.read'),
  ('radiology', 'imaging_orders.perform'),
  ('radiology', 'imaging_orders.read'),
  ('radiology', 'imaging_orders.schedule'),
  ('radiology', 'imaging_orders.update'),
  ('radiology', 'imaging_reports.correct'),
  ('radiology', 'imaging_reports.create'),
  ('radiology', 'imaging_reports.critical_notify'),
  ('radiology', 'imaging_reports.follow_up'),
  ('radiology', 'imaging_reports.read'),
  ('radiology', 'imaging_reports.update'),
  ('radiology', 'imaging_reports.verify'),
  ('radiology', 'imaging_studies.create'),
  ('radiology', 'imaging_studies.read'),
  ('radiology', 'imaging_studies.update'),
  ('radiology', 'notifications.read'),
  ('radiology', 'notifications.update'),
  ('radiology', 'patients.read'),
  ('radiology', 'service_requests.read'),
  ('radiology', 'service_requests.update'),
  ('pharmacist', 'allergies.read'),
  ('pharmacist', 'conditions.read'),
  ('pharmacist', 'encounters.read'),
  ('pharmacist', 'inventory_batches.read'),
  ('pharmacist', 'inventory_items.read'),
  ('pharmacist', 'inventory_locations.read'),
  ('pharmacist', 'medication_administrations.read'),
  ('pharmacist', 'medication_dispenses.create'),
  ('pharmacist', 'medication_dispenses.read'),
  ('pharmacist', 'medication_dispenses.update'),
  ('pharmacist', 'medication_requests.read'),
  ('pharmacist', 'medications.create'),
  ('pharmacist', 'medications.read'),
  ('pharmacist', 'medications.update'),
  ('pharmacist', 'notifications.read'),
  ('pharmacist', 'notifications.update'),
  ('pharmacist', 'patients.read'),
  ('pharmacist', 'stock_balances.read'),
  ('pharmacist', 'stock_requisitions.fulfill'),
  ('pharmacist', 'stock_requisitions.read'),
  ('pharmacist', 'stock_transactions.create'),
  ('pharmacist', 'stock_transactions.read'),
  ('receptionist', 'appointments.create'),
  ('receptionist', 'appointments.read'),
  ('receptionist', 'appointments.update'),
  ('receptionist', 'departments.read'),
  ('receptionist', 'encounters.create'),
  ('receptionist', 'encounters.read'),
  ('receptionist', 'facilities.read'),
  ('receptionist', 'insurance_eligibility.check'),
  ('receptionist', 'insurance_eligibility.read'),
  ('receptionist', 'locations.read'),
  ('receptionist', 'notifications.read'),
  ('receptionist', 'notifications.update'),
  ('receptionist', 'patient_coverages.create'),
  ('receptionist', 'patient_coverages.read'),
  ('receptionist', 'patient_coverages.update'),
  ('receptionist', 'patients.create'),
  ('receptionist', 'patients.read'),
  ('receptionist', 'patients.update'),
  ('receptionist', 'payers.read'),
  ('receptionist', 'provider_schedules.read'),
  ('receptionist', 'queue_entries.create'),
  ('receptionist', 'queue_entries.read'),
  ('receptionist', 'queue_entries.update'),
  ('receptionist', 'queues.read'),
  ('receptionist', 'referrals.read'),
  ('receptionist', 'staff.read'),
  ('billing-officer', 'billing.payments.read'),
  ('billing-officer', 'claims.create'),
  ('billing-officer', 'claims.read'),
  ('billing-officer', 'claims.submit'),
  ('billing-officer', 'claims.update'),
  ('billing-officer', 'encounters.read'),
  ('billing-officer', 'insurance_eligibility.check'),
  ('billing-officer', 'insurance_eligibility.read'),
  ('billing-officer', 'notifications.read'),
  ('billing-officer', 'notifications.update'),
  ('billing-officer', 'patient_coverages.read'),
  ('billing-officer', 'patients.read'),
  ('billing-officer', 'payers.read');

CREATE TEMP TABLE role_mapping_role_permissions_before ON COMMIT DROP AS SELECT role_id, permission_id FROM hms.role_permissions;
CREATE TEMP TABLE role_mapping_user_roles_before ON COMMIT DROP AS
SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM hms.user_roles;
CREATE TEMP TABLE role_mapping_roles_before ON COMMIT DROP AS SELECT id, organization_id, code, name, description, is_system_role, active FROM hms.roles;

DO $$
DECLARE
  v_org_count integer;
  v_problem text;
BEGIN
  SELECT count(*) INTO v_org_count FROM hms.organizations WHERE name = 'Hargeisa Group Hospital';
  IF v_org_count <> 1 THEN
    RAISE EXCEPTION 'Role mapping stopped: expected one Hargeisa Group Hospital organization; found %', v_org_count;
  END IF;

  SELECT string_agg(DISTINCT g.permission_code, ', ') INTO v_problem
  FROM role_mapping_grants g WHERE NOT EXISTS (SELECT 1 FROM hms.permissions p WHERE p.code = g.permission_code);
  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'Role mapping stopped: permissions missing from the catalog: %', v_problem;
  END IF;

  SELECT string_agg(rc, ', ') INTO v_problem FROM (
    SELECT DISTINCT g.role_code AS rc FROM role_mapping_grants g
    WHERE g.role_code NOT IN (SELECT code FROM role_mapping_new_roles)
      AND (SELECT count(*) FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id
           WHERE o.name = 'Hargeisa Group Hospital' AND r.code = g.role_code AND r.active AND NOT r.is_system_role) <> 1
  ) bad;
  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'Role mapping stopped: expected one active non-system role for: %', v_problem;
  END IF;

  SELECT string_agg(n.code, ', ') INTO v_problem FROM role_mapping_new_roles n
  JOIN hms.roles r ON r.code = n.code JOIN hms.organizations o ON o.id = r.organization_id
  WHERE o.name = 'Hargeisa Group Hospital' AND (r.is_system_role OR NOT r.active OR r.name IS DISTINCT FROM n.name);
  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'Role mapping stopped: conflicting existing role(s): %', v_problem;
  END IF;

  IF EXISTS (SELECT 1 FROM role_mapping_grants WHERE permission_code LIKE '%.delete'
             OR split_part(permission_code, '.', 1) IN ('roles', 'permissions', 'users', 'organizations')) THEN
    RAISE EXCEPTION 'Role mapping stopped: delete or administration permission in the mapping';
  END IF;
END;
$$;

INSERT INTO hms.roles (organization_id, code, name, description, is_system_role, active)
SELECT o.id, n.code, n.name, n.description, false, true
FROM role_mapping_new_roles n
CROSS JOIN hms.organizations o
WHERE o.name = 'Hargeisa Group Hospital'
  AND NOT EXISTS (SELECT 1 FROM hms.roles r WHERE r.organization_id = o.id AND r.code = n.code);

INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM role_mapping_grants g
JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code AND r.active AND NOT r.is_system_role
JOIN hms.permissions p ON p.code = g.permission_code
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
DECLARE
  v_expected integer;
  v_granted integer;
BEGIN
  SELECT count(*) INTO v_expected FROM role_mapping_grants;
  SELECT count(*) INTO v_granted
  FROM role_mapping_grants g
  JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
  JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code
  JOIN hms.permissions p ON p.code = g.permission_code
  JOIN hms.role_permissions rp ON rp.role_id = r.id AND rp.permission_id = p.id;
  IF v_granted <> v_expected THEN
    RAISE EXCEPTION 'Role mapping postflight failed: % of % mapped grants present', v_granted, v_expected;
  END IF;

  IF EXISTS (SELECT role_id, permission_id FROM role_mapping_role_permissions_before
             EXCEPT SELECT role_id, permission_id FROM hms.role_permissions) THEN
    RAISE EXCEPTION 'Role mapping postflight failed: an existing grant was removed';
  END IF;

  IF EXISTS (
    (SELECT rp.role_id, rp.permission_id FROM hms.role_permissions rp
     EXCEPT SELECT role_id, permission_id FROM role_mapping_role_permissions_before)
    EXCEPT SELECT r.id, p.id FROM role_mapping_grants g
      JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
      JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code
      JOIN hms.permissions p ON p.code = g.permission_code
  ) THEN
    RAISE EXCEPTION 'Role mapping postflight failed: grants outside the reviewed mapping were added';
  END IF;

  IF EXISTS (SELECT * FROM role_mapping_roles_before
             EXCEPT SELECT id, organization_id, code, name, description, is_system_role, active FROM hms.roles) THEN
    RAISE EXCEPTION 'Role mapping postflight failed: an existing role changed';
  END IF;
  IF EXISTS (SELECT 1 FROM hms.roles r WHERE NOT EXISTS (SELECT 1 FROM role_mapping_roles_before b WHERE b.id = r.id)
             AND r.code NOT IN (SELECT code FROM role_mapping_new_roles)) THEN
    RAISE EXCEPTION 'Role mapping postflight failed: an unexpected role was created';
  END IF;

  IF EXISTS (SELECT * FROM role_mapping_user_roles_before
             EXCEPT SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM hms.user_roles)
  OR EXISTS (SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM hms.user_roles
             EXCEPT SELECT * FROM role_mapping_user_roles_before) THEN
    RAISE EXCEPTION 'Role mapping postflight failed: user-role assignments changed';
  END IF;
END;
$$;

COMMIT;
