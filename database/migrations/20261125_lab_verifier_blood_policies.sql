-- Blood bank rule approval for the laboratory verifier (owner decision 2026-11-22).
-- The blood bank's screening, expiry and emergency-issue rules must be approved by the
-- laboratory head; the hospital has no separate "lab head" role, so the laboratory-verifier role
-- receives blood_policies.read (see the rules) and blood_policies.manage (edit and approve them).
-- Additive only: 2 role-permission pairs for Hargeisa Group Hospital. Nothing removed.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TEMP TABLE lvb_grants (role_code text NOT NULL, permission_code text NOT NULL, PRIMARY KEY (role_code, permission_code)) ON COMMIT DROP;
INSERT INTO lvb_grants (role_code, permission_code) VALUES
  ('laboratory-verifier', 'blood_policies.read'),
  ('laboratory-verifier', 'blood_policies.manage');

CREATE TEMP TABLE lvb_before ON COMMIT DROP AS SELECT role_id, permission_id FROM hms.role_permissions;

DO $$
DECLARE v_problem text;
BEGIN
  IF (SELECT count(*) FROM hms.organizations WHERE name = 'Hargeisa Group Hospital') <> 1 THEN
    RAISE EXCEPTION 'Blood policy grant stopped: expected one Hargeisa Group Hospital organization';
  END IF;
  SELECT string_agg(DISTINCT g.role_code, ', ') INTO v_problem FROM lvb_grants g
  WHERE (SELECT count(*) FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id
         WHERE o.name = 'Hargeisa Group Hospital' AND r.code = g.role_code AND r.active AND NOT r.is_system_role) <> 1;
  IF v_problem IS NOT NULL THEN RAISE EXCEPTION 'Blood policy grant stopped: expected one active non-system role for: %', v_problem; END IF;
  SELECT string_agg(DISTINCT g.permission_code, ', ') INTO v_problem FROM lvb_grants g
  WHERE NOT EXISTS (SELECT 1 FROM hms.permissions p WHERE p.code = g.permission_code);
  IF v_problem IS NOT NULL THEN RAISE EXCEPTION 'Blood policy grant stopped: unknown permissions: %', v_problem; END IF;
END;
$$;

INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM lvb_grants g
JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code AND r.active AND NOT r.is_system_role
JOIN hms.permissions p ON p.code = g.permission_code
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
BEGIN
  IF (SELECT count(*) FROM lvb_grants g
      JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
      JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code
      JOIN hms.permissions p ON p.code = g.permission_code
      JOIN hms.role_permissions rp ON rp.role_id = r.id AND rp.permission_id = p.id) <> 2 THEN
    RAISE EXCEPTION 'Blood policy grant postflight failed: not every grant is present';
  END IF;
  IF EXISTS (SELECT role_id, permission_id FROM lvb_before EXCEPT SELECT role_id, permission_id FROM hms.role_permissions) THEN
    RAISE EXCEPTION 'Blood policy grant postflight failed: an existing grant was removed';
  END IF;
  IF (SELECT count(*) FROM (SELECT role_id, permission_id FROM hms.role_permissions EXCEPT SELECT role_id, permission_id FROM lvb_before) added) > 2 THEN
    RAISE EXCEPTION 'Blood policy grant postflight failed: more grants than reviewed were added';
  END IF;
END;
$$;

COMMIT;
