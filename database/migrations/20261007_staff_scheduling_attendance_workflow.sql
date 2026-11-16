BEGIN;
SET LOCAL lock_timeout = '5s';

-- Extend the existing staff shift, attendance and leave records. Existing
-- values are retained and all pre-existing rows enter legacy_review rather
-- than being reinterpreted as current workflow state.

CREATE UNIQUE INDEX IF NOT EXISTS staff_id_organization_scheduling_uq
  ON hms.staff(id, organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS staff_id_organization_user_scheduling_uq
  ON hms.staff(id, organization_id, user_id);
CREATE UNIQUE INDEX IF NOT EXISTS facilities_id_organization_scheduling_uq
  ON hms.facilities(id, organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS departments_id_facility_scheduling_uq
  ON hms.departments(id, facility_id);
CREATE UNIQUE INDEX IF NOT EXISTS locations_id_facility_scheduling_uq
  ON hms.locations(id, facility_id);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM hms.staff_shifts ss
    LEFT JOIN hms.staff s ON s.id=ss.staff_id
    LEFT JOIN hms.departments d ON d.id=ss.department_id
    LEFT JOIN hms.locations l ON l.id=ss.location_id
    WHERE s.id IS NULL
       OR (ss.department_id IS NOT NULL AND d.id IS NULL)
       OR (ss.location_id IS NOT NULL AND l.id IS NULL)
  ) THEN
    RAISE EXCEPTION 'Staff scheduling migration stopped: a legacy shift has an orphaned staff, department, or location reference.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM hms.staff_shifts ss
    JOIN hms.departments d ON d.id=ss.department_id
    JOIN hms.locations l ON l.id=ss.location_id
    WHERE ss.department_id IS NOT NULL AND ss.location_id IS NOT NULL
      AND d.facility_id<>l.facility_id
  ) THEN
    RAISE EXCEPTION 'Staff scheduling migration stopped: a legacy shift has a department/location facility mismatch.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM hms.attendance a LEFT JOIN hms.staff s ON s.id=a.staff_id
    WHERE s.id IS NULL
  ) OR EXISTS (
    SELECT 1 FROM hms.leave_requests lr LEFT JOIN hms.staff s ON s.id=lr.staff_id
    WHERE s.id IS NULL
  ) THEN
    RAISE EXCEPTION 'Staff scheduling migration stopped: attendance or leave contains an orphaned staff reference.';
  END IF;
END;
$$;

ALTER TABLE hms.staff_shifts
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS facility_id uuid,
  ADD COLUMN IF NOT EXISTS shift_date date,
  ADD COLUMN IF NOT EXISTS shift_timezone text,
  ADD COLUMN IF NOT EXISTS workflow_status text NOT NULL DEFAULT 'legacy_review',
  ADD COLUMN IF NOT EXISTS assignment_status text NOT NULL DEFAULT 'legacy_review',
  ADD COLUMN IF NOT EXISTS overlap_decision text NOT NULL DEFAULT 'legacy_review',
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS created_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_by_staff_id uuid,
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS updated_by_staff_id uuid,
  ADD COLUMN IF NOT EXISTS updated_by_user_id uuid;

UPDATE hms.staff_shifts ss
SET organization_id=s.organization_id,
    facility_id=CASE
      WHEN (ss.department_id IS NULL OR EXISTS (
          SELECT 1 FROM hms.departments d JOIN hms.facilities f ON f.id=d.facility_id
          WHERE d.id=ss.department_id AND f.organization_id=s.organization_id))
       AND (ss.location_id IS NULL OR EXISTS (
          SELECT 1 FROM hms.locations l JOIN hms.facilities f ON f.id=l.facility_id
          WHERE l.id=ss.location_id AND f.organization_id=s.organization_id))
       AND (ss.department_id IS NULL OR ss.location_id IS NULL OR
          (SELECT d.facility_id FROM hms.departments d WHERE d.id=ss.department_id)=
          (SELECT l.facility_id FROM hms.locations l WHERE l.id=ss.location_id))
      THEN COALESCE(
        (SELECT d.facility_id FROM hms.departments d WHERE d.id=ss.department_id),
        (SELECT l.facility_id FROM hms.locations l WHERE l.id=ss.location_id))
      ELSE NULL
    END,
    shift_timezone=o.timezone,
    shift_date=(ss.scheduled_start AT TIME ZONE o.timezone)::date
