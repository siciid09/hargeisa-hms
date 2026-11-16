-- Grant canonical Emergency/Triage permissions to each existing active
-- organization Administrator role (role code/name: admin / Administrator).
-- Role permissions are shared by every authorized user assigned that role.
-- No user-role assignments, non-Administrator roles, organizations,
-- clinical records, workflow definitions, or RLS settings are changed.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE hms.role_permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.user_roles IN SHARE MODE;

CREATE TEMP TABLE emergency_triage_role_permissions_before ON COMMIT DROP AS
SELECT rp.role_id, p.code AS permission_code
FROM hms.role_permissions rp
JOIN hms.permissions p ON p.id = rp.permission_id;

CREATE TEMP TABLE emergency_triage_user_roles_before ON COMMIT DROP AS
SELECT md5(coalesce(string_agg(
  concat_ws(':', ur.id::text, ur.user_id::text, ur.role_id::text,
    coalesce(ur.facility_id::text, ''), coalesce(ur.department_id::text, ''),
    ur.active::text, coalesce(ur.starts_at::text, ''), coalesce(ur.ends_at::text, '')),
  '|' ORDER BY ur.id
), '')) AS fingerprint
FROM hms.user_roles ur;

DO $$
DECLARE
  expected_codes CONSTANT text[] := ARRAY[
    'emergency_events.read',
    'emergency_events.create',
    'emergency_events.update',
    'emergency_events.delete',
    'triage_assessments.read',
    'triage_assessments.create',
    'triage_assessments.update',
    'triage_assessments.delete'
  ];
  catalog_count integer;
  administrator_count integer;
  duplicate_count integer;
BEGIN
  SELECT count(*) INTO catalog_count
  FROM hms.permissions p
  WHERE p.code = ANY(expected_codes)
    AND ((p.code LIKE 'emergency_events.%' AND p.module = 'emergency_events')
      OR (p.code LIKE 'triage_assessments.%' AND p.module = 'triage_assessments'));
  IF catalog_count <> cardinality(expected_codes) THEN
    RAISE EXCEPTION 'Emergency/Triage RBAC stopped: canonical permission catalog is incomplete or has unexpected module metadata';
  END IF;

  SELECT count(*) INTO administrator_count
  FROM hms.roles r
  WHERE r.code = 'admin' AND r.name = 'Administrator' AND r.active = true;
  IF administrator_count < 1 THEN
    RAISE EXCEPTION 'Emergency/Triage RBAC stopped: no active admin / Administrator role exists';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.roles r
    WHERE r.code = 'admin' AND r.active = true AND r.name <> 'Administrator'
  ) THEN
    RAISE EXCEPTION 'Emergency/Triage RBAC stopped: active admin role name conflicts with the established Administrator convention';
  END IF;

  SELECT count(*) INTO duplicate_count
  FROM (
    SELECT rp.role_id, rp.permission_id
    FROM hms.role_permissions rp
    GROUP BY rp.role_id, rp.permission_id
    HAVING count(*) > 1
  ) duplicates;
  IF duplicate_count <> 0 THEN
    RAISE EXCEPTION 'Emergency/Triage RBAC stopped: duplicate role_permission rows exist';
  END IF;
END;
$$;

INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM hms.roles r
CROSS JOIN hms.permissions p
WHERE r.code = 'admin'
  AND r.name = 'Administrator'
  AND r.active = true
  AND p.code IN (
    'emergency_events.read', 'emergency_events.create',
    'emergency_events.update', 'emergency_events.delete',
    'triage_assessments.read', 'triage_assessments.create',
    'triage_assessments.update', 'triage_assessments.delete'
  )
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
DECLARE
  expected_codes CONSTANT text[] := ARRAY[
    'emergency_events.read',
    'emergency_events.create',
    'emergency_events.update',
    'emergency_events.delete',
    'triage_assessments.read',
    'triage_assessments.create',
    'triage_assessments.update',
    'triage_assessments.delete'
  ];
BEGIN
  IF EXISTS (
    SELECT 1
    FROM hms.roles r
    CROSS JOIN unnest(expected_codes) AS expected(permission_code)
    LEFT JOIN hms.permissions p ON p.code = expected.permission_code
    LEFT JOIN hms.role_permissions rp ON rp.role_id = r.id AND rp.permission_id = p.id
    WHERE r.code = 'admin'
      AND r.name = 'Administrator'
      AND r.active = true
      AND rp.role_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Emergency/Triage RBAC postflight failed: an Administrator permission is missing';
  END IF;

  -- The complete role-permission delta must equal the pre-existing rows plus
  -- the reviewed eight grants on the matching Administrator role(s).
  IF EXISTS (
    SELECT role_id, permission_code FROM (
      SELECT role_id, permission_code FROM emergency_triage_role_permissions_before
      UNION
      SELECT r.id, expected.permission_code
      FROM hms.roles r
      CROSS JOIN unnest(expected_codes) AS expected(permission_code)
      WHERE r.code = 'admin' AND r.name = 'Administrator' AND r.active = true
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
      SELECT role_id, permission_code FROM emergency_triage_role_permissions_before
      UNION
      SELECT r.id, expected.permission_code
      FROM hms.roles r
      CROSS JOIN unnest(expected_codes) AS expected(permission_code)
      WHERE r.code = 'admin' AND r.name = 'Administrator' AND r.active = true
    ) expected
  ) THEN
    RAISE EXCEPTION 'Emergency/Triage RBAC postflight failed: role-permission delta exceeded the reviewed Administrator grants';
  END IF;

  IF (SELECT fingerprint FROM emergency_triage_user_roles_before)
     <> (SELECT md5(coalesce(string_agg(
       concat_ws(':', ur.id::text, ur.user_id::text, ur.role_id::text,
         coalesce(ur.facility_id::text, ''), coalesce(ur.department_id::text, ''),
         ur.active::text, coalesce(ur.starts_at::text, ''), coalesce(ur.ends_at::text, '')),
       '|' ORDER BY ur.id
     ), '')) FROM hms.user_roles ur) THEN
    RAISE EXCEPTION 'Emergency/Triage RBAC postflight failed: user-role assignments changed';
  END IF;
END;
$$;

COMMIT;
