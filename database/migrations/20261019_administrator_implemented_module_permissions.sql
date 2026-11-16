-- Close the RBAC gap for modules that are already implemented and enforced in
-- the application but unusable because their permissions were never created
-- or never granted (ICU, Dietary, Housekeeping, Medical Gas, Staff Scheduling,
-- Attendance, Leave, Notifications, Blood Bank, Ambulance, Equipment
-- maintenance, user/staff administration, audit history).
--
-- Additive only:
--   1. Creates permission metadata for codes the application enforces but the
--      database lacks.
--   2. Grants the listed codes to the active, non-system Hargeisa Group
--      Hospital Administrator role only. No other role and no user-role
--      assignment changes.
--
-- Deliberately NOT included (owner decision required): maternity/surgery
-- modules (no approved clinical policy yet), inventory.fefo_override and
-- blood_issues.emergency (safety overrides), organizations.create
-- (cross-tenant), permissions.delete and transfer_handovers.delete
-- (destructive).
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE hms.organizations IN SHARE MODE;
LOCK TABLE hms.roles IN SHARE MODE;
LOCK TABLE hms.permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.role_permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.user_roles IN SHARE MODE;

CREATE TEMP TABLE admin_module_permissions_new (code text PRIMARY KEY, name text NOT NULL, module text NOT NULL, description text NOT NULL)
ON COMMIT DROP;
INSERT INTO admin_module_permissions_new (code, name, module, description) VALUES
  ('audit.read', 'Read Audit History', 'audit', 'View audit history records.'),
  ('gas_cylinder_movements.create', 'Create Gas Cylinder Movements', 'medical_gas', 'Record medical gas cylinder movements.'),
  ('gas_cylinder_movements.read', 'Read Gas Cylinder Movements', 'medical_gas', 'View medical gas cylinder movements.'),
  ('gas_cylinder_movements.update', 'Update Gas Cylinder Movements', 'medical_gas', 'Update medical gas cylinder movements.'),
  ('icu_admissions.create', 'Create ICU Admissions', 'icu', 'Create ICU admissions and stays.'),
  ('icu_admissions.read', 'Read ICU Admissions', 'icu', 'View ICU admissions, stays and census.'),
  ('icu_admissions.update', 'Update ICU Admissions', 'icu', 'Update ICU admissions and stays.'),
  ('icu_beds.create', 'Create ICU Beds', 'icu', 'Create ICU units and beds.'),
  ('icu_beds.read', 'Read ICU Beds', 'icu', 'View ICU units and the bed board.'),
  ('icu_beds.update', 'Update ICU Beds', 'icu', 'Update ICU units and beds.'),
  ('icu_care.create', 'Create ICU Care Records', 'icu', 'Record ICU care, assessments and ventilator use.'),
  ('icu_care.read', 'Read ICU Care Records', 'icu', 'View ICU care, assessments and ventilators.'),
  ('icu_care.update', 'Update ICU Care Records', 'icu', 'Update ICU care, assessments and ventilator use.'),
  ('icu_monitoring.create', 'Create ICU Monitoring', 'icu', 'Record ICU monitoring observations.'),
  ('icu_monitoring.read', 'Read ICU Monitoring', 'icu', 'View ICU monitoring observations.'),
  ('icu_monitoring.update', 'Update ICU Monitoring', 'icu', 'Update ICU monitoring observations.'),
  ('medication_requests.cancel', 'Cancel Medication Requests', 'pharmacy', 'Cancel medication requests.'),
  ('medication_requests.discontinue', 'Discontinue Medication Requests', 'pharmacy', 'Discontinue active medication requests.'),
  ('patient_transfers.cancel', 'Cancel Patient Transfers', 'patient_transfers', 'Cancel pending patient transfers.'),
  ('patient_transfers.complete', 'Complete Patient Transfers', 'patient_transfers', 'Complete accepted patient transfers.'),
  ('staff.department_assignment.manage', 'Manage Staff Department Assignments', 'staff', 'Assign staff to departments.'),
  ('staff.user_link.manage', 'Manage Staff User Links', 'staff', 'Link and unlink staff records and user accounts.'),
  ('staff.user_link.read', 'View Staff User Links', 'staff', 'View links between staff records and user accounts.'),
  ('users.create', 'Create Users', 'users', 'Create user accounts.'),
  ('users.update', 'Update Users', 'users', 'Update user accounts.');

