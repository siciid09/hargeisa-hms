-- Lab roles can read the facility list (owner decision 2026-11-25): Blood Bank asks which facility when
-- registering donors, units and issues. Read-only. Additive only: role-permission pairs for Hargeisa Group Hospital.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TEMP TABLE lfr_grants (role_code text NOT NULL, permission_code text NOT NULL, PRIMARY KEY (role_code, permission_code)) ON COMMIT DROP;
INSERT INTO lfr_grants (role_code, permission_code) VALUES
  ('laboratory-technician', 'facilities.read'), ('laboratory-verifier', 'facilities.read');

CREATE TEMP TABLE lfr_before ON COMMIT DROP AS SELECT role_id, permission_id FROM hms.role_permissions;

DO $$
DECLARE v_problem text;
BEGIN
  IF (SELECT count(*) FROM hms.organizations WHERE name = 'Hargeisa Group Hospital') <> 1 THEN
    RAISE EXCEPTION 'Lab facility grant stopped: expected one Hargeisa Group Hospital organization';
  END IF;
  SELECT string_agg(DISTINCT g.role_code, ', ') INTO v_problem FROM lfr_grants g
  WHERE (SELECT count(*) FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id
         WHERE o.name = 'Hargeisa Group Hospital' AND r.code = g.role_code AND r.active AND NOT r.is_system_role) <> 1;
  IF v_problem IS NOT NULL THEN RAISE EXCEPTION 'Lab facility grant stopped: expected one active non-system role for: %', v_problem; END IF;
  SELECT string_agg(DISTINCT g.permission_code, ', ') INTO v_problem FROM lfr_grants g
  WHERE NOT EXISTS (SELECT 1 FROM hms.permissions p WHERE p.code = g.permission_code);
  IF v_problem IS NOT NULL THEN RAISE EXCEPTION 'Lab facility grant stopped: unknown permissions: %', v_problem; END IF;
END;
$$;

INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM lfr_grants g
JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code AND r.active AND NOT r.is_system_role
JOIN hms.permissions p ON p.code = g.permission_code
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
BEGIN
  IF (SELECT count(*) FROM lfr_grants g
      JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
      JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code
      JOIN hms.permissions p ON p.code = g.permission_code
      JOIN hms.role_permissions rp ON rp.role_id = r.id AND rp.permission_id = p.id) <> (SELECT count(*) FROM lfr_grants) THEN
    RAISE EXCEPTION 'Lab facility grant postflight failed: not every reviewed grant is present';
  END IF;
  IF EXISTS (SELECT role_id, permission_id FROM lfr_before EXCEPT SELECT role_id, permission_id FROM hms.role_permissions) THEN
    RAISE EXCEPTION 'Lab facility grant postflight failed: an existing grant was removed';
  END IF;
  IF EXISTS (
    (SELECT role_id, permission_id FROM hms.role_permissions EXCEPT SELECT role_id, permission_id FROM lfr_before)
    EXCEPT SELECT r.id, p.id FROM lfr_grants g
      JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
      JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code
      JOIN hms.permissions p ON p.code = g.permission_code
  ) THEN
    RAISE EXCEPTION 'Lab facility grant postflight failed: grants outside the reviewed list were added';
  END IF;
END;
$$;

COMMIT;
