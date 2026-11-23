-- Prescriptions: add the missing updated_at column (owner approved 2026-11-23).
-- The live database has a trigger, trg_medication_requests_updated_at, that runs
-- hms.set_updated_at() and sets NEW.updated_at on every UPDATE of hms.medication_requests, but the
-- table never had that column. Every change to a prescription therefore failed ("record "new" has
-- no field "updated_at""): editing a prescription returned 500, and a fully dispensed prescription
-- could not be marked completed. Adding the column fixes both; nothing is removed. Existing rows
-- get their authored time (or now) as the last-changed time.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE hms.medication_requests ADD COLUMN IF NOT EXISTS updated_at timestamptz;
UPDATE hms.medication_requests SET updated_at = COALESCE(authored_at, now()) WHERE updated_at IS NULL;
ALTER TABLE hms.medication_requests ALTER COLUMN updated_at SET DEFAULT now();
ALTER TABLE hms.medication_requests ALTER COLUMN updated_at SET NOT NULL;

COMMIT;
