-- Allow Hargeisa's existing Administrator role to select or create the
-- service request required by the already-authorized Laboratory order flow.
-- The grant is organization-scoped and does not change user-role assignments
-- or the separately controlled Laboratory submit/process/verify actions.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE hms.role_permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.user_roles IN SHARE MODE;

CREATE TEMP TABLE laboratory_service_request_admin_permissions_before
ON COMMIT DROP AS
SELECT rp.role_id, p.code AS permission_code
FROM hms.role_permissions rp
JOIN hms.permissions p ON p.id = rp.permission_id;

CREATE TEMP TABLE laboratory_service_request_admin_user_roles_before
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
  organization_count integer;
  administrator_count integer;
  permission_count integer;
  dependency_permission_count integer;
  expected_codes CONSTANT text[] := ARRAY[
    'service_requests.read',
    'service_requests.create'
  ];
  required_existing_codes CONSTANT text[] := ARRAY[
    'facilities.read',
    'patients.read',
    'lab_test_catalog.read',
    'lab_orders.create'
  ];
BEGIN
  SELECT count(*) INTO organization_count
  FROM hms.organizations
  WHERE name = 'Hargeisa Group Hospital';
  IF organization_count <> 1 THEN
    RAISE EXCEPTION 'Laboratory service-request RBAC stopped: expected one Hargeisa Group Hospital organization; found %', organization_count;
  END IF;

  SELECT id INTO hgh_id
  FROM hms.organizations
  WHERE name = 'Hargeisa Group Hospital';

  IF EXISTS (
    SELECT 1
    FROM hms.roles r
    WHERE r.organization_id = hgh_id
      AND r.active = true
      AND ((r.code = 'admin' AND r.name <> 'Administrator')
        OR (r.name = 'Administrator' AND r.code <> 'admin'))
  ) THEN
    RAISE EXCEPTION 'Laboratory service-request RBAC stopped: an active Hargeisa Administrator role code/name conflict exists';
  END IF;

  SELECT count(*) INTO administrator_count
  FROM hms.roles r
  WHERE r.organization_id = hgh_id
    AND r.code = 'admin'
    AND r.name = 'Administrator'
    AND r.active = true
    AND r.is_system_role = false;
  IF administrator_count <> 1 THEN
    RAISE EXCEPTION 'Laboratory service-request RBAC stopped: expected one active organization-scoped Administrator role; found %', administrator_count;
  END IF;

  SELECT id INTO administrator_role_id
  FROM hms.roles
  WHERE organization_id = hgh_id
    AND code = 'admin'
    AND name = 'Administrator'
    AND active = true
    AND is_system_role = false;

  SELECT count(*) INTO permission_count
  FROM hms.permissions p
  WHERE p.code = ANY(expected_codes)
    AND p.module = 'service_requests';
  IF permission_count <> cardinality(expected_codes) THEN
    RAISE EXCEPTION 'Laboratory service-request RBAC stopped: expected both canonical service_requests permissions; found %', permission_count;
  END IF;

  SELECT count(*) INTO dependency_permission_count
  FROM hms.permissions p
  WHERE p.code = ANY(required_existing_codes);
  IF dependency_permission_count <> cardinality(required_existing_codes) THEN
    RAISE EXCEPTION 'Laboratory service-request RBAC stopped: an existing Laboratory order or patient/facility permission is missing';
  END IF;

  SELECT count(DISTINCT p.code) INTO dependency_permission_count
  FROM hms.role_permissions rp
  JOIN hms.permissions p ON p.id = rp.permission_id
  WHERE rp.role_id = administrator_role_id
    AND p.code = ANY(required_existing_codes);
  IF dependency_permission_count <> cardinality(required_existing_codes) THEN
    RAISE EXCEPTION 'Laboratory service-request RBAC stopped: Administrator is missing a pre-existing facility, patient, catalog, or lab-order permission';
  END IF;

END;
$$;

INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM hms.roles r
JOIN hms.organizations o ON o.id = r.organization_id
JOIN hms.permissions p ON p.code IN (
  'service_requests.read',
  'service_requests.create'
)
WHERE o.name = 'Hargeisa Group Hospital'
  AND r.code = 'admin'
  AND r.name = 'Administrator'
  AND r.active = true
  AND r.is_system_role = false
  AND p.module = 'service_requests'
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
DECLARE
  administrator_role_id uuid;
  actual_grant_count integer;
  expected_codes CONSTANT text[] := ARRAY[
    'service_requests.read',
    'service_requests.create'
  ];
BEGIN
  SELECT r.id INTO administrator_role_id
  FROM hms.roles r
  JOIN hms.organizations o ON o.id = r.organization_id
  WHERE o.name = 'Hargeisa Group Hospital'
    AND r.code = 'admin'
    AND r.name = 'Administrator'
    AND r.active = true
    AND r.is_system_role = false;

  SELECT count(DISTINCT p.code) INTO actual_grant_count
  FROM hms.role_permissions rp
  JOIN hms.permissions p ON p.id = rp.permission_id
  WHERE rp.role_id = administrator_role_id
    AND p.code = ANY(expected_codes);
  IF actual_grant_count <> cardinality(expected_codes) THEN
    RAISE EXCEPTION 'Laboratory service-request RBAC postflight failed: Administrator is missing a reviewed permission';
  END IF;

  -- Verify the complete role-permission change is limited to these two
  -- existing permissions on the scoped Administrator role.
  IF EXISTS (
    SELECT role_id, permission_code FROM (
      SELECT role_id, permission_code
      FROM laboratory_service_request_admin_permissions_before
      UNION
      SELECT administrator_role_id, expected.permission_code
      FROM unnest(expected_codes) AS expected(permission_code)
    ) expected
    EXCEPT
    SELECT rp.role_id, p.code
    FROM hms.role_permissions rp
    JOIN hms.permissions p ON p.id = rp.permission_id
  ) OR EXISTS (
    SELECT rp.role_id, p.code
    FROM hms.role_permissions rp
    JOIN hms.permissions p ON p.id = rp.permission_id
    EXCEPT
    SELECT role_id, permission_code FROM (
      SELECT role_id, permission_code
      FROM laboratory_service_request_admin_permissions_before
      UNION
      SELECT administrator_role_id, expected.permission_code
      FROM unnest(expected_codes) AS expected(permission_code)
    ) expected
  ) THEN
    RAISE EXCEPTION 'Laboratory service-request RBAC postflight failed: role-permission delta exceeded the two reviewed Administrator grants';
  END IF;

  IF (SELECT assignment_count FROM laboratory_service_request_admin_user_roles_before)
       <> (SELECT count(*) FROM hms.user_roles)
     OR (SELECT fingerprint FROM laboratory_service_request_admin_user_roles_before)
       <> (SELECT md5(coalesce(string_agg(
         concat_ws(':', ur.id::text, ur.user_id::text, ur.role_id::text,
           coalesce(ur.facility_id::text, ''), coalesce(ur.department_id::text, ''),
           ur.active::text, coalesce(ur.starts_at::text, ''), coalesce(ur.ends_at::text, '')),
         '|' ORDER BY ur.id
       ), '')) FROM hms.user_roles ur) THEN
    RAISE EXCEPTION 'Laboratory service-request RBAC postflight failed: user-role assignments changed';
  END IF;
END;
$$;

COMMIT;
