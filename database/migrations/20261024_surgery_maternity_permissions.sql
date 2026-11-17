-- Surgery and maternity permissions (owner decisions 2026-11-17).
--
-- 1. Creates the surgery.* pathway permissions (view, schedule, WHO checklist, recovery,
--    cancel) and the maternity / antenatal / labour / delivery / newborn / postnatal codes.
-- 2. Creates the surgeon, anaesthetist, theatre-nurse and obstetrician roles in the
--    Hargeisa organization (active, non-system, no users assigned).
-- 3. Grants: the surgical team runs the theatre pathway; obstetricians and midwives run the
--    maternity pathway; doctors may request surgery and view both; nurses view both and
--    may manage recovery; admin holds everything new.
-- Additive only: nothing removed, no user-role changes. 150 role-permission pairs.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE hms.organizations IN SHARE MODE;
LOCK TABLE hms.roles IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.role_permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.user_roles IN SHARE MODE;

CREATE TEMP TABLE smp_new_permissions (code text PRIMARY KEY, name text NOT NULL, module text NOT NULL, description text NOT NULL) ON COMMIT DROP;
INSERT INTO smp_new_permissions (code, name, module, description) VALUES
  ('surgery.read', 'View Surgery', 'surgery', 'View surgical requests, the theatre board and checklists.'),
  ('surgery.schedule', 'Schedule Surgery', 'surgery', 'Book theatre sessions and assign the surgical team.'),
  ('surgery.checklist', 'WHO Surgical Safety Checklist', 'surgery', 'Complete sign in, time out and sign out.'),
  ('surgery.recovery', 'Surgical Recovery', 'surgery', 'Admit to and discharge from post-operative recovery.'),
  ('surgery.cancel', 'Cancel Surgery', 'surgery', 'Cancel an operation before incision, with a reason.'),
  ('maternity.read', 'View Maternity', 'maternity', 'View pregnancies, labour, deliveries and postnatal care.'),
  ('antenatal.read', 'Read Antenatal Records', 'maternity', 'View antenatal records.'),
  ('antenatal.create', 'Register Pregnancies', 'maternity', 'Register a pregnancy (antenatal record).'),
  ('antenatal.update', 'Record Antenatal Care', 'maternity', 'Record antenatal visits and close pregnancy records.'),
  ('labor.read', 'Read Labour Records', 'maternity', 'View labour records and partographs.'),
  ('labor.create', 'Admit in Labour', 'maternity', 'Admit a woman in labour.'),
  ('labor.update', 'Record Labour Progress', 'maternity', 'Record partograph / labour progress.'),
  ('deliveries.read', 'Read Deliveries', 'maternity', 'View delivery records.'),
  ('deliveries.create', 'Record Deliveries', 'maternity', 'Record a delivery and its newborns.'),
  ('newborns.read', 'Read Newborn Records', 'maternity', 'View newborn records.'),
  ('postpartum.read', 'Read Postnatal Records', 'maternity', 'View postnatal checks.'),
  ('postpartum.create', 'Record Postnatal Checks', 'maternity', 'Record postnatal checks.'),
  ('postpartum.update', 'Discharge After Delivery', 'maternity', 'Discharge mothers after postnatal care.');

CREATE TEMP TABLE smp_new_roles (code text PRIMARY KEY, name text NOT NULL, description text NOT NULL) ON COMMIT DROP;
INSERT INTO smp_new_roles (code, name, description) VALUES
  ('surgeon', 'Surgeon', 'Requests and schedules operations, leads the WHO checklist.'),
  ('anaesthetist', 'Anaesthetist', 'Anaesthesia, WHO checklist and recovery.'),
  ('theatre-nurse', 'Theatre Nurse', 'Scrub / circulating / recovery nursing.'),
  ('obstetrician', 'Obstetrician', 'Antenatal, labour and delivery care; requests caesarean sections.');

