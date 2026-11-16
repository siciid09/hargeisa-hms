BEGIN;

-- Dietary V1: configurable oral inpatient orders and meal handoff only.
-- Clinical vocabulary, wards, meal windows, and role grants are intentionally not seeded.

CREATE UNIQUE INDEX IF NOT EXISTS facilities_id_organization_id_dietary_uq
  ON hms.facilities (id, organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS departments_id_facility_id_dietary_uq
  ON hms.departments (id, facility_id);
CREATE UNIQUE INDEX IF NOT EXISTS wards_id_facility_id_dietary_uq
  ON hms.wards (id, facility_id);
CREATE UNIQUE INDEX IF NOT EXISTS encounters_id_patient_facility_dietary_uq
  ON hms.encounters (id, patient_id, facility_id);
CREATE UNIQUE INDEX IF NOT EXISTS admissions_id_patient_encounter_dietary_uq
  ON hms.admissions (id, patient_id, encounter_id);
CREATE UNIQUE INDEX IF NOT EXISTS staff_org_id_user_id_dietary_uq
  ON hms.staff (organization_id, id, user_id);

CREATE TABLE hms.dietary_configurations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL,
  adult_minimum_years integer,
  texture_vocabulary jsonb NOT NULL DEFAULT '[]'::jsonb,
  delivery_acknowledgment_default boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  created_by_staff_id uuid NOT NULL,
  updated_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  updated_by_staff_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dietary_config_facility_org_fkey FOREIGN KEY (facility_id, organization_id)
    REFERENCES hms.facilities(id, organization_id),
  CONSTRAINT dietary_config_actor_created_fkey FOREIGN KEY (organization_id, created_by_staff_id, created_by_user_id)
    REFERENCES hms.staff(organization_id, id, user_id),
  CONSTRAINT dietary_config_actor_updated_fkey FOREIGN KEY (organization_id, updated_by_staff_id, updated_by_user_id)
    REFERENCES hms.staff(organization_id, id, user_id),
  CONSTRAINT dietary_config_adult_age_check CHECK (adult_minimum_years IS NULL OR adult_minimum_years > 0),
  CONSTRAINT dietary_config_texture_array_check CHECK (jsonb_typeof(texture_vocabulary) = 'array'),
  UNIQUE (organization_id, facility_id),
  UNIQUE (id, organization_id, facility_id)
);

CREATE TABLE hms.dietary_eligible_wards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  ward_id uuid NOT NULL,
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  created_by_staff_id uuid NOT NULL,
  updated_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  updated_by_staff_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, facility_id) REFERENCES hms.dietary_configurations(organization_id, facility_id),
  FOREIGN KEY (ward_id, facility_id) REFERENCES hms.wards(id, facility_id),
  FOREIGN KEY (organization_id, created_by_staff_id, created_by_user_id) REFERENCES hms.staff(organization_id, id, user_id),
  FOREIGN KEY (organization_id, updated_by_staff_id, updated_by_user_id) REFERENCES hms.staff(organization_id, id, user_id),
  UNIQUE (id, organization_id, facility_id)
);
CREATE UNIQUE INDEX dietary_eligible_wards_active_uq
  ON hms.dietary_eligible_wards (organization_id, facility_id, ward_id) WHERE active;
CREATE INDEX dietary_eligible_wards_queue_idx
  ON hms.dietary_eligible_wards (organization_id, facility_id, active, ward_id);

CREATE TABLE hms.dietary_meal_windows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  code text NOT NULL CHECK (length(btrim(code)) BETWEEN 1 AND 80),
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 160),
  starts_at_local time NOT NULL,
  ends_at_local time NOT NULL,
  acknowledgment_required boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  created_by_staff_id uuid NOT NULL,
  updated_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  updated_by_staff_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, facility_id) REFERENCES hms.dietary_configurations(organization_id, facility_id),
  FOREIGN KEY (organization_id, created_by_staff_id, created_by_user_id) REFERENCES hms.staff(organization_id, id, user_id),
  FOREIGN KEY (organization_id, updated_by_staff_id, updated_by_user_id) REFERENCES hms.staff(organization_id, id, user_id),
  CHECK (starts_at_local <> ends_at_local),
  UNIQUE (organization_id, facility_id, code),
  UNIQUE (id, organization_id, facility_id)
);
CREATE INDEX dietary_meal_windows_active_idx
  ON hms.dietary_meal_windows (organization_id, facility_id, active, starts_at_local);

