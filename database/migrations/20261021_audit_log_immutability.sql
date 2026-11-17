-- Make hms.audit_logs append-only.
--
-- Audit entries are evidence: once written they must not be changed or removed
-- by application code, scripts or ad-hoc SQL. Row-level triggers reject UPDATE
-- and DELETE; a statement-level trigger rejects TRUNCATE. INSERT is unchanged.
--
-- There is deliberately no session-setting bypass: the application connects as
-- the table owner, so any switch it could flip would defeat the guard. Removing
-- the triggers requires an explicit, reviewed migration.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF to_regclass('hms.audit_logs') IS NULL THEN
    RAISE EXCEPTION 'Audit log immutability stopped: hms.audit_logs does not exist';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION hms.reject_audit_log_change() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'hms.audit_logs is append-only: % is not allowed', TG_OP
    USING ERRCODE = 'insufficient_privilege',
          HINT = 'Audit entries are permanent evidence. Record a new audit entry instead of changing an old one.';
END;
$$;

DROP TRIGGER IF EXISTS audit_logs_reject_update_delete ON hms.audit_logs;
CREATE TRIGGER audit_logs_reject_update_delete
  BEFORE UPDATE OR DELETE ON hms.audit_logs
  FOR EACH ROW EXECUTE FUNCTION hms.reject_audit_log_change();

DROP TRIGGER IF EXISTS audit_logs_reject_truncate ON hms.audit_logs;
CREATE TRIGGER audit_logs_reject_truncate
  BEFORE TRUNCATE ON hms.audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION hms.reject_audit_log_change();

-- Postflight: both triggers exist and are enabled.
DO $$
DECLARE
  v_count integer;
BEGIN
  SELECT count(*) INTO v_count
  FROM pg_trigger
  WHERE tgrelid = 'hms.audit_logs'::regclass
    AND tgname IN ('audit_logs_reject_update_delete', 'audit_logs_reject_truncate')
    AND tgenabled = 'O';
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'Audit log immutability postflight failed: expected 2 enabled triggers, found %', v_count;
  END IF;
END;
$$;

COMMIT;
