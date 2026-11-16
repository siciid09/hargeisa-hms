-- Grant only the implemented Imaging permissions to Hargeisa's existing admin role.
-- This does not create roles or touch user_roles, Test Hospital B, or other organizations.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  target_org CONSTANT uuid := '0e101720-386e-490a-9a64-d733420f9047';
  protected_org CONSTANT uuid := '353fd83f-995a-4fbc-97e3-9ea54170a96a';
  admin_role uuid;
  admin_count integer;
  permission_count integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM hms.organizations WHERE id=target_org AND name='Hargeisa Group Hospital') THEN
    RAISE EXCEPTION 'Refusing Radiology RBAC: Hargeisa organization identity mismatch';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM hms.organizations WHERE id=protected_org AND name='Test Hospital B') THEN
    RAISE EXCEPTION 'Refusing Radiology RBAC: Test Hospital B protection identity mismatch';
  END IF;

  SELECT count(*) INTO admin_count
  FROM hms.roles
  WHERE organization_id=target_org AND code='admin' AND name='Administrator'
    AND active=true AND is_system_role=false;
  IF admin_count <> 1 THEN RAISE EXCEPTION 'Expected exactly one active Hargeisa Administrator role; found %', admin_count; END IF;
  SELECT id INTO admin_role
  FROM hms.roles
  WHERE organization_id=target_org AND code='admin' AND name='Administrator'
    AND active=true AND is_system_role=false;

  SELECT count(*) INTO permission_count FROM hms.permissions
  WHERE code = ANY(ARRAY[
    'imaging_orders.read','imaging_orders.create','imaging_orders.update','imaging_orders.cancel','imaging_orders.schedule','imaging_orders.perform',
    'imaging_studies.read','imaging_studies.create','imaging_studies.update',
    'imaging_reports.read','imaging_reports.create','imaging_reports.update','imaging_reports.verify','imaging_reports.correct','imaging_reports.critical_notify'
  ]::text[]) AND module='imaging';
  IF permission_count <> 15 THEN RAISE EXCEPTION 'Expected the workflow migration to create all 15 Imaging permissions; found %', permission_count; END IF;

  IF EXISTS (
    SELECT 1 FROM hms.permissions
    WHERE left(code,8)='imaging_'
      AND code NOT IN (
        'imaging_orders.read','imaging_orders.create','imaging_orders.update','imaging_orders.cancel','imaging_orders.schedule','imaging_orders.perform',
        'imaging_studies.read','imaging_studies.create','imaging_studies.update',
        'imaging_reports.read','imaging_reports.create','imaging_reports.update','imaging_reports.verify','imaging_reports.correct','imaging_reports.critical_notify'
      )
  ) THEN RAISE EXCEPTION 'Unreviewed Imaging permission catalog rows exist; no assignments were changed'; END IF;

  INSERT INTO hms.role_permissions (role_id, permission_id)
  SELECT admin_role, p.id FROM hms.permissions p
  WHERE p.code IN (
    'imaging_orders.read','imaging_orders.create','imaging_orders.update','imaging_orders.cancel','imaging_orders.schedule','imaging_orders.perform',
    'imaging_studies.read','imaging_studies.create','imaging_studies.update',
    'imaging_reports.read','imaging_reports.create','imaging_reports.update','imaging_reports.verify','imaging_reports.correct','imaging_reports.critical_notify'
  ) AND p.module='imaging'
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  SELECT count(*) INTO permission_count
  FROM hms.role_permissions rp
  JOIN hms.permissions p ON p.id=rp.permission_id AND p.module='imaging'
  WHERE rp.role_id=admin_role AND left(p.code,8)='imaging_';
  IF permission_count <> 15 THEN RAISE EXCEPTION 'Hargeisa Administrator does not have exactly the 15 reviewed Imaging permissions'; END IF;
END;
$$;

COMMIT;
