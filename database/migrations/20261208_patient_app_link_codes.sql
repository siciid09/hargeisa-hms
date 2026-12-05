-- Patient app Step 2 (owner decision 2026-12-05, PATIENT-APP-PLAN.md decision 1): reception checks the
-- patient's ID and gives a one-time app code; the patient types it in the app and the login is linked to
-- the hospital record.
--   hms.patient_app_link_codes   the codes, stored only as hashes; one use, 24 hours, can be withdrawn.
--   hms.patient_user_links       now records who linked, how and when, and who unlinked and why.
--   One active adult ('self') login per patient record.
--   Permission patient_app_links.manage ("Give patient app codes and unlink") for Receptionist and Administrator.
-- Additive only: new table, new nullable columns, one new index, one new permission and two grants.
-- Row Level Security is on for the new table with no policies, like every hms table.
-- Undo: drop the index, the new columns and the table; delete the permission and its two grants.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF (SELECT count(*) FROM hms.organizations WHERE name = 'Hargeisa Group Hospital') <> 1 THEN
    RAISE EXCEPTION 'Patient app link codes stopped: expected one Hargeisa Group Hospital organization';
  END IF;
  IF EXISTS (SELECT patient_id FROM hms.patient_user_links WHERE active AND relationship_type = 'self' GROUP BY patient_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Patient app link codes stopped: a patient already has more than one active self login';
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS hms.patient_app_link_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  patient_id uuid NOT NULL REFERENCES hms.patients(id),
  code_hash text NOT NULL,
  created_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  used_by_user_id uuid REFERENCES hms.app_users(id),
  revoked_at timestamptz,
  revoked_by_user_id uuid REFERENCES hms.app_users(id),
  CONSTRAINT patient_app_link_codes_expiry_check CHECK (expires_at > created_at),
  CONSTRAINT patient_app_link_codes_use_check CHECK ((used_at IS NULL) = (used_by_user_id IS NULL)),
  CONSTRAINT patient_app_link_codes_revoke_check CHECK ((revoked_at IS NULL) = (revoked_by_user_id IS NULL))
);
COMMENT ON TABLE hms.patient_app_link_codes IS 'One-time patient app codes given at reception after an ID check (hashes only).';
CREATE UNIQUE INDEX IF NOT EXISTS patient_app_link_codes_open_hash_uq ON hms.patient_app_link_codes (code_hash) WHERE used_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS patient_app_link_codes_patient_idx ON hms.patient_app_link_codes (patient_id, created_at DESC);
ALTER TABLE hms.patient_app_link_codes ENABLE ROW LEVEL SECURITY;

ALTER TABLE hms.patient_user_links
  ADD COLUMN IF NOT EXISTS linked_method text,
  ADD COLUMN IF NOT EXISTS linked_by_user_id uuid REFERENCES hms.app_users(id),
  ADD COLUMN IF NOT EXISTS linked_at timestamptz,
  ADD COLUMN IF NOT EXISTS link_code_id uuid REFERENCES hms.patient_app_link_codes(id),
  ADD COLUMN IF NOT EXISTS unlinked_at timestamptz,
  ADD COLUMN IF NOT EXISTS unlinked_by_user_id uuid REFERENCES hms.app_users(id),
  ADD COLUMN IF NOT EXISTS unlink_reason text;
COMMENT ON COLUMN hms.patient_user_links.linked_method IS 'How the login was linked: reception_code (after an ID check), or NULL for links made before 2026-12-08.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_patient_user_links_active_self_patient ON hms.patient_user_links (patient_id) WHERE active AND relationship_type = 'self';

INSERT INTO hms.permissions (code, name, module, description) VALUES
  ('patient_app_links.manage', 'Give patient app codes and unlink', 'patients', 'Give a patient a one-time code for the patient app after checking ID, see who is linked, and unlink a login.')
ON CONFLICT (code) DO NOTHING;

CREATE TEMP TABLE pal_before ON COMMIT DROP AS SELECT role_id, permission_id FROM hms.role_permissions;
INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id AND o.name = 'Hargeisa Group Hospital'
JOIN hms.permissions p ON p.code = 'patient_app_links.manage'
WHERE r.code IN ('receptionist', 'admin') AND r.active
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
BEGIN
  IF NOT has_table_privilege('hms_app', 'hms.patient_app_link_codes', 'SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'Patient app link codes postflight failed: hms_app cannot use the new table';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'hms' AND c.relname = 'patient_app_link_codes' AND NOT c.relrowsecurity) THEN
    RAISE EXCEPTION 'Patient app link codes postflight failed: Row Level Security is off';
  END IF;
  IF (SELECT count(*) FROM hms.role_permissions rp JOIN hms.roles r ON r.id = rp.role_id JOIN hms.permissions p ON p.id = rp.permission_id
      WHERE p.code = 'patient_app_links.manage' AND r.code IN ('receptionist', 'admin')) <> 2 THEN
    RAISE EXCEPTION 'Patient app link codes postflight failed: expected the permission on Receptionist and Administrator';
  END IF;
  IF EXISTS (SELECT role_id, permission_id FROM pal_before EXCEPT SELECT role_id, permission_id FROM hms.role_permissions) THEN
    RAISE EXCEPTION 'Patient app link codes postflight failed: an existing grant was removed';
  END IF;
END;
$$;

COMMIT;