-- Existing permissions (already in hms.permissions) to grant.
CREATE TEMP TABLE admin_module_permissions_existing (code text PRIMARY KEY)
ON COMMIT DROP;
INSERT INTO admin_module_permissions_existing (code) VALUES
  ('ambulance.create'), ('ambulance.read'), ('ambulance.update'),
  ('asset_maintenance.authorize'), ('asset_maintenance.configure'), ('asset_maintenance.verify'),
  ('assets.decommission'),
  ('attendance.clock'), ('attendance.correction_request'), ('attendance.correction_review'), ('attendance.read'),
  ('blood_components.manage'),
  ('blood_grouping.read'), ('blood_grouping.record'),
  ('blood_issues.receive'), ('blood_issues.return'),
  ('blood_policies.manage'), ('blood_policies.read'),
  ('blood_reactions.close'), ('blood_reactions.create'), ('blood_reactions.read'), ('blood_reactions.update'),
  ('blood_requests.approve'), ('blood_requests.cancel'), ('blood_requests.reject'),
  ('blood_reservations.create'), ('blood_reservations.read'), ('blood_reservations.release'),
  ('blood_screening.create'), ('blood_screening.qualify'), ('blood_screening.read'),
  ('blood_traceability.read'),
  ('blood_transfusions.cancel'), ('blood_transfusions.complete'), ('blood_transfusions.create'),
  ('blood_transfusions.read'), ('blood_transfusions.start'), ('blood_transfusions.update'),
  ('blood_units.dispose'), ('blood_units.expire'), ('blood_units.quarantine'),
  ('blood_units.release'), ('blood_units.reserve'), ('blood_units.review'),
  ('dietary.catalog.manage'), ('dietary.catalog.read'), ('dietary.clinical_review'), ('dietary.config.manage'),
  ('dietary.hold.manage'), ('dietary.hold.read'), ('dietary.hold.release'),
  ('dietary.order.create'), ('dietary.order.discontinue'), ('dietary.order.update'), ('dietary.read'),
  ('dietary.service.acknowledge'), ('dietary.service.correct'), ('dietary.service.deliver'),
  ('dietary.service.dispatch'), ('dietary.service.hold'), ('dietary.service.prepare'),
  ('housekeeping.assign'), ('housekeeping.cancel'), ('housekeeping.create'), ('housekeeping.execute'),
  ('housekeeping.read'), ('housekeeping.schedule'), ('housekeeping.verify'),
  ('leave_requests.approve'), ('leave_requests.cancel'), ('leave_requests.create'),
  ('leave_requests.read'), ('leave_requests.reject'), ('leave_requests.review'),
  ('medical_gas.acknowledge'), ('medical_gas.approve'), ('medical_gas.configure'),
  ('medical_gas.inspect'), ('medical_gas.read'), ('medical_gas.record'),
  ('notifications.create'), ('notifications.read'), ('notifications.update'),
  ('staff_scheduling.assign'), ('staff_scheduling.cancel'), ('staff_scheduling.create'),
  ('staff_scheduling.read'), ('staff_scheduling.update');

CREATE TEMP TABLE admin_module_permissions_before ON COMMIT DROP AS
SELECT id, code, name, module, description FROM hms.permissions;

CREATE TEMP TABLE admin_module_role_permissions_before ON COMMIT DROP AS
SELECT role_id, permission_id FROM hms.role_permissions;

CREATE TEMP TABLE admin_module_user_roles_before ON COMMIT DROP AS
SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM hms.user_roles;

DO $$
DECLARE
  v_organization_count integer;
  v_administrator_count integer;
  v_missing_existing text;
BEGIN
  SELECT count(*) INTO v_organization_count FROM hms.organizations WHERE name = 'Hargeisa Group Hospital';
  IF v_organization_count <> 1 THEN
    RAISE EXCEPTION 'Administrator module permissions stopped: expected one Hargeisa Group Hospital organization; found %', v_organization_count;
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id
    WHERE o.name = 'Hargeisa Group Hospital' AND r.active = true
      AND (r.code IS DISTINCT FROM 'admin' AND r.name = 'Administrator'
        OR r.code = 'admin' AND r.name IS DISTINCT FROM 'Administrator')
  ) THEN
    RAISE EXCEPTION 'Administrator module permissions stopped: a conflicting active Administrator role exists';
  END IF;

  SELECT count(*) INTO v_administrator_count
  FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id
  WHERE o.name = 'Hargeisa Group Hospital' AND r.code = 'admin' AND r.name = 'Administrator'
    AND r.active = true AND r.is_system_role = false;
  IF v_administrator_count <> 1 THEN
    RAISE EXCEPTION 'Administrator module permissions stopped: expected one active non-system Hargeisa Administrator role; found %', v_administrator_count;
  END IF;

  SELECT string_agg(e.code, ', ' ORDER BY e.code) INTO v_missing_existing
  FROM admin_module_permissions_existing e
  WHERE NOT EXISTS (SELECT 1 FROM hms.permissions p WHERE p.code = e.code);
  IF v_missing_existing IS NOT NULL THEN
    RAISE EXCEPTION 'Administrator module permissions stopped: expected existing permissions are missing: %', v_missing_existing;
  END IF;

  IF EXISTS (SELECT 1 FROM admin_module_permissions_new n JOIN admin_module_permissions_existing e USING (code)) THEN
    RAISE EXCEPTION 'Administrator module permissions stopped: a code is listed as both new and existing';
  END IF;