FROM hms.staff s
JOIN hms.organizations o ON o.id=s.organization_id
WHERE s.id=ss.staff_id;

UPDATE hms.staff_shifts
SET workflow_status='legacy_review', assignment_status='legacy_review', overlap_decision='legacy_review'
WHERE workflow_status='legacy_review';

-- Composite references from attendance require a declared candidate key before
-- the constraints are installed below.
CREATE UNIQUE INDEX IF NOT EXISTS staff_shifts_id_org_facility_staff_v1_uq
  ON hms.staff_shifts(id,organization_id,facility_id,staff_id);

ALTER TABLE hms.attendance
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS workflow_status text NOT NULL DEFAULT 'legacy_review',
  ADD COLUMN IF NOT EXISTS shift_id uuid,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS created_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_by_staff_id uuid,
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS updated_by_staff_id uuid,
  ADD COLUMN IF NOT EXISTS updated_by_user_id uuid;

UPDATE hms.attendance a SET organization_id=s.organization_id
FROM hms.staff s WHERE s.id=a.staff_id;

-- Keep legacy date-only uniqueness while allowing V1 attendance to key each
-- independently scheduled shift. No legacy record is deleted or relinked.
ALTER TABLE hms.attendance
  DROP CONSTRAINT IF EXISTS attendance_staff_id_attendance_date_key;

ALTER TABLE hms.leave_requests
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS facility_id uuid,
  ADD COLUMN IF NOT EXISTS workflow_status text NOT NULL DEFAULT 'legacy_review',
  ADD COLUMN IF NOT EXISTS reviewed_by_staff_id uuid,
  ADD COLUMN IF NOT EXISTS reviewed_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS updated_by_staff_id uuid,
  ADD COLUMN IF NOT EXISTS updated_by_user_id uuid;

UPDATE hms.leave_requests lr SET organization_id=s.organization_id
FROM hms.staff s WHERE s.id=lr.staff_id;

ALTER TABLE hms.staff_shifts
  ADD CONSTRAINT staff_shifts_scheduling_state_v1_check
    CHECK (workflow_status IN ('legacy_review','scheduled','in_progress','completed','cancelled','missed')) NOT VALID,
  ADD CONSTRAINT staff_shifts_assignment_state_v1_check
    CHECK (assignment_status IN ('legacy_review','assigned')) NOT VALID,
  ADD CONSTRAINT staff_shifts_overlap_decision_v1_check
    CHECK (overlap_decision IN ('legacy_review','no_conflict','confirmed_overlap')) NOT VALID,
  ADD CONSTRAINT staff_shifts_version_positive_check CHECK (version>0) NOT VALID,
  ADD CONSTRAINT staff_shifts_interval_v1_check CHECK (scheduled_end>scheduled_start) NOT VALID,
  ADD CONSTRAINT staff_shifts_facility_scope_v1_fkey
    FOREIGN KEY (facility_id,organization_id) REFERENCES hms.facilities(id,organization_id) NOT VALID,
  ADD CONSTRAINT staff_shifts_department_facility_v1_fkey
    FOREIGN KEY (department_id,facility_id) REFERENCES hms.departments(id,facility_id) NOT VALID,
  ADD CONSTRAINT staff_shifts_location_facility_v1_fkey
    FOREIGN KEY (location_id,facility_id) REFERENCES hms.locations(id,facility_id) NOT VALID,
  ADD CONSTRAINT staff_shifts_staff_organization_v1_fkey
    FOREIGN KEY (staff_id,organization_id) REFERENCES hms.staff(id,organization_id) NOT VALID,
  ADD CONSTRAINT staff_shifts_creator_staff_scope_v1_fkey
    FOREIGN KEY (created_by_staff_id,organization_id,created_by_user_id) REFERENCES hms.staff(id,organization_id,user_id) NOT VALID,
  ADD CONSTRAINT staff_shifts_updater_staff_scope_v1_fkey
    FOREIGN KEY (updated_by_staff_id,organization_id,updated_by_user_id) REFERENCES hms.staff(id,organization_id,user_id) NOT VALID,
  ADD CONSTRAINT staff_shifts_new_workflow_scope_v1_check
    CHECK (workflow_status='legacy_review' OR (organization_id IS NOT NULL AND facility_id IS NOT NULL
      AND department_id IS NOT NULL AND shift_date IS NOT NULL AND shift_timezone IS NOT NULL AND created_by_staff_id IS NOT NULL
      AND created_by_user_id IS NOT NULL AND updated_by_staff_id IS NOT NULL AND updated_by_user_id IS NOT NULL)) NOT VALID;

