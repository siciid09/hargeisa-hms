-- Reconcile the existing invoice updated-at trigger with the invoice table.
-- Earlier preflight verified the invoice table is empty; stop if that changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF (SELECT count(*) FROM hms.organizations) <> 3 OR EXISTS (
    SELECT 1 FROM hms.organizations
    WHERE name NOT IN ('Hargeisa Group Hospital','Test Hospital','Test Hospital B')
  ) THEN
    RAISE EXCEPTION 'Billing invoice timestamp migration stopped: organization inventory changed';
  END IF;
  IF EXISTS (SELECT 1 FROM hms.invoices) THEN
    RAISE EXCEPTION 'Billing invoice timestamp migration stopped: existing invoices require review';
  END IF;
END;
$$;

ALTER TABLE hms.invoices
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

COMMIT;
