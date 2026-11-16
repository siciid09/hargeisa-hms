-- Dedicated Nursing RBAC assignment migration.
-- Never run before disposable verification, a reviewed preflight, and explicit deployment approval.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE hms.role_permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.user_roles IN SHARE MODE;

CREATE TEMP TABLE nursing_role_permissions_before
ON COMMIT DROP AS
SELECT r.id AS role_id,
       md5(COALESCE(string_agg(p.code, ',' ORDER BY p.code), '')) AS permission_fingerprint
FROM hms.roles r
LEFT JOIN hms.role_permissions rp ON rp.role_id=r.id
LEFT JOIN hms.permissions p ON p.id=rp.permission_id
GROUP BY r.id;

CREATE TEMP TABLE nursing_user_roles_before
ON COMMIT DROP AS
SELECT md5(COALESCE(string_agg(
  concat_ws(':', ur.id::text, ur.user_id::text, ur.role_id::text,
            COALESCE(ur.facility_id::text,''), COALESCE(ur.department_id::text,''),
            ur.active::text, COALESCE(ur.starts_at::text,''), COALESCE(ur.ends_at::text,'')),
  '|' ORDER BY ur.id
), '')) AS fingerprint
FROM hms.user_roles ur;

DO $$
DECLARE
  hgh_id uuid;
  test_b_id uuid;
  test_id uuid;
  admin_role_id uuid;
  doctor_role_id uuid;
  nurse_role_id uuid;
  role_count integer;
  expected_permission_count integer;
