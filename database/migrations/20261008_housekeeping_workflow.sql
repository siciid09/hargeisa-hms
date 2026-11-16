BEGIN;

CREATE TABLE hms.housekeeping_action_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  operation text NOT NULL,
  idempotency_key text NOT NULL,
  request_hash text NOT NULL,
  request_status text NOT NULL DEFAULT 'pending'
    CHECK (request_status IN ('pending', 'completed')),
  response_json jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT housekeeping_action_requests_key_length
    CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  CONSTRAINT housekeeping_action_requests_hash_format
    CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT housekeeping_action_requests_completion
    CHECK ((request_status = 'pending' AND response_json IS NULL AND completed_at IS NULL)
      OR (request_status = 'completed' AND response_json IS NOT NULL AND completed_at IS NOT NULL)),
  CONSTRAINT housekeeping_action_requests_actor_operation_key_uq
    UNIQUE (organization_id, actor_user_id, operation, idempotency_key),
  CONSTRAINT housekeeping_action_requests_id_scope_uq
    UNIQUE (id, organization_id, facility_id),
  CONSTRAINT housekeeping_action_requests_facility_org_fk
    FOREIGN KEY (facility_id, organization_id)
    REFERENCES hms.facilities(id, organization_id)
);

CREATE TABLE hms.housekeeping_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  department_id uuid,
  location_id uuid,
  task_type text NOT NULL CHECK (task_type IN (
    'routine_cleaning', 'room_turnover', 'discharge_cleaning',
    'scheduled_area_cleaning', 'urgent_cleaning_request', 'special_request'
  )),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 180),
  description text CHECK (description IS NULL OR length(description) <= 2000),
  priority text NOT NULL DEFAULT 'standard' CHECK (priority IN ('standard', 'urgent')),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN (
    'requested', 'scheduled', 'assigned', 'in_progress', 'completed',
    'verified', 'returned_for_rework', 'cancelled'
  )),
  scheduled_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  verified_at timestamptz,
  cancelled_at timestamptz,
  cancellation_reason text,
  requested_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  requested_by_staff_id uuid NOT NULL,
  assigned_staff_id uuid,
  verified_by_user_id uuid REFERENCES hms.app_users(id),
  verified_by_staff_id uuid,
  updated_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  updated_by_staff_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT housekeeping_tasks_id_scope_uq UNIQUE (id, organization_id, facility_id),
  CONSTRAINT housekeeping_tasks_facility_org_fk
    FOREIGN KEY (facility_id, organization_id)
    REFERENCES hms.facilities(id, organization_id),
  CONSTRAINT housekeeping_tasks_department_facility_fk
    FOREIGN KEY (department_id, facility_id)
    REFERENCES hms.departments(id, facility_id),
  CONSTRAINT housekeeping_tasks_location_facility_fk
    FOREIGN KEY (location_id, facility_id)
    REFERENCES hms.locations(id, facility_id),
  CONSTRAINT housekeeping_tasks_requester_org_fk
    FOREIGN KEY (requested_by_staff_id, organization_id)
    REFERENCES hms.staff(id, organization_id),
  CONSTRAINT housekeeping_tasks_assignee_org_fk
    FOREIGN KEY (assigned_staff_id, organization_id)
    REFERENCES hms.staff(id, organization_id),
  CONSTRAINT housekeeping_tasks_verifier_org_fk
    FOREIGN KEY (verified_by_staff_id, organization_id, verified_by_user_id)
    REFERENCES hms.staff(id, organization_id, user_id),
  CONSTRAINT housekeeping_tasks_updated_by_org_fk
    FOREIGN KEY (updated_by_staff_id, organization_id, updated_by_user_id)
    REFERENCES hms.staff(id, organization_id, user_id),
  CONSTRAINT housekeeping_tasks_requester_pair_fk
    FOREIGN KEY (requested_by_staff_id, organization_id, requested_by_user_id)
    REFERENCES hms.staff(id, organization_id, user_id)
);