ALTER TABLE hms.attendance
  ADD CONSTRAINT attendance_workflow_state_v1_check
    CHECK (workflow_status IN ('legacy_review','open','closed','corrected')) NOT VALID,
  ADD CONSTRAINT attendance_version_positive_check CHECK (version>0) NOT VALID,
  ADD CONSTRAINT attendance_timestamp_order_v1_check
    CHECK (check_in_at IS NULL OR check_out_at IS NULL OR check_out_at>=check_in_at) NOT VALID,
  ADD CONSTRAINT attendance_workflow_timestamps_v1_check
    CHECK (workflow_status='legacy_review'
      OR (workflow_status='open' AND check_in_at IS NOT NULL AND check_out_at IS NULL)
      OR (workflow_status IN ('closed','corrected') AND check_in_at IS NOT NULL AND check_out_at IS NOT NULL)) NOT VALID,
  ADD CONSTRAINT attendance_staff_organization_v1_fkey
    FOREIGN KEY (staff_id,organization_id) REFERENCES hms.staff(id,organization_id) NOT VALID,
  ADD CONSTRAINT attendance_facility_organization_v1_fkey
    FOREIGN KEY (facility_id,organization_id) REFERENCES hms.facilities(id,organization_id) NOT VALID,
  ADD CONSTRAINT attendance_shift_assignment_scope_v1_fkey
    FOREIGN KEY (shift_id,organization_id,facility_id,staff_id)
    REFERENCES hms.staff_shifts(id,organization_id,facility_id,staff_id) NOT VALID,
  ADD CONSTRAINT attendance_creator_staff_scope_v1_fkey
    FOREIGN KEY (created_by_staff_id,organization_id,created_by_user_id) REFERENCES hms.staff(id,organization_id,user_id) NOT VALID,
  ADD CONSTRAINT attendance_updater_staff_scope_v1_fkey
    FOREIGN KEY (updated_by_staff_id,organization_id,updated_by_user_id) REFERENCES hms.staff(id,organization_id,user_id) NOT VALID,
  ADD CONSTRAINT attendance_new_workflow_scope_v1_check
    CHECK (workflow_status='legacy_review' OR (organization_id IS NOT NULL AND facility_id IS NOT NULL
      AND shift_id IS NOT NULL AND created_by_staff_id IS NOT NULL AND created_by_user_id IS NOT NULL
      AND created_by_staff_id=staff_id AND updated_by_staff_id IS NOT NULL AND updated_by_user_id IS NOT NULL)) NOT VALID;