BEGIN
  IF (SELECT count(*) FROM hms.organizations WHERE name='Hargeisa Group Hospital') <> 1
     OR (SELECT count(*) FROM hms.organizations WHERE name='Test Hospital B') <> 1
     OR (SELECT count(*) FROM hms.organizations WHERE name='Test Hospital') <> 1 THEN
    RAISE EXCEPTION 'Nursing RBAC stopped: expected organization names are missing or ambiguous';
  END IF;
  SELECT id INTO hgh_id FROM hms.organizations WHERE name='Hargeisa Group Hospital';
  SELECT id INTO test_b_id FROM hms.organizations WHERE name='Test Hospital B';
  SELECT id INTO test_id FROM hms.organizations WHERE name='Test Hospital';

  SELECT count(*) INTO role_count
  FROM hms.roles
  WHERE organization_id=hgh_id AND name='Administrator' AND active=true;
  IF role_count <> 1 THEN RAISE EXCEPTION 'Nursing RBAC stopped: expected one active Hargeisa Administrator'; END IF;
  SELECT id INTO admin_role_id FROM hms.roles
  WHERE organization_id=hgh_id AND name='Administrator' AND active=true;

  SELECT count(*) INTO role_count
  FROM hms.roles
  WHERE organization_id=hgh_id AND name='Senior Doctor' AND active=true;
  IF role_count <> 1 THEN RAISE EXCEPTION 'Nursing RBAC stopped: expected one active Hargeisa Senior Doctor'; END IF;
  SELECT id INTO doctor_role_id FROM hms.roles
  WHERE organization_id=hgh_id AND name='Senior Doctor' AND active=true;

  IF EXISTS (
    SELECT 1 FROM hms.roles
    WHERE organization_id=hgh_id
      AND (lower(btrim(name))='nurse' OR lower(btrim(code))='nurse')
      AND (name<>'Nurse' OR code<>'nurse' OR is_system_role OR NOT active)
  ) THEN
    RAISE EXCEPTION 'Nursing RBAC stopped: a conflicting Hargeisa Nurse role exists';
  END IF;

  INSERT INTO hms.roles (organization_id, code, name, description, is_system_role, active)
  VALUES (hgh_id, 'nurse', 'Nurse', 'Organization-scoped Nursing clinical role.', false, true)
  ON CONFLICT (organization_id, code) DO NOTHING;

  SELECT count(*) INTO role_count
  FROM hms.roles
  WHERE organization_id=hgh_id AND code='nurse' AND name='Nurse' AND active=true AND NOT is_system_role;
  IF role_count <> 1 THEN RAISE EXCEPTION 'Nursing RBAC stopped: Hargeisa Nurse role could not be reconciled'; END IF;
  SELECT id INTO nurse_role_id FROM hms.roles
  WHERE organization_id=hgh_id AND code='nurse' AND name='Nurse' AND active=true AND NOT is_system_role;

  IF EXISTS (
    SELECT 1 FROM hms.role_permissions rp
    JOIN hms.permissions p ON p.id=rp.permission_id
    WHERE rp.role_id=nurse_role_id
      AND p.code IN ('nursing_assessments.delete','nursing_tasks.delete','clinical_handovers.delete',
                     'observations.delete','care_plans.delete','care_plan_goals.delete')
  ) THEN
    RAISE EXCEPTION 'Nursing RBAC stopped: Hargeisa Nurse role has destructive clinical delete permissions';
  END IF;

  SELECT count(*) INTO expected_permission_count
  FROM hms.permissions
  WHERE code = ANY(ARRAY[
    'nursing_workspace.read',
    'nursing_assessments.read','nursing_assessments.create','nursing_assessments.update','nursing_assessments.correct',
    'nursing_tasks.read','nursing_tasks.create','nursing_tasks.update','nursing_tasks.assign',
    'observations.read','observations.create','observations.update','observations.correct',
    'care_plans.read','care_plans.create','care_plans.update','care_plans.correct',
    'care_plan_goals.read','care_plan_goals.create','care_plan_goals.update',
    'medication_administrations.read','medication_administrations.create','medication_administrations.update','medication_administrations.correct',
    'clinical_handovers.read','clinical_handovers.create','clinical_handovers.update','clinical_handovers.acknowledge',
    'transfer_handovers.read','transfer_handovers.create','transfer_handovers.update',
    'nursing_notes.read','nursing_notes.create','nursing_notes.update','nursing_notes.finalize','nursing_notes.correct',
    'intake_output.read','intake_output.create','intake_output.correct',
    'wounds.read','wounds.create','wounds.correct'
  ]::text[]);
  IF expected_permission_count <> 42 THEN
    RAISE EXCEPTION 'Nursing RBAC stopped: permission catalog is incomplete; found % of 42 codes', expected_permission_count;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM hms.roles r
    JOIN hms.role_permissions rp ON rp.role_id=r.id
    JOIN hms.permissions p ON p.id=rp.permission_id
    WHERE r.organization_id=hgh_id
      AND r.name IN ('Laboratory Technician','Laboratory Verifier')
      AND p.code = ANY(ARRAY[
        'nursing_assessments.create','nursing_assessments.update','nursing_assessments.correct',
        'nursing_tasks.create','nursing_tasks.update','nursing_tasks.assign',
        'observations.create','observations.update','observations.correct',
        'care_plans.create','care_plans.update','care_plans.correct',
        'medication_administrations.create','medication_administrations.update','medication_administrations.correct',
        'clinical_handovers.create','clinical_handovers.update','clinical_handovers.acknowledge',
        'nursing_notes.create','nursing_notes.update','nursing_notes.finalize','nursing_notes.correct',
        'intake_output.create','intake_output.correct','wounds.create','wounds.correct'
      ]::text[])
  ) THEN
    RAISE EXCEPTION 'Nursing RBAC stopped: Laboratory role already has a Nursing mutation permission';
  END IF;
END;
$$;

