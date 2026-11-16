-- Organization-scoped Laboratory roles and least-privilege assignments.
-- Apply only after 20260926_laboratory_workflow.sql has seeded the six
-- Laboratory permissions. This targets Hargeisa Group Hospital only.
-- It does not alter existing role rows, Administrator grants, Test Hospital B,
-- or user_roles assignments.
BEGIN;

DO $$
DECLARE
  target_organization_id CONSTANT uuid := '0e101720-386e-490a-9a64-d733420f9047';
  test_hospital_b_organization_id CONSTANT uuid := '353fd83f-995a-4fbc-97e3-9ea54170a96a';
  target_organization_count integer;
  test_hospital_b_count integer;
  senior_doctor_role_id uuid;
  technician_role_id uuid;
  verifier_role_id uuid;
  matching_role_count integer;
  matching_permission_count integer;
  matching_assignment_count integer;
  role_spec record;
BEGIN
  IF target_organization_id = test_hospital_b_organization_id THEN
    RAISE EXCEPTION 'Refusing to target the Test Hospital B organization UUID';
  END IF;

  SELECT count(*)
    INTO target_organization_count
  FROM hms.organizations
  WHERE id = target_organization_id
    AND name = 'Hargeisa Group Hospital';

  IF target_organization_count <> 1 THEN
    RAISE EXCEPTION 'Expected Hargeisa Group Hospital at the approved organization UUID; found % matching rows', target_organization_count;
  END IF;

  SELECT count(*)
    INTO test_hospital_b_count
  FROM hms.organizations
  WHERE id = test_hospital_b_organization_id
    AND name = 'Test Hospital B';

  IF test_hospital_b_count <> 1 THEN
    RAISE EXCEPTION 'Expected Test Hospital B at its protected organization UUID; found % matching rows', test_hospital_b_count;
  END IF;

  SELECT count(*)
    INTO matching_role_count
  FROM hms.roles
  WHERE organization_id = target_organization_id
    AND code = 'doctor'
    AND name = 'Senior Doctor'
    AND is_system_role = false
    AND active = true;

  IF matching_role_count <> 1 THEN
    RAISE EXCEPTION 'Expected one active organization-scoped Senior Doctor role; found %', matching_role_count;
  END IF;

  SELECT id
    INTO senior_doctor_role_id
  FROM hms.roles
  WHERE organization_id = target_organization_id
    AND code = 'doctor'
    AND name = 'Senior Doctor'
    AND is_system_role = false
    AND active = true;

  SELECT count(DISTINCT code)
    INTO matching_permission_count
  FROM hms.permissions
  WHERE code = ANY(ARRAY[
    'lab_orders.submit',
    'specimens.process',
    'specimens.reject',
    'lab_results.verify',
    'lab_results.correct',
    'lab_results.critical_notify'
  ]::text[]);

  IF matching_permission_count <> 6 THEN
    RAISE EXCEPTION 'Expected all six Laboratory permission codes; found %', matching_permission_count;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM hms.roles r
    WHERE (r.organization_id = target_organization_id OR r.organization_id IS NULL)
      AND (
        (r.code = 'laboratory-technician'
          AND (r.name <> 'Laboratory Technician' OR r.is_system_role OR NOT r.active))
        OR (r.code = 'laboratory-verifier'
          AND (r.name <> 'Laboratory Verifier' OR r.is_system_role OR NOT r.active))
        OR (lower(btrim(r.name)) = lower('Laboratory Technician')
          AND r.code <> 'laboratory-technician')
        OR (lower(btrim(r.name)) = lower('Laboratory Verifier')
          AND r.code <> 'laboratory-verifier')
      )
  ) THEN
    RAISE EXCEPTION 'A conflicting Laboratory role exists in the target organization or global scope; no role rows were changed';
  END IF;

  FOR role_spec IN
    SELECT *
    FROM (VALUES
      ('laboratory-technician'::text, 'Laboratory Technician'::text,
       'Organization-scoped role for specimen processing and rejection.'::text),
      ('laboratory-verifier'::text, 'Laboratory Verifier'::text,
       'Organization-scoped role for result verification, correction, and critical notification.'::text)
    ) AS requested_roles(code, name, description)
  LOOP
    INSERT INTO hms.roles (
      organization_id,
      code,
      name,
      description,
      is_system_role,
      active
    )
    VALUES (
      target_organization_id,
      role_spec.code,
      role_spec.name,
      role_spec.description,
      false,
      true
    )
    ON CONFLICT (organization_id, code) DO NOTHING;
  END LOOP;

  SELECT count(*)
    INTO matching_role_count
  FROM hms.roles
  WHERE organization_id = target_organization_id
    AND is_system_role = false
    AND active = true
    AND (
      (code = 'laboratory-technician' AND name = 'Laboratory Technician')
      OR (code = 'laboratory-verifier' AND name = 'Laboratory Verifier')
    );

  IF matching_role_count <> 2 THEN
    RAISE EXCEPTION 'Expected both active organization-scoped Laboratory roles; found %', matching_role_count;
  END IF;

  SELECT id
    INTO technician_role_id
  FROM hms.roles
  WHERE organization_id = target_organization_id
    AND code = 'laboratory-technician'
    AND name = 'Laboratory Technician'
    AND is_system_role = false
    AND active = true;

  SELECT id
    INTO verifier_role_id
  FROM hms.roles
  WHERE organization_id = target_organization_id
    AND code = 'laboratory-verifier'
    AND name = 'Laboratory Verifier'
    AND is_system_role = false
    AND active = true;

  IF EXISTS (
    SELECT 1
    FROM hms.role_permissions rp
    JOIN hms.permissions p ON p.id = rp.permission_id
    WHERE rp.role_id = technician_role_id
      AND p.code NOT IN ('specimens.process', 'specimens.reject')
  ) OR EXISTS (
    SELECT 1
    FROM hms.role_permissions rp
    JOIN hms.permissions p ON p.id = rp.permission_id
    WHERE rp.role_id = verifier_role_id
      AND p.code NOT IN (
        'lab_results.verify',
        'lab_results.correct',
        'lab_results.critical_notify'
      )
  ) THEN
    RAISE EXCEPTION 'A new Laboratory role has unrelated existing permissions; refusing to modify it';
  END IF;

  INSERT INTO hms.role_permissions (role_id, permission_id)
  SELECT mapping.role_id, p.id
  FROM (VALUES
    (senior_doctor_role_id, 'lab_orders.submit'::text),
    (technician_role_id, 'specimens.process'::text),
    (technician_role_id, 'specimens.reject'::text),
    (verifier_role_id, 'lab_results.verify'::text),
    (verifier_role_id, 'lab_results.correct'::text),
    (verifier_role_id, 'lab_results.critical_notify'::text)
  ) AS mapping(role_id, permission_code)
  JOIN hms.permissions p ON p.code = mapping.permission_code
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  SELECT count(*)
    INTO matching_assignment_count
  FROM (VALUES
    (senior_doctor_role_id, 'lab_orders.submit'::text),
    (technician_role_id, 'specimens.process'::text),
    (technician_role_id, 'specimens.reject'::text),
    (verifier_role_id, 'lab_results.verify'::text),
    (verifier_role_id, 'lab_results.correct'::text),
    (verifier_role_id, 'lab_results.critical_notify'::text)
  ) AS mapping(role_id, permission_code)
  JOIN hms.role_permissions rp ON rp.role_id = mapping.role_id
  JOIN hms.permissions p
    ON p.id = rp.permission_id
   AND p.code = mapping.permission_code;

  IF matching_assignment_count <> 6 THEN
    RAISE EXCEPTION 'Expected exactly the six validated Laboratory role-permission links; found %', matching_assignment_count;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM hms.roles r
    JOIN hms.role_permissions rp ON rp.role_id = r.id
    JOIN hms.permissions p ON p.id = rp.permission_id
    WHERE r.code IN ('admin', 'b-admin')
      AND p.code = ANY(ARRAY[
        'lab_orders.submit',
        'specimens.process',
        'specimens.reject',
        'lab_results.verify',
        'lab_results.correct',
        'lab_results.critical_notify'
      ]::text[])
  ) THEN
    RAISE EXCEPTION 'Administrator Laboratory assignments detected; this migration does not grant them';
  END IF;
END;
$$;

COMMIT;
