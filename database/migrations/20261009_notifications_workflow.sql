BEGIN;

-- Notifications V1 extends the legacy in-app notification relation. Legacy
-- delivery rows remain intact; new application notifications use unread/read.
CREATE UNIQUE INDEX IF NOT EXISTS departments_id_facility_notifications_uq
  ON hms.departments(id, facility_id);

ALTER TABLE hms.notifications
  ADD COLUMN IF NOT EXISTS facility_id uuid,
  ADD COLUMN IF NOT EXISTS recipient_staff_id uuid,
  ADD COLUMN IF NOT EXISTS source_domain text,
  ADD COLUMN IF NOT EXISTS source_entity_type text,
  ADD COLUMN IF NOT EXISTS source_entity_id uuid,
  ADD COLUMN IF NOT EXISTS action_path text,
  ADD COLUMN IF NOT EXISTS action_label text,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS created_by_staff_id uuid,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;

ALTER TABLE hms.notifications
  ALTER COLUMN status SET DEFAULT 'unread',
  ALTER COLUMN priority SET DEFAULT 'normal';

ALTER TABLE hms.notifications
  ADD CONSTRAINT notifications_v1_recipient_required
    CHECK (recipient_user_id IS NOT NULL AND recipient_staff_id IS NOT NULL) NOT VALID,
  ADD CONSTRAINT notifications_v1_recipient_department_scope
    CHECK (recipient_department_id IS NULL OR facility_id IS NOT NULL) NOT VALID,
  ADD CONSTRAINT notifications_v1_creator_pair
    CHECK ((created_by_user_id IS NULL AND created_by_staff_id IS NULL)
      OR (created_by_user_id IS NOT NULL AND created_by_staff_id IS NOT NULL)) NOT VALID,
  ADD CONSTRAINT notifications_v1_status
    CHECK (status IN ('unread', 'read')) NOT VALID,
  ADD CONSTRAINT notifications_v1_priority
    CHECK (priority IN ('low', 'normal', 'high', 'urgent')) NOT VALID,
  ADD CONSTRAINT notifications_v1_type
    CHECK (notification_type ~ '^[a-z][a-z0-9_.-]{1,79}$') NOT VALID,
  ADD CONSTRAINT notifications_v1_source_pair
    CHECK ((source_domain IS NULL AND source_entity_type IS NULL AND source_entity_id IS NULL)
      OR (source_domain IS NOT NULL AND source_entity_type IS NOT NULL AND source_entity_id IS NOT NULL)) NOT VALID,
  ADD CONSTRAINT notifications_v1_action_pair
    CHECK ((action_path IS NULL AND action_label IS NULL)
      OR (action_path IS NOT NULL AND action_label IS NOT NULL
        AND left(action_path, 1) = '/' AND left(action_path, 2) <> '//')) NOT VALID,
  ADD CONSTRAINT notifications_v1_read_timestamp
    CHECK ((status = 'unread' AND read_at IS NULL)
      OR (status = 'read' AND read_at IS NOT NULL AND read_at >= created_at AND read_at <= updated_at)) NOT VALID,
  ADD CONSTRAINT notifications_v1_expiration
    CHECK (expires_at IS NULL OR expires_at > created_at) NOT VALID,
  ADD CONSTRAINT notifications_v1_updated_timestamp
    CHECK (updated_at >= created_at) NOT VALID,
  ADD CONSTRAINT notifications_v1_content
    CHECK (length(btrim(title)) BETWEEN 2 AND 180 AND length(btrim(body)) BETWEEN 1 AND 2000) NOT VALID,
  ADD CONSTRAINT notifications_v1_version
    CHECK (version > 0) NOT VALID,
  ADD CONSTRAINT notifications_v1_metadata_object
    CHECK (jsonb_typeof(metadata) = 'object') NOT VALID,
  ADD CONSTRAINT notifications_v1_facility_organization_fk
    FOREIGN KEY (facility_id, organization_id)
    REFERENCES hms.facilities(id, organization_id) NOT VALID,
  ADD CONSTRAINT notifications_v1_department_facility_fk
    FOREIGN KEY (recipient_department_id, facility_id)
    REFERENCES hms.departments(id, facility_id) NOT VALID,
  ADD CONSTRAINT notifications_v1_recipient_staff_account_fk
    FOREIGN KEY (recipient_staff_id, organization_id, recipient_user_id)
    REFERENCES hms.staff(id, organization_id, user_id) NOT VALID,
  ADD CONSTRAINT notifications_v1_creator_staff_account_fk
    FOREIGN KEY (created_by_staff_id, organization_id, created_by_user_id)
    REFERENCES hms.staff(id, organization_id, user_id) NOT VALID;

