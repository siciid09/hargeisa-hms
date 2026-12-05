-- Blood bank (owner decisions 2026-12-05, hand test notes 92 and 94).
--  92: a family-replacement or directed donor gives blood for a specific patient:
--      blood_donations.for_patient_id (nullable, same organization), shown on the patient record and in traceability.
--  94: blood requests are never stuck at night or at weekends: Laboratory Technician (on every shift) may
--      approve or reject blood requests and do the emergency issue. They still cannot verify lab results.
-- Additive only: one nullable column with its index and same-organization check, three grants.
-- Undo: drop the column (and its index and constraint); delete the three Laboratory Technician grants.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF (SELECT count(*) FROM hms.organizations WHERE name = 'Hargeisa Group Hospital') <> 1 THEN
    RAISE EXCEPTION 'Blood directed donation stopped: expected one Hargeisa Group Hospital organization';
  END IF;
  IF (SELECT count(*) FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id
      WHERE o.name = 'Hargeisa Group Hospital' AND r.code = 'laboratory-technician' AND r.active) <> 1 THEN
    RAISE EXCEPTION 'Blood directed donation stopped: expected one active laboratory-technician role';
  END IF;
END;
$$;

ALTER TABLE hms.blood_donations ADD COLUMN IF NOT EXISTS for_patient_id uuid;
COMMENT ON COLUMN hms.blood_donations.for_patient_id IS 'Directed or family-replacement donation: the patient the donor gives for (note 92).';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'blood_donations_for_patient_tenant_fkey') THEN
    ALTER TABLE hms.blood_donations ADD CONSTRAINT blood_donations_for_patient_tenant_fkey
      FOREIGN KEY (for_patient_id, organization_id) REFERENCES hms.patients (id, organization_id);
  END IF;
END;
$$;
CREATE INDEX IF NOT EXISTS blood_donations_for_patient_idx ON hms.blood_donations (for_patient_id) WHERE for_patient_id IS NOT NULL;

CREATE TEMP TABLE bdn_grants (permission_code text PRIMARY KEY) ON COMMIT DROP;
INSERT INTO bdn_grants VALUES ('blood_requests.approve'), ('blood_requests.reject'), ('blood_issues.emergency');
CREATE TEMP TABLE bdn_before ON COMMIT DROP AS SELECT role_id, permission_id FROM hms.role_permissions;

INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM bdn_grants g
JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
JOIN hms.roles r ON r.organization_id = o.id AND r.code = 'laboratory-technician' AND r.active
JOIN hms.permissions p ON p.code = g.permission_code
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
BEGIN
  IF (SELECT count(*) FROM bdn_grants g JOIN hms.permissions p ON p.code = g.permission_code
      JOIN hms.role_permissions rp ON rp.permission_id = p.id JOIN hms.roles r ON r.id = rp.role_id AND r.code = 'laboratory-technician') <> 3 THEN
    RAISE EXCEPTION 'Blood directed donation postflight failed: Laboratory Technician grants missing';
  END IF;
  IF EXISTS (SELECT role_id, permission_id FROM bdn_before EXCEPT SELECT role_id, permission_id FROM hms.role_permissions) THEN
    RAISE EXCEPTION 'Blood directed donation postflight failed: an existing grant was removed';
  END IF;
  IF (SELECT count(*) FROM hms.role_permissions) - (SELECT count(*) FROM bdn_before) > 3 THEN
    RAISE EXCEPTION 'Blood directed donation postflight failed: an unreviewed grant was added';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'hms' AND table_name = 'blood_donations' AND column_name = 'for_patient_id') THEN
    RAISE EXCEPTION 'Blood directed donation postflight failed: column missing';
  END IF;
END;
$$;

COMMIT;