CREATE TABLE hms.dietary_catalog_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid,
  code text NOT NULL CHECK (length(btrim(code)) BETWEEN 1 AND 80),
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 160),
  description text,
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  created_by_staff_id uuid NOT NULL,
  updated_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  updated_by_staff_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id),
  FOREIGN KEY (organization_id, created_by_staff_id, created_by_user_id) REFERENCES hms.staff(organization_id, id, user_id),
  FOREIGN KEY (organization_id, updated_by_staff_id, updated_by_user_id) REFERENCES hms.staff(organization_id, id, user_id),
  UNIQUE (id, organization_id)
);
CREATE UNIQUE INDEX dietary_catalog_scope_code_uq
  ON hms.dietary_catalog_items (organization_id, coalesce(facility_id, '00000000-0000-0000-0000-000000000000'::uuid), code);
CREATE INDEX dietary_catalog_active_scope_idx
  ON hms.dietary_catalog_items (organization_id, facility_id, active, label);

CREATE TABLE hms.dietary_order_series (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  encounter_id uuid NOT NULL,
  admission_id uuid NOT NULL,
  current_order_version_id uuid,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  lifecycle text NOT NULL CHECK (lifecycle IN ('active', 'discontinued')),
  discontinued_at timestamptz,
  created_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  created_by_staff_id uuid NOT NULL,
  updated_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  updated_by_staff_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, patient_id) REFERENCES hms.patients(organization_id, id),
  FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id),
  FOREIGN KEY (encounter_id, patient_id, facility_id) REFERENCES hms.encounters(id, patient_id, facility_id),
  FOREIGN KEY (admission_id, patient_id, encounter_id) REFERENCES hms.admissions(id, patient_id, encounter_id),
  FOREIGN KEY (organization_id, created_by_staff_id, created_by_user_id) REFERENCES hms.staff(organization_id, id, user_id),
  FOREIGN KEY (organization_id, updated_by_staff_id, updated_by_user_id) REFERENCES hms.staff(organization_id, id, user_id),
  CHECK ((lifecycle = 'active' AND discontinued_at IS NULL) OR (lifecycle = 'discontinued' AND discontinued_at IS NOT NULL)),
  UNIQUE (id, organization_id, facility_id, patient_id, encounter_id, admission_id)
);
CREATE UNIQUE INDEX dietary_order_series_one_active_admission_uq
  ON hms.dietary_order_series (admission_id) WHERE lifecycle = 'active';
CREATE INDEX dietary_order_series_patient_idx
  ON hms.dietary_order_series (organization_id, facility_id, patient_id, admission_id, lifecycle);

CREATE TABLE hms.dietary_order_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  series_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  encounter_id uuid NOT NULL,
  admission_id uuid NOT NULL,
  diet_catalog_id uuid NOT NULL,
  version_number integer NOT NULL CHECK (version_number > 0),
  action text NOT NULL CHECK (action IN ('created', 'changed', 'corrected', 'discontinued')),
  effective_from timestamptz NOT NULL,
  effective_to timestamptz,
  texture_code text,
  restrictions_and_instructions text,
  clinical_instructions text,
  authorized_orderer_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  authorized_orderer_staff_id uuid NOT NULL,
  source_actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  source_actor_staff_id uuid NOT NULL,
  change_reason text,
  previous_version_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (series_id, organization_id, facility_id, patient_id, encounter_id, admission_id)
    REFERENCES hms.dietary_order_series(id, organization_id, facility_id, patient_id, encounter_id, admission_id),
  FOREIGN KEY (diet_catalog_id, organization_id) REFERENCES hms.dietary_catalog_items(id, organization_id),
  FOREIGN KEY (organization_id, authorized_orderer_staff_id, authorized_orderer_user_id)
    REFERENCES hms.staff(organization_id, id, user_id),
  FOREIGN KEY (organization_id, source_actor_staff_id, source_actor_user_id)
    REFERENCES hms.staff(organization_id, id, user_id),
  FOREIGN KEY (previous_version_id, series_id, organization_id, facility_id, patient_id, encounter_id, admission_id)
    REFERENCES hms.dietary_order_versions(id, series_id, organization_id, facility_id, patient_id, encounter_id, admission_id),
  CHECK ((action = 'discontinued' AND effective_to = effective_from) OR effective_to IS NULL OR effective_to > effective_from),
  CHECK (action = 'created' OR (previous_version_id IS NOT NULL AND length(btrim(coalesce(change_reason, ''))) > 0)),
  UNIQUE (series_id, version_number),
  UNIQUE (id, series_id, organization_id, facility_id, patient_id, encounter_id, admission_id)
);
ALTER TABLE hms.dietary_order_series
  ADD CONSTRAINT dietary_order_current_version_fkey
  FOREIGN KEY (current_order_version_id, id, organization_id, facility_id, patient_id, encounter_id, admission_id)
  REFERENCES hms.dietary_order_versions(id, series_id, organization_id, facility_id, patient_id, encounter_id, admission_id)
  DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX dietary_order_versions_admission_history_idx
  ON hms.dietary_order_versions (organization_id, admission_id, series_id, version_number DESC);
