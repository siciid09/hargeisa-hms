-- Register the dedicated Accept permission and grant it only to Hargeisa's
-- active, non-system Administrator role. Existing grants and user-role
-- assignments are preserved.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE hms.roles IN SHARE MODE;
LOCK TABLE hms.permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.role_permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.user_roles IN SHARE MODE;

CREATE TEMP TABLE patient_transfer_accept_permissions_before
ON COMMIT DROP AS
SELECT id, code, name, module, description
FROM hms.permissions;

CREATE TEMP TABLE patient_transfer_accept_role_permissions_before
ON COMMIT DROP AS
SELECT role_id, permission_id
FROM hms.role_permissions;

CREATE TEMP TABLE patient_transfer_accept_user_roles_before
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
  organization_count integer;
  administrator_count integer;
BEGIN
  SELECT count(*) INTO organization_count
  FROM hms.organizations
  WHERE name = 'Hargeisa Group Hospital';
  IF organization_count <> 1 THEN
    RAISE EXCEPTION 'Patient-transfer Accept RBAC stopped: expected one Hargeisa Group Hospital organization; found %', organization_count;
  END IF;

  SELECT id INTO hgh_id
  FROM hms.organizations
  WHERE name = 'Hargeisa Group Hospital';

  IF EXISTS (
    SELECT 1 FROM hms.roles r
    WHERE r.organization_id = hgh_id AND r.active = true
      AND ((r.code = 'admin' AND r.name <> 'Administrator')
        OR (r.name = 'Administrator' AND r.code <> 'admin'))
  ) THEN
    RAISE EXCEPTION 'Patient-transfer Accept RBAC stopped: a conflicting active Administrator role exists';
  END IF;

  SELECT count(*) INTO administrator_count
  FROM hms.roles r
  WHERE r.organization_id = hgh_id
    AND r.code = 'admin'
    AND r.name = 'Administrator'
    AND r.active = true
    AND r.is_system_role = false;
  IF administrator_count <> 1 THEN
    RAISE EXCEPTION 'Patient-transfer Accept RBAC stopped: expected one active non-system Hargeisa Administrator role; found %', administrator_count;
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.permissions p
    WHERE p.code = 'patient_transfers.accept'
      AND (p.name IS DISTINCT FROM 'Accept patient transfers'
        OR p.module IS DISTINCT FROM 'patient_transfers'
        OR p.description IS DISTINCT FROM 'Accept a requested patient transfer within the authorized organization and facility scope.')
  ) THEN
    RAISE EXCEPTION 'Patient-transfer Accept RBAC stopped: the existing permission metadata conflicts with the reviewed definition';
  END IF;
END;
$$;

INSERT INTO hms.permissions (code, name, module, description)
VALUES (
  'patient_transfers.accept',
  'Accept patient transfers',
  'patient_transfers',
  'Accept a requested patient transfer within the authorized organization and facility scope.'
)
ON CONFLICT (code) DO NOTHING;

CREATE TEMP TABLE patient_transfer_accept_role_permissions_expected
ON COMMIT DROP AS
SELECT role_id, permission_id
FROM patient_transfer_accept_role_permissions_before
UNION
SELECT r.id, p.id
FROM hms.roles r
JOIN hms.organizations o ON o.id = r.organization_id
JOIN hms.permissions p ON p.code = 'patient_transfers.accept'
WHERE o.name = 'Hargeisa Group Hospital'
  AND r.code = 'admin'
  AND r.name = 'Administrator'
  AND r.active = true
  AND r.is_system_role = false;

INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM hms.roles r
JOIN hms.organizations o ON o.id = r.organization_id
JOIN hms.permissions p ON p.code = 'patient_transfers.accept'
WHERE o.name = 'Hargeisa Group Hospital'
  AND r.code = 'admin'
  AND r.name = 'Administrator'
  AND r.active = true
  AND r.is_system_role = false
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
DECLARE
  permission_count integer;
  grant_count integer;
