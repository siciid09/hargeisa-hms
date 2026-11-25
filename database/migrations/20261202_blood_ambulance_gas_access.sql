-- Blood Bank, Ambulance and Medical Gas access (owner decisions 2026-11-25).
--
-- New permissions:
--   ambulance.trip           driver work only: trip milestones and times, handovers, fuel/odometer, daily and
--                            equipment checks (not dispatch, requests, crew or the ambulance record).
--   medical_gas.report_fault report a gas fault or alarm only.
-- New roles (Hargeisa Group Hospital): transport-driver "Driver / Transport",
--   facilities-maintenance "Facilities / Maintenance".
-- Grants:
--   Blood Bank  lab technician + lab verifier: donors, donations, screening, ABO/Rh, stock (view, add, review,
--               quarantine, release, reserve), crossmatch, reservations, issue/return, see requests,
--               traceability; lab verifier also approves/rejects requests and may issue in an emergency.
--               doctor: view stock and transfusions (requests already granted).
--               nurse: bedside check, start/monitor/complete transfusions, receive issued blood, reactions.
--               Kept with admin only: dispose/expire units, delete donors/donations, close reactions, policies.
--   Ambulance   reception + nurse: view, create, update (requests and dispatch). Driver: view + ambulance.trip.
--   Medical Gas doctor + nurse: view + report a fault. Facilities / Maintenance: view, setup, record,
--               inspections, acknowledge/close faults, approve setup steps.
--   Admin keeps everything: also gets the two new permissions.
--   Both new roles: staff self-service (own leave, clock in/out, attendance correction), facilities.read;
--   facilities-maintenance also locations.read (cylinder locations).
-- Additive only. Nothing removed.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF (SELECT count(*) FROM hms.organizations WHERE name = 'Hargeisa Group Hospital') <> 1 THEN
    RAISE EXCEPTION 'Access migration stopped: expected one Hargeisa Group Hospital organization';
  END IF;
END;
$$;