CREATE INDEX dietary_order_versions_effective_idx
  ON hms.dietary_order_versions (organization_id, facility_id, admission_id, effective_from DESC, effective_to);

CREATE TABLE hms.dietary_clinical_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  encounter_id uuid NOT NULL,
  admission_id uuid NOT NULL,
  scope text NOT NULL CHECK (scope IN ('all_meals', 'meal_window')),
  meal_window_id uuid,
  reason text NOT NULL CHECK (length(btrim(reason)) > 0),
  source_reference text,
  starts_at timestamptz NOT NULL DEFAULT now(),
  planned_end_at timestamptz,
  released_at timestamptz,
  released_by_user_id uuid REFERENCES hms.app_users(id),
  released_by_staff_id uuid,
  release_reason text,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  created_by_staff_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, patient_id) REFERENCES hms.patients(organization_id, id),
  FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id),
  FOREIGN KEY (encounter_id, patient_id, facility_id) REFERENCES hms.encounters(id, patient_id, facility_id),
  FOREIGN KEY (admission_id, patient_id, encounter_id) REFERENCES hms.admissions(id, patient_id, encounter_id),
  FOREIGN KEY (meal_window_id, organization_id, facility_id) REFERENCES hms.dietary_meal_windows(id, organization_id, facility_id),
  FOREIGN KEY (organization_id, created_by_staff_id, created_by_user_id) REFERENCES hms.staff(organization_id, id, user_id),
  FOREIGN KEY (organization_id, released_by_staff_id, released_by_user_id) REFERENCES hms.staff(organization_id, id, user_id),
  CHECK ((scope = 'all_meals' AND meal_window_id IS NULL) OR (scope = 'meal_window' AND meal_window_id IS NOT NULL)),
  CHECK ((released_at IS NULL AND released_by_user_id IS NULL AND released_by_staff_id IS NULL AND release_reason IS NULL)
      OR (released_at IS NOT NULL AND released_by_user_id IS NOT NULL AND released_by_staff_id IS NOT NULL AND length(btrim(coalesce(release_reason,''))) > 0)),
  CHECK (planned_end_at IS NULL OR planned_end_at >= starts_at),
  UNIQUE (id, organization_id, facility_id, admission_id)
);
CREATE INDEX dietary_clinical_holds_active_idx
  ON hms.dietary_clinical_holds (organization_id, facility_id, admission_id, starts_at)
  WHERE released_at IS NULL;