BEGIN
  SELECT count(*) INTO permission_count
  FROM hms.permissions
  WHERE code = 'patient_transfers.accept'
    AND name = 'Accept patient transfers'
    AND module = 'patient_transfers'
    AND description = 'Accept a requested patient transfer within the authorized organization and facility scope.';
  IF permission_count <> 1 THEN
    RAISE EXCEPTION 'Patient-transfer Accept RBAC postflight failed: expected exactly one matching permission record; found %', permission_count;
  END IF;

  SELECT count(*) INTO grant_count
  FROM hms.role_permissions rp
  JOIN hms.roles r ON r.id = rp.role_id
  JOIN hms.organizations o ON o.id = r.organization_id
  JOIN hms.permissions p ON p.id = rp.permission_id
  WHERE o.name = 'Hargeisa Group Hospital'
    AND r.code = 'admin'
    AND r.name = 'Administrator'
    AND r.active = true
    AND r.is_system_role = false
    AND p.code = 'patient_transfers.accept';
  IF grant_count <> 1 THEN
    RAISE EXCEPTION 'Patient-transfer Accept RBAC postflight failed: expected exactly one Administrator grant; found %', grant_count;
  END IF;

  IF EXISTS (
    SELECT role_id, permission_id FROM patient_transfer_accept_role_permissions_expected
    EXCEPT
    SELECT role_id, permission_id FROM hms.role_permissions
  ) OR EXISTS (
    SELECT role_id, permission_id FROM hms.role_permissions
    EXCEPT
    SELECT role_id, permission_id FROM patient_transfer_accept_role_permissions_expected
  ) THEN
    RAISE EXCEPTION 'Patient-transfer Accept RBAC postflight failed: role-permission changes exceeded the one reviewed Administrator grant';
  END IF;

  IF EXISTS (
    SELECT id, code, name, module, description
    FROM patient_transfer_accept_permissions_before
    EXCEPT
    SELECT id, code, name, module, description FROM hms.permissions
  ) THEN
    RAISE EXCEPTION 'Patient-transfer Accept RBAC postflight failed: existing permission metadata changed';
  END IF;

  IF (SELECT count(*) FROM hms.permissions) - (SELECT count(*) FROM patient_transfer_accept_permissions_before) NOT IN (0, 1)
    OR EXISTS (
      SELECT p.id, p.code, p.name, p.module, p.description
      FROM hms.permissions p
      LEFT JOIN patient_transfer_accept_permissions_before b ON b.id = p.id
      WHERE b.id IS NULL
        AND (p.code <> 'patient_transfers.accept'
          OR p.name IS DISTINCT FROM 'Accept patient transfers'
          OR p.module IS DISTINCT FROM 'patient_transfers'
          OR p.description IS DISTINCT FROM 'Accept a requested patient transfer within the authorized organization and facility scope.')
    ) THEN
    RAISE EXCEPTION 'Patient-transfer Accept RBAC postflight failed: unexpected permission metadata was added';
  END IF;

  IF (SELECT assignment_count FROM patient_transfer_accept_user_roles_before)
       <> (SELECT count(*) FROM hms.user_roles)
     OR (SELECT fingerprint FROM patient_transfer_accept_user_roles_before)
       <> (SELECT md5(coalesce(string_agg(
         concat_ws(':', ur.id::text, ur.user_id::text, ur.role_id::text,
           coalesce(ur.facility_id::text, ''), coalesce(ur.department_id::text, ''),
           ur.active::text, coalesce(ur.starts_at::text, ''), coalesce(ur.ends_at::text, '')),
         '|' ORDER BY ur.id
       ), '')) FROM hms.user_roles ur) THEN
    RAISE EXCEPTION 'Patient-transfer Accept RBAC postflight failed: user-role assignments changed';
  END IF;
END;
$$;

COMMIT;
