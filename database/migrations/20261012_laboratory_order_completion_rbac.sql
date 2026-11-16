-- Grant order completion to the existing organization-scoped Administrator and
-- Laboratory Verifier roles for Hargeisa Group Hospital. Both roles use the
-- same server-side transactional completion guard. This does not change user-
-- role assignments or grant completion to other roles.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE hms.permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.role_permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.user_roles IN SHARE MODE;

CREATE TEMP TABLE laboratory_order_completion_role_permissions_before
ON COMMIT DROP AS
SELECT rp.role_id, rp.permission_id
FROM hms.role_permissions rp;

CREATE TEMP TABLE laboratory_order_completion_user_roles_before
ON COMMIT DROP AS
SELECT
  count(*) AS assignment_count,
  md5(coalesce(string_agg(
    concat_ws(':', ur.id::text, ur.user_id::text, ur.role_id::text,
      coalesce(ur.facility_id::text, ''), coalesce(ur.department_id::text, ''),
      ur.active::text, coalesce(ur.starts_at::text, ''), coalesce(ur.ends_at::text, '')),
    '|' ORDER BY ur.id
  ), '')) AS fingerprint
FROM hms.user_roles ur;

DO $$
DECLARE
  hgh_id uuid;
  administrator_role_id uuid;
  verifier_role_id uuid;
  completion_permission_id uuid;
  organization_count integer;
  administrator_count integer;
  verifier_count integer;
  verification_grant_count integer;
BEGIN
  SELECT count(*) INTO organization_count
  FROM hms.organizations
  WHERE name = 'Hargeisa Group Hospital';
  IF organization_count <> 1 THEN
    RAISE EXCEPTION 'Laboratory completion RBAC stopped: expected one Hargeisa Group Hospital organization; found %', organization_count;
  END IF;

  SELECT id INTO hgh_id
  FROM hms.organizations
  WHERE name = 'Hargeisa Group Hospital';

  IF EXISTS (
    SELECT 1 FROM hms.roles r
    WHERE r.organization_id = hgh_id
      AND r.active = true
      AND ((r.code = 'admin' AND r.name <> 'Administrator')
        OR (r.name = 'Administrator' AND r.code <> 'admin'))
  ) THEN
    RAISE EXCEPTION 'Laboratory completion RBAC stopped: a conflicting Administrator role exists';
  END IF;

  SELECT count(*) INTO administrator_count
  FROM hms.roles r
  WHERE r.organization_id = hgh_id
    AND r.code = 'admin'
    AND r.name = 'Administrator'
    AND r.active = true
    AND r.is_system_role = false;
  IF administrator_count <> 1 THEN
    RAISE EXCEPTION 'Laboratory completion RBAC stopped: expected one active organization-scoped Administrator role; found %', administrator_count;
  END IF;

  SELECT id INTO administrator_role_id
  FROM hms.roles
  WHERE organization_id = hgh_id
    AND code = 'admin'
    AND name = 'Administrator'
    AND active = true
    AND is_system_role = false;

  IF EXISTS (
    SELECT 1 FROM hms.roles r
    WHERE r.organization_id = hgh_id
      AND ((r.code = 'laboratory-verifier' AND r.name <> 'Laboratory Verifier')
        OR (r.name = 'Laboratory Verifier' AND r.code <> 'laboratory-verifier'))
  ) THEN
    RAISE EXCEPTION 'Laboratory completion RBAC stopped: a conflicting Laboratory Verifier role exists';
  END IF;

  SELECT count(*) INTO verifier_count
  FROM hms.roles r
  WHERE r.organization_id = hgh_id
    AND r.code = 'laboratory-verifier'
    AND r.name = 'Laboratory Verifier'
    AND r.active = true
    AND r.is_system_role = false;
  IF verifier_count <> 1 THEN
    RAISE EXCEPTION 'Laboratory completion RBAC stopped: expected one active organization-scoped Laboratory Verifier role; found %', verifier_count;
  END IF;

  SELECT id INTO verifier_role_id
  FROM hms.roles
  WHERE organization_id = hgh_id
    AND code = 'laboratory-verifier'
    AND name = 'Laboratory Verifier'
    AND active = true
    AND is_system_role = false;

  INSERT INTO hms.permissions (code, name, module, description)
  VALUES ('lab_orders.complete', 'Complete Laboratory Orders', 'laboratory',
    'Complete an in-progress laboratory order after every active test has a final verified result and required processed specimen.')
  ON CONFLICT (code) DO NOTHING;

  SELECT id INTO completion_permission_id
  FROM hms.permissions
  WHERE code = 'lab_orders.complete'
    AND name = 'Complete Laboratory Orders'
    AND module = 'laboratory'
    AND description = 'Complete an in-progress laboratory order after every active test has a final verified result and required processed specimen.';
  IF completion_permission_id IS NULL THEN
    RAISE EXCEPTION 'Laboratory completion RBAC stopped: lab_orders.complete metadata conflicts with the reviewed permission definition';
  END IF;

  SELECT count(*) INTO verification_grant_count
  FROM hms.role_permissions rp
  JOIN hms.permissions p ON p.id = rp.permission_id
  WHERE rp.role_id = verifier_role_id
    AND p.code = 'lab_results.verify';
  IF verification_grant_count <> 1 THEN
    RAISE EXCEPTION 'Laboratory completion RBAC stopped: the Laboratory Verifier must already hold lab_results.verify';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM hms.role_permissions rp
    JOIN hms.permissions p ON p.id = rp.permission_id
    WHERE p.code = 'lab_orders.complete'
      AND rp.role_id NOT IN (administrator_role_id, verifier_role_id)
  ) THEN
    RAISE EXCEPTION 'Laboratory completion RBAC stopped: lab_orders.complete is already assigned outside the approved Hargeisa Administrator and Laboratory Verifier roles';
  END IF;