CREATE TABLE hms.dietary_service_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  encounter_id uuid NOT NULL,
  admission_id uuid NOT NULL,
  series_id uuid NOT NULL,
  order_version_id uuid NOT NULL,
  meal_window_id uuid NOT NULL,
  service_date date NOT NULL,
  allergy_fingerprint text NOT NULL CHECK (allergy_fingerprint ~ '^[0-9a-f]{64}$'),
  allergy_context_snapshot jsonb NOT NULL CHECK (jsonb_typeof(allergy_context_snapshot) = 'array'),
  result text NOT NULL CHECK (result IN ('clarified', 'hold')),
  reason text NOT NULL CHECK (length(btrim(reason)) > 0),
  reviewed_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  reviewed_by_staff_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, patient_id) REFERENCES hms.patients(organization_id, id),
  FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id),
  FOREIGN KEY (encounter_id, patient_id, facility_id) REFERENCES hms.encounters(id, patient_id, facility_id),
  FOREIGN KEY (admission_id, patient_id, encounter_id) REFERENCES hms.admissions(id, patient_id, encounter_id),
  FOREIGN KEY (order_version_id, series_id, organization_id, facility_id, patient_id, encounter_id, admission_id)
    REFERENCES hms.dietary_order_versions(id, series_id, organization_id, facility_id, patient_id, encounter_id, admission_id),
  FOREIGN KEY (meal_window_id, organization_id, facility_id) REFERENCES hms.dietary_meal_windows(id, organization_id, facility_id),
  FOREIGN KEY (organization_id, reviewed_by_staff_id, reviewed_by_user_id) REFERENCES hms.staff(organization_id, id, user_id),
  UNIQUE (admission_id, service_date, meal_window_id, order_version_id, version)
);
CREATE INDEX dietary_service_reviews_current_idx
  ON hms.dietary_service_reviews (organization_id, facility_id, admission_id, service_date, meal_window_id, created_at DESC);

CREATE TABLE hms.dietary_meal_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  encounter_id uuid NOT NULL,
  admission_id uuid NOT NULL,
  series_id uuid NOT NULL,
  order_version_id uuid NOT NULL,
  meal_window_id uuid NOT NULL,
  service_date date NOT NULL,
  service_state text NOT NULL CHECK (service_state IN ('due', 'prepared', 'dispatched', 'delivered', 'held', 'not_served', 'refused', 'absent', 'corrected')),
  destination text,
  receiver_name text,
  acknowledgment_note text,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  created_by_staff_id uuid NOT NULL,
  updated_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  updated_by_staff_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, patient_id) REFERENCES hms.patients(organization_id, id),
  FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id),
  FOREIGN KEY (encounter_id, patient_id, facility_id) REFERENCES hms.encounters(id, patient_id, facility_id),
  FOREIGN KEY (admission_id, patient_id, encounter_id) REFERENCES hms.admissions(id, patient_id, encounter_id),
  FOREIGN KEY (order_version_id, series_id, organization_id, facility_id, patient_id, encounter_id, admission_id)
    REFERENCES hms.dietary_order_versions(id, series_id, organization_id, facility_id, patient_id, encounter_id, admission_id),
  FOREIGN KEY (meal_window_id, organization_id, facility_id) REFERENCES hms.dietary_meal_windows(id, organization_id, facility_id),
  FOREIGN KEY (organization_id, created_by_staff_id, created_by_user_id) REFERENCES hms.staff(organization_id, id, user_id),
  FOREIGN KEY (organization_id, updated_by_staff_id, updated_by_user_id) REFERENCES hms.staff(organization_id, id, user_id),
  UNIQUE (admission_id, service_date, meal_window_id),
  UNIQUE (id, organization_id, facility_id, admission_id),
  UNIQUE (id, series_id, organization_id, facility_id, patient_id, encounter_id, admission_id)
);
CREATE INDEX dietary_meal_services_queue_idx
  ON hms.dietary_meal_services (organization_id, facility_id, service_date, meal_window_id, service_state, admission_id);
CREATE INDEX dietary_meal_services_patient_history_idx
  ON hms.dietary_meal_services (organization_id, patient_id, service_date DESC, created_at DESC);

CREATE TABLE hms.dietary_meal_service_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  admission_id uuid NOT NULL,
  series_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  encounter_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('due', 'prepared', 'dispatched', 'delivered', 'held', 'not_served', 'refused', 'absent', 'corrected', 'hold_released', 'clarification_reviewed', 'acknowledged')),
  from_state text,
  to_state text NOT NULL,
  order_version_id uuid NOT NULL,
  actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  actor_staff_id uuid NOT NULL,
  reason text,
  event_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (service_id, series_id, organization_id, facility_id, patient_id, encounter_id, admission_id)
    REFERENCES hms.dietary_meal_services(id, series_id, organization_id, facility_id, patient_id, encounter_id, admission_id),
  FOREIGN KEY (organization_id, actor_staff_id, actor_user_id) REFERENCES hms.staff(organization_id, id, user_id),
  CHECK (jsonb_typeof(event_data) = 'object'),
  FOREIGN KEY (order_version_id, series_id, organization_id, facility_id, patient_id, encounter_id, admission_id)
    REFERENCES hms.dietary_order_versions(id, series_id, organization_id, facility_id, patient_id, encounter_id, admission_id),
  UNIQUE (id, service_id, organization_id)
);
CREATE INDEX dietary_meal_service_events_history_idx
  ON hms.dietary_meal_service_events (organization_id, service_id, occurred_at, id);

