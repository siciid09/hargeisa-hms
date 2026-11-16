BEGIN;

CREATE TABLE hms.admission_creation_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  encounter_id uuid NOT NULL REFERENCES hms.encounters(id),
  patient_id uuid NOT NULL REFERENCES hms.patients(id),
  idempotency_key text NOT NULL
    CHECK (idempotency_key = btrim(idempotency_key) AND length(idempotency_key) BETWEEN 8 AND 200),
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  request_status text NOT NULL DEFAULT 'processing'
    CHECK (request_status IN ('processing', 'completed')),
  admission_id uuid,
  response_json jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT admission_creation_requests_actor_key_uq
    UNIQUE (organization_id, actor_user_id, idempotency_key),
  CONSTRAINT admission_creation_requests_completion_check CHECK (
    (request_status = 'processing' AND admission_id IS NULL AND response_json IS NULL AND completed_at IS NULL)
    OR (request_status = 'completed' AND admission_id IS NOT NULL AND response_json IS NOT NULL AND completed_at IS NOT NULL)
  )
);

CREATE INDEX admission_creation_requests_encounter_idx
  ON hms.admission_creation_requests (organization_id, encounter_id, created_at);

COMMIT;
