-- Grant only the existing medication_dispenses.create permission to the
-- active, non-system Hargeisa Group Hospital Administrator role. This is an
-- additive RBAC change; it does not create permission metadata or change any
-- user-role assignment.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE hms.organizations IN SHARE MODE;
LOCK TABLE hms.roles IN SHARE MODE;
LOCK TABLE hms.permissions IN SHARE MODE;
LOCK TABLE hms.role_permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.user_roles IN SHARE MODE;

CREATE TEMP TABLE administrator_pharmacy_dispense_role_permissions_before
ON COMMIT DROP AS
SELECT rp.role_id, rp.permission_id
FROM hms.role_permissions rp;

CREATE TEMP TABLE administrator_pharmacy_dispense_user_roles_before
ON COMMIT DROP AS
SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at
FROM hms.user_roles;

DO $$
DECLARE
  v_organization_id uuid;
  v_organization_count integer;
  v_administrator_count integer;
  v_permission_count integer;
BEGIN
  SELECT count(*) INTO v_organization_count
  FROM hms.organizations
  WHERE name = 'Hargeisa Group Hospital';
  IF v_organization_count <> 1 THEN
    RAISE EXCEPTION 'Pharmacy dispense RBAC stopped: expected one Hargeisa Group Hospital organization; found %', v_organization_count;
  END IF;

  SELECT id INTO v_organization_id
  FROM hms.organizations
  WHERE name = 'Hargeisa Group Hospital';

  IF EXISTS (
    SELECT 1 FROM hms.roles r
    WHERE r.organization_id = v_organization_id
      AND r.active = true
      AND (r.code IS DISTINCT FROM 'admin' AND r.name = 'Administrator'
        OR r.code = 'admin' AND r.name IS DISTINCT FROM 'Administrator')
  ) THEN
    RAISE EXCEPTION 'Pharmacy dispense RBAC stopped: a conflicting active Administrator role exists';
  END IF;

  SELECT count(*) INTO v_administrator_count
  FROM hms.roles r
  WHERE r.organization_id = v_organization_id
    AND r.code = 'admin'
    AND r.name = 'Administrator'
    AND r.active = true
    AND r.is_system_role = false;
  IF v_administrator_count <> 1 THEN
    RAISE EXCEPTION 'Pharmacy dispense RBAC stopped: expected one active non-system Hargeisa Administrator role; found %', v_administrator_count;
  END IF;

  SELECT count(*) INTO v_permission_count
  FROM hms.permissions p
  WHERE p.code = 'medication_dispenses.create';
  IF v_permission_count <> 1 THEN
    RAISE EXCEPTION 'Pharmacy dispense RBAC stopped: expected exactly one existing medication_dispenses.create permission; found %', v_permission_count;
  END IF;
END;
$$;

INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM hms.roles r
JOIN hms.organizations o ON o.id = r.organization_id
JOIN hms.permissions p ON p.code = 'medication_dispenses.create'
WHERE o.name = 'Hargeisa Group Hospital'
  AND r.code = 'admin'
  AND r.name = 'Administrator'
  AND r.active = true
  AND r.is_system_role = false
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
DECLARE
  v_administrator_role_id uuid;
  v_permission_id uuid;
  v_grant_count integer;
BEGIN
  SELECT r.id INTO v_administrator_role_id
  FROM hms.roles r
  JOIN hms.organizations o ON o.id = r.organization_id
  WHERE o.name = 'Hargeisa Group Hospital'
    AND r.code = 'admin'
    AND r.name = 'Administrator'
    AND r.active = true
    AND r.is_system_role = false;

  SELECT p.id INTO v_permission_id
  FROM hms.permissions p
  WHERE p.code = 'medication_dispenses.create';

  SELECT count(*) INTO v_grant_count
  FROM hms.role_permissions rp
  WHERE rp.role_id = v_administrator_role_id
    AND rp.permission_id = v_permission_id;
  IF v_grant_count <> 1 THEN
    RAISE EXCEPTION 'Pharmacy dispense RBAC postflight failed: the Administrator must hold exactly one medication_dispenses.create grant; found %', v_grant_count;
  END IF;

  IF EXISTS (
    SELECT role_id, permission_id FROM (
      SELECT role_id, permission_id
      FROM administrator_pharmacy_dispense_role_permissions_before
      UNION
      SELECT v_administrator_role_id, v_permission_id
    ) expected
    EXCEPT
    SELECT rp.role_id, rp.permission_id FROM hms.role_permissions rp
  ) OR EXISTS (
    SELECT rp.role_id, rp.permission_id FROM hms.role_permissions rp
    EXCEPT
    SELECT role_id, permission_id FROM (
      SELECT role_id, permission_id
      FROM administrator_pharmacy_dispense_role_permissions_before
      UNION
      SELECT v_administrator_role_id, v_permission_id
    ) expected
  ) THEN
    RAISE EXCEPTION 'Pharmacy dispense RBAC postflight failed: role-permission changes exceeded the one reviewed Administrator grant';
  END IF;

  IF EXISTS (
    SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at
    FROM administrator_pharmacy_dispense_user_roles_before
    EXCEPT
    SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at
    FROM hms.user_roles
  ) OR EXISTS (
    SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at
    FROM hms.user_roles
    EXCEPT
    SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at
    FROM administrator_pharmacy_dispense_user_roles_before
  ) THEN
    RAISE EXCEPTION 'Pharmacy dispense RBAC postflight failed: user-role assignments changed';
  END IF;
END;
$$;

COMMIT;
