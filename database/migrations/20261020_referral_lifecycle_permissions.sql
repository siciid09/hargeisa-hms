-- Referral lifecycle permissions.
--
-- The referral actions (POST /api/v1/referrals/{id}/actions/...) require
-- referrals.accept (accept/decline) and referrals.complete (complete). Both
-- codes exist in the application catalog but not in hms.permissions.
--
-- Additive only: creates the two permission rows and grants them to the
-- active, non-system Hargeisa Group Hospital Administrator role. No other
-- role and no user-role assignment changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE hms.organizations IN SHARE MODE;
LOCK TABLE hms.roles IN SHARE MODE;
LOCK TABLE hms.permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.role_permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.user_roles IN SHARE MODE;

CREATE TEMP TABLE referral_lifecycle_permissions_new (code text PRIMARY KEY, name text NOT NULL, module text NOT NULL, description text NOT NULL)
ON COMMIT DROP;
INSERT INTO referral_lifecycle_permissions_new (code, name, module, description) VALUES
  ('referrals.accept', 'Accept or Decline Referrals', 'referrals', 'Accept or decline requested referrals.'),
  ('referrals.complete', 'Complete Referrals', 'referrals', 'Mark accepted referrals as completed.');

CREATE TEMP TABLE referral_lifecycle_permissions_before ON COMMIT DROP AS
SELECT id, code, name, module, description FROM hms.permissions;

CREATE TEMP TABLE referral_lifecycle_role_permissions_before ON COMMIT DROP AS
SELECT role_id, permission_id FROM hms.role_permissions;

CREATE TEMP TABLE referral_lifecycle_user_roles_before ON COMMIT DROP AS
SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM hms.user_roles;

DO $$
DECLARE
  v_organization_count integer;
  v_administrator_count integer;
BEGIN
  SELECT count(*) INTO v_organization_count FROM hms.organizations WHERE name = 'Hargeisa Group Hospital';
  IF v_organization_count <> 1 THEN
    RAISE EXCEPTION 'Referral lifecycle permissions stopped: expected one Hargeisa Group Hospital organization; found %', v_organization_count;
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id
    WHERE o.name = 'Hargeisa Group Hospital' AND r.active = true
      AND (r.code IS DISTINCT FROM 'admin' AND r.name = 'Administrator'
        OR r.code = 'admin' AND r.name IS DISTINCT FROM 'Administrator')
  ) THEN
    RAISE EXCEPTION 'Referral lifecycle permissions stopped: a conflicting active Administrator role exists';
  END IF;

  SELECT count(*) INTO v_administrator_count
  FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id
  WHERE o.name = 'Hargeisa Group Hospital' AND r.code = 'admin' AND r.name = 'Administrator'
    AND r.active = true AND r.is_system_role = false;
  IF v_administrator_count <> 1 THEN
    RAISE EXCEPTION 'Referral lifecycle permissions stopped: expected one active non-system Hargeisa Administrator role; found %', v_administrator_count;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM hms.permissions WHERE code = 'referrals.update') THEN
    RAISE EXCEPTION 'Referral lifecycle permissions stopped: referrals.update is missing';
  END IF;
END;
$$;

INSERT INTO hms.permissions (code, name, module, description)
SELECT n.code, n.name, n.module, n.description
FROM referral_lifecycle_permissions_new n
WHERE NOT EXISTS (SELECT 1 FROM hms.permissions p WHERE p.code = n.code);

INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM hms.roles r
JOIN hms.organizations o ON o.id = r.organization_id
JOIN hms.permissions p ON p.code IN (SELECT code FROM referral_lifecycle_permissions_new)
WHERE o.name = 'Hargeisa Group Hospital'
  AND r.code = 'admin' AND r.name = 'Administrator'
  AND r.active = true AND r.is_system_role = false
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
DECLARE
  v_administrator_role_id uuid;
  v_granted integer;
BEGIN
  SELECT r.id INTO v_administrator_role_id
  FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id
  WHERE o.name = 'Hargeisa Group Hospital' AND r.code = 'admin' AND r.name = 'Administrator'
    AND r.active = true AND r.is_system_role = false;

  SELECT count(*) INTO v_granted
  FROM hms.role_permissions rp JOIN hms.permissions p ON p.id = rp.permission_id
  WHERE rp.role_id = v_administrator_role_id
    AND p.code IN (SELECT code FROM referral_lifecycle_permissions_new);
  IF v_granted <> 2 THEN
    RAISE EXCEPTION 'Referral lifecycle permissions postflight failed: Administrator holds % of 2 referral lifecycle permissions', v_granted;
  END IF;

  IF EXISTS (
    SELECT id, code, name, module, description FROM referral_lifecycle_permissions_before
    EXCEPT SELECT id, code, name, module, description FROM hms.permissions
  ) OR EXISTS (
    SELECT p.code FROM hms.permissions p
    WHERE NOT EXISTS (SELECT 1 FROM referral_lifecycle_permissions_before b WHERE b.id = p.id)
      AND p.code NOT IN (SELECT code FROM referral_lifecycle_permissions_new)
  ) THEN
    RAISE EXCEPTION 'Referral lifecycle permissions postflight failed: permission catalog changes exceeded the reviewed list';
  END IF;

  IF EXISTS (
    SELECT role_id, permission_id FROM (
      SELECT role_id, permission_id FROM referral_lifecycle_role_permissions_before
      UNION
      SELECT v_administrator_role_id, p.id FROM hms.permissions p
      WHERE p.code IN (SELECT code FROM referral_lifecycle_permissions_new)
    ) expected
    EXCEPT SELECT rp.role_id, rp.permission_id FROM hms.role_permissions rp
  ) OR EXISTS (
    SELECT rp.role_id, rp.permission_id FROM hms.role_permissions rp
    EXCEPT
    SELECT role_id, permission_id FROM (
      SELECT role_id, permission_id FROM referral_lifecycle_role_permissions_before
      UNION
      SELECT v_administrator_role_id, p.id FROM hms.permissions p
      WHERE p.code IN (SELECT code FROM referral_lifecycle_permissions_new)
    ) expected
  ) THEN
    RAISE EXCEPTION 'Referral lifecycle permissions postflight failed: role-permission changes exceeded the reviewed Administrator grants';
  END IF;

  IF EXISTS (
    SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM referral_lifecycle_user_roles_before
    EXCEPT SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM hms.user_roles
  ) OR EXISTS (
    SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM hms.user_roles
    EXCEPT SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM referral_lifecycle_user_roles_before
  ) THEN
    RAISE EXCEPTION 'Referral lifecycle permissions postflight failed: user-role assignments changed';
  END IF;
END;
$$;

COMMIT;
