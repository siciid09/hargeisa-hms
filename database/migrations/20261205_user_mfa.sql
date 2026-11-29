-- Go-live security (owner decision 2026-11-29): 6-digit authenticator (TOTP) sign-in, optional for
-- everyone and always required for administrators, with one-time backup codes.
-- Supabase Auth keeps the authenticator itself (auth.mfa_factors) and checks the codes; these two
-- tables only record, for the app's own sign-in rule:
--   hms.user_mfa               who has an authenticator switched on (the rule is checked on every
--                              request, so turning it on takes effect at once on every device);
--   hms.user_mfa_backup_codes  the one-time backup codes, stored only as scrypt hashes.
-- New tables only; nothing existing changes. Row Level Security on with no policies, like every hms
-- table: only the app's role (hms_app) and the migration runner can use them.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS hms.user_mfa (
  auth_user_id uuid PRIMARY KEY,
  factor_id uuid NOT NULL,
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE hms.user_mfa IS 'Users with an authenticator (TOTP) switched on; the factor itself lives in Supabase Auth.';

CREATE TABLE IF NOT EXISTS hms.user_mfa_backup_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id uuid NOT NULL,
  code_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz
);
COMMENT ON TABLE hms.user_mfa_backup_codes IS 'One-time authenticator backup codes (scrypt hashes only). Issued at set-up; used codes keep used_at.';
CREATE INDEX IF NOT EXISTS user_mfa_backup_codes_user_idx ON hms.user_mfa_backup_codes (auth_user_id) WHERE used_at IS NULL;

ALTER TABLE hms.user_mfa ENABLE ROW LEVEL SECURITY;
ALTER TABLE hms.user_mfa_backup_codes ENABLE ROW LEVEL SECURITY;

-- hms_app gets these through the default privileges from 20261204; checked here.
DO $$
BEGIN
  IF NOT (has_table_privilege('hms_app', 'hms.user_mfa', 'SELECT,INSERT,UPDATE,DELETE')
          AND has_table_privilege('hms_app', 'hms.user_mfa_backup_codes', 'SELECT,INSERT,UPDATE,DELETE')) THEN
    RAISE EXCEPTION 'MFA tables postflight failed: hms_app cannot use the new tables';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'hms' AND c.relname IN ('user_mfa', 'user_mfa_backup_codes') AND NOT c.relrowsecurity) THEN
    RAISE EXCEPTION 'MFA tables postflight failed: Row Level Security is off';
  END IF;
END;
$$;

COMMIT;
