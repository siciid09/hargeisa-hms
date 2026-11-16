-- Grant the three reviewed clinical workflow permissions to the existing
-- Hargeisa Group Hospital Administrator role. This is additive and does not
-- create permission metadata or change any user-role assignment.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE hms.roles IN SHARE MODE;
LOCK TABLE hms.permissions IN SHARE MODE;
LOCK TABLE hms.role_permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.user_roles IN SHARE MODE;

CREATE TEMP TABLE administrator_clinical_workflow_role_permissions_before
ON COMMIT DROP AS
SELECT rp.role_id, rp.permission_id
FROM hms.role_permissions rp;

CREATE TEMP TABLE administrator_clinical_workflow_user_roles_before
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
BEGIN
  SELECT count(*) INTO organization_count
  FROM hms.organizations
  WHERE name = 'Hargeisa Group Hospital';
  IF organization_count <> 1 THEN
    RAISE EXCEPTION 'Clinical workflow RBAC stopped: expected one Hargeisa Group Hospital organization; found %', organization_count;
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
    RAISE EXCEPTION 'Clinical workflow RBAC stopped: a conflicting active Administrator role exists';
  END IF;

  SELECT count(*) INTO administrator_count
  FROM hms.roles r
  WHERE r.organization_id = hgh_id
    AND r.code = 'admin'
    AND r.name = 'Administrator'
    AND r.active = true
    AND r.is_system_role = false;
  IF administrator_count <> 1 THEN
    RAISE EXCEPTION 'Clinical workflow RBAC stopped: expected one active non-system Hargeisa Administrator role; found %', administrator_count;
  END IF;

  SELECT id INTO administrator_role_id
  FROM hms.roles
  WHERE organization_id = hgh_id
    AND code = 'admin'
    AND name = 'Administrator'
    AND active = true
    AND is_system_role = false;

  SELECT count(*) INTO permission_count
  FROM hms.permissions
  WHERE code = ANY(ARRAY[
    'encounters.read',
    'clinical_notes.read',
    'medication_requests.create'
  ]::text[]);
  IF permission_count <> 3 THEN
    RAISE EXCEPTION 'Clinical workflow RBAC stopped: expected all three existing permission records; found %', permission_count;
  END IF;
END;
$$;

INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM hms.roles r
JOIN hms.organizations o ON o.id = r.organization_id
JOIN hms.permissions p ON p.code = ANY(ARRAY[
  'encounters.read',
  'clinical_notes.read',
  'medication_requests.create'
]::text[])
WHERE o.name = 'Hargeisa Group Hospital'
  AND r.code = 'admin'
  AND r.name = 'Administrator'
  AND r.active = true
  AND r.is_system_role = false
ON CONFLICT (role_id, permission_id) DO NOTHING;

CREATE TEMP TABLE administrator_clinical_workflow_role_permissions_expected
ON COMMIT DROP AS
SELECT role_id, permission_id
FROM administrator_clinical_workflow_role_permissions_before
UNION
SELECT r.id, p.id
FROM hms.roles r
JOIN hms.organizations o ON o.id = r.organization_id
JOIN hms.permissions p ON p.code = ANY(ARRAY[
  'encounters.read',
  'clinical_notes.read',
  'medication_requests.create'
]::text[])
WHERE o.name = 'Hargeisa Group Hospital'
  AND r.code = 'admin'
  AND r.name = 'Administrator'
  AND r.active = true
  AND r.is_system_role = false;

DO $$
DECLARE
  administrator_role_id uuid;
  grant_count integer;
BEGIN
  SELECT r.id INTO administrator_role_id
  FROM hms.roles r
  JOIN hms.organizations o ON o.id = r.organization_id
  WHERE o.name = 'Hargeisa Group Hospital'
    AND r.code = 'admin'
    AND r.name = 'Administrator'
    AND r.active = true
    AND r.is_system_role = false;

  SELECT count(*) INTO grant_count
  FROM hms.role_permissions rp
  JOIN hms.permissions p ON p.id = rp.permission_id
  WHERE rp.role_id = administrator_role_id
    AND p.code = ANY(ARRAY[
      'encounters.read',
      'clinical_notes.read',
      'medication_requests.create'
    ]::text[]);
  IF grant_count <> 3 THEN
    RAISE EXCEPTION 'Clinical workflow RBAC postflight failed: Administrator must hold exactly the three requested permissions; found %', grant_count;
  END IF;

  IF EXISTS (
    SELECT role_id, permission_id FROM administrator_clinical_workflow_role_permissions_expected
    EXCEPT
    SELECT rp.role_id, rp.permission_id FROM hms.role_permissions rp
  ) OR EXISTS (
    SELECT rp.role_id, rp.permission_id FROM hms.role_permissions rp
    EXCEPT
    SELECT role_id, permission_id FROM administrator_clinical_workflow_role_permissions_expected
  ) THEN
    RAISE EXCEPTION 'Clinical workflow RBAC postflight failed: role-permission changes exceeded the three reviewed Administrator grants';
  END IF;

  IF (SELECT assignment_count FROM administrator_clinical_workflow_user_roles_before)
       <> (SELECT count(*) FROM hms.user_roles)
     OR (SELECT fingerprint FROM administrator_clinical_workflow_user_roles_before)
       <> (SELECT md5(coalesce(string_agg(
         concat_ws(':', ur.id::text, ur.user_id::text, ur.role_id::text,
           coalesce(ur.facility_id::text, ''), coalesce(ur.department_id::text, ''),
           ur.active::text, coalesce(ur.starts_at::text, ''), coalesce(ur.ends_at::text, '')),
         '|' ORDER BY ur.id
       ), '')) FROM hms.user_roles ur) THEN
    RAISE EXCEPTION 'Clinical workflow RBAC postflight failed: user-role assignments changed';
  END IF;
END;
$$;

COMMIT;