INSERT INTO hms.permissions (code, name, module, description) VALUES
  ('ambulance.trip', 'Record ambulance trips', 'ambulance', 'Driver work: trip times and milestones, handovers, fuel/odometer, daily and equipment checks. Not dispatch.'),
  ('medical_gas.report_fault', 'Report a medical gas fault', 'medical_gas', 'Report a gas fault or alarm only.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO hms.roles (organization_id, code, name, description, is_system_role, active)
SELECT o.id, v.code, v.name, v.description, false, true
FROM hms.organizations o
CROSS JOIN (VALUES
  ('transport-driver', 'Driver / Transport', 'Ambulance drivers: trips, times, fuel and daily checks.'),
  ('facilities-maintenance', 'Facilities / Maintenance', 'Facilities and maintenance staff: medical gas setup, inspections and faults.')
) AS v(code, name, description)
WHERE o.name = 'Hargeisa Group Hospital'
  AND NOT EXISTS (SELECT 1 FROM hms.roles r WHERE r.organization_id = o.id AND r.code = v.code);

CREATE TEMP TABLE acc_grants (role_code text NOT NULL, permission_code text NOT NULL, PRIMARY KEY (role_code, permission_code)) ON COMMIT DROP;

INSERT INTO acc_grants (role_code, permission_code)
SELECT r.code, p.code
FROM unnest(ARRAY['laboratory-technician','laboratory-verifier']) AS r(code)
CROSS JOIN unnest(ARRAY[
  'blood_donors.create','blood_donors.read','blood_donors.update',
  'blood_donations.create','blood_donations.read','blood_donations.update',
  'blood_screening.create','blood_screening.read','blood_screening.qualify',
  'blood_grouping.read','blood_grouping.record',
  'blood_units.read','blood_units.create','blood_units.update','blood_units.review','blood_units.quarantine','blood_units.release','blood_units.reserve',
  'blood_crossmatches.create','blood_crossmatches.read','blood_crossmatches.update',
  'blood_reservations.create','blood_reservations.read','blood_reservations.release',
  'blood_issues.create','blood_issues.read','blood_issues.update','blood_issues.return',
  'blood_requests.read','blood_traceability.read','blood_transfusions.read','blood_reactions.read'
]) AS p(code);

INSERT INTO acc_grants (role_code, permission_code) VALUES
  ('laboratory-verifier', 'blood_requests.approve'), ('laboratory-verifier', 'blood_requests.reject'), ('laboratory-verifier', 'blood_issues.emergency'),
  ('doctor', 'blood_units.read'), ('doctor', 'blood_transfusions.read'),
  ('nurse', 'blood_transfusions.read'), ('nurse', 'blood_transfusions.create'), ('nurse', 'blood_transfusions.start'),
  ('nurse', 'blood_transfusions.update'), ('nurse', 'blood_transfusions.complete'),
  ('nurse', 'blood_issues.read'), ('nurse', 'blood_issues.receive'), ('nurse', 'blood_requests.read'), ('nurse', 'blood_reactions.update'),
  ('receptionist', 'ambulance.read'), ('receptionist', 'ambulance.create'), ('receptionist', 'ambulance.update'),
  ('nurse', 'ambulance.read'), ('nurse', 'ambulance.create'), ('nurse', 'ambulance.update'),
  ('transport-driver', 'ambulance.read'), ('transport-driver', 'ambulance.trip'), ('transport-driver', 'facilities.read'),
  ('admin', 'ambulance.trip'), ('admin', 'medical_gas.report_fault'),
  ('doctor', 'medical_gas.read'), ('doctor', 'medical_gas.report_fault'),
  ('nurse', 'medical_gas.read'), ('nurse', 'medical_gas.report_fault'),
  ('facilities-maintenance', 'medical_gas.read'), ('facilities-maintenance', 'medical_gas.configure'), ('facilities-maintenance', 'medical_gas.record'),
  ('facilities-maintenance', 'medical_gas.inspect'), ('facilities-maintenance', 'medical_gas.acknowledge'), ('facilities-maintenance', 'medical_gas.approve'),
  ('facilities-maintenance', 'facilities.read'), ('facilities-maintenance', 'locations.read');

INSERT INTO acc_grants (role_code, permission_code)
SELECT r.code, p.code
FROM unnest(ARRAY['transport-driver','facilities-maintenance']) AS r(code)
CROSS JOIN unnest(ARRAY['leave_requests.create','leave_requests.cancel','attendance.clock','attendance.correction_request']) AS p(code)
ON CONFLICT DO NOTHING;

CREATE TEMP TABLE acc_before ON COMMIT DROP AS SELECT role_id, permission_id FROM hms.role_permissions;

DO $$
DECLARE v_problem text;
BEGIN
  SELECT string_agg(DISTINCT g.role_code, ', ') INTO v_problem FROM acc_grants g
  WHERE (SELECT count(*) FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id
         WHERE o.name = 'Hargeisa Group Hospital' AND r.code = g.role_code AND r.active AND NOT r.is_system_role) <> 1;
  IF v_problem IS NOT NULL THEN RAISE EXCEPTION 'Access migration stopped: expected one active non-system role for: %', v_problem; END IF;
  SELECT string_agg(DISTINCT g.permission_code, ', ') INTO v_problem FROM acc_grants g
  WHERE NOT EXISTS (SELECT 1 FROM hms.permissions p WHERE p.code = g.permission_code);
  IF v_problem IS NOT NULL THEN RAISE EXCEPTION 'Access migration stopped: unknown permissions: %', v_problem; END IF;
END;
$$;

INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM acc_grants g
JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code AND r.active AND NOT r.is_system_role
JOIN hms.permissions p ON p.code = g.permission_code
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
BEGIN
  IF (SELECT count(*) FROM acc_grants g
      JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
      JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code
      JOIN hms.permissions p ON p.code = g.permission_code
      JOIN hms.role_permissions rp ON rp.role_id = r.id AND rp.permission_id = p.id) <> (SELECT count(*) FROM acc_grants) THEN
    RAISE EXCEPTION 'Access migration postflight failed: not every reviewed grant is present';
  END IF;
  IF EXISTS (SELECT role_id, permission_id FROM acc_before EXCEPT SELECT role_id, permission_id FROM hms.role_permissions) THEN
    RAISE EXCEPTION 'Access migration postflight failed: an existing grant was removed';
  END IF;
  IF EXISTS (
    (SELECT role_id, permission_id FROM hms.role_permissions EXCEPT SELECT role_id, permission_id FROM acc_before)
    EXCEPT SELECT r.id, p.id FROM acc_grants g
      JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
      JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code
      JOIN hms.permissions p ON p.code = g.permission_code
  ) THEN
    RAISE EXCEPTION 'Access migration postflight failed: grants outside the reviewed list were added';
  END IF;
END;
$$;

COMMIT;