CREATE TABLE hms.dietary_action_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL,
  actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  actor_staff_id uuid NOT NULL,
  operation text NOT NULL,
  idempotency_key text NOT NULL CHECK (length(btrim(idempotency_key)) BETWEEN 8 AND 200),
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
  result_json jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id),
  FOREIGN KEY (organization_id, actor_staff_id, actor_user_id) REFERENCES hms.staff(organization_id, id, user_id),
  CHECK ((status = 'pending' AND result_json IS NULL AND completed_at IS NULL)
      OR (status = 'completed' AND result_json IS NOT NULL AND completed_at IS NOT NULL)),
  UNIQUE (organization_id, actor_user_id, operation, idempotency_key)
);
CREATE INDEX dietary_action_requests_created_idx
  ON hms.dietary_action_requests (organization_id, created_at DESC);

CREATE OR REPLACE FUNCTION hms.dietary_reject_history_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Dietary history rows are append-only' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER dietary_order_versions_append_only
  BEFORE UPDATE OR DELETE ON hms.dietary_order_versions
  FOR EACH ROW EXECUTE FUNCTION hms.dietary_reject_history_mutation();
CREATE TRIGGER dietary_service_reviews_append_only
  BEFORE UPDATE OR DELETE ON hms.dietary_service_reviews
  FOR EACH ROW EXECUTE FUNCTION hms.dietary_reject_history_mutation();
CREATE TRIGGER dietary_service_events_append_only
  BEFORE UPDATE OR DELETE ON hms.dietary_meal_service_events
  FOR EACH ROW EXECUTE FUNCTION hms.dietary_reject_history_mutation();

CREATE OR REPLACE FUNCTION hms.dietary_check_order_catalog_scope()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE catalog_facility uuid;
BEGIN
  SELECT facility_id INTO catalog_facility FROM hms.dietary_catalog_items
    WHERE id=NEW.diet_catalog_id AND organization_id=NEW.organization_id;
  IF NOT FOUND OR (catalog_facility IS NOT NULL AND catalog_facility <> NEW.facility_id) THEN
    RAISE EXCEPTION 'Dietary order catalog item is outside the order facility scope' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER dietary_order_catalog_scope_guard
  BEFORE INSERT ON hms.dietary_order_versions
  FOR EACH ROW EXECUTE FUNCTION hms.dietary_check_order_catalog_scope();

CREATE OR REPLACE FUNCTION hms.dietary_guard_hold_update()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Dietary clinical holds cannot be deleted' USING ERRCODE = '55000';
  END IF;
  IF OLD.released_at IS NOT NULL OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.facility_id IS DISTINCT FROM OLD.facility_id
    OR NEW.patient_id IS DISTINCT FROM OLD.patient_id
    OR NEW.encounter_id IS DISTINCT FROM OLD.encounter_id
    OR NEW.admission_id IS DISTINCT FROM OLD.admission_id
    OR NEW.scope IS DISTINCT FROM OLD.scope
    OR NEW.meal_window_id IS DISTINCT FROM OLD.meal_window_id
    OR NEW.reason IS DISTINCT FROM OLD.reason
    OR NEW.source_reference IS DISTINCT FROM OLD.source_reference
    OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
    OR NEW.planned_end_at IS DISTINCT FROM OLD.planned_end_at
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_by_staff_id IS DISTINCT FROM OLD.created_by_staff_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.version <> OLD.version + 1
    OR NEW.released_at IS NULL
    OR NEW.released_by_user_id IS NULL
    OR NEW.released_by_staff_id IS NULL
    OR length(btrim(coalesce(NEW.release_reason, ''))) = 0 THEN
    RAISE EXCEPTION 'Only a versioned explicit release may update a Dietary hold' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER dietary_clinical_holds_release_guard
  BEFORE UPDATE OR DELETE ON hms.dietary_clinical_holds
  FOR EACH ROW EXECUTE FUNCTION hms.dietary_guard_hold_update();

