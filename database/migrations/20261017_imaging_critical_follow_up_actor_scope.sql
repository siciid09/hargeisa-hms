BEGIN;

CREATE OR REPLACE FUNCTION hms.validate_imaging_critical_followup_actors()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  actor_user_ids uuid[];
  actor_user_id uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    actor_user_ids := ARRAY[
      NEW.created_by_user_id,
      NEW.updated_by_user_id,
      NEW.completed_by_user_id,
      NEW.resolved_by_user_id
    ];
  ELSE
    actor_user_ids := ARRAY[
      CASE WHEN NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id THEN NEW.created_by_user_id END,
      CASE WHEN NEW.updated_by_user_id IS DISTINCT FROM OLD.updated_by_user_id THEN NEW.updated_by_user_id END,
      CASE WHEN NEW.completed_by_user_id IS DISTINCT FROM OLD.completed_by_user_id THEN NEW.completed_by_user_id END,
      CASE WHEN NEW.resolved_by_user_id IS DISTINCT FROM OLD.resolved_by_user_id THEN NEW.resolved_by_user_id END
    ];
  END IF;

  FOREACH actor_user_id IN ARRAY actor_user_ids LOOP
    IF actor_user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM hms.app_users u
      JOIN hms.staff s ON s.user_id = u.id
      WHERE u.id = actor_user_id
        AND u.status = 'active'
        AND s.organization_id = NEW.organization_id
        AND s.employment_status = 'active'
    ) THEN
      RAISE EXCEPTION 'Imaging follow-up actor must be active staff in the follow-up organization'
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;

  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS imaging_critical_followups_actor_scope_guard ON hms.imaging_critical_followups;
CREATE TRIGGER imaging_critical_followups_actor_scope_guard
  BEFORE INSERT OR UPDATE OF created_by_user_id, updated_by_user_id, completed_by_user_id, resolved_by_user_id
  ON hms.imaging_critical_followups
  FOR EACH ROW EXECUTE FUNCTION hms.validate_imaging_critical_followup_actors();

COMMIT;