CREATE TEMP TABLE smp_grants (role_code text NOT NULL, permission_code text NOT NULL, PRIMARY KEY (role_code, permission_code)) ON COMMIT DROP;
INSERT INTO smp_grants (role_code, permission_code) VALUES
  ('surgeon', 'patients.read'),
  ('surgeon', 'encounters.read'),
  ('surgeon', 'allergies.read'),
  ('surgeon', 'conditions.read'),
  ('surgeon', 'staff.read'),
  ('surgeon', 'notifications.read'),
  ('surgeon', 'notifications.update'),
  ('surgeon', 'incidents.create'),
  ('surgeon', 'consents.read'),
  ('surgeon', 'surgery.read'),
  ('surgeon', 'surgery.schedule'),
  ('surgeon', 'surgery.checklist'),
  ('surgeon', 'surgery.cancel'),
  ('surgeon', 'surgery_cases.create'),
  ('surgeon', 'surgery_cases.read'),
  ('surgeon', 'surgery_cases.update'),
  ('surgeon', 'consents.create'),
  ('surgeon', 'consents.withdraw'),
  ('surgeon', 'lab_results.read'),
  ('surgeon', 'imaging_reports.read'),
  ('surgeon', 'procedures.read'),
  ('surgeon', 'procedures.create'),
  ('surgeon', 'procedures.update'),
  ('surgeon', 'clinical_notes.read'),
  ('surgeon', 'clinical_notes.create'),
  ('surgeon', 'clinical_notes.update'),
  ('surgeon', 'medication_requests.read'),
  ('surgeon', 'medication_requests.create'),
  ('anaesthetist', 'patients.read'),
  ('anaesthetist', 'encounters.read'),
  ('anaesthetist', 'allergies.read'),
  ('anaesthetist', 'conditions.read'),
  ('anaesthetist', 'staff.read'),
  ('anaesthetist', 'notifications.read'),
  ('anaesthetist', 'notifications.update'),
  ('anaesthetist', 'incidents.create'),
  ('anaesthetist', 'consents.read'),
  ('anaesthetist', 'surgery.read'),
  ('anaesthetist', 'surgery.checklist'),
  ('anaesthetist', 'surgery.recovery'),
  ('anaesthetist', 'surgery.cancel'),
  ('anaesthetist', 'surgery_cases.read'),
  ('anaesthetist', 'lab_results.read'),
  ('anaesthetist', 'medication_requests.read'),
  ('anaesthetist', 'medication_requests.create'),
  ('anaesthetist', 'medication_administrations.read'),
  ('anaesthetist', 'medication_administrations.create'),
  ('anaesthetist', 'observations.read'),
  ('anaesthetist', 'observations.create'),
  ('anaesthetist', 'clinical_notes.read'),
  ('anaesthetist', 'clinical_notes.create'),
  ('theatre-nurse', 'patients.read'),
  ('theatre-nurse', 'encounters.read'),
  ('theatre-nurse', 'allergies.read'),
  ('theatre-nurse', 'conditions.read'),
  ('theatre-nurse', 'staff.read'),
  ('theatre-nurse', 'notifications.read'),
  ('theatre-nurse', 'notifications.update'),
  ('theatre-nurse', 'incidents.create'),
  ('theatre-nurse', 'consents.read'),
  ('theatre-nurse', 'surgery.read'),
  ('theatre-nurse', 'surgery.checklist'),
  ('theatre-nurse', 'surgery.recovery'),
  ('theatre-nurse', 'surgery_cases.read'),
  ('theatre-nurse', 'observations.read'),
  ('theatre-nurse', 'observations.create'),
  ('theatre-nurse', 'medication_administrations.read'),
  ('theatre-nurse', 'medication_administrations.create'),
  ('obstetrician', 'patients.read'),
  ('obstetrician', 'encounters.read'),
  ('obstetrician', 'allergies.read'),
  ('obstetrician', 'conditions.read'),
  ('obstetrician', 'staff.read'),
  ('obstetrician', 'notifications.read'),
  ('obstetrician', 'notifications.update'),
  ('obstetrician', 'incidents.create'),
  ('obstetrician', 'consents.read'),
  ('obstetrician', 'maternity.read'),
  ('obstetrician', 'antenatal.read'),
  ('obstetrician', 'antenatal.create'),
  ('obstetrician', 'antenatal.update'),
  ('obstetrician', 'labor.read'),
  ('obstetrician', 'labor.create'),
  ('obstetrician', 'labor.update'),
  ('obstetrician', 'deliveries.read'),
  ('obstetrician', 'deliveries.create'),
  ('obstetrician', 'newborns.read'),
  ('obstetrician', 'postpartum.read'),
  ('obstetrician', 'postpartum.create'),
  ('obstetrician', 'postpartum.update'),
  ('obstetrician', 'surgery.read'),
  ('obstetrician', 'surgery_cases.create'),
  ('obstetrician', 'surgery_cases.read'),
  ('obstetrician', 'consents.create'),
  ('obstetrician', 'consents.withdraw'),
  ('obstetrician', 'lab_results.read'),
  ('obstetrician', 'imaging_reports.read'),
  ('obstetrician', 'medication_requests.read'),
  ('obstetrician', 'medication_requests.create'),
  ('obstetrician', 'observations.read'),
  ('obstetrician', 'observations.create'),
  ('obstetrician', 'clinical_notes.read'),
  ('obstetrician', 'clinical_notes.create'),
  ('midwife', 'maternity.read'),
  ('midwife', 'antenatal.read'),
  ('midwife', 'antenatal.create'),
  ('midwife', 'antenatal.update'),
  ('midwife', 'labor.read'),
  ('midwife', 'labor.create'),
  ('midwife', 'labor.update'),
  ('midwife', 'deliveries.read'),
  ('midwife', 'deliveries.create'),
  ('midwife', 'newborns.read'),
  ('midwife', 'postpartum.read'),
  ('midwife', 'postpartum.create'),
  ('midwife', 'postpartum.update'),
  ('doctor', 'surgery.read'),
  ('doctor', 'surgery_cases.create'),
  ('doctor', 'surgery_cases.read'),
  ('doctor', 'maternity.read'),
  ('doctor', 'antenatal.read'),
  ('doctor', 'labor.read'),
  ('doctor', 'deliveries.read'),
  ('doctor', 'newborns.read'),
  ('doctor', 'postpartum.read'),
  ('nurse', 'surgery.read'),
  ('nurse', 'surgery.recovery'),
  ('nurse', 'surgery_cases.read'),
  ('nurse', 'maternity.read'),
  ('admin', 'surgery.read'),
  ('admin', 'surgery.schedule'),
  ('admin', 'surgery.checklist'),
  ('admin', 'surgery.recovery'),
  ('admin', 'surgery.cancel'),
  ('admin', 'maternity.read'),
  ('admin', 'antenatal.read'),
  ('admin', 'antenatal.create'),
  ('admin', 'antenatal.update'),
  ('admin', 'labor.read'),
  ('admin', 'labor.create'),
  ('admin', 'labor.update'),
  ('admin', 'deliveries.read'),
  ('admin', 'deliveries.create'),
  ('admin', 'newborns.read'),
  ('admin', 'postpartum.read'),
  ('admin', 'postpartum.create'),
  ('admin', 'postpartum.update'),
  ('admin', 'surgery_cases.create'),
  ('admin', 'surgery_cases.read'),
  ('admin', 'surgery_cases.update');

