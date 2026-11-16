-- Synthetic prerequisites for a clean disposable HMS install only.
-- Do not run on an existing or production database.
-- The 20261001 RBAC migration remains responsible for role_permissions.
BEGIN;

DO $$
DECLARE
  expected_codes CONSTANT text[] := ARRAY[
    'emergency_events.read', 'emergency_events.create',
    'emergency_events.update', 'emergency_events.delete',
    'triage_assessments.read', 'triage_assessments.create',
    'triage_assessments.update', 'triage_assessments.delete'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM hms.permissions WHERE code = ANY(expected_codes)) THEN
    RAISE EXCEPTION 'Clean-install RBAC prerequisite seed requires an empty canonical permission catalog';
  END IF;
  IF EXISTS (SELECT 1 FROM hms.roles WHERE code = 'admin') THEN
    RAISE EXCEPTION 'Clean-install RBAC prerequisite seed requires no existing admin role';
  END IF;
END;
$$;

INSERT INTO hms.permissions (id, code, name, module, description) VALUES
  ('00000000-0000-4000-8000-000000000001', 'emergency_events.read',   'Read Emergency Events',   'emergency_events',   'Synthetic clean-install prerequisite'),
  ('00000000-0000-4000-8000-000000000002', 'emergency_events.create', 'Create Emergency Events', 'emergency_events',   'Synthetic clean-install prerequisite'),
  ('00000000-0000-4000-8000-000000000003', 'emergency_events.update', 'Update Emergency Events', 'emergency_events',   'Synthetic clean-install prerequisite'),
  ('00000000-0000-4000-8000-000000000004', 'emergency_events.delete', 'Delete Emergency Events', 'emergency_events',   'Synthetic clean-install prerequisite'),
  ('00000000-0000-4000-8000-000000000005', 'triage_assessments.read',   'Read Triage Assessments',   'triage_assessments', 'Synthetic clean-install prerequisite'),
  ('00000000-0000-4000-8000-000000000006', 'triage_assessments.create', 'Create Triage Assessments', 'triage_assessments', 'Synthetic clean-install prerequisite'),
  ('00000000-0000-4000-8000-000000000007', 'triage_assessments.update', 'Update Triage Assessments', 'triage_assessments', 'Synthetic clean-install prerequisite'),
  ('00000000-0000-4000-8000-000000000008', 'triage_assessments.delete', 'Delete Triage Assessments', 'triage_assessments', 'Synthetic clean-install prerequisite');

INSERT INTO hms.roles (id, organization_id, code, name, description, is_system_role, active)
VALUES (
  '00000000-0000-4000-8000-000000000100',
  NULL,
  'admin',
  'Administrator',
  'Synthetic clean-install test role',
  false,
  true
);

DO $$
DECLARE
  permission_count integer;
  role_count integer;
BEGIN
  SELECT count(*) INTO permission_count
  FROM hms.permissions
  WHERE code IN (
    'emergency_events.read', 'emergency_events.create',
    'emergency_events.update', 'emergency_events.delete',
    'triage_assessments.read', 'triage_assessments.create',
    'triage_assessments.update', 'triage_assessments.delete'
  ) AND module = CASE WHEN code LIKE 'emergency_events.%' THEN 'emergency_events' ELSE 'triage_assessments' END;
  SELECT count(*) INTO role_count
  FROM hms.roles
  WHERE id = '00000000-0000-4000-8000-000000000100'
    AND organization_id IS NULL AND code = 'admin'
    AND name = 'Administrator' AND active = true;
  IF permission_count <> 8 OR role_count <> 1 THEN
    RAISE EXCEPTION 'Clean-install RBAC prerequisite seed postcondition failed';
  END IF;
END;
$$;

COMMIT;
