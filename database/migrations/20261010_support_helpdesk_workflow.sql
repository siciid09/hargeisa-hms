BEGIN;

-- Ensure Support's composite foreign keys also install on the captured baseline.
-- Reuse equivalent unique keys already created by other workflow migrations.
DO $support_scope_keys$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indrelid='hms.staff'::regclass AND i.indisunique AND i.indisvalid AND i.indpred IS NULL
      AND i.indnkeyatts=3
      AND (SELECT array_agg(a.attname ORDER BY k.ordinality)
        FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
        JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
        WHERE k.ordinality<=i.indnkeyatts)=ARRAY['id','organization_id','user_id']::name[]
  ) THEN
    EXECUTE 'CREATE UNIQUE INDEX support_staff_id_org_user_uq ON hms.staff (id, organization_id, user_id)';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indrelid='hms.staff'::regclass AND i.indisunique AND i.indisvalid AND i.indpred IS NULL
      AND i.indnkeyatts=2
      AND (SELECT array_agg(a.attname ORDER BY k.ordinality)
        FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
        JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
        WHERE k.ordinality<=i.indnkeyatts)=ARRAY['id','organization_id']::name[]
  ) THEN
    EXECUTE 'CREATE UNIQUE INDEX support_staff_id_org_uq ON hms.staff (id, organization_id)';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indrelid='hms.facilities'::regclass AND i.indisunique AND i.indisvalid AND i.indpred IS NULL
      AND i.indnkeyatts=2
      AND (SELECT array_agg(a.attname ORDER BY k.ordinality)
        FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
        JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
        WHERE k.ordinality<=i.indnkeyatts)=ARRAY['id','organization_id']::name[]
  ) THEN
    EXECUTE 'CREATE UNIQUE INDEX support_facilities_id_org_uq ON hms.facilities (id, organization_id)';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indrelid='hms.departments'::regclass AND i.indisunique AND i.indisvalid AND i.indpred IS NULL
      AND i.indnkeyatts=2
      AND (SELECT array_agg(a.attname ORDER BY k.ordinality)
        FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
        JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
        WHERE k.ordinality<=i.indnkeyatts)=ARRAY['id','facility_id']::name[]
  ) THEN
    EXECUTE 'CREATE UNIQUE INDEX support_departments_id_facility_uq ON hms.departments (id, facility_id)';
  END IF;
END
$support_scope_keys$;

CREATE TABLE hms.support_action_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  actor_staff_id uuid NOT NULL,
  operation text NOT NULL CHECK (length(btrim(operation)) BETWEEN 1 AND 120),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  request_status text NOT NULL DEFAULT 'pending'
    CHECK (request_status IN ('pending', 'completed')),
  response_json jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT support_action_requests_completion_check CHECK (
    (request_status = 'pending' AND response_json IS NULL AND completed_at IS NULL)
    OR (request_status = 'completed' AND response_json IS NOT NULL AND completed_at IS NOT NULL)
  ),
  CONSTRAINT support_action_requests_actor_operation_key_uq
    UNIQUE (organization_id, actor_user_id, operation, idempotency_key),
  CONSTRAINT support_action_requests_id_organization_uq UNIQUE (id, organization_id),
  CONSTRAINT support_action_requests_actor_staff_org_user_fk
    FOREIGN KEY (actor_staff_id, organization_id, actor_user_id)
    REFERENCES hms.staff(id, organization_id, user_id)
);

