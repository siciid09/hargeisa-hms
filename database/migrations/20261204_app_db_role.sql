-- Go-live security (2026-11-29): a least-privilege database role for the running app.
-- hms_app may read and change rows in the hms schema only: no table or schema changes, no other
-- schema (the database is shared with the patient app), no role creation, not a superuser.
-- postgres stays for migrations and backups.
--
-- BYPASSRLS: every hms table has row level security switched on with no policies, so that the
-- Supabase API roles (anon, authenticated) see nothing. The app checks permissions itself, so its
-- role skips RLS, exactly as postgres does today. This is not wider than 271 "USING (true)"
-- policies would be, and new tables cannot be forgotten.
--
-- The role is created WITHOUT login. scripts/set-app-db-password.mjs gives it a password (kept only
-- in .env.local / the host's secret store) and switches login on. Additive only; nothing is dropped.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hms_app') THEN
    CREATE ROLE hms_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT BYPASSRLS;
  END IF;
END;
$$;

-- No stray memberships: the role gets its rights only from the grants below.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member WHERE r.rolname = 'hms_app') THEN
    RAISE EXCEPTION 'App role stopped: hms_app is already a member of another role; review by hand';
  END IF;
END;
$$;

ALTER ROLE hms_app SET idle_in_transaction_session_timeout = '60s';

GRANT USAGE ON SCHEMA hms TO hms_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA hms TO hms_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA hms TO hms_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA hms TO hms_app;

-- Tables, sequences and functions that later migrations create (as postgres) get the same rights.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA hms GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO hms_app;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA hms GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO hms_app;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA hms GRANT EXECUTE ON FUNCTIONS TO hms_app;

DO $$
DECLARE v_problem text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hms_app'
             AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolinherit OR NOT rolbypassrls)) THEN
    RAISE EXCEPTION 'App role postflight failed: unexpected role attributes';
  END IF;
  IF has_schema_privilege('hms_app', 'hms', 'CREATE') THEN
    RAISE EXCEPTION 'App role postflight failed: hms_app may create objects in hms';
  END IF;
  SELECT string_agg(c.relname, ', ') INTO v_problem
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'hms' AND c.relkind IN ('r', 'p')
    AND NOT (has_table_privilege('hms_app', c.oid, 'SELECT') AND has_table_privilege('hms_app', c.oid, 'INSERT')
             AND has_table_privilege('hms_app', c.oid, 'UPDATE') AND has_table_privilege('hms_app', c.oid, 'DELETE'));
  IF v_problem IS NOT NULL THEN RAISE EXCEPTION 'App role postflight failed: missing rights on %', v_problem; END IF;
  -- Nothing in the other application schemas (the patient app's public tables, auth, storage, vault).
  SELECT string_agg(n.nspname || '.' || c.relname, ', ') INTO v_problem
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname IN ('public', 'auth', 'storage', 'vault', 'realtime', 'graphql', 'graphql_public')
    AND c.relkind IN ('r', 'p', 'v', 'm')
    AND (has_table_privilege('hms_app', c.oid, 'SELECT') OR has_table_privilege('hms_app', c.oid, 'INSERT')
         OR has_table_privilege('hms_app', c.oid, 'UPDATE') OR has_table_privilege('hms_app', c.oid, 'DELETE'));
  IF v_problem IS NOT NULL THEN RAISE EXCEPTION 'App role postflight failed: hms_app can reach %', v_problem; END IF;
END;
$$;

COMMIT;
