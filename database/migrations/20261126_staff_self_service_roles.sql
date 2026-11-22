-- Staff self-service and department-head management (owner decisions 2026-11-22).
--
-- 1. Every staff role: request and cancel their OWN leave, clock in/out of their OWN shifts and ask
--    for a correction of their OWN attendance (the service already refuses other people's records).
--    Viewing their own schedule uses /api/v1/me/schedule, which needs no extra permission.
-- 2. Department head: manage shifts, approve/reject leave, review attendance corrections, edit
--    doctors' weekly clinic hours, and read appointments. (Doctors only view their own hours.)
-- 3. Obstetrician and surgeon: appointments (antenatal / surgical clinics); surgeon: My Queue.
-- 4. Cashier: find patients when taking a payment.
-- Additive only: role-permission pairs for Hargeisa Group Hospital. Nothing removed.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TEMP TABLE ssr_grants (role_code text NOT NULL, permission_code text NOT NULL, PRIMARY KEY (role_code, permission_code)) ON COMMIT DROP;

INSERT INTO ssr_grants (role_code, permission_code)
SELECT r.code, p.code
FROM unnest(ARRAY['anaesthetist','billing-officer','cashier','department-head','doctor','finance-manager','laboratory-technician',
  'laboratory-verifier','midwife','nurse','obstetrician','pharmacist','quality-officer','radiology','receptionist','surgeon','theatre-nurse']) AS r(code)
CROSS JOIN unnest(ARRAY['leave_requests.create','leave_requests.cancel','attendance.clock','attendance.correction_request']) AS p(code);

INSERT INTO ssr_grants (role_code, permission_code) VALUES
  ('department-head', 'staff_scheduling.read'), ('department-head', 'staff_scheduling.create'), ('department-head', 'staff_scheduling.assign'),
  ('department-head', 'staff_scheduling.update'), ('department-head', 'staff_scheduling.cancel'),
  ('department-head', 'attendance.read'), ('department-head', 'attendance.correction_review'),
  ('department-head', 'leave_requests.read'), ('department-head', 'leave_requests.review'), ('department-head', 'leave_requests.approve'), ('department-head', 'leave_requests.reject'),
  ('department-head', 'provider_schedules.read'), ('department-head', 'provider_schedules.create'), ('department-head', 'provider_schedules.update'),
  ('department-head', 'appointments.read'),
  ('obstetrician', 'appointments.read'),
  ('surgeon', 'appointments.read'), ('surgeon', 'queues.read'), ('surgeon', 'queue_entries.read'), ('surgeon', 'queue_entries.create'), ('surgeon', 'queue_entries.update'),
  ('cashier', 'patients.read');

CREATE TEMP TABLE ssr_before ON COMMIT DROP AS SELECT role_id, permission_id FROM hms.role_permissions;

DO $$
DECLARE v_problem text;
BEGIN
  IF (SELECT count(*) FROM hms.organizations WHERE name = 'Hargeisa Group Hospital') <> 1 THEN
    RAISE EXCEPTION 'Self-service grant stopped: expected one Hargeisa Group Hospital organization';
  END IF;
  SELECT string_agg(DISTINCT g.role_code, ', ') INTO v_problem FROM ssr_grants g
  WHERE (SELECT count(*) FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id
         WHERE o.name = 'Hargeisa Group Hospital' AND r.code = g.role_code AND r.active AND NOT r.is_system_role) <> 1;
  IF v_problem IS NOT NULL THEN RAISE EXCEPTION 'Self-service grant stopped: expected one active non-system role for: %', v_problem; END IF;
  SELECT string_agg(DISTINCT g.permission_code, ', ') INTO v_problem FROM ssr_grants g
  WHERE NOT EXISTS (SELECT 1 FROM hms.permissions p WHERE p.code = g.permission_code);
  IF v_problem IS NOT NULL THEN RAISE EXCEPTION 'Self-service grant stopped: unknown permissions: %', v_problem; END IF;
END;
$$;

INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM ssr_grants g
JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code AND r.active AND NOT r.is_system_role
JOIN hms.permissions p ON p.code = g.permission_code
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
BEGIN
  IF (SELECT count(*) FROM ssr_grants g
      JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
      JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code
      JOIN hms.permissions p ON p.code = g.permission_code
      JOIN hms.role_permissions rp ON rp.role_id = r.id AND rp.permission_id = p.id) <> (SELECT count(*) FROM ssr_grants) THEN
    RAISE EXCEPTION 'Self-service grant postflight failed: not every reviewed grant is present';
  END IF;
  IF EXISTS (SELECT role_id, permission_id FROM ssr_before EXCEPT SELECT role_id, permission_id FROM hms.role_permissions) THEN
    RAISE EXCEPTION 'Self-service grant postflight failed: an existing grant was removed';
  END IF;
  IF EXISTS (
    (SELECT role_id, permission_id FROM hms.role_permissions EXCEPT SELECT role_id, permission_id FROM ssr_before)
    EXCEPT SELECT r.id, p.id FROM ssr_grants g
      JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
      JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code
      JOIN hms.permissions p ON p.code = g.permission_code
  ) THEN
    RAISE EXCEPTION 'Self-service grant postflight failed: grants outside the reviewed list were added';
  END IF;
END;
$$;

COMMIT;