CREATE TABLE hms.housekeeping_task_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  task_id uuid NOT NULL,
  task_version integer NOT NULL CHECK (task_version > 0),
  action text NOT NULL CHECK (action IN (
    'requested', 'scheduled', 'assigned', 'reassigned', 'started',
    'completed', 'verified', 'returned_for_rework', 'cancelled'
  )),
  from_status text,
  to_status text NOT NULL,
  actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  actor_staff_id uuid NOT NULL,
  previous_assigned_staff_id uuid,
  assigned_staff_id uuid,
  reason text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  action_request_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT housekeeping_task_events_version_uq UNIQUE (task_id, task_version),
  CONSTRAINT housekeeping_task_events_task_scope_fk
    FOREIGN KEY (task_id, organization_id, facility_id)
    REFERENCES hms.housekeeping_tasks(id, organization_id, facility_id),
  CONSTRAINT housekeeping_task_events_actor_org_fk
    FOREIGN KEY (actor_staff_id, organization_id, actor_user_id)
    REFERENCES hms.staff(id, organization_id, user_id),
  CONSTRAINT housekeeping_task_events_previous_assignee_org_fk
    FOREIGN KEY (previous_assigned_staff_id, organization_id)
    REFERENCES hms.staff(id, organization_id),
  CONSTRAINT housekeeping_task_events_assignee_org_fk
    FOREIGN KEY (assigned_staff_id, organization_id)
    REFERENCES hms.staff(id, organization_id),
  CONSTRAINT housekeeping_task_events_request_scope_fk
    FOREIGN KEY (action_request_id, organization_id, facility_id)
    REFERENCES hms.housekeeping_action_requests(id, organization_id, facility_id)
);

CREATE INDEX housekeeping_tasks_facility_status_created_idx
  ON hms.housekeeping_tasks(organization_id, facility_id, status, created_at DESC);
CREATE INDEX housekeeping_tasks_facility_schedule_idx
  ON hms.housekeeping_tasks(organization_id, facility_id, scheduled_at)
  WHERE scheduled_at IS NOT NULL;
CREATE INDEX housekeeping_tasks_location_history_idx
  ON hms.housekeeping_tasks(organization_id, location_id, created_at DESC);
CREATE INDEX housekeeping_tasks_assignee_status_idx
  ON hms.housekeeping_tasks(organization_id, assigned_staff_id, status)
  WHERE assigned_staff_id IS NOT NULL;
CREATE INDEX housekeeping_task_events_task_history_idx
  ON hms.housekeeping_task_events(organization_id, task_id, occurred_at DESC, id DESC);

CREATE OR REPLACE FUNCTION hms.housekeeping_guard_task()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Housekeeping task history cannot be deleted.' USING ERRCODE = '55000';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'requested' OR NEW.version <> 1 THEN
      RAISE EXCEPTION 'Housekeeping tasks must begin as requested at version one.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.facility_id IS DISTINCT FROM OLD.facility_id
    OR NEW.department_id IS DISTINCT FROM OLD.department_id
    OR NEW.location_id IS DISTINCT FROM OLD.location_id
    OR NEW.task_type IS DISTINCT FROM OLD.task_type
    OR NEW.requested_by_user_id IS DISTINCT FROM OLD.requested_by_user_id
    OR NEW.requested_by_staff_id IS DISTINCT FROM OLD.requested_by_staff_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Housekeeping task ownership and request identity are immutable.' USING ERRCODE = '55000';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'Housekeeping task versions must increase by exactly one.' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cancelled housekeeping tasks are terminal.' USING ERRCODE = '55000';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'requested' AND NEW.status IN ('scheduled', 'assigned', 'cancelled')) OR
    (OLD.status = 'scheduled' AND NEW.status IN ('assigned', 'cancelled')) OR
    (OLD.status = 'assigned' AND NEW.status IN ('in_progress', 'cancelled')) OR
    (OLD.status = 'in_progress' AND NEW.status = 'completed') OR
    (OLD.status = 'completed' AND NEW.status IN ('verified', 'returned_for_rework')) OR
    (OLD.status = 'returned_for_rework' AND NEW.status IN ('assigned', 'in_progress'))
  ) THEN
    RAISE EXCEPTION 'Invalid housekeeping task lifecycle transition.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER housekeeping_tasks_guard
  BEFORE INSERT OR UPDATE OR DELETE ON hms.housekeeping_tasks
  FOR EACH ROW EXECUTE FUNCTION hms.housekeeping_guard_task();