END;
$$;

INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM hms.roles r
JOIN hms.organizations o ON o.id = r.organization_id
JOIN hms.permissions p ON p.code = 'lab_orders.complete'
WHERE o.name = 'Hargeisa Group Hospital'
  AND (
    (r.code = 'admin' AND r.name = 'Administrator')
    OR (r.code = 'laboratory-verifier' AND r.name = 'Laboratory Verifier')
  )
  AND r.active = true
  AND r.is_system_role = false
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
DECLARE
  administrator_role_id uuid;
  verifier_role_id uuid;
  completion_permission_id uuid;
BEGIN
  SELECT r.id INTO administrator_role_id
  FROM hms.roles r
  JOIN hms.organizations o ON o.id = r.organization_id
  WHERE o.name = 'Hargeisa Group Hospital'
    AND r.code = 'admin'
    AND r.name = 'Administrator'
    AND r.active = true
    AND r.is_system_role = false;

  SELECT r.id INTO verifier_role_id
  FROM hms.roles r
  JOIN hms.organizations o ON o.id = r.organization_id
  WHERE o.name = 'Hargeisa Group Hospital'
    AND r.code = 'laboratory-verifier'
    AND r.name = 'Laboratory Verifier'
    AND r.active = true
    AND r.is_system_role = false;

  SELECT id INTO completion_permission_id
  FROM hms.permissions
  WHERE code = 'lab_orders.complete';

  IF NOT EXISTS (
    SELECT 1 FROM hms.role_permissions rp
    WHERE rp.role_id = administrator_role_id AND rp.permission_id = completion_permission_id
  ) OR NOT EXISTS (
    SELECT 1 FROM hms.role_permissions rp
    WHERE rp.role_id = verifier_role_id AND rp.permission_id = completion_permission_id
  ) THEN
    RAISE EXCEPTION 'Laboratory completion RBAC postflight failed: the approved Administrator and Laboratory Verifier roles must hold lab_orders.complete';
  END IF;

  IF EXISTS (
    SELECT role_id, permission_id FROM (
      SELECT role_id, permission_id
      FROM laboratory_order_completion_role_permissions_before
      UNION
      SELECT verifier_role_id, completion_permission_id
      UNION
      SELECT administrator_role_id, completion_permission_id
    ) expected
    EXCEPT
    SELECT rp.role_id, rp.permission_id FROM hms.role_permissions rp
  ) OR EXISTS (
    SELECT rp.role_id, rp.permission_id FROM hms.role_permissions rp
    EXCEPT
    SELECT role_id, permission_id FROM (
      SELECT role_id, permission_id
      FROM laboratory_order_completion_role_permissions_before
      UNION
      SELECT verifier_role_id, completion_permission_id
      UNION
      SELECT administrator_role_id, completion_permission_id
    ) expected
  ) THEN
    RAISE EXCEPTION 'Laboratory completion RBAC postflight failed: role-permission delta exceeded the two reviewed completion grants';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.role_permissions rp
    JOIN hms.permissions p ON p.id = rp.permission_id
    WHERE p.code = 'lab_orders.complete'
      AND rp.role_id NOT IN (administrator_role_id, verifier_role_id)
  ) THEN
    RAISE EXCEPTION 'Laboratory completion RBAC postflight failed: a role outside the approved Hargeisa Administrator and Laboratory Verifier roles received lab_orders.complete';
  END IF;

  IF (SELECT assignment_count FROM laboratory_order_completion_user_roles_before)
       <> (SELECT count(*) FROM hms.user_roles)
     OR (SELECT fingerprint FROM laboratory_order_completion_user_roles_before)
       <> (SELECT md5(coalesce(string_agg(
         concat_ws(':', ur.id::text, ur.user_id::text, ur.role_id::text,
           coalesce(ur.facility_id::text, ''), coalesce(ur.department_id::text, ''),
           ur.active::text, coalesce(ur.starts_at::text, ''), coalesce(ur.ends_at::text, '')),
         '|' ORDER BY ur.id
       ), '')) FROM hms.user_roles ur) THEN
    RAISE EXCEPTION 'Laboratory completion RBAC postflight failed: user-role assignments changed';
  END IF;
END;
$$;

COMMIT;