CREATE INDEX IF NOT EXISTS notifications_v1_recipient_history_idx
  ON hms.notifications(organization_id, recipient_user_id, created_at DESC, id DESC)
  WHERE recipient_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notifications_v1_unread_idx
  ON hms.notifications(organization_id, recipient_user_id, created_at DESC, id DESC)
  WHERE status = 'unread';
CREATE INDEX IF NOT EXISTS notifications_v1_source_idx
  ON hms.notifications(organization_id, source_domain, source_entity_type, source_entity_id)
  WHERE source_entity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notifications_v1_expiration_idx
  ON hms.notifications(expires_at)
  WHERE status = 'unread' AND expires_at IS NOT NULL;

CREATE TABLE hms.notifications_action_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  actor_staff_id uuid NOT NULL,
  operation text NOT NULL CHECK (operation = 'create'),
  idempotency_key text NOT NULL CHECK (length(btrim(idempotency_key)) BETWEEN 8 AND 200),
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
  outcome jsonb,
  resource_id uuid REFERENCES hms.notifications(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  FOREIGN KEY (organization_id, actor_staff_id, actor_user_id)
    REFERENCES hms.staff(organization_id, id, user_id),
  CHECK ((status = 'pending' AND outcome IS NULL AND resource_id IS NULL AND completed_at IS NULL)
      OR (status = 'completed' AND outcome IS NOT NULL AND resource_id IS NOT NULL AND completed_at IS NOT NULL)),
  UNIQUE (organization_id, actor_user_id, operation, idempotency_key)
);
CREATE INDEX notifications_action_requests_created_idx
  ON hms.notifications_action_requests(organization_id, created_at DESC);

CREATE OR REPLACE FUNCTION hms.notifications_guard_v1()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Notifications are retained; deletion is not a lifecycle action.' USING ERRCODE = '55000';
  END IF;
  IF OLD.status <> 'unread'
    OR NEW.status <> 'read'
    OR NEW.read_at IS NULL
    OR OLD.read_at IS NOT NULL
    OR NEW.version <> OLD.version + 1
    OR NEW.updated_at <= OLD.updated_at
    OR (OLD.expires_at IS NOT NULL AND OLD.expires_at <= now()) THEN
    RAISE EXCEPTION 'Notifications only allow the unread-to-read transition.' USING ERRCODE = '55000';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'read_at', 'updated_at', 'version'])
       IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status', 'read_at', 'updated_at', 'version']) THEN
    RAISE EXCEPTION 'Notification content and recipient are immutable.' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER notifications_guard_v1
  BEFORE UPDATE OR DELETE ON hms.notifications
  FOR EACH ROW EXECUTE FUNCTION hms.notifications_guard_v1();

CREATE OR REPLACE FUNCTION hms.notifications_action_request_guard_v1()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Notification idempotency records cannot be deleted.' USING ERRCODE = '55000';
  END IF;
  IF OLD.status <> 'pending'
    OR NEW.status <> 'completed'
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.actor_user_id IS DISTINCT FROM OLD.actor_user_id
    OR NEW.actor_staff_id IS DISTINCT FROM OLD.actor_staff_id
    OR NEW.operation IS DISTINCT FROM OLD.operation
    OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
    OR NEW.request_hash IS DISTINCT FROM OLD.request_hash
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.outcome IS NULL OR NEW.resource_id IS NULL OR NEW.completed_at IS NULL THEN
    RAISE EXCEPTION 'Notification idempotency records only allow one pending-to-completed update.' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER notifications_action_request_guard_v1
  BEFORE UPDATE OR DELETE ON hms.notifications_action_requests
  FOR EACH ROW EXECUTE FUNCTION hms.notifications_action_request_guard_v1();

CREATE OR REPLACE FUNCTION hms.notifications_require_completed_request_v1()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM hms.notifications_action_requests r
    WHERE r.id = NEW.id AND r.status = 'completed'
      AND r.outcome IS NOT NULL AND r.resource_id IS NOT NULL AND r.completed_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Notification creation idempotency request must complete in its transaction.' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER notifications_require_completed_request_v1
  AFTER INSERT ON hms.notifications_action_requests
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION hms.notifications_require_completed_request_v1();

INSERT INTO hms.permissions (code, name, module, description) VALUES
  ('notifications.read', 'Read Notifications', 'Notifications', 'View personal notifications in authorized organization and facility scopes.'),
  ('notifications.create', 'Create Notifications', 'Notifications', 'Create an in-app notification for a validated account in authorized scopes.'),
  ('notifications.update', 'Mark Notifications Read', 'Notifications', 'Mark an owned unread notification as read in its authorized scope.')
ON CONFLICT (code) DO NOTHING;

COMMIT;
