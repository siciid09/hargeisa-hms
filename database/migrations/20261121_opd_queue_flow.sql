-- OPD queue flow ("doctor sees the line"), backlog 2026-11-21 item 1.
--
-- 1. hms.queues.service_point: what kind of station a queue serves, so a doctor's consult
--    outcome (prescription, lab, radiology, admit) can place the patient in the right
--    department queue automatically. NULL = not classified (existing queues keep working).
-- 2. hms.queue_entries.assigned_staff_id: the doctor chosen at check-in, or the doctor who
--    called the patient. NULL = any doctor working that clinic queue may call them.
-- 3. Indexes so boards, "My queue" and patient history stay fast at 500+ patients a day
--    (until now queue_entries had only its primary key).
-- 4. Queue permissions for the roles that work a queue: doctors/obstetricians call and
--    complete consults; pharmacy, laboratory and radiology call and complete their own line.
-- Additive only: new nullable columns, new indexes, new role-permission pairs. Nothing removed.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE hms.queues
  ADD COLUMN service_point text
    CONSTRAINT queues_service_point_check CHECK (service_point IN (
      'opd', 'emergency', 'pharmacy', 'laboratory', 'radiology', 'ward', 'billing', 'other'));

ALTER TABLE hms.queue_entries
  ADD COLUMN assigned_staff_id uuid
    CONSTRAINT queue_entries_assigned_staff_fk REFERENCES hms.staff(id) ON DELETE SET NULL;

CREATE INDEX queue_entries_queue_status_joined_idx ON hms.queue_entries (queue_id, status, joined_at);
CREATE INDEX queue_entries_queue_joined_idx ON hms.queue_entries (queue_id, joined_at);
CREATE INDEX queue_entries_patient_joined_idx ON hms.queue_entries (patient_id, joined_at DESC);
CREATE INDEX queue_entries_assigned_active_idx ON hms.queue_entries (assigned_staff_id, joined_at)
  WHERE assigned_staff_id IS NOT NULL AND status IN ('waiting', 'called', 'in_service');
CREATE INDEX queues_facility_service_point_idx ON hms.queues (facility_id, service_point) WHERE active;

-- Role grants (Hargeisa Group Hospital only), with a postflight that the exact list landed.
CREATE TEMP TABLE oqf_grants (role_code text NOT NULL, permission_code text NOT NULL, PRIMARY KEY (role_code, permission_code)) ON COMMIT DROP;
INSERT INTO oqf_grants (role_code, permission_code) VALUES
  ('doctor', 'queue_entries.create'),
  ('doctor', 'queue_entries.update'),
  ('obstetrician', 'queues.read'),
  ('obstetrician', 'queue_entries.read'),
  ('obstetrician', 'queue_entries.create'),
  ('obstetrician', 'queue_entries.update'),
  ('pharmacist', 'queues.read'),
  ('pharmacist', 'queue_entries.read'),
  ('pharmacist', 'queue_entries.update'),
  ('laboratory-technician', 'queues.read'),
  ('laboratory-technician', 'queue_entries.read'),
  ('laboratory-technician', 'queue_entries.update'),
  ('radiology', 'queues.read'),
  ('radiology', 'queue_entries.read'),
  ('radiology', 'queue_entries.update');

CREATE TEMP TABLE oqf_role_permissions_before ON COMMIT DROP AS SELECT role_id, permission_id FROM hms.role_permissions;

DO $$
DECLARE
  v_problem text;
BEGIN
  IF (SELECT count(*) FROM hms.organizations WHERE name = 'Hargeisa Group Hospital') <> 1 THEN
    RAISE EXCEPTION 'OPD queue flow stopped: expected one Hargeisa Group Hospital organization';
  END IF;
  SELECT string_agg(DISTINCT g.role_code, ', ') INTO v_problem FROM oqf_grants g
  WHERE (SELECT count(*) FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id
         WHERE o.name = 'Hargeisa Group Hospital' AND r.code = g.role_code AND r.active AND NOT r.is_system_role) <> 1;
  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'OPD queue flow stopped: expected one active non-system role for: %', v_problem;
  END IF;
  SELECT string_agg(DISTINCT g.permission_code, ', ') INTO v_problem FROM oqf_grants g
  WHERE NOT EXISTS (SELECT 1 FROM hms.permissions p WHERE p.code = g.permission_code);
  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'OPD queue flow stopped: unknown permissions: %', v_problem;
  END IF;
END;
$$;

INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM oqf_grants g
JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code AND r.active AND NOT r.is_system_role
JOIN hms.permissions p ON p.code = g.permission_code
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
BEGIN
  IF (SELECT count(*) FROM oqf_grants g
      JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
      JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code
      JOIN hms.permissions p ON p.code = g.permission_code
      JOIN hms.role_permissions rp ON rp.role_id = r.id AND rp.permission_id = p.id) <> (SELECT count(*) FROM oqf_grants) THEN
    RAISE EXCEPTION 'OPD queue flow postflight failed: not every reviewed grant is present';
  END IF;
  IF EXISTS (SELECT role_id, permission_id FROM oqf_role_permissions_before EXCEPT SELECT role_id, permission_id FROM hms.role_permissions) THEN
    RAISE EXCEPTION 'OPD queue flow postflight failed: an existing grant was removed';
  END IF;
  IF EXISTS (
    (SELECT role_id, permission_id FROM hms.role_permissions EXCEPT SELECT role_id, permission_id FROM oqf_role_permissions_before)
    EXCEPT SELECT r.id, p.id FROM oqf_grants g
      JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
      JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code
      JOIN hms.permissions p ON p.code = g.permission_code
  ) THEN
    RAISE EXCEPTION 'OPD queue flow postflight failed: grants outside the reviewed list were added';
  END IF;
END;
$$;

COMMIT;