CREATE OR REPLACE FUNCTION hms.housekeeping_guard_event()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_status text;
DECLARE current_version integer;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Housekeeping task events are append-only.' USING ERRCODE = '55000';
  END IF;
  SELECT status, version INTO current_status, current_version
  FROM hms.housekeeping_tasks
  WHERE id = NEW.task_id
    AND organization_id = NEW.organization_id
    AND facility_id = NEW.facility_id;
  IF current_status IS DISTINCT FROM NEW.to_status OR current_version IS DISTINCT FROM NEW.task_version THEN
    RAISE EXCEPTION 'Housekeeping event does not match the task state and version.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER housekeeping_task_events_append_only
  BEFORE INSERT OR UPDATE OR DELETE ON hms.housekeeping_task_events
  FOR EACH ROW EXECUTE FUNCTION hms.housekeeping_guard_event();

CREATE OR REPLACE FUNCTION hms.housekeeping_require_task_event()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM hms.housekeeping_task_events e
    WHERE e.task_id = NEW.id
      AND e.organization_id = NEW.organization_id
      AND e.facility_id = NEW.facility_id
      AND e.task_version = NEW.version
  ) THEN
    RAISE EXCEPTION 'Every housekeeping task version requires an immutable event.' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER housekeeping_task_event_required
  AFTER INSERT OR UPDATE ON hms.housekeeping_tasks
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION hms.housekeeping_require_task_event();

CREATE OR REPLACE FUNCTION hms.housekeeping_guard_action_request()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Housekeeping idempotency records cannot be deleted.' USING ERRCODE = '55000';
  END IF;
  IF OLD.request_status <> 'pending'
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.facility_id IS DISTINCT FROM OLD.facility_id
    OR NEW.actor_user_id IS DISTINCT FROM OLD.actor_user_id
    OR NEW.operation IS DISTINCT FROM OLD.operation
    OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
    OR NEW.request_hash IS DISTINCT FROM OLD.request_hash
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.request_status <> 'completed' THEN
    RAISE EXCEPTION 'Housekeeping idempotency records only allow one pending-to-completed update.' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER housekeeping_action_requests_guard
  BEFORE UPDATE OR DELETE ON hms.housekeeping_action_requests
  FOR EACH ROW EXECUTE FUNCTION hms.housekeeping_guard_action_request();

INSERT INTO hms.permissions (code, name, module, description) VALUES
  ('housekeeping.read', 'Read Housekeeping', 'Housekeeping', 'View housekeeping tasks, operational status, and history in authorized scopes.'),
  ('housekeeping.create', 'Create Housekeeping Requests', 'Housekeeping', 'Request operational housekeeping work in authorized scopes.'),
  ('housekeeping.schedule', 'Schedule Housekeeping', 'Housekeeping', 'Schedule or reschedule operational housekeeping tasks.'),
  ('housekeeping.assign', 'Assign Housekeeping', 'Housekeeping', 'Assign and reassign eligible staff to housekeeping tasks.'),
  ('housekeeping.execute', 'Execute Housekeeping Tasks', 'Housekeeping', 'Start and record completion of assigned housekeeping tasks.'),
  ('housekeeping.verify', 'Verify Housekeeping Tasks', 'Housekeeping', 'Record optional operational verification or return a task for rework.'),
  ('housekeeping.cancel', 'Cancel Housekeeping Tasks', 'Housekeeping', 'Cancel a not-yet-started housekeeping task with a reason.')
ON CONFLICT (code) DO NOTHING;

COMMIT;
