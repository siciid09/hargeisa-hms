BEGIN;

-- The ambulance domain tables predate the API. This catalog enables the
-- existing ambulance.read/create/update permission codes in the RBAC system.
INSERT INTO hms.permissions (code, name, module, description)
VALUES
  ('ambulance.read', 'View Ambulance and Transport', 'ambulance', 'View facility-scoped ambulance fleet, requests, dispatches, and trips.'),
  ('ambulance.create', 'Create Ambulance and Transport records', 'ambulance', 'Create facility-scoped ambulance records and transport requests.'),
  ('ambulance.update', 'Update Ambulance and Transport records', 'ambulance', 'Update fleet availability, crew assignments, dispatches, and trip workflow.')
ON CONFLICT (code) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM hms.permissions
    WHERE code IN ('ambulance.read','ambulance.create','ambulance.update')
      AND module <> 'ambulance'
  ) THEN
    RAISE EXCEPTION 'Ambulance permission catalog conflicts with an existing permission.';
  END IF;
END;
$$;

-- Existing ambulance tables have no replay key. Keep mutation replay results
-- beside the feature, following the ICU action-request pattern.
CREATE TABLE hms.ambulance_action_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  operation text NOT NULL CHECK (length(btrim(operation)) > 0),
  idempotency_key text NOT NULL CHECK (length(btrim(idempotency_key)) BETWEEN 8 AND 200),
  request_hash character(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed')),
  outcome jsonb NOT NULL DEFAULT '{}'::jsonb,
  resource_type text,
  resource_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT ambulance_action_requests_org_actor_operation_key_uq
    UNIQUE (organization_id, actor_user_id, operation, idempotency_key)
);

CREATE INDEX ambulance_action_requests_facility_created_idx
  ON hms.ambulance_action_requests (facility_id, created_at DESC);

COMMIT;
