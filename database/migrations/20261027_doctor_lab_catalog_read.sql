-- Lets doctors pick tests when ordering laboratory investigations.
--
-- Found in the 2026-11-17 role walkthrough: doctors hold lab_orders.create but not
-- lab_test_catalog.read, and the order form (and API) need at least one catalog test, so
-- doctors could not order any lab test ("Order creation also requires ... test catalog read
-- access"). Grants the existing lab_test_catalog.read permission to the doctor role.
-- Additive only: no permissions or roles created, nothing removed, no user-role changes. 1 role-permission pair.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE hms.organizations IN SHARE MODE;
LOCK TABLE hms.roles IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.role_permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.user_roles IN SHARE MODE;

CREATE TEMP TABLE lcp_new_permissions (code text PRIMARY KEY, name text NOT NULL, module text NOT NULL, description text NOT NULL) ON COMMIT DROP;

CREATE TEMP TABLE lcp_new_roles (code text PRIMARY KEY, name text NOT NULL, description text NOT NULL) ON COMMIT DROP;

CREATE TEMP TABLE lcp_grants (role_code text NOT NULL, permission_code text NOT NULL, PRIMARY KEY (role_code, permission_code)) ON COMMIT DROP;
INSERT INTO lcp_grants (role_code, permission_code) VALUES
  ('doctor', 'lab_test_catalog.read');

CREATE TEMP TABLE lcp_permissions_before ON COMMIT DROP AS SELECT id, code, name, module, description FROM hms.permissions;
CREATE TEMP TABLE lcp_role_permissions_before ON COMMIT DROP AS SELECT role_id, permission_id FROM hms.role_permissions;
CREATE TEMP TABLE lcp_roles_before ON COMMIT DROP AS SELECT id, organization_id, code, name, description, is_system_role, active FROM hms.roles;
CREATE TEMP TABLE lcp_user_roles_before ON COMMIT DROP AS SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM hms.user_roles;

DO $$
DECLARE
  v_count integer;
  v_problem text;
BEGIN
  SELECT count(*) INTO v_count FROM hms.organizations WHERE name = 'Hargeisa Group Hospital';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Lab catalog grant stopped: expected one Hargeisa Group Hospital organization; found %', v_count;
  END IF;

  SELECT string_agg(rc, ', ') INTO v_problem FROM (
    SELECT DISTINCT g.role_code AS rc FROM lcp_grants g
    WHERE g.role_code NOT IN (SELECT code FROM lcp_new_roles)
      AND (SELECT count(*) FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id
           WHERE o.name = 'Hargeisa Group Hospital' AND r.code = g.role_code AND r.active AND NOT r.is_system_role) <> 1
  ) bad;
  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'Lab catalog grant stopped: expected one active non-system role for: %', v_problem;
  END IF;

  SELECT string_agg(DISTINCT g.permission_code, ', ') INTO v_problem FROM lcp_grants g
  WHERE g.permission_code NOT IN (SELECT code FROM lcp_new_permissions)
    AND NOT EXISTS (SELECT 1 FROM hms.permissions p WHERE p.code = g.permission_code);
  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'Lab catalog grant stopped: unknown permissions: %', v_problem;
  END IF;

  SELECT string_agg(n.code, ', ') INTO v_problem FROM lcp_new_roles n
  JOIN hms.roles r ON r.code = n.code JOIN hms.organizations o ON o.id = r.organization_id
  WHERE o.name = 'Hargeisa Group Hospital' AND (r.is_system_role OR NOT r.active OR r.name IS DISTINCT FROM n.name);
  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'Lab catalog grant stopped: conflicting existing role(s): %', v_problem;
  END IF;
END;
$$;

INSERT INTO hms.permissions (code, name, module, description)
SELECT n.code, n.name, n.module, n.description FROM lcp_new_permissions n
WHERE NOT EXISTS (SELECT 1 FROM hms.permissions p WHERE p.code = n.code);

INSERT INTO hms.roles (organization_id, code, name, description, is_system_role, active)
SELECT o.id, n.code, n.name, n.description, false, true
FROM lcp_new_roles n CROSS JOIN hms.organizations o
WHERE o.name = 'Hargeisa Group Hospital'
  AND NOT EXISTS (SELECT 1 FROM hms.roles r WHERE r.organization_id = o.id AND r.code = n.code);

INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM lcp_grants g
JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code AND r.active AND NOT r.is_system_role
JOIN hms.permissions p ON p.code = g.permission_code
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
DECLARE
  v_expected integer;
  v_granted integer;
BEGIN
  SELECT count(*) INTO v_expected FROM lcp_grants;
  SELECT count(*) INTO v_granted FROM lcp_grants g
  JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
  JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code
  JOIN hms.permissions p ON p.code = g.permission_code
  JOIN hms.role_permissions rp ON rp.role_id = r.id AND rp.permission_id = p.id;
  IF v_granted <> v_expected THEN
    RAISE EXCEPTION 'Lab catalog grant postflight failed: % of % grants present', v_granted, v_expected;
  END IF;

  IF EXISTS (SELECT * FROM lcp_permissions_before EXCEPT SELECT id, code, name, module, description FROM hms.permissions)
  OR EXISTS (SELECT 1 FROM hms.permissions p WHERE NOT EXISTS (SELECT 1 FROM lcp_permissions_before b WHERE b.id = p.id)
             AND p.code NOT IN (SELECT code FROM lcp_new_permissions)) THEN
    RAISE EXCEPTION 'Lab catalog grant postflight failed: permission catalog changes exceeded the reviewed list';
  END IF;

  IF EXISTS (SELECT role_id, permission_id FROM lcp_role_permissions_before EXCEPT SELECT role_id, permission_id FROM hms.role_permissions) THEN
    RAISE EXCEPTION 'Lab catalog grant postflight failed: an existing grant was removed';
  END IF;
  IF EXISTS (
    (SELECT role_id, permission_id FROM hms.role_permissions EXCEPT SELECT role_id, permission_id FROM lcp_role_permissions_before)
    EXCEPT SELECT r.id, p.id FROM lcp_grants g
      JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
      JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code
      JOIN hms.permissions p ON p.code = g.permission_code
  ) THEN
    RAISE EXCEPTION 'Lab catalog grant postflight failed: grants outside the reviewed list were added';
  END IF;

  IF EXISTS (SELECT * FROM lcp_roles_before EXCEPT SELECT id, organization_id, code, name, description, is_system_role, active FROM hms.roles)
  OR EXISTS (SELECT 1 FROM hms.roles r WHERE NOT EXISTS (SELECT 1 FROM lcp_roles_before b WHERE b.id = r.id) AND r.code NOT IN (SELECT code FROM lcp_new_roles)) THEN
    RAISE EXCEPTION 'Lab catalog grant postflight failed: unexpected role change';
  END IF;

  IF EXISTS (SELECT * FROM lcp_user_roles_before EXCEPT SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM hms.user_roles)
  OR EXISTS (SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM hms.user_roles EXCEPT SELECT * FROM lcp_user_roles_before) THEN
    RAISE EXCEPTION 'Lab catalog grant postflight failed: user-role assignments changed';
  END IF;
END;
$$;

COMMIT;
