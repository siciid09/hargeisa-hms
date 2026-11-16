-- Synthetic organization-scoped RBAC prerequisites for a clean disposable HMS
-- replay only. This fixture is never applied to an existing application DB.
BEGIN;

DO $$
DECLARE
  hgh_id uuid;
  administrator_id uuid;
  verifier_id uuid;
  expected_permission_codes CONSTANT text[] := ARRAY[
    'encounters.read',
    'encounters.create',
    'clinical_notes.read',
    'medication_requests.create',
    'service_requests.read',
    'service_requests.create',
    'facilities.read',
    'patients.create',
    'patients.update',
    'patients.read',
    'allergies.read',
    'allergies.create',
    'conditions.read',
    'conditions.create',
    'clinical_notes.create',
    'observations.read',
    'observations.create',
    'procedures.read',
    'procedures.create',
    'care_plans.read',
    'care_plans.create',
    'referrals.read',
    'referrals.create',
    'lab_test_catalog.read',
    'lab_orders.create',
    'lab_orders.submit',
    'lab_orders.update',
    'specimens.create',
    'specimens.update',
    'specimens.process',
    'lab_results.create',
    'lab_results.read',
    'lab_results.update',
    'lab_results.verify',
    'lab_results.correct',
    'medication_administrations.create',
    'medication_dispenses.create',
    'billing.payments.create',
    'billing.payments.allocate',
    'billing.refunds.create',
    'billing.refunds.approve',
    'billing.refunds.process',
    'bed_assignments.create',
    'discharges.create',
    'discharges.update',
    'patient_transfers.create',
    'patient_transfers.complete',
    'patient_transfers.update',
    'admissions.create',
    'admissions.read',
    'admissions.update',
    'appointments.read',
    'appointments.create',
    'goods_receipts.create',
    'goods_receipts.post',
    'imaging_reports.correct',
    'imaging_reports.critical_notify',
    'imaging_reports.verify',
    'clinical_handovers.create',
    'clinical_handovers.acknowledge'
  ];
  required_admin_grants CONSTANT text[] := ARRAY[
    'facilities.read',
    'patients.read',
    'lab_test_catalog.read',
    'lab_orders.create'
  ];
  required_verifier_grants CONSTANT text[] := ARRAY[
    'lab_results.verify'
  ];
  permission_count integer;
  grant_count integer;
  verifier_grant_count integer;
