-- Incident reporting and patient consent permissions (owner decisions 2026-11-17).
--
-- 1. Creates the incidents.* and consents.* permissions used by the new modules.
-- 2. Creates two roles in the Hargeisa organization: department-head and quality-officer
--    (active, non-system, no users assigned).
-- 3. Grants:
--    - every staff role may REPORT an incident (incidents.create);
--    - department heads and quality officers read, assign and investigate incidents;
--      the department head signs off (incidents.department_review), the quality officer
--      signs off and closes (incidents.quality_review, incidents.close); admin holds all;
--    - doctors, nurses, midwives and admin read, record and withdraw consents.
-- Additive only: nothing removed, no user-role changes. Postflight checks enforce it.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE hms.organizations IN SHARE MODE;
LOCK TABLE hms.roles IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.role_permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.user_roles IN SHARE MODE;

CREATE TEMP TABLE icp_new_permissions (code text PRIMARY KEY, name text NOT NULL, module text NOT NULL, description text NOT NULL) ON COMMIT DROP;
INSERT INTO icp_new_permissions (code, name, module, description) VALUES
  ('incidents.read', 'Read Incidents', 'incidents', 'View all incident reports in scope.'),
  ('incidents.create', 'Report Incidents', 'incidents', 'Report a safety incident and view own reports.'),
  ('incidents.update', 'Investigate Incidents', 'incidents', 'Record investigation findings and corrective action.'),
  ('incidents.assign', 'Assign Incidents', 'incidents', 'Assign an investigator to an incident.'),
  ('incidents.close', 'Close Incidents', 'incidents', 'Close an incident after both sign-offs.'),
  ('incidents.department_review', 'Department Head Incident Sign-off', 'incidents', 'Department head sign-off on incident findings.'),
  ('incidents.quality_review', 'Quality Officer Incident Sign-off', 'incidents', 'Quality officer sign-off on incident findings.'),
  ('consents.read', 'Read Consents', 'consents', 'View patient consents.'),
  ('consents.create', 'Record Consents', 'consents', 'Record a patient or guardian consent with a staff witness.'),
  ('consents.withdraw', 'Withdraw Consents', 'consents', 'Withdraw a consent with a reason.');

CREATE TEMP TABLE icp_new_roles (code text PRIMARY KEY, name text NOT NULL, description text NOT NULL) ON COMMIT DROP;
INSERT INTO icp_new_roles (code, name, description) VALUES
  ('department-head', 'Department Head', 'Leads a department; first sign-off on incidents in the department.'),
  ('quality-officer', 'Quality Officer', 'Patient safety and quality; second sign-off and closure of incidents.');

CREATE TEMP TABLE icp_grants (role_code text NOT NULL, permission_code text NOT NULL, PRIMARY KEY (role_code, permission_code)) ON COMMIT DROP;
-- Every staff role can report.
INSERT INTO icp_grants (role_code, permission_code)
SELECT r, 'incidents.create' FROM unnest(ARRAY['admin','doctor','nurse','midwife','laboratory-technician','laboratory-verifier','radiology',
  'pharmacist','receptionist','billing-officer','cashier','finance-manager','department-head','quality-officer']) AS r;
INSERT INTO icp_grants (role_code, permission_code) VALUES
  ('department-head', 'incidents.read'), ('department-head', 'incidents.assign'), ('department-head', 'incidents.update'), ('department-head', 'incidents.department_review'),
  ('department-head', 'patients.read'), ('department-head', 'staff.read'), ('department-head', 'departments.read'), ('department-head', 'facilities.read'),
  ('department-head', 'notifications.read'), ('department-head', 'notifications.update'),
  ('quality-officer', 'incidents.read'), ('quality-officer', 'incidents.assign'), ('quality-officer', 'incidents.update'), ('quality-officer', 'incidents.quality_review'), ('quality-officer', 'incidents.close'),
  ('quality-officer', 'patients.read'), ('quality-officer', 'staff.read'), ('quality-officer', 'departments.read'), ('quality-officer', 'facilities.read'),
  ('quality-officer', 'audit.read'), ('quality-officer', 'notifications.read'), ('quality-officer', 'notifications.update'),
  ('admin', 'incidents.read'), ('admin', 'incidents.assign'), ('admin', 'incidents.update'), ('admin', 'incidents.department_review'),
  ('admin', 'incidents.quality_review'), ('admin', 'incidents.close'),
  ('admin', 'consents.read'), ('admin', 'consents.create'), ('admin', 'consents.withdraw'),
  ('doctor', 'consents.read'), ('doctor', 'consents.create'), ('doctor', 'consents.withdraw'),
  ('nurse', 'consents.read'), ('nurse', 'consents.create'), ('nurse', 'consents.withdraw'),
  ('midwife', 'consents.read'), ('midwife', 'consents.create'), ('midwife', 'consents.withdraw');

CREATE TEMP TABLE icp_permissions_before ON COMMIT DROP AS SELECT id, code, name, module, description FROM hms.permissions;
CREATE TEMP TABLE icp_role_permissions_before ON COMMIT DROP AS SELECT role_id, permission_id FROM hms.role_permissions;
CREATE TEMP TABLE icp_roles_before ON COMMIT DROP AS SELECT id, organization_id, code, name, description, is_system_role, active FROM hms.roles;
CREATE TEMP TABLE icp_user_roles_before ON COMMIT DROP AS SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM hms.user_roles;