ALTER TABLE hms.leave_requests
  ADD CONSTRAINT leave_requests_workflow_state_v1_check
    CHECK (workflow_status IN ('legacy_review','requested','under_review','approved','rejected','cancelled')) NOT VALID,
  ADD CONSTRAINT leave_requests_version_positive_check CHECK (version>0) NOT VALID,
  ADD CONSTRAINT leave_requests_dates_v1_check CHECK (end_date>=start_date) NOT VALID,
  ADD CONSTRAINT leave_requests_staff_organization_v1_fkey
    FOREIGN KEY (staff_id,organization_id) REFERENCES hms.staff(id,organization_id) NOT VALID,
  ADD CONSTRAINT leave_requests_facility_organization_v1_fkey
    FOREIGN KEY (facility_id,organization_id) REFERENCES hms.facilities(id,organization_id) NOT VALID,
  ADD CONSTRAINT leave_requests_creator_staff_scope_v1_fkey
    FOREIGN KEY (staff_id,organization_id,created_by_user_id) REFERENCES hms.staff(id,organization_id,user_id) NOT VALID,
  ADD CONSTRAINT leave_requests_reviewer_staff_scope_v1_fkey
    FOREIGN KEY (reviewed_by_staff_id,organization_id,reviewed_by_user_id) REFERENCES hms.staff(id,organization_id,user_id) NOT VALID,
  ADD CONSTRAINT leave_requests_approver_staff_scope_v1_fkey
    FOREIGN KEY (approved_by_staff_id,organization_id,reviewed_by_user_id) REFERENCES hms.staff(id,organization_id,user_id) NOT VALID,
  ADD CONSTRAINT leave_requests_new_workflow_scope_v1_check
    CHECK (workflow_status='legacy_review' OR (organization_id IS NOT NULL AND facility_id IS NOT NULL
      AND created_by_user_id IS NOT NULL AND updated_by_staff_id IS NOT NULL AND updated_by_user_id IS NOT NULL)) NOT VALID;

CREATE UNIQUE INDEX IF NOT EXISTS attendance_id_org_v1_uq ON hms.attendance(id,organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_id_org_facility_staff_shift_v1_uq
  ON hms.attendance(id,organization_id,facility_id,staff_id,shift_id);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_id_org_facility_v1_uq
  ON hms.attendance(id,organization_id,facility_id);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_id_org_staff_v1_uq
  ON hms.attendance(id,organization_id,staff_id);
CREATE UNIQUE INDEX IF NOT EXISTS leave_requests_id_org_facility_staff_v1_uq
  ON hms.leave_requests(id,organization_id,facility_id,staff_id);
CREATE UNIQUE INDEX IF NOT EXISTS leave_requests_id_org_facility_v1_uq
  ON hms.leave_requests(id,organization_id,facility_id);
CREATE INDEX IF NOT EXISTS staff_shifts_scope_schedule_v1_idx
  ON hms.staff_shifts(organization_id,facility_id,department_id,scheduled_start,scheduled_end);
CREATE INDEX IF NOT EXISTS staff_shifts_staff_schedule_v1_idx
  ON hms.staff_shifts(organization_id,staff_id,scheduled_start,scheduled_end);
CREATE INDEX IF NOT EXISTS attendance_scope_date_v1_idx
  ON hms.attendance(organization_id,facility_id,attendance_date,workflow_status);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_staff_date_legacy_v1_uq
  ON hms.attendance(staff_id,attendance_date) WHERE shift_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS attendance_staff_date_shift_v1_uq
  ON hms.attendance(staff_id,attendance_date,shift_id) WHERE shift_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS leave_requests_scope_state_v1_idx
  ON hms.leave_requests(organization_id,facility_id,workflow_status,start_date,end_date);

CREATE TABLE hms.staff_scheduling_action_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid,
  actor_staff_id uuid NOT NULL,
  actor_user_id uuid NOT NULL,
  operation text NOT NULL,
  idempotency_key text NOT NULL CHECK (length(btrim(idempotency_key)) BETWEEN 8 AND 200),
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed')),
  response_json jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  FOREIGN KEY (facility_id,organization_id) REFERENCES hms.facilities(id,organization_id),
  FOREIGN KEY (actor_staff_id,organization_id,actor_user_id) REFERENCES hms.staff(id,organization_id,user_id),
  CHECK ((status='pending' AND response_json IS NULL AND completed_at IS NULL)
      OR (status='completed' AND response_json IS NOT NULL AND completed_at IS NOT NULL)),
  UNIQUE (organization_id,actor_user_id,operation,idempotency_key)
);
CREATE INDEX staff_scheduling_action_requests_created_v1_idx
  ON hms.staff_scheduling_action_requests(organization_id,created_at DESC);

