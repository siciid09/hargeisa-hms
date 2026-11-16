-- Register the dedicated permission used to authorize FEFO batch overrides.
-- This migration creates metadata only; it does not grant the permission to
-- any role or user.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE hms.permissions IN SHARE ROW EXCLUSIVE MODE;

INSERT INTO hms.permissions (code, name, module, description)
VALUES (
  'inventory.fefo_override',
  'Override FEFO batch selection',
  'inventory',
  'Authorize selection of an unexpired inventory batch later than the earliest available expiry when a reason is recorded.'
)
ON CONFLICT (code) DO NOTHING;

DO $$
DECLARE
  permission_count integer;
BEGIN
  SELECT count(*) INTO permission_count
  FROM hms.permissions
  WHERE code = 'inventory.fefo_override'
    AND name = 'Override FEFO batch selection'
    AND module = 'inventory'
    AND description = 'Authorize selection of an unexpired inventory batch later than the earliest available expiry when a reason is recorded.';

  IF permission_count <> 1 THEN
    RAISE EXCEPTION 'FEFO override permission registration failed: expected exactly one matching permission definition; found %', permission_count;
  END IF;
END;
$$;

COMMIT;
