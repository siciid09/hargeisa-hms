-- Bed assignment (owner decisions 2026-12-01, hand test note 44).
--  1. Senior Doctor may assign and change beds. The app allows it only for patients the doctor admitted
--     or is the attending doctor of.
--  2. New role Admission Clerk: sees patients, admissions, wards, rooms and beds, and assigns beds.
-- Additive only, for Hargeisa Group Hospital: no existing grant is removed and nobody is given the role.
-- Undo: delete the two doctor pairs and the role's pairs, then deactivate the role.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF (SELECT count(*) FROM hms.organizations WHERE name = 'Hargeisa Group Hospital') <> 1 THEN
    RAISE EXCEPTION 'Bed assignment roles stopped: expected one Hargeisa Group Hospital organization';
  END IF;
  IF (SELECT count(*) FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id
      WHERE o.name = 'Hargeisa Group Hospital' AND r.code = 'doctor' AND r.active AND NOT r.is_system_role) <> 1 THEN
    RAISE EXCEPTION 'Bed assignment roles stopped: expected one active doctor role';
  END IF;
  IF EXISTS (SELECT 1 FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id
      WHERE o.name = 'Hargeisa Group Hospital' AND r.code = 'admission-clerk') THEN
    RAISE EXCEPTION 'Bed assignment roles stopped: the admission-clerk role already exists';
  END IF;
END;
$$;

INSERT INTO hms.roles (organization_id, code, name, description, is_system_role, active)
SELECT id, 'admission-clerk', 'Admission Clerk', 'Admissions list and bed assignment. No clinical records beyond the admission page.', false, true
FROM hms.organizations WHERE name = 'Hargeisa Group Hospital';

CREATE TEMP TABLE bar_grants (role_code text NOT NULL, permission_code text NOT NULL, PRIMARY KEY (role_code, permission_code)) ON COMMIT DROP;
INSERT INTO bar_grants (role_code, permission_code) VALUES
  ('doctor', 'bed_assignments.create'), ('doctor', 'bed_assignments.update'),
  ('admission-clerk', 'patients.read'), ('admission-clerk', 'admissions.read'),
  ('admission-clerk', 'facilities.read'), ('admission-clerk', 'departments.read'),
  ('admission-clerk', 'wards.read'), ('admission-clerk', 'rooms.read'), ('admission-clerk', 'beds.read'),
  ('admission-clerk', 'bed_assignments.read'), ('admission-clerk', 'bed_assignments.create'), ('admission-clerk', 'bed_assignments.update'),
  ('admission-clerk', 'notifications.read'), ('admission-clerk', 'notifications.update');

CREATE TEMP TABLE bar_before ON COMMIT DROP AS SELECT role_id, permission_id FROM hms.role_permissions;

INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM bar_grants g
JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code AND r.active AND NOT r.is_system_role
JOIN hms.permissions p ON p.code = g.permission_code
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
BEGIN
  IF (SELECT count(*) FROM bar_grants g JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
      JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code
      JOIN hms.permissions p ON p.code = g.permission_code
      JOIN hms.role_permissions rp ON rp.role_id = r.id AND rp.permission_id = p.id) <> (SELECT count(*) FROM bar_grants) THEN
    RAISE EXCEPTION 'Bed assignment roles postflight failed: not every reviewed grant is present';
  END IF;
  IF EXISTS (SELECT role_id, permission_id FROM bar_before EXCEPT SELECT role_id, permission_id FROM hms.role_permissions) THEN
    RAISE EXCEPTION 'Bed assignment roles postflight failed: an existing grant was removed';
  END IF;
  IF (SELECT count(*) FROM hms.role_permissions) - (SELECT count(*) FROM bar_before) > (SELECT count(*) FROM bar_grants) THEN
    RAISE EXCEPTION 'Bed assignment roles postflight failed: an unreviewed grant was added';
  END IF;
END;
$$;

COMMIT;
