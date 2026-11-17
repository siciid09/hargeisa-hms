-- Brute-force protection for the public auth endpoints (login / registration).
-- One row per hashed bucket (SHA-256 of the lower-cased identifier or the client IP; no
-- personal data is stored). Used by src/lib/login-rate-limit.ts across all app instances.
-- Additive only: one new table, no changes to existing tables, data, roles or permissions.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF to_regclass('hms.auth_rate_limits') IS NOT NULL THEN
    RAISE EXCEPTION 'hms.auth_rate_limits already exists';
  END IF;
END $$;

CREATE TABLE hms.auth_rate_limits (
  bucket text PRIMARY KEY,
  failures integer NOT NULL DEFAULT 0,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT auth_rate_limits_bucket_check CHECK (bucket ~ '^(login|register):(id|ip):[0-9a-f]{64}$'),
  CONSTRAINT auth_rate_limits_failures_check CHECK (failures >= 0)
);

CREATE INDEX auth_rate_limits_updated_at_idx ON hms.auth_rate_limits (updated_at);

-- Not reachable through the Supabase Data API: RLS on with no policies; only the server's
-- database role (table owner) uses it.
ALTER TABLE hms.auth_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hms.auth_rate_limits FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE 'REVOKE ALL ON hms.auth_rate_limits FROM anon'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE 'REVOKE ALL ON hms.auth_rate_limits FROM authenticated'; END IF;
END $$;

COMMENT ON TABLE hms.auth_rate_limits IS 'Hashed login/registration attempt counters for brute-force protection (no personal data).';

COMMIT;