-- Hargeisa Administrator: all non-destructive Nursing actions; clinical history is corrected, never deleted.
INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM hms.roles r
JOIN hms.permissions p ON p.code = ANY(ARRAY[
  'nursing_workspace.read',
  'nursing_assessments.read','nursing_assessments.create','nursing_assessments.update','nursing_assessments.correct',
  'nursing_tasks.read','nursing_tasks.create','nursing_tasks.update','nursing_tasks.assign',
  'observations.read','observations.create','observations.update','observations.correct',
  'care_plans.read','care_plans.create','care_plans.update','care_plans.correct',
  'care_plan_goals.read','care_plan_goals.create','care_plan_goals.update',
  'medication_administrations.read','medication_administrations.create','medication_administrations.update','medication_administrations.correct',
  'clinical_handovers.read','clinical_handovers.create','clinical_handovers.update','clinical_handovers.acknowledge',
  'transfer_handovers.read','transfer_handovers.create','transfer_handovers.update',
  'nursing_notes.read','nursing_notes.create','nursing_notes.update','nursing_notes.finalize','nursing_notes.correct',
  'intake_output.read','intake_output.create','intake_output.correct',
  'wounds.read','wounds.create','wounds.correct'
]::text[])
WHERE r.organization_id=(SELECT id FROM hms.organizations WHERE name='Hargeisa Group Hospital')
  AND r.name='Administrator' AND r.active=true
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- Nurse: core Nursing work; no destructive delete or Pharmacy catalog/order/dispense access.
INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM hms.roles r
JOIN hms.permissions p ON p.code = ANY(ARRAY[
  'nursing_workspace.read',
  'nursing_assessments.read','nursing_assessments.create','nursing_assessments.update','nursing_assessments.correct',
  'nursing_tasks.read','nursing_tasks.create','nursing_tasks.update','nursing_tasks.assign',
  'observations.read','observations.create','observations.update','observations.correct',
  'care_plans.read','care_plans.create','care_plans.update','care_plans.correct',
  'care_plan_goals.read','care_plan_goals.create','care_plan_goals.update',
  'medication_administrations.read','medication_administrations.create','medication_administrations.correct',
  'clinical_handovers.read','clinical_handovers.create','clinical_handovers.update','clinical_handovers.acknowledge',
  'transfer_handovers.read','transfer_handovers.create','transfer_handovers.update',
  'nursing_notes.read','nursing_notes.create','nursing_notes.update','nursing_notes.finalize','nursing_notes.correct',
  'intake_output.read','intake_output.create','intake_output.correct',
  'wounds.read','wounds.create','wounds.correct'
]::text[])
WHERE r.organization_id=(SELECT id FROM hms.organizations WHERE name='Hargeisa Group Hospital')
  AND r.code='nurse' AND r.active=true
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- Senior Doctor: read chart context and collaborate on the shared plan only.
INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM hms.roles r
JOIN hms.permissions p ON p.code = ANY(ARRAY[
  'nursing_workspace.read',
  'nursing_assessments.read','nursing_tasks.read','observations.read',
  'care_plans.read','care_plans.update','care_plan_goals.read','care_plan_goals.update',
  'medication_administrations.read','clinical_handovers.read','transfer_handovers.read',
  'nursing_notes.read','intake_output.read','wounds.read'
]::text[])
WHERE r.organization_id=(SELECT id FROM hms.organizations WHERE name='Hargeisa Group Hospital')
  AND r.name='Senior Doctor' AND r.active=true
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
DECLARE
  hgh_id uuid;
  admin_role_id uuid;
  nurse_role_id uuid;
  doctor_role_id uuid;
  expected integer;