CREATE TABLE hms.staff_scheduling_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid,
  department_id uuid,
  entity_type text NOT NULL CHECK (entity_type IN ('shift','attendance','attendance_correction','leave_request')),
  entity_id uuid NOT NULL,
  action text NOT NULL,
  version integer NOT NULL CHECK (version>0),
  old_values jsonb,
  new_values jsonb,
  reason text,
  actor_staff_id uuid NOT NULL,
  actor_user_id uuid NOT NULL,
  request_id uuid REFERENCES hms.staff_scheduling_action_requests(id),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (facility_id,organization_id) REFERENCES hms.facilities(id,organization_id),
  FOREIGN KEY (department_id,facility_id) REFERENCES hms.departments(id,facility_id),
  FOREIGN KEY (actor_staff_id,organization_id,actor_user_id) REFERENCES hms.staff(id,organization_id,user_id)
);
CREATE INDEX staff_scheduling_history_entity_v1_idx
  ON hms.staff_scheduling_history(organization_id,entity_type,entity_id,occurred_at,id);

CREATE TABLE hms.staff_attendance_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL,
  department_id uuid NOT NULL,
  attendance_id uuid NOT NULL,
  shift_id uuid NOT NULL,
  staff_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('clock_in','clock_out')),
  occurred_at timestamptz NOT NULL,
  actor_staff_id uuid NOT NULL,
  actor_user_id uuid NOT NULL,
  request_id uuid NOT NULL REFERENCES hms.staff_scheduling_action_requests(id),
  FOREIGN KEY (facility_id,organization_id) REFERENCES hms.facilities(id,organization_id),
  FOREIGN KEY (department_id,facility_id) REFERENCES hms.departments(id,facility_id),
  FOREIGN KEY (attendance_id,organization_id,facility_id,shift_id,staff_id)
    REFERENCES hms.attendance(id,organization_id,facility_id,shift_id,staff_id),
  FOREIGN KEY (shift_id,organization_id,facility_id,staff_id)
    REFERENCES hms.staff_shifts(id,organization_id,facility_id,staff_id),
  FOREIGN KEY (actor_staff_id,organization_id,actor_user_id) REFERENCES hms.staff(id,organization_id,user_id),
  CHECK (actor_staff_id=staff_id)
);
CREATE UNIQUE INDEX staff_attendance_events_one_type_v1_uq
  ON hms.staff_attendance_events(attendance_id,event_type);
CREATE INDEX staff_attendance_events_history_v1_idx
  ON hms.staff_attendance_events(organization_id,attendance_id,occurred_at,id);

CREATE TABLE hms.attendance_correction_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL,
  department_id uuid NOT NULL,
  attendance_id uuid NOT NULL,
  requested_check_in_at timestamptz,
  requested_check_out_at timestamptz,
  original_check_in_at timestamptz,
  original_check_out_at timestamptz,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','rejected','cancelled')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  requested_by_staff_id uuid NOT NULL,
  requested_by_user_id uuid NOT NULL,
  decided_by_staff_id uuid,
  decided_by_user_id uuid,
  decision_reason text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  request_id uuid NOT NULL REFERENCES hms.staff_scheduling_action_requests(id),
  applied_at timestamptz,
  applied_attendance_version integer,
  FOREIGN KEY (facility_id,organization_id) REFERENCES hms.facilities(id,organization_id),
  FOREIGN KEY (department_id,facility_id) REFERENCES hms.departments(id,facility_id),
  FOREIGN KEY (attendance_id,organization_id,facility_id) REFERENCES hms.attendance(id,organization_id,facility_id),
  FOREIGN KEY (attendance_id,organization_id,requested_by_staff_id) REFERENCES hms.attendance(id,organization_id,staff_id),
  FOREIGN KEY (requested_by_staff_id,organization_id,requested_by_user_id) REFERENCES hms.staff(id,organization_id,user_id),
  FOREIGN KEY (decided_by_staff_id,organization_id,decided_by_user_id) REFERENCES hms.staff(id,organization_id,user_id),
  CHECK (requested_check_in_at IS NOT NULL OR requested_check_out_at IS NOT NULL),
  CHECK ((requested_check_in_at IS NULL OR requested_check_out_at IS NULL) OR requested_check_out_at>=requested_check_in_at),
  CHECK ((status IN ('requested','cancelled') AND decided_by_staff_id IS NULL AND decided_at IS NULL
          AND applied_at IS NULL AND applied_attendance_version IS NULL)
      OR (status='rejected' AND decided_by_staff_id IS NOT NULL AND decided_at IS NOT NULL
          AND applied_at IS NULL AND applied_attendance_version IS NULL)
      OR (status='approved' AND decided_by_staff_id IS NOT NULL AND decided_at IS NOT NULL
          AND applied_at IS NOT NULL AND applied_attendance_version IS NOT NULL))
);
CREATE INDEX attendance_corrections_queue_v1_idx
  ON hms.attendance_correction_requests(organization_id,facility_id,status,requested_at);