CREATE OR REPLACE FUNCTION hms.dietary_guard_catalog_update()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Dietary catalog/configuration history cannot be deleted' USING ERRCODE = '55000';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.facility_id IS DISTINCT FROM OLD.facility_id
    OR (to_jsonb(NEW)->'code') IS DISTINCT FROM (to_jsonb(OLD)->'code')
    OR (to_jsonb(NEW)->'created_by_user_id') IS DISTINCT FROM (to_jsonb(OLD)->'created_by_user_id')
    OR (to_jsonb(NEW)->'created_by_staff_id') IS DISTINCT FROM (to_jsonb(OLD)->'created_by_staff_id')
    OR (to_jsonb(NEW)->'created_at') IS DISTINCT FROM (to_jsonb(OLD)->'created_at')
    OR NEW.version <> OLD.version + 1 OR NEW.updated_by_user_id IS NULL OR NEW.updated_by_staff_id IS NULL THEN
    RAISE EXCEPTION 'Dietary catalog edits must retain scope/code and increment version' USING ERRCODE = '55000';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER dietary_catalog_items_version_guard
  BEFORE UPDATE OR DELETE ON hms.dietary_catalog_items
  FOR EACH ROW EXECUTE FUNCTION hms.dietary_guard_catalog_update();
CREATE TRIGGER dietary_configurations_version_guard
  BEFORE UPDATE OR DELETE ON hms.dietary_configurations
  FOR EACH ROW EXECUTE FUNCTION hms.dietary_guard_catalog_update();
CREATE TRIGGER dietary_eligible_wards_version_guard
  BEFORE UPDATE OR DELETE ON hms.dietary_eligible_wards
  FOR EACH ROW EXECUTE FUNCTION hms.dietary_guard_catalog_update();
CREATE TRIGGER dietary_meal_windows_version_guard
  BEFORE UPDATE OR DELETE ON hms.dietary_meal_windows
  FOR EACH ROW EXECUTE FUNCTION hms.dietary_guard_catalog_update();

CREATE OR REPLACE FUNCTION hms.dietary_guard_service_transition()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Dietary meal-service state cannot be deleted' USING ERRCODE = '55000';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.facility_id IS DISTINCT FROM OLD.facility_id OR NEW.patient_id IS DISTINCT FROM OLD.patient_id
    OR NEW.encounter_id IS DISTINCT FROM OLD.encounter_id OR NEW.admission_id IS DISTINCT FROM OLD.admission_id
    OR NEW.series_id IS DISTINCT FROM OLD.series_id
    OR NEW.meal_window_id IS DISTINCT FROM OLD.meal_window_id OR NEW.service_date IS DISTINCT FROM OLD.service_date
    OR NEW.order_version_id IS DISTINCT FROM OLD.order_version_id
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_by_staff_id IS DISTINCT FROM OLD.created_by_staff_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'Dietary service changes must preserve identity and increment version' USING ERRCODE = '55000';
  END IF;
  IF NOT (
    (OLD.service_state = 'due' AND NEW.service_state IN ('prepared','held','not_served','corrected')) OR
    (OLD.service_state = 'prepared' AND NEW.service_state IN ('dispatched','held','not_served','refused','absent','corrected')) OR
    (OLD.service_state = 'dispatched' AND NEW.service_state IN ('delivered','held','refused','absent','corrected')) OR
    (OLD.service_state = 'held' AND NEW.service_state IN ('due','prepared','dispatched','not_served','corrected')) OR
    (OLD.service_state = 'delivered' AND NEW.service_state IN ('delivered','corrected')) OR
    (OLD.service_state IN ('not_served','refused','absent') AND NEW.service_state = 'corrected')
  ) THEN
    RAISE EXCEPTION 'Invalid Dietary meal-service state transition' USING ERRCODE = '55000';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER dietary_meal_services_transition_guard
  BEFORE UPDATE OR DELETE ON hms.dietary_meal_services
  FOR EACH ROW EXECUTE FUNCTION hms.dietary_guard_service_transition();