BEGIN
  SELECT id INTO hgh_id FROM hms.organizations WHERE name='Hargeisa Group Hospital';
  SELECT id INTO admin_role_id FROM hms.roles WHERE organization_id=hgh_id AND name='Administrator' AND active=true;
  SELECT id INTO nurse_role_id FROM hms.roles WHERE organization_id=hgh_id AND code='nurse' AND active=true;
  SELECT id INTO doctor_role_id FROM hms.roles WHERE organization_id=hgh_id AND name='Senior Doctor' AND active=true;

  SELECT count(*) INTO expected FROM hms.role_permissions rp JOIN hms.permissions p ON p.id=rp.permission_id
  WHERE rp.role_id=admin_role_id AND p.code = ANY(ARRAY[
    'nursing_workspace.read',
    'nursing_assessments.read','nursing_assessments.create','nursing_assessments.update','nursing_assessments.correct',
    'nursing_tasks.read','nursing_tasks.create','nursing_tasks.update','nursing_tasks.assign',
    'observations.read','observations.create','observations.update','observations.correct',
    'care_plans.read','care_plans.create','care_plans.update','care_plans.correct',
    'care_plan_goals.read','care_plan_goals.create','care_plan_goals.update',
    'medication_administrations.read','medication_administrations.create','medication_administrations.update','medication_administrations.correct',
    'clinical_handovers.read','clinical_handovers.create','clinical_handovers.update','clinical_handovers.acknowledge',
    'transfer_handovers.read','transfer_handovers.create','transfer_handovers.update',
    'nursing_notes.read','nursing_notes.create','nursing_notes.update','nursing_notes.finalize','nursing_notes.correct',
    'intake_output.read','intake_output.create','intake_output.correct',
    'wounds.read','wounds.create','wounds.correct'
  ]::text[]);
  IF expected <> 42 THEN RAISE EXCEPTION 'Nursing RBAC postflight failed: Hargeisa Administrator has % of 42 reviewed actions', expected; END IF;

  IF EXISTS (
    SELECT 1 FROM hms.roles r
    JOIN hms.role_permissions rp ON rp.role_id=r.id
    JOIN hms.permissions p ON p.id=rp.permission_id
    WHERE r.organization_id=hgh_id
      AND r.name IN ('Laboratory Technician','Laboratory Verifier')
      AND p.code = ANY(ARRAY[
        'nursing_assessments.create','nursing_assessments.update','nursing_assessments.correct',
        'nursing_tasks.create','nursing_tasks.update','nursing_tasks.assign',
        'observations.create','observations.update','observations.correct',
        'care_plans.create','care_plans.update','care_plans.correct',
        'medication_administrations.create','medication_administrations.update','medication_administrations.correct',
        'clinical_handovers.create','clinical_handovers.update','clinical_handovers.acknowledge',
        'nursing_notes.create','nursing_notes.update','nursing_notes.finalize','nursing_notes.correct',
        'intake_output.create','intake_output.correct','wounds.create','wounds.correct'
      ]::text[])
  ) THEN RAISE EXCEPTION 'Nursing RBAC postflight found a Laboratory mutation grant'; END IF;

  IF EXISTS (
    SELECT 1
    FROM nursing_role_permissions_before b
    JOIN hms.roles r ON r.id=b.role_id
    LEFT JOIN LATERAL (
      SELECT md5(COALESCE(string_agg(p.code, ',' ORDER BY p.code), '')) AS permission_fingerprint
      FROM hms.role_permissions rp JOIN hms.permissions p ON p.id=rp.permission_id
      WHERE rp.role_id=r.id
    ) a ON true
    WHERE r.id NOT IN (admin_role_id,nurse_role_id,doctor_role_id)
      AND b.permission_fingerprint<>a.permission_fingerprint
  ) THEN RAISE EXCEPTION 'Nursing RBAC postflight found an unrelated role permission fingerprint change'; END IF;

  IF (SELECT fingerprint FROM nursing_user_roles_before)
     <> (SELECT md5(COALESCE(string_agg(
       concat_ws(':', ur.id::text, ur.user_id::text, ur.role_id::text,
                 COALESCE(ur.facility_id::text,''), COALESCE(ur.department_id::text,''),
                 ur.active::text, COALESCE(ur.starts_at::text,''), COALESCE(ur.ends_at::text,'')),
       '|' ORDER BY ur.id
     ), '')) FROM hms.user_roles ur) THEN
    RAISE EXCEPTION 'Nursing RBAC postflight found an unexpected user-role assignment change';
  END IF;
END;
$$;

COMMIT;