CREATE UNIQUE INDEX attendance_corrections_one_pending_v1_uq
  ON hms.attendance_correction_requests(attendance_id) WHERE status='requested';

CREATE TABLE hms.leave_request_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid,
  leave_request_id uuid NOT NULL,
  action text NOT NULL,
  version integer NOT NULL CHECK (version>0),
  old_values jsonb,
  new_values jsonb,
  reason text,
  actor_staff_id uuid NOT NULL,
  actor_user_id uuid NOT NULL,
  request_id uuid REFERENCES hms.staff_scheduling_action_requests(id),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (facility_id,organization_id) REFERENCES hms.facilities(id,organization_id),
  FOREIGN KEY (leave_request_id,organization_id,facility_id)
    REFERENCES hms.leave_requests(id,organization_id,facility_id),
  FOREIGN KEY (actor_staff_id,organization_id,actor_user_id) REFERENCES hms.staff(id,organization_id,user_id)
);
CREATE INDEX leave_request_history_entity_v1_idx
  ON hms.leave_request_history(organization_id,leave_request_id,occurred_at,id);

CREATE OR REPLACE FUNCTION hms.staff_scheduling_reject_history_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Staff scheduling history and attendance events are append-only.' USING ERRCODE='55000';
END;
$$;
CREATE TRIGGER staff_scheduling_history_append_only
  BEFORE UPDATE OR DELETE ON hms.staff_scheduling_history
  FOR EACH ROW EXECUTE FUNCTION hms.staff_scheduling_reject_history_mutation();
CREATE TRIGGER staff_attendance_events_append_only
  BEFORE UPDATE OR DELETE ON hms.staff_attendance_events
  FOR EACH ROW EXECUTE FUNCTION hms.staff_scheduling_reject_history_mutation();
CREATE TRIGGER leave_request_history_append_only
  BEFORE UPDATE OR DELETE ON hms.leave_request_history
  FOR EACH ROW EXECUTE FUNCTION hms.staff_scheduling_reject_history_mutation();

CREATE OR REPLACE FUNCTION hms.staff_scheduling_guard_action_request()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Staff scheduling idempotency requests cannot be deleted.' USING ERRCODE='55000';
  END IF;
  IF TG_OP='INSERT' AND NEW.status<>'pending' THEN
    RAISE EXCEPTION 'Staff scheduling idempotency requests must begin pending.' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND (
    OLD.status<>'pending' OR NEW.status<>'completed'
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.facility_id IS DISTINCT FROM OLD.facility_id
    OR NEW.actor_staff_id IS DISTINCT FROM OLD.actor_staff_id
    OR NEW.actor_user_id IS DISTINCT FROM OLD.actor_user_id
    OR NEW.operation IS DISTINCT FROM OLD.operation
    OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
    OR NEW.request_hash IS DISTINCT FROM OLD.request_hash
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.response_json IS NULL OR NEW.completed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Only pending Staff scheduling idempotency requests may be completed.' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER staff_scheduling_action_requests_guard
  BEFORE INSERT OR UPDATE OR DELETE ON hms.staff_scheduling_action_requests
  FOR EACH ROW EXECUTE FUNCTION hms.staff_scheduling_guard_action_request();

CREATE OR REPLACE FUNCTION hms.staff_scheduling_require_completed_action_request()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM hms.staff_scheduling_action_requests WHERE id=NEW.id AND status<>'completed') THEN
    RAISE EXCEPTION 'Staff scheduling idempotency request must complete before commit.' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER staff_scheduling_action_requests_complete_before_commit
  AFTER INSERT ON hms.staff_scheduling_action_requests
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION hms.staff_scheduling_require_completed_action_request();