CREATE TABLE hms.support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid,
  department_id uuid,
  requester_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  requester_staff_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN (
    'it_support', 'application_problem', 'account_access',
    'hardware_software', 'system_problem', 'general_support'
  )),
  priority text NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 3 AND 180),
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 3 AND 4000),
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'triaged', 'assigned', 'in_progress', 'waiting', 'resolved', 'closed', 'cancelled')),
  assigned_staff_id uuid,
  resolution_summary text,
  waiting_reason text,
  cancellation_reason text,
  source text NOT NULL DEFAULT 'in_app' CHECK (source = 'in_app'),
  source_entity_type text,
  source_entity_id uuid,
  created_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  updated_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  closed_at timestamptz,
  cancelled_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  CONSTRAINT support_tickets_id_organization_uq UNIQUE (id, organization_id),
  CONSTRAINT support_tickets_facility_organization_fk
    FOREIGN KEY (facility_id, organization_id)
    REFERENCES hms.facilities(id, organization_id),
  CONSTRAINT support_tickets_department_facility_fk
    FOREIGN KEY (department_id, facility_id)
    REFERENCES hms.departments(id, facility_id),
  CONSTRAINT support_tickets_requester_staff_org_user_fk
    FOREIGN KEY (requester_staff_id, organization_id, requester_user_id)
    REFERENCES hms.staff(id, organization_id, user_id),
  CONSTRAINT support_tickets_assignee_organization_fk
    FOREIGN KEY (assigned_staff_id, organization_id)
    REFERENCES hms.staff(id, organization_id),
  CONSTRAINT support_tickets_department_requires_facility_check
    CHECK (department_id IS NULL OR facility_id IS NOT NULL),
  CONSTRAINT support_tickets_source_reference_pair_check
    CHECK ((source_entity_type IS NULL) = (source_entity_id IS NULL)),
  CONSTRAINT support_tickets_workflow_fields_check CHECK (
    (status IN ('assigned', 'in_progress', 'waiting', 'resolved', 'closed') AND assigned_staff_id IS NOT NULL)
    OR (status IN ('open', 'triaged', 'cancelled'))
  ),
  CONSTRAINT support_tickets_waiting_reason_check
    CHECK (status <> 'waiting' OR length(btrim(waiting_reason)) BETWEEN 2 AND 1000),
  CONSTRAINT support_tickets_resolution_check
    CHECK (status NOT IN ('resolved', 'closed') OR length(btrim(resolution_summary)) BETWEEN 2 AND 2000),
  CONSTRAINT support_tickets_cancellation_check
    CHECK (status <> 'cancelled' OR length(btrim(cancellation_reason)) BETWEEN 2 AND 1000),
  CONSTRAINT support_tickets_resolved_at_check
    CHECK ((status IN ('resolved', 'closed')) = (resolved_at IS NOT NULL)),
  CONSTRAINT support_tickets_closed_at_check
    CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
  CONSTRAINT support_tickets_cancelled_at_check
    CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);