CREATE TEMP TABLE smp_permissions_before ON COMMIT DROP AS SELECT id, code, name, module, description FROM hms.permissions;
CREATE TEMP TABLE smp_role_permissions_before ON COMMIT DROP AS SELECT role_id, permission_id FROM hms.role_permissions;
CREATE TEMP TABLE smp_roles_before ON COMMIT DROP AS SELECT id, organization_id, code, name, description, is_system_role, active FROM hms.roles;
CREATE TEMP TABLE smp_user_roles_before ON COMMIT DROP AS SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM hms.user_roles;

DO $$
DECLARE
  v_count integer;
  v_problem text;
BEGIN
  SELECT count(*) INTO v_count FROM hms.organizations WHERE name = 'Hargeisa Group Hospital';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Surgery/maternity permissions stopped: expected one Hargeisa Group Hospital organization; found %', v_count;
  END IF;

  SELECT string_agg(rc, ', ') INTO v_problem FROM (
    SELECT DISTINCT g.role_code AS rc FROM smp_grants g
    WHERE g.role_code NOT IN (SELECT code FROM smp_new_roles)
      AND (SELECT count(*) FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id
           WHERE o.name = 'Hargeisa Group Hospital' AND r.code = g.role_code AND r.active AND NOT r.is_system_role) <> 1
  ) bad;
  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'Surgery/maternity permissions stopped: expected one active non-system role for: %', v_problem;
  END IF;

  SELECT string_agg(DISTINCT g.permission_code, ', ') INTO v_problem FROM smp_grants g
  WHERE g.permission_code NOT IN (SELECT code FROM smp_new_permissions)
    AND NOT EXISTS (SELECT 1 FROM hms.permissions p WHERE p.code = g.permission_code);
  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'Surgery/maternity permissions stopped: unknown permissions: %', v_problem;
  END IF;

  SELECT string_agg(n.code, ', ') INTO v_problem FROM smp_new_roles n
  JOIN hms.roles r ON r.code = n.code JOIN hms.organizations o ON o.id = r.organization_id
  WHERE o.name = 'Hargeisa Group Hospital' AND (r.is_system_role OR NOT r.active OR r.name IS DISTINCT FROM n.name);
  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'Surgery/maternity permissions stopped: conflicting existing role(s): %', v_problem;
  END IF;