CREATE OR REPLACE FUNCTION hms.staff_scheduling_guard_finalized_records()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Staff scheduling records cannot be deleted; preserve the record and use an explicit workflow action.' USING ERRCODE='55000';
  END IF;
  IF TG_TABLE_NAME='attendance' THEN
    IF OLD.workflow_status IN ('closed','corrected') AND NEW.workflow_status='corrected'
       AND NEW.version=OLD.version+1
       AND NEW.id IS NOT DISTINCT FROM OLD.id
       AND NEW.organization_id IS NOT DISTINCT FROM OLD.organization_id
       AND NEW.facility_id IS NOT DISTINCT FROM OLD.facility_id
       AND NEW.staff_id IS NOT DISTINCT FROM OLD.staff_id
       AND NEW.attendance_date IS NOT DISTINCT FROM OLD.attendance_date
       AND NEW.shift_id IS NOT DISTINCT FROM OLD.shift_id
       AND NEW.created_by_staff_id IS NOT DISTINCT FROM OLD.created_by_staff_id
       AND NEW.created_by_user_id IS NOT DISTINCT FROM OLD.created_by_user_id
       AND NEW.source IS NOT DISTINCT FROM OLD.source
       AND NEW.notes IS NOT DISTINCT FROM OLD.notes
       AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at
       AND NEW.updated_by_staff_id IS NOT NULL
       AND NEW.updated_by_user_id IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM hms.attendance_correction_requests cr
         WHERE cr.attendance_id=OLD.id AND cr.organization_id=OLD.organization_id
           AND cr.status='approved' AND cr.applied_attendance_version=NEW.version
           AND cr.decided_by_staff_id=NEW.updated_by_staff_id AND cr.decided_by_user_id=NEW.updated_by_user_id
           AND NEW.check_in_at IS NOT DISTINCT FROM COALESCE(cr.requested_check_in_at,cr.original_check_in_at)
           AND NEW.check_out_at IS NOT DISTINCT FROM COALESCE(cr.requested_check_out_at,cr.original_check_out_at)
       ) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF OLD.workflow_status IN ('completed','cancelled','missed','closed','corrected','approved','rejected')
     AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Final Staff scheduling records are immutable; submit a controlled correction.' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER staff_shifts_protect_terminal_v1
  BEFORE UPDATE OR DELETE ON hms.staff_shifts
  FOR EACH ROW EXECUTE FUNCTION hms.staff_scheduling_guard_finalized_records();
CREATE TRIGGER attendance_protect_terminal_v1
  BEFORE UPDATE OR DELETE ON hms.attendance
  FOR EACH ROW EXECUTE FUNCTION hms.staff_scheduling_guard_finalized_records();
CREATE TRIGGER leave_requests_protect_terminal_v1
  BEFORE UPDATE OR DELETE ON hms.leave_requests
  FOR EACH ROW EXECUTE FUNCTION hms.staff_scheduling_guard_finalized_records();

CREATE OR REPLACE FUNCTION hms.staff_scheduling_guard_correction_request()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' OR OLD.status<>'requested' OR NEW.status NOT IN ('approved','rejected','cancelled')
     OR NEW.id IS DISTINCT FROM OLD.id
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.facility_id IS DISTINCT FROM OLD.facility_id
     OR NEW.department_id IS DISTINCT FROM OLD.department_id
     OR NEW.attendance_id IS DISTINCT FROM OLD.attendance_id
     OR NEW.requested_check_in_at IS DISTINCT FROM OLD.requested_check_in_at
     OR NEW.requested_check_out_at IS DISTINCT FROM OLD.requested_check_out_at
     OR NEW.original_check_in_at IS DISTINCT FROM OLD.original_check_in_at
     OR NEW.original_check_out_at IS DISTINCT FROM OLD.original_check_out_at
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.requested_by_staff_id IS DISTINCT FROM OLD.requested_by_staff_id
     OR NEW.requested_by_user_id IS DISTINCT FROM OLD.requested_by_user_id
     OR NEW.requested_at IS DISTINCT FROM OLD.requested_at
     OR NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.version<>OLD.version+1
     OR NEW.decided_by_staff_id IS NULL OR NEW.decided_by_user_id IS NULL OR NEW.decided_at IS NULL
     OR (NEW.status='approved' AND (NEW.applied_at IS NULL OR NEW.applied_attendance_version IS NULL))
     OR (NEW.status<>'approved' AND (NEW.applied_at IS NOT NULL OR NEW.applied_attendance_version IS NOT NULL)) THEN
    RAISE EXCEPTION 'Attendance correction requests are immutable except for one explicit decision.' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER attendance_correction_requests_decision_guard
  BEFORE UPDATE OR DELETE ON hms.attendance_correction_requests
  FOR EACH ROW EXECUTE FUNCTION hms.staff_scheduling_guard_correction_request();