CREATE TABLE hms.support_ticket_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  ticket_id uuid NOT NULL,
  ticket_version integer NOT NULL CHECK (ticket_version > 0),
  action text NOT NULL CHECK (action IN (
    'opened', 'triaged', 'assigned', 'reassigned', 'started',
    'waiting', 'resumed', 'resolved', 'closed', 'cancelled'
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
  CONSTRAINT support_ticket_events_ticket_version_uq UNIQUE (ticket_id, ticket_version),
  CONSTRAINT support_ticket_events_ticket_scope_fk
    FOREIGN KEY (ticket_id, organization_id)
    REFERENCES hms.support_tickets(id, organization_id),
  CONSTRAINT support_ticket_events_actor_staff_org_user_fk
    FOREIGN KEY (actor_staff_id, organization_id, actor_user_id)
    REFERENCES hms.staff(id, organization_id, user_id),
  CONSTRAINT support_ticket_events_previous_assignee_org_fk
    FOREIGN KEY (previous_assigned_staff_id, organization_id)
    REFERENCES hms.staff(id, organization_id),
  CONSTRAINT support_ticket_events_assignee_org_fk
    FOREIGN KEY (assigned_staff_id, organization_id)
    REFERENCES hms.staff(id, organization_id),
  CONSTRAINT support_ticket_events_action_request_scope_fk
    FOREIGN KEY (action_request_id, organization_id)
    REFERENCES hms.support_action_requests(id, organization_id)
);

CREATE INDEX support_tickets_org_status_created_idx
  ON hms.support_tickets (organization_id, status, created_at DESC);
CREATE INDEX support_tickets_facility_status_created_idx
  ON hms.support_tickets (organization_id, facility_id, status, created_at DESC)
  WHERE facility_id IS NOT NULL;
CREATE INDEX support_tickets_department_status_created_idx
  ON hms.support_tickets (organization_id, department_id, status, created_at DESC)
  WHERE department_id IS NOT NULL;
CREATE INDEX support_tickets_requester_created_idx
  ON hms.support_tickets (organization_id, requester_user_id, created_at DESC);
CREATE INDEX support_tickets_assignee_status_idx
  ON hms.support_tickets (organization_id, assigned_staff_id, status)
  WHERE assigned_staff_id IS NOT NULL;
CREATE INDEX support_ticket_events_history_idx
  ON hms.support_ticket_events (organization_id, ticket_id, occurred_at, id);

CREATE OR REPLACE FUNCTION hms.support_guard_ticket()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Support tickets cannot be deleted.' USING ERRCODE = '55000';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'open' OR NEW.version <> 1 OR NEW.assigned_staff_id IS NOT NULL THEN
      RAISE EXCEPTION 'Support tickets must begin open, unassigned, at version one.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.facility_id IS DISTINCT FROM OLD.facility_id
    OR NEW.department_id IS DISTINCT FROM OLD.department_id
    OR NEW.requester_user_id IS DISTINCT FROM OLD.requester_user_id
    OR NEW.requester_staff_id IS DISTINCT FROM OLD.requester_staff_id
    OR NEW.category IS DISTINCT FROM OLD.category
    OR NEW.priority IS DISTINCT FROM OLD.priority
    OR NEW.title IS DISTINCT FROM OLD.title
    OR NEW.description IS DISTINCT FROM OLD.description
    OR NEW.source IS DISTINCT FROM OLD.source
    OR NEW.source_entity_type IS DISTINCT FROM OLD.source_entity_type
    OR NEW.source_entity_id IS DISTINCT FROM OLD.source_entity_id
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Support ticket request identity is immutable.' USING ERRCODE = '55000';
  END IF;

  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'Support ticket versions must increase by exactly one.' USING ERRCODE = '23514';
  END IF;
  IF OLD.status IN ('closed', 'cancelled') THEN
    RAISE EXCEPTION 'Closed and cancelled Support tickets are terminal.' USING ERRCODE = '55000';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'open' AND NEW.status IN ('triaged', 'cancelled')) OR
    (OLD.status = 'triaged' AND NEW.status IN ('assigned', 'cancelled')) OR
    (OLD.status = 'assigned' AND NEW.status IN ('in_progress', 'cancelled')) OR
    (OLD.status = 'in_progress' AND NEW.status IN ('waiting', 'resolved')) OR
    (OLD.status = 'waiting' AND NEW.status IN ('in_progress', 'resolved')) OR
    (OLD.status = 'resolved' AND NEW.status = 'closed')
  ) THEN
    RAISE EXCEPTION 'Invalid Support ticket lifecycle transition.' USING ERRCODE = '23514';
  END IF;

  IF NEW.status = OLD.status AND NOT (
    OLD.status IN ('assigned', 'in_progress', 'waiting')
    AND NEW.assigned_staff_id IS DISTINCT FROM OLD.assigned_staff_id
    AND NEW.assigned_staff_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Support ticket updates must be an explicit lifecycle action or reassignment.' USING ERRCODE = '23514';
  END IF;

  IF NEW.status IN ('assigned', 'in_progress', 'waiting', 'resolved', 'closed')
    AND NEW.assigned_staff_id IS NULL THEN
    RAISE EXCEPTION 'This Support ticket state requires an authorized assignee.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER support_tickets_guard
  BEFORE INSERT OR UPDATE OR DELETE ON hms.support_tickets
  FOR EACH ROW EXECUTE FUNCTION hms.support_guard_ticket();

CREATE OR REPLACE FUNCTION hms.support_guard_ticket_event()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_status text;
DECLARE current_version integer;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Support ticket history is append-only.' USING ERRCODE = '55000';
  END IF;
  SELECT status, version INTO current_status, current_version
  FROM hms.support_tickets
  WHERE id = NEW.ticket_id AND organization_id = NEW.organization_id;
  IF current_status IS DISTINCT FROM NEW.to_status OR current_version IS DISTINCT FROM NEW.ticket_version THEN
    RAISE EXCEPTION 'Support ticket event does not match the persisted state and version.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER support_ticket_events_append_only
  BEFORE INSERT OR UPDATE OR DELETE ON hms.support_ticket_events
  FOR EACH ROW EXECUTE FUNCTION hms.support_guard_ticket_event();

CREATE OR REPLACE FUNCTION hms.support_require_ticket_event()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM hms.support_ticket_events e
    WHERE e.ticket_id = NEW.id
      AND e.organization_id = NEW.organization_id
      AND e.ticket_version = NEW.version
  ) THEN
    RAISE EXCEPTION 'Every Support ticket version requires an immutable history event.' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER support_ticket_event_required
  AFTER INSERT OR UPDATE ON hms.support_tickets
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION hms.support_require_ticket_event();

