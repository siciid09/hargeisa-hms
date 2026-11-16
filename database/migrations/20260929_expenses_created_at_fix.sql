-- Add the creator timestamp referenced by the immutable Expense trigger.
-- This follow-up is needed when the initial workflow migration was applied
-- before its timestamp column was included.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $$
DECLARE
  organization_count integer;
  expense_count bigint;
  rls_enabled boolean;
BEGIN
  SELECT count(*) INTO organization_count FROM hms.organizations
  WHERE name IN ('Hargeisa Group Hospital','Test Hospital','Test Hospital B');
  IF organization_count <> 3 OR (SELECT count(*) FROM hms.organizations) <> 3 THEN
    RAISE EXCEPTION 'Expenses timestamp fix stopped: organization inventory changed';
  END IF;
  SELECT count(*) INTO expense_count FROM hms.expenses;
  IF expense_count <> 0 THEN
    RAISE EXCEPTION 'Expenses timestamp fix stopped: existing Expense rows require review';
  END IF;
  SELECT relrowsecurity OR relforcerowsecurity INTO rls_enabled
  FROM pg_class WHERE oid='hms.expenses'::regclass;
  IF rls_enabled THEN
    RAISE EXCEPTION 'Expenses timestamp fix stopped: RLS state changed';
  END IF;
END;
$$;

ALTER TABLE hms.expenses
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

COMMIT;