BEGIN
  IF EXISTS (
    SELECT 1 FROM hms.organizations
    WHERE name = 'Hargeisa Group Hospital'
  ) THEN
    RAISE EXCEPTION 'Clean-install organization fixture requires no existing Hargeisa Group Hospital row';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.permissions
    WHERE code = ANY(expected_permission_codes)
  ) THEN
    RAISE EXCEPTION 'Clean-install organization fixture requires an empty prerequisite permission set';
  END IF;

  INSERT INTO hms.organizations (name)
  VALUES ('Hargeisa Group Hospital')
  RETURNING id INTO hgh_id;

  INSERT INTO hms.roles
    (organization_id, code, name, description, is_system_role, active)
  VALUES
    (hgh_id, 'admin', 'Administrator', 'Synthetic clean-install Administrator role', false, true)
  RETURNING id INTO administrator_id;

  INSERT INTO hms.roles
    (organization_id, code, name, description, is_system_role, active)
  VALUES
    (hgh_id, 'laboratory-verifier', 'Laboratory Verifier', 'Synthetic clean-install Laboratory Verifier role', false, true)
  RETURNING id INTO verifier_id;

  INSERT INTO hms.permissions (code, name, module, description) VALUES
    ('encounters.read', 'Read Encounters', 'encounters', 'Synthetic clean-install migration prerequisite'),
    ('encounters.create', 'Create Encounters', 'encounters', 'Allows creating encounters'),
    ('clinical_notes.read', 'Read Clinical Notes', 'clinical_notes', 'Synthetic clean-install migration prerequisite'),
    ('medication_requests.create', 'Create Medication Requests', 'medication_requests', 'Synthetic clean-install migration prerequisite'),
    ('service_requests.read', 'Read Service Requests', 'service_requests', 'Synthetic clean-install migration prerequisite'),
    ('service_requests.create', 'Create Service Requests', 'service_requests', 'Synthetic clean-install migration prerequisite'),
    ('facilities.read', 'Read Facilities', 'facilities', 'Synthetic clean-install migration prerequisite'),
    ('patients.create', 'Create Patients', 'patients', 'Allows creating patients'),
    ('patients.update', 'Update Patients', 'patients', 'Allows updating patient records'),
    ('patients.read', 'Read Patients', 'patients', 'Synthetic clean-install migration prerequisite'),
    ('allergies.read', 'View Allergies', 'allergies', 'Allows viewing allergies'),
    ('allergies.create', 'Create Allergies', 'allergies', 'Allows creating allergies'),
    ('conditions.read', 'View Conditions', 'conditions', 'Allows viewing conditions'),
    ('conditions.create', 'Create Conditions', 'conditions', 'Allows creating conditions'),
    ('clinical_notes.create', 'Create Clinical Notes', 'clinical_notes', 'Allows creating clinical notes'),
    ('observations.read', 'View Observations', 'observations', 'Allows viewing observations'),
    ('observations.create', 'Create Observations', 'observations', 'Allows creating observations'),
    ('procedures.read', 'View Procedures', 'procedures', 'Allows viewing procedures'),
    ('procedures.create', 'Create Procedures', 'procedures', 'Allows creating procedures'),
    ('care_plans.read', 'View Care Plans', 'care_plans', 'Allows viewing care plans'),
    ('care_plans.create', 'Create Care Plans', 'care_plans', 'Allows creating care plans'),
    ('referrals.read', 'View Referrals', 'referrals', 'Allows viewing referrals'),
    ('referrals.create', 'Create Referrals', 'referrals', 'Allows creating referrals'),
    ('lab_test_catalog.read', 'Read Laboratory Test Catalog', 'laboratory', 'Synthetic clean-install migration prerequisite'),
    ('lab_orders.create', 'Create Laboratory Orders', 'laboratory', 'Synthetic clean-install migration prerequisite'),
    ('lab_orders.submit', 'Submit Laboratory Orders', 'laboratory', 'Submit a draft laboratory order'),
    ('lab_orders.update', 'Update Laboratory Orders', 'laboratory', 'Update laboratory orders'),
    ('specimens.create', 'Create Specimens', 'laboratory', 'Create laboratory specimen records'),
    ('specimens.update', 'Update Specimens', 'laboratory', 'Update laboratory specimen records'),
    ('specimens.process', 'Process Specimens', 'laboratory', 'Move a received specimen through processing'),
    ('lab_results.create', 'Create Laboratory Results', 'laboratory', 'Create laboratory results'),
    ('lab_results.read', 'Read Laboratory Results', 'laboratory', 'Synthetic clean-install migration prerequisite'),
    ('lab_results.update', 'Update Laboratory Results', 'laboratory', 'Update laboratory results'),
    ('lab_results.verify', 'Verify Laboratory Results', 'laboratory', 'Verify and finalize preliminary results'),
    ('lab_results.correct', 'Correct Final Laboratory Results', 'laboratory', 'Create an audited correction to a finalized result'),
    ('medication_administrations.create', 'Create Medication Administrations', 'pharmacy', 'Record medication administration events'),
    ('medication_dispenses.create', 'Create Medication Dispenses', 'medication_dispenses', 'Synthetic clean-install migration prerequisite'),
    ('billing.payments.create', 'Receive payments', 'billing', 'Record an immutable payment receipt.'),
    ('billing.payments.allocate', 'Allocate payments', 'billing', 'Allocate received payments to same-organization invoices.'),
    ('billing.refunds.create', 'Request refunds', 'billing', 'Request a reasoned refund for an organization payment.'),
    ('billing.refunds.approve', 'Approve refunds', 'billing', 'Approve or reject requested refunds.'),
    ('billing.refunds.process', 'Process refunds', 'billing', 'Process an approved refund.'),
    ('bed_assignments.create', 'Create Bed Assignments', 'bed_assignments', 'Allows creating bed assignments'),
    ('discharges.create', 'Create Discharges', 'discharges', 'Allows creating discharge records'),
    ('discharges.update', 'Update Discharges', 'discharges', 'Allows updating discharge records'),
    ('patient_transfers.create', 'Create Patient Transfers', 'patient_transfers', 'Allows creating patient transfers'),
    ('patient_transfers.complete', 'Complete Patient Transfers', 'patient_transfers', 'Allows completing patient transfers'),
    ('patient_transfers.update', 'Update Patient Transfers', 'patient_transfers', 'Allows updating patient transfers'),
    ('admissions.create', 'Create Admissions', 'admissions', 'Allows creating admissions'),
    ('admissions.read', 'View Admissions', 'admissions', 'Allows viewing admissions'),
    ('admissions.update', 'Update Admissions', 'admissions', 'Allows updating admissions'),
    ('appointments.read', 'Read Appointments', 'appointments', 'Synthetic clean-install migration prerequisite'),
    ('appointments.create', 'Create Appointments', 'appointments', 'Allows creating appointments'),
    ('goods_receipts.create', 'Create Goods Receipts', 'procurement', 'Create draft Goods Receipts for approved Purchase Orders.'),
    ('goods_receipts.post', 'Post Goods Receipts', 'procurement', 'Atomically post received goods into Inventory.'),
    ('imaging_reports.correct', 'Correct imaging reports', 'imaging', 'Create a versioned correction or amendment to a finalized report.'),
    ('imaging_reports.critical_notify', 'Document critical imaging notification', 'imaging', 'Record manual notification and acknowledgement of a critical finding.'),
    ('imaging_reports.verify', 'Verify imaging reports', 'imaging', 'Verify and finalize a preliminary imaging report.'),
    ('clinical_handovers.create', 'Create Clinical Handovers', 'nursing', 'Create clinical handovers'),
    ('clinical_handovers.acknowledge', 'Acknowledge Nursing handovers', 'nursing', 'Acknowledge a handover assigned to the authenticated staff member.');
  GET DIAGNOSTICS permission_count = ROW_COUNT;
  IF permission_count <> cardinality(expected_permission_codes) THEN
    RAISE EXCEPTION 'Clean-install organization fixture did not create its exact prerequisite permission catalog';
  END IF;

  INSERT INTO hms.role_permissions (role_id, permission_id)
  SELECT administrator_id, p.id
  FROM hms.permissions p
  WHERE p.code = ANY(required_admin_grants);
  GET DIAGNOSTICS grant_count = ROW_COUNT;
  IF grant_count <> cardinality(required_admin_grants) THEN
    RAISE EXCEPTION 'Clean-install organization fixture did not create the exact Laboratory dependency grants';
  END IF;

  INSERT INTO hms.role_permissions (role_id, permission_id)
  SELECT verifier_id, p.id
  FROM hms.permissions p
  WHERE p.code = ANY(required_verifier_grants);
  GET DIAGNOSTICS verifier_grant_count = ROW_COUNT;
  IF verifier_grant_count <> cardinality(required_verifier_grants) THEN
    RAISE EXCEPTION 'Clean-install organization fixture did not create the exact Laboratory Verifier prerequisite grant';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM hms.roles r
    WHERE r.id = administrator_id
      AND r.organization_id = hgh_id
      AND r.code = 'admin'
      AND r.name = 'Administrator'
      AND r.active = true
      AND r.is_system_role = false
  ) OR NOT EXISTS (
    SELECT 1 FROM hms.roles r
    WHERE r.organization_id = hgh_id
      AND r.code = 'laboratory-verifier'
      AND r.name = 'Laboratory Verifier'
      AND r.active = true
      AND r.is_system_role = false
  ) THEN
    RAISE EXCEPTION 'Clean-install organization fixture role postcondition failed';
  END IF;
END;
$$;

COMMIT;