INSERT INTO hms.permissions(code,name,module,description) VALUES
  ('staff_scheduling.read','Read staff schedules','Staff Scheduling','View facility and department scoped staff rosters and schedule history.'),
  ('staff_scheduling.create','Create staff schedules','Staff Scheduling','Create assigned staff shifts within an authorized facility and department.'),
  ('staff_scheduling.assign','Assign or reassign shifts','Staff Scheduling','Assign or reassign an active staff member to an authorized shift.'),
  ('staff_scheduling.update','Reschedule staff shifts','Staff Scheduling','Change planned shift times using an explicit versioned action.'),
  ('staff_scheduling.cancel','Cancel or close shifts','Staff Scheduling','Cancel or explicitly mark a shift completed or missed.'),
  ('attendance.read','Read attendance','Staff Scheduling','View organization and facility scoped attendance records.'),
  ('attendance.clock','Record own attendance','Staff Scheduling','Clock in and out for the authenticated staff member only.'),
  ('attendance.correction_request','Request attendance correction','Staff Scheduling','Submit a reasoned attendance correction request.'),
  ('attendance.correction_review','Review attendance correction','Staff Scheduling','Approve or reject a pending attendance correction.'),
  ('leave_requests.read','Read leave requests','Staff Scheduling','View scoped leave requests and their review history.'),
  ('leave_requests.create','Request leave','Staff Scheduling','Submit a leave request for the authenticated staff member.'),
  ('leave_requests.review','Review leave request','Staff Scheduling','Move a requested leave item into review.'),
  ('leave_requests.approve','Approve leave request','Staff Scheduling','Approve a pending leave request.'),
  ('leave_requests.reject','Reject leave request','Staff Scheduling','Reject a pending leave request with reason.'),
  ('leave_requests.cancel','Cancel leave request','Staff Scheduling','Cancel the requester''s unreviewed leave request.')
ON CONFLICT (code) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM (VALUES
      ('staff_scheduling.read','Read staff schedules'),
      ('staff_scheduling.create','Create staff schedules'),
      ('staff_scheduling.assign','Assign or reassign shifts'),
      ('staff_scheduling.update','Reschedule staff shifts'),
      ('staff_scheduling.cancel','Cancel or close shifts'),
      ('attendance.read','Read attendance'),
      ('attendance.clock','Record own attendance'),
      ('attendance.correction_request','Request attendance correction'),
      ('attendance.correction_review','Review attendance correction'),
      ('leave_requests.read','Read leave requests'),
      ('leave_requests.create','Request leave'),
      ('leave_requests.review','Review leave request'),
      ('leave_requests.approve','Approve leave request'),
      ('leave_requests.reject','Reject leave request'),
      ('leave_requests.cancel','Cancel leave request')
    ) expected(code,name)
    LEFT JOIN hms.permissions p ON p.code=expected.code
    WHERE p.id IS NULL OR p.name<>expected.name OR p.module<>'Staff Scheduling'
  ) THEN
    RAISE EXCEPTION 'Staff scheduling permission catalog has a conflicting permission definition.';
  END IF;
END;
$$;

-- Deliberately no role_permissions or user_roles are added. Access remains
-- disabled until administrators grant the new permissions intentionally.

COMMIT;