END;
$$;

-- 1. Permission metadata for enforced codes the database lacks (idempotent).
INSERT INTO hms.permissions (code, name, module, description)
SELECT n.code, n.name, n.module, n.description
FROM admin_module_permissions_new n
WHERE NOT EXISTS (SELECT 1 FROM hms.permissions p WHERE p.code = n.code);

-- 2. Grants to the Hargeisa Administrator role only.
INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM hms.roles r
JOIN hms.organizations o ON o.id = r.organization_id
JOIN hms.permissions p ON p.code IN (
  SELECT code FROM admin_module_permissions_new
  UNION SELECT code FROM admin_module_permissions_existing
)
WHERE o.name = 'Hargeisa Group Hospital'
  AND r.code = 'admin' AND r.name = 'Administrator'
  AND r.active = true AND r.is_system_role = false
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
DECLARE
  v_administrator_role_id uuid;
  v_expected integer;
  v_granted integer;
BEGIN
  SELECT r.id INTO v_administrator_role_id
  FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id
  WHERE o.name = 'Hargeisa Group Hospital' AND r.code = 'admin' AND r.name = 'Administrator'
    AND r.active = true AND r.is_system_role = false;

  SELECT (SELECT count(*) FROM admin_module_permissions_new) + (SELECT count(*) FROM admin_module_permissions_existing)
  INTO v_expected;

  SELECT count(*) INTO v_granted
  FROM hms.role_permissions rp JOIN hms.permissions p ON p.id = rp.permission_id
  WHERE rp.role_id = v_administrator_role_id
    AND p.code IN (SELECT code FROM admin_module_permissions_new UNION SELECT code FROM admin_module_permissions_existing);
  IF v_granted <> v_expected THEN
    RAISE EXCEPTION 'Administrator module permissions postflight failed: Administrator holds % of % listed permissions', v_granted, v_expected;
  END IF;

  -- Permissions: only the listed new codes may have been added; nothing else changed.
  IF EXISTS (
    SELECT id, code, name, module, description FROM admin_module_permissions_before
    EXCEPT SELECT id, code, name, module, description FROM hms.permissions
  ) OR EXISTS (
    SELECT p.code FROM hms.permissions p
    WHERE NOT EXISTS (SELECT 1 FROM admin_module_permissions_before b WHERE b.id = p.id)
      AND p.code NOT IN (SELECT code FROM admin_module_permissions_new)
  ) THEN
    RAISE EXCEPTION 'Administrator module permissions postflight failed: permission catalog changes exceeded the reviewed list';
  END IF;

  -- Role grants: before + (Administrator x listed codes), exactly.
  IF EXISTS (
    SELECT role_id, permission_id FROM (
      SELECT role_id, permission_id FROM admin_module_role_permissions_before
      UNION
      SELECT v_administrator_role_id, p.id FROM hms.permissions p
      WHERE p.code IN (SELECT code FROM admin_module_permissions_new UNION SELECT code FROM admin_module_permissions_existing)
    ) expected
    EXCEPT SELECT rp.role_id, rp.permission_id FROM hms.role_permissions rp
  ) OR EXISTS (
    SELECT rp.role_id, rp.permission_id FROM hms.role_permissions rp
    EXCEPT
    SELECT role_id, permission_id FROM (
      SELECT role_id, permission_id FROM admin_module_role_permissions_before
      UNION
      SELECT v_administrator_role_id, p.id FROM hms.permissions p
      WHERE p.code IN (SELECT code FROM admin_module_permissions_new UNION SELECT code FROM admin_module_permissions_existing)
    ) expected
  ) THEN
    RAISE EXCEPTION 'Administrator module permissions postflight failed: role-permission changes exceeded the reviewed Administrator grants';
  END IF;

  IF EXISTS (
    SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM admin_module_user_roles_before
    EXCEPT SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM hms.user_roles
  ) OR EXISTS (
    SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM hms.user_roles
    EXCEPT SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM admin_module_user_roles_before
  ) THEN
    RAISE EXCEPTION 'Administrator module permissions postflight failed: user-role assignments changed';
  END IF;
END;
$$;

COMMIT;