CREATE OR REPLACE FUNCTION hms.support_guard_action_request()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Support idempotency records cannot be deleted.' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.request_status <> 'pending' OR NEW.response_json IS NOT NULL OR NEW.completed_at IS NOT NULL THEN
      RAISE EXCEPTION 'Support action requests must begin pending.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.request_status <> 'pending'
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.actor_user_id IS DISTINCT FROM OLD.actor_user_id
    OR NEW.actor_staff_id IS DISTINCT FROM OLD.actor_staff_id
    OR NEW.operation IS DISTINCT FROM OLD.operation
    OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
    OR NEW.request_hash IS DISTINCT FROM OLD.request_hash
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.request_status <> 'completed'
    OR NEW.response_json IS NULL
    OR NEW.completed_at IS NULL THEN
    RAISE EXCEPTION 'Support action requests allow one pending-to-completed update.' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER support_action_requests_guard
  BEFORE INSERT OR UPDATE OR DELETE ON hms.support_action_requests
  FOR EACH ROW EXECUTE FUNCTION hms.support_guard_action_request();

CREATE OR REPLACE FUNCTION hms.support_require_completed_action_request()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM hms.support_action_requests
    WHERE id = NEW.id AND request_status <> 'completed'
  ) THEN
    RAISE EXCEPTION 'Support action requests must complete before commit.' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER support_action_requests_complete_before_commit
  AFTER INSERT ON hms.support_action_requests
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION hms.support_require_completed_action_request();

INSERT INTO hms.permissions (code, name, module, description) VALUES
  ('support.read', 'Read Support Tickets', 'Support', 'View internal Support tickets within authorized organization and facility scopes.'),
  ('support.create', 'Create Support Tickets', 'Support', 'Create internal Support tickets and view tickets requested by the current user.'),
  ('support.update', 'Update Support Workflow', 'Support', 'Triage, start, wait, resume, and cancel Support tickets within authorized scopes.'),
  ('support.assign', 'Assign Support Tickets', 'Support', 'Assign and reassign Support tickets to authorized Support staff.'),
  ('support.resolve', 'Resolve Support Tickets', 'Support', 'Record a resolution for assigned Support tickets.'),
  ('support.close', 'Close Support Tickets', 'Support', 'Close resolved Support tickets.'),
  ('support.manage', 'Manage Support', 'Support', 'Manage Support tickets and qualify as an authorized Support assignee within granted scopes.')
ON CONFLICT (code) DO NOTHING;

COMMIT;