DO $$
DECLARE
  v_count integer;
  v_problem text;
BEGIN
  SELECT count(*) INTO v_count FROM hms.organizations WHERE name = 'Hargeisa Group Hospital';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Incident/consent permissions stopped: expected one Hargeisa Group Hospital organization; found %', v_count;
  END IF;

  SELECT string_agg(rc, ', ') INTO v_problem FROM (
    SELECT DISTINCT g.role_code AS rc FROM icp_grants g
    WHERE g.role_code NOT IN (SELECT code FROM icp_new_roles)
      AND (SELECT count(*) FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id
           WHERE o.name = 'Hargeisa Group Hospital' AND r.code = g.role_code AND r.active AND NOT r.is_system_role) <> 1
  ) bad;
  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'Incident/consent permissions stopped: expected one active non-system role for: %', v_problem;
  END IF;

  SELECT string_agg(DISTINCT g.permission_code, ', ') INTO v_problem FROM icp_grants g
  WHERE g.permission_code NOT IN (SELECT code FROM icp_new_permissions)
    AND NOT EXISTS (SELECT 1 FROM hms.permissions p WHERE p.code = g.permission_code);
  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'Incident/consent permissions stopped: unknown permissions: %', v_problem;
  END IF;

  SELECT string_agg(n.code, ', ') INTO v_problem FROM icp_new_roles n
  JOIN hms.roles r ON r.code = n.code JOIN hms.organizations o ON o.id = r.organization_id
  WHERE o.name = 'Hargeisa Group Hospital' AND (r.is_system_role OR NOT r.active OR r.name IS DISTINCT FROM n.name);
  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'Incident/consent permissions stopped: conflicting existing role(s): %', v_problem;
  END IF;
END;
$$;

INSERT INTO hms.permissions (code, name, module, description)
SELECT n.code, n.name, n.module, n.description FROM icp_new_permissions n
WHERE NOT EXISTS (SELECT 1 FROM hms.permissions p WHERE p.code = n.code);

INSERT INTO hms.roles (organization_id, code, name, description, is_system_role, active)
SELECT o.id, n.code, n.name, n.description, false, true
FROM icp_new_roles n CROSS JOIN hms.organizations o
WHERE o.name = 'Hargeisa Group Hospital'
  AND NOT EXISTS (SELECT 1 FROM hms.roles r WHERE r.organization_id = o.id AND r.code = n.code);

INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM icp_grants g
JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code AND r.active AND NOT r.is_system_role
JOIN hms.permissions p ON p.code = g.permission_code
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
DECLARE
  v_expected integer;
  v_granted integer;
BEGIN
  SELECT count(*) INTO v_expected FROM icp_grants;
  SELECT count(*) INTO v_granted FROM icp_grants g
  JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
  JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code
  JOIN hms.permissions p ON p.code = g.permission_code
  JOIN hms.role_permissions rp ON rp.role_id = r.id AND rp.permission_id = p.id;
  IF v_granted <> v_expected THEN
    RAISE EXCEPTION 'Incident/consent permissions postflight failed: % of % grants present', v_granted, v_expected;
  END IF;

  IF EXISTS (SELECT * FROM icp_permissions_before EXCEPT SELECT id, code, name, module, description FROM hms.permissions)
  OR EXISTS (SELECT 1 FROM hms.permissions p WHERE NOT EXISTS (SELECT 1 FROM icp_permissions_before b WHERE b.id = p.id)
             AND p.code NOT IN (SELECT code FROM icp_new_permissions)) THEN
    RAISE EXCEPTION 'Incident/consent permissions postflight failed: permission catalog changes exceeded the reviewed list';
  END IF;

  IF EXISTS (SELECT role_id, permission_id FROM icp_role_permissions_before EXCEPT SELECT role_id, permission_id FROM hms.role_permissions) THEN
    RAISE EXCEPTION 'Incident/consent permissions postflight failed: an existing grant was removed';
  END IF;
  IF EXISTS (
    (SELECT role_id, permission_id FROM hms.role_permissions EXCEPT SELECT role_id, permission_id FROM icp_role_permissions_before)
    EXCEPT SELECT r.id, p.id FROM icp_grants g
      JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
      JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code
      JOIN hms.permissions p ON p.code = g.permission_code
  ) THEN
    RAISE EXCEPTION 'Incident/consent permissions postflight failed: grants outside the reviewed list were added';
  END IF;

  IF EXISTS (SELECT * FROM icp_roles_before EXCEPT SELECT id, organization_id, code, name, description, is_system_role, active FROM hms.roles)
  OR EXISTS (SELECT 1 FROM hms.roles r WHERE NOT EXISTS (SELECT 1 FROM icp_roles_before b WHERE b.id = r.id) AND r.code NOT IN (SELECT code FROM icp_new_roles)) THEN
    RAISE EXCEPTION 'Incident/consent permissions postflight failed: unexpected role change';
  END IF;

  IF EXISTS (SELECT * FROM icp_user_roles_before EXCEPT SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM hms.user_roles)
  OR EXISTS (SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM hms.user_roles EXCEPT SELECT * FROM icp_user_roles_before) THEN
    RAISE EXCEPTION 'Incident/consent permissions postflight failed: user-role assignments changed';
  END IF;
END;
$$;

COMMIT;