END;
$$;

INSERT INTO hms.permissions (code, name, module, description)
SELECT n.code, n.name, n.module, n.description FROM smp_new_permissions n
WHERE NOT EXISTS (SELECT 1 FROM hms.permissions p WHERE p.code = n.code);

INSERT INTO hms.roles (organization_id, code, name, description, is_system_role, active)
SELECT o.id, n.code, n.name, n.description, false, true
FROM smp_new_roles n CROSS JOIN hms.organizations o
WHERE o.name = 'Hargeisa Group Hospital'
  AND NOT EXISTS (SELECT 1 FROM hms.roles r WHERE r.organization_id = o.id AND r.code = n.code);

INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM smp_grants g
JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code AND r.active AND NOT r.is_system_role
JOIN hms.permissions p ON p.code = g.permission_code
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
DECLARE
  v_expected integer;
  v_granted integer;
BEGIN
  SELECT count(*) INTO v_expected FROM smp_grants;
  SELECT count(*) INTO v_granted FROM smp_grants g
  JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
  JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code
  JOIN hms.permissions p ON p.code = g.permission_code
  JOIN hms.role_permissions rp ON rp.role_id = r.id AND rp.permission_id = p.id;
  IF v_granted <> v_expected THEN
    RAISE EXCEPTION 'Surgery/maternity permissions postflight failed: % of % grants present', v_granted, v_expected;
  END IF;

  IF EXISTS (SELECT * FROM smp_permissions_before EXCEPT SELECT id, code, name, module, description FROM hms.permissions)
  OR EXISTS (SELECT 1 FROM hms.permissions p WHERE NOT EXISTS (SELECT 1 FROM smp_permissions_before b WHERE b.id = p.id)
             AND p.code NOT IN (SELECT code FROM smp_new_permissions)) THEN
    RAISE EXCEPTION 'Surgery/maternity permissions postflight failed: permission catalog changes exceeded the reviewed list';
  END IF;

  IF EXISTS (SELECT role_id, permission_id FROM smp_role_permissions_before EXCEPT SELECT role_id, permission_id FROM hms.role_permissions) THEN
    RAISE EXCEPTION 'Surgery/maternity permissions postflight failed: an existing grant was removed';
  END IF;
  IF EXISTS (
    (SELECT role_id, permission_id FROM hms.role_permissions EXCEPT SELECT role_id, permission_id FROM smp_role_permissions_before)
    EXCEPT SELECT r.id, p.id FROM smp_grants g
      JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
      JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code
      JOIN hms.permissions p ON p.code = g.permission_code
  ) THEN
    RAISE EXCEPTION 'Surgery/maternity permissions postflight failed: grants outside the reviewed list were added';
  END IF;

  IF EXISTS (SELECT * FROM smp_roles_before EXCEPT SELECT id, organization_id, code, name, description, is_system_role, active FROM hms.roles)
  OR EXISTS (SELECT 1 FROM hms.roles r WHERE NOT EXISTS (SELECT 1 FROM smp_roles_before b WHERE b.id = r.id) AND r.code NOT IN (SELECT code FROM smp_new_roles)) THEN
    RAISE EXCEPTION 'Surgery/maternity permissions postflight failed: unexpected role change';
  END IF;

  IF EXISTS (SELECT * FROM smp_user_roles_before EXCEPT SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM hms.user_roles)
  OR EXISTS (SELECT id, user_id, role_id, facility_id, department_id, active, starts_at, ends_at FROM hms.user_roles EXCEPT SELECT * FROM smp_user_roles_before) THEN
    RAISE EXCEPTION 'Surgery/maternity permissions postflight failed: user-role assignments changed';
  END IF;
END;
$$;

COMMIT;