CREATE OR REPLACE FUNCTION hms.dietary_guard_action_request()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Dietary idempotency outcomes cannot be deleted' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'Dietary idempotency requests must begin pending' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'pending' OR NEW.status <> 'completed'
    OR NEW.id IS DISTINCT FROM OLD.id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.facility_id IS DISTINCT FROM OLD.facility_id OR NEW.actor_user_id IS DISTINCT FROM OLD.actor_user_id
    OR NEW.actor_staff_id IS DISTINCT FROM OLD.actor_staff_id
    OR NEW.operation IS DISTINCT FROM OLD.operation OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
    OR NEW.request_hash IS DISTINCT FROM OLD.request_hash OR NEW.result_json IS NULL OR NEW.completed_at IS NULL THEN
    RAISE EXCEPTION 'Completed Dietary idempotency outcomes are immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER dietary_action_requests_guard
  BEFORE INSERT OR UPDATE OR DELETE ON hms.dietary_action_requests
  FOR EACH ROW EXECUTE FUNCTION hms.dietary_guard_action_request();

CREATE OR REPLACE FUNCTION hms.dietary_check_order_pointer()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE series_row hms.dietary_order_series%ROWTYPE;
DECLARE version_number_value integer;
DECLARE current_action text;
BEGIN
  SELECT * INTO series_row FROM hms.dietary_order_series WHERE id = NEW.id;
  IF NOT FOUND OR series_row.current_order_version_id IS NULL THEN
    RAISE EXCEPTION 'Dietary order series requires a current immutable version' USING ERRCODE = '23514';
  END IF;
  SELECT version_number, action INTO version_number_value, current_action FROM hms.dietary_order_versions
    WHERE id = series_row.current_order_version_id AND series_id = series_row.id;
  IF version_number_value IS DISTINCT FROM series_row.version THEN
    RAISE EXCEPTION 'Dietary order series version does not match its current version' USING ERRCODE = '23514';
  END IF;
  IF (series_row.lifecycle='active' AND current_action='discontinued')
    OR (series_row.lifecycle='discontinued' AND current_action<>'discontinued') THEN
    RAISE EXCEPTION 'Dietary order lifecycle does not match its current immutable version' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER dietary_order_pointer_consistency
  AFTER INSERT OR UPDATE ON hms.dietary_order_series
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION hms.dietary_check_order_pointer();

INSERT INTO hms.permissions (code, name, module, description)
SELECT v.code, v.name, 'Dietary', v.description
FROM (VALUES
  ('dietary.read', 'Read Dietary workspace', 'View scoped Dietary queue, orders, holds, service records, and history.'),
  ('dietary.order.create', 'Create diet orders', 'Create locally authorized inpatient oral diet orders.'),
  ('dietary.order.update', 'Change or correct diet orders', 'Create a new immutable diet-order version.'),
  ('dietary.order.discontinue', 'Discontinue diet orders', 'Discontinue a diet order with a reason.'),
  ('dietary.clinical_review', 'Resolve Dietary clarification', 'Record a clinical clarification for a specific meal service.'),
  ('dietary.hold.read', 'Read Dietary clinical holds', 'View active and historical clinical meal holds.'),
  ('dietary.hold.manage', 'Create Dietary clinical holds', 'Create a clinical meal hold.'),
  ('dietary.hold.release', 'Release Dietary clinical holds', 'Explicitly release a clinical hold through an authorized clinical workflow.'),
  ('dietary.service.prepare', 'Prepare meals', 'Record preparation against the current authorized order.'),
  ('dietary.service.dispatch', 'Dispatch meals', 'Dispatch a prepared meal after transactional safety checks.'),
  ('dietary.service.deliver', 'Deliver meals', 'Record delivery or handoff.'),
  ('dietary.service.hold', 'Hold meal service', 'Place a meal-service event on operational hold.'),
  ('dietary.service.correct', 'Correct meal-service records', 'Append a reasoned correction to service history.'),
  ('dietary.service.acknowledge', 'Acknowledge meal handoff', 'Record operational handoff acknowledgment only.'),
  ('dietary.catalog.read', 'Read Dietary catalog', 'View locally configured diet catalog and service configuration.'),
  ('dietary.catalog.manage', 'Manage Dietary catalog', 'Manage locally approved catalog entries.'),
  ('dietary.config.manage', 'Manage Dietary configuration', 'Configure eligible wards, meal windows, age boundary, texture vocabulary, and acknowledgment behavior.')
) AS v(code, name, description)
WHERE NOT EXISTS (SELECT 1 FROM hms.permissions p WHERE p.code = v.code);

COMMIT;
