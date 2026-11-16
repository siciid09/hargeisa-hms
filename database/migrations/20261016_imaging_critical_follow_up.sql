BEGIN;

ALTER TABLE hms.imaging_critical_events
  ADD COLUMN IF NOT EXISTS notification_event_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS imaging_critical_events_scoped_identity_uidx
  ON hms.imaging_critical_events (id, organization_id, imaging_report_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='imaging_critical_events_notification_scope_fkey') THEN
    ALTER TABLE hms.imaging_critical_events
      ADD CONSTRAINT imaging_critical_events_notification_scope_fkey
      FOREIGN KEY (notification_event_id, organization_id, imaging_report_id)
      REFERENCES hms.imaging_critical_events (id, organization_id, imaging_report_id)
      NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='imaging_critical_events_ack_notification_check') THEN
    ALTER TABLE hms.imaging_critical_events
      ADD CONSTRAINT imaging_critical_events_ack_notification_check
      CHECK (event_type <> 'acknowledgement_recorded' OR notification_event_id IS NOT NULL)
      NOT VALID;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS imaging_critical_events_ack_recipient_uidx
  ON hms.imaging_critical_events (notification_event_id, lower(btrim(recipient)))
  WHERE event_type='acknowledgement_recorded' AND notification_event_id IS NOT NULL;

CREATE OR REPLACE FUNCTION hms.validate_imaging_ack_notification()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE linked_event_type text;
BEGIN
  IF NEW.event_type='acknowledgement_recorded' THEN
    SELECT event_type INTO linked_event_type FROM hms.imaging_critical_events
      WHERE id=NEW.notification_event_id AND organization_id=NEW.organization_id AND imaging_report_id=NEW.imaging_report_id;
    IF linked_event_type IS DISTINCT FROM 'notification_documented' THEN
      RAISE EXCEPTION 'Acknowledgement must reference a notification for the same Imaging report' USING ERRCODE='check_violation';
    END IF;
  ELSIF NEW.notification_event_id IS NOT NULL THEN
    RAISE EXCEPTION 'Only acknowledgement events may reference a notification' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS imaging_critical_events_notification_guard ON hms.imaging_critical_events;
CREATE TRIGGER imaging_critical_events_notification_guard
  BEFORE INSERT ON hms.imaging_critical_events
  FOR EACH ROW EXECUTE FUNCTION hms.validate_imaging_ack_notification();

CREATE TABLE IF NOT EXISTS hms.imaging_critical_followups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  imaging_report_id uuid NOT NULL REFERENCES hms.imaging_reports(id),
  follow_up_status text NOT NULL DEFAULT 'required'
    CHECK (follow_up_status IN ('required','assigned','completed')),
  assigned_to_staff_id uuid REFERENCES hms.staff(id),
  due_at timestamptz,
  completed_at timestamptz,
  completed_by_user_id uuid REFERENCES hms.app_users(id),
  completion_note text,
  resolved_at timestamptz,
  resolved_by_user_id uuid REFERENCES hms.app_users(id),
  resolution_note text,
  created_by_user_id uuid REFERENCES hms.app_users(id),
  updated_by_user_id uuid REFERENCES hms.app_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT imaging_critical_followups_report_key UNIQUE (organization_id, imaging_report_id),
  CONSTRAINT imaging_critical_followups_assignment_check CHECK (
    (follow_up_status='required' AND assigned_to_staff_id IS NULL)
    OR (follow_up_status='assigned' AND assigned_to_staff_id IS NOT NULL)
    OR follow_up_status='completed'
  ),
  CONSTRAINT imaging_critical_followups_completion_check CHECK (
    (follow_up_status='completed' AND completed_at IS NOT NULL AND completed_by_user_id IS NOT NULL
      AND completion_note IS NOT NULL AND length(btrim(completion_note)) >= 2)
    OR (follow_up_status IN ('required','assigned') AND completed_at IS NULL AND completed_by_user_id IS NULL AND completion_note IS NULL)
  ),
  CONSTRAINT imaging_critical_followups_resolution_check CHECK (
    (resolved_at IS NULL AND resolved_by_user_id IS NULL AND resolution_note IS NULL)
    OR (follow_up_status='completed' AND resolved_at IS NOT NULL AND resolved_by_user_id IS NOT NULL
      AND resolution_note IS NOT NULL AND length(btrim(resolution_note)) >= 2)
  )
);

CREATE INDEX IF NOT EXISTS imaging_critical_followups_org_status_due_idx
  ON hms.imaging_critical_followups (organization_id,follow_up_status,due_at);

CREATE OR REPLACE FUNCTION hms.enforce_imaging_critical_followup_scope()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE report_org uuid; report_critical boolean; report_status text; assignee_org uuid; assignee_status text;
BEGIN
  SELECT organization_id,is_critical,status INTO report_org,report_critical,report_status
    FROM hms.imaging_reports WHERE id=NEW.imaging_report_id;
  IF NOT FOUND OR report_org <> NEW.organization_id OR NOT report_critical OR report_status='cancelled' THEN
    RAISE EXCEPTION 'Critical follow-up must reference an active critical report in the same organization' USING ERRCODE='check_violation';
  END IF;
  IF NEW.assigned_to_staff_id IS NOT NULL THEN
    SELECT organization_id,employment_status INTO assignee_org,assignee_status FROM hms.staff WHERE id=NEW.assigned_to_staff_id;
    IF NOT FOUND OR assignee_org <> NEW.organization_id OR assignee_status <> 'active' THEN
      RAISE EXCEPTION 'Critical follow-up assignee must be active staff in the report organization' USING ERRCODE='check_violation';
    END IF;
  END IF;
  IF TG_OP='UPDATE' AND (NEW.organization_id <> OLD.organization_id OR NEW.imaging_report_id <> OLD.imaging_report_id) THEN
    RAISE EXCEPTION 'Critical follow-up organization and report cannot be changed' USING ERRCODE='check_violation';
  END IF;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS imaging_critical_followups_scope_guard ON hms.imaging_critical_followups;
CREATE TRIGGER imaging_critical_followups_scope_guard
  BEFORE INSERT OR UPDATE ON hms.imaging_critical_followups
  FOR EACH ROW EXECUTE FUNCTION hms.enforce_imaging_critical_followup_scope();

INSERT INTO hms.imaging_critical_followups (organization_id,imaging_report_id,follow_up_status)
SELECT organization_id,id,'required'
FROM hms.imaging_reports
WHERE is_critical=true AND status <> 'cancelled'
ON CONFLICT (organization_id,imaging_report_id) DO NOTHING;

INSERT INTO hms.permissions (code,name,module,description)
VALUES ('imaging_reports.follow_up','Manage critical imaging follow-up','imaging',
  'Assign and complete critical finding follow-up and explicitly document resolution.')
ON CONFLICT (code) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM hms.permissions WHERE code='imaging_reports.follow_up'
    AND module='imaging' AND name='Manage critical imaging follow-up') THEN
    RAISE EXCEPTION 'Radiology follow-up permission metadata conflicts with the existing catalog';
  END IF;
END $$;

COMMIT;
