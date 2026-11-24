-- Security hardening (owner approved 2026-11-24; see Claude outputs/SECURITY-REVIEW-2026-11-24.md).
-- None of this changes how the app behaves:
--   1. Row Level Security on every hms table that does not have it yet, with no policies. Only
--      roles that bypass RLS (the app's database user, the migration runner, Supabase admin)
--      can use these tables. Supabase's public API roles (anon, authenticated) already have no
--      access to the hms schema; this is the second lock. Checked before: no Supabase auth or
--      storage trigger writes hms tables, so nothing else is affected.
--   2. The one owner-rights ("security definer") view runs with the caller's rights instead.
--   3. Every hms function gets a fixed search_path. It is pinned to the schemas it resolves today
--      (public, extensions; "$user" = a schema that does not exist) with pg_temp last, so no
--      lookup changes but temporary objects can no longer shadow anything.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $hardening$
DECLARE
  t record;
  f record;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'hms' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity
  LOOP
    EXECUTE format('ALTER TABLE hms.%I ENABLE ROW LEVEL SECURITY', t.relname);
  END LOOP;

  FOR f IN
    SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'hms' AND p.prokind IN ('f', 'p')
       AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER ROUTINE %s SET search_path = public, extensions, pg_temp', f.sig);
  END LOOP;
END
$hardening$;

ALTER VIEW hms.recurring_report_candidates SET (security_invoker = true);

COMMIT;
