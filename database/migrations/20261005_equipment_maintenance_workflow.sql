BEGIN;

-- Equipment V1 extends the existing shared asset and maintenance records.
-- Legacy status values are retained verbatim; lifecycle_status starts at
-- legacy_review so no historical "active" value is interpreted as commissioned.

CREATE UNIQUE INDEX IF NOT EXISTS departments_id_facility_equipment_uq
  ON hms.departments(id, facility_id);
CREATE UNIQUE INDEX IF NOT EXISTS assets_id_organization_equipment_uq
  ON hms.assets(id, organization_id);

ALTER TABLE hms.assets
  ADD COLUMN IF NOT EXISTS lifecycle_status text NOT NULL DEFAULT 'legacy_review',
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS created_by_staff_id uuid,
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS updated_by_staff_id uuid,
  ADD COLUMN IF NOT EXISTS updated_by_user_id uuid;

ALTER TABLE hms.assets
  ADD CONSTRAINT assets_lifecycle_status_v1_check CHECK (lifecycle_status IN (
    'legacy_review','registered','commissioning','in_service','out_of_service',
    'under_maintenance','return_review','decommissioned','disposed'
  )) NOT VALID,
  ADD CONSTRAINT assets_version_positive CHECK (version > 0) NOT VALID,
  ADD CONSTRAINT assets_facility_department_v1_check CHECK (
    lifecycle_status='legacy_review' OR (facility_id IS NOT NULL AND department_id IS NOT NULL)
  ) NOT VALID,
  ADD CONSTRAINT assets_facility_organization_v1_fkey
    FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id) NOT VALID,
  ADD CONSTRAINT assets_department_facility_v1_fkey
    FOREIGN KEY (department_id, facility_id) REFERENCES hms.departments(id, facility_id) NOT VALID,
  ADD CONSTRAINT assets_location_facility_v1_fkey
    FOREIGN KEY (location_id, facility_id) REFERENCES hms.locations(id, facility_id) NOT VALID;

ALTER TABLE hms.asset_maintenance
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS facility_id uuid,
  ADD COLUMN IF NOT EXISTS workflow_status text NOT NULL DEFAULT 'legacy_review',
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS created_by_staff_id uuid,
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS authorized_by_staff_id uuid,
  ADD COLUMN IF NOT EXISTS authorized_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS verified_by_staff_id uuid,
  ADD COLUMN IF NOT EXISTS verified_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS closed_by_staff_id uuid,
  ADD COLUMN IF NOT EXISTS closed_at timestamptz,
  ADD COLUMN IF NOT EXISTS assigned_technician_staff_id uuid,
  ADD COLUMN IF NOT EXISTS supplier_id uuid,
  ADD COLUMN IF NOT EXISTS rework_of_id uuid,
  ADD COLUMN IF NOT EXISTS request_id uuid;

UPDATE hms.asset_maintenance am
SET organization_id=a.organization_id, facility_id=a.facility_id
FROM hms.assets a
WHERE a.id=am.asset_id;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM hms.asset_maintenance WHERE organization_id IS NULL) THEN
    RAISE EXCEPTION 'Equipment migration stopped: maintenance records have no linked organization.';
  END IF;
END;
$$;

ALTER TABLE hms.asset_maintenance
  ADD CONSTRAINT asset_maintenance_workflow_status_v1_check CHECK (workflow_status IN (
    'legacy_review','reported','triaged','authorized','scheduled','in_progress',
    'work_completed','verified','closed','rejected','cancelled','work_aborted'
  )) NOT VALID,
  ADD CONSTRAINT asset_maintenance_version_positive CHECK (version > 0) NOT VALID,
  ADD CONSTRAINT asset_maintenance_asset_org_facility_v1_fkey
    FOREIGN KEY (asset_id, organization_id)
    REFERENCES hms.assets(id, organization_id) NOT VALID,
  ADD CONSTRAINT asset_maintenance_supplier_v1_fkey FOREIGN KEY (supplier_id)
    REFERENCES hms.suppliers(id) NOT VALID,
  ADD CONSTRAINT asset_maintenance_rework_v1_fkey FOREIGN KEY (rework_of_id, asset_id)
    REFERENCES hms.asset_maintenance(id, asset_id) NOT VALID,
  ADD CONSTRAINT asset_maintenance_assignee_org_v1_fkey FOREIGN KEY (assigned_technician_staff_id, organization_id)
    REFERENCES hms.staff(id, organization_id) NOT VALID,
  ADD CONSTRAINT asset_maintenance_creator_org_v1_fkey FOREIGN KEY (created_by_staff_id, organization_id)
    REFERENCES hms.staff(id, organization_id) NOT VALID,
  ADD CONSTRAINT asset_maintenance_authorizer_org_v1_fkey FOREIGN KEY (authorized_by_staff_id, organization_id)
    REFERENCES hms.staff(id, organization_id) NOT VALID,
  ADD CONSTRAINT asset_maintenance_verifier_org_v1_fkey FOREIGN KEY (verified_by_staff_id, organization_id)
    REFERENCES hms.staff(id, organization_id) NOT VALID;

CREATE INDEX IF NOT EXISTS assets_equipment_scope_idx
  ON hms.assets(organization_id, facility_id, department_id, lifecycle_status);
CREATE INDEX IF NOT EXISTS asset_maintenance_equipment_queue_idx
  ON hms.asset_maintenance(organization_id, facility_id, workflow_status, created_at DESC);
CREATE INDEX IF NOT EXISTS asset_maintenance_asset_history_idx
  ON hms.asset_maintenance(organization_id, asset_id, created_at DESC);

CREATE TABLE IF NOT EXISTS hms.equipment_action_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid,
  operation text NOT NULL,
  idempotency_key text NOT NULL,
  request_hash text NOT NULL,
  request_status text NOT NULL DEFAULT 'pending' CHECK (request_status IN ('pending','completed')),
  response_json jsonb,
  created_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT equipment_action_requests_key_uq UNIQUE (organization_id, operation, idempotency_key),
  CONSTRAINT equipment_action_requests_result_check CHECK (
    (request_status='pending' AND response_json IS NULL AND completed_at IS NULL)
    OR (request_status='completed' AND response_json IS NOT NULL AND completed_at IS NOT NULL)
  ),
  FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id),
  FOREIGN KEY (created_by_user_id) REFERENCES hms.app_users(id)
);

CREATE TABLE IF NOT EXISTS hms.equipment_assignment_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  asset_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  from_facility_id uuid,
  to_facility_id uuid NOT NULL,
  from_department_id uuid,
  to_department_id uuid NOT NULL,
  from_location_id uuid,
  to_location_id uuid,
  reason text NOT NULL,
  asset_version integer NOT NULL,
  actor_staff_id uuid NOT NULL,
  actor_user_id uuid NOT NULL,
  effective_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (asset_id, organization_id) REFERENCES hms.assets(id, organization_id),
  FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id),
  FOREIGN KEY (from_facility_id, organization_id) REFERENCES hms.facilities(id, organization_id),
  FOREIGN KEY (to_facility_id, organization_id) REFERENCES hms.facilities(id, organization_id),
  FOREIGN KEY (from_department_id, from_facility_id) REFERENCES hms.departments(id, facility_id),
  FOREIGN KEY (to_department_id, to_facility_id) REFERENCES hms.departments(id, facility_id),
  FOREIGN KEY (actor_staff_id, organization_id) REFERENCES hms.staff(id, organization_id),
  FOREIGN KEY (actor_user_id) REFERENCES hms.app_users(id)
);
CREATE INDEX IF NOT EXISTS equipment_assignment_history_asset_idx
  ON hms.equipment_assignment_history(organization_id, asset_id, effective_at DESC);
CREATE OR REPLACE FUNCTION hms.equipment_protect_assignment_history()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Equipment assignment history is append-only.' USING ERRCODE='55000';
  RETURN NULL;
END;
$$;
CREATE TRIGGER equipment_assignment_history_immutable
  BEFORE UPDATE OR DELETE ON hms.equipment_assignment_history
  FOR EACH ROW EXECUTE FUNCTION hms.equipment_protect_assignment_history();

-- No PM intervals or inspection checklist are seeded. Null interval fields mean
-- NOT CONFIGURED, not a default cadence.
CREATE TABLE IF NOT EXISTS hms.asset_maintenance_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  department_id uuid,
  asset_id uuid REFERENCES hms.assets(id),
  asset_type text,
  maintenance_type text NOT NULL,
  interval_value integer,
  interval_unit text,
  first_due_at timestamptz,
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_by_staff_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((asset_id IS NOT NULL) <> (asset_type IS NOT NULL)),
  CHECK ((interval_value IS NULL AND interval_unit IS NULL) OR
    (interval_value IS NOT NULL AND interval_value > 0 AND interval_unit IS NOT NULL AND interval_unit IN ('day','week','month','year'))),
  CHECK ((interval_value IS NULL AND first_due_at IS NULL) OR (interval_value IS NOT NULL AND first_due_at IS NOT NULL)),
  CHECK (version > 0),
  FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id),
  FOREIGN KEY (department_id, facility_id) REFERENCES hms.departments(id, facility_id),
  FOREIGN KEY (asset_id, organization_id, facility_id) REFERENCES hms.assets(id, organization_id, facility_id),
  FOREIGN KEY (created_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS asset_maintenance_plans_id_org_facility_uq
  ON hms.asset_maintenance_plans(id, organization_id, facility_id);
CREATE TABLE IF NOT EXISTS hms.asset_maintenance_occurrences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  plan_id uuid NOT NULL REFERENCES hms.asset_maintenance_plans(id),
  asset_id uuid NOT NULL REFERENCES hms.assets(id),
  due_at timestamptz,
  asset_maintenance_id uuid REFERENCES hms.asset_maintenance(id),
  occurrence_status text NOT NULL DEFAULT 'planned' CHECK (occurrence_status IN ('planned','work_order_created','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(plan_id, asset_id, due_at),
  FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id),
  FOREIGN KEY (plan_id, organization_id, facility_id) REFERENCES hms.asset_maintenance_plans(id, organization_id, facility_id),
  FOREIGN KEY (asset_id, organization_id, facility_id) REFERENCES hms.assets(id, organization_id, facility_id),
  FOREIGN KEY (asset_maintenance_id, asset_id) REFERENCES hms.asset_maintenance(id, asset_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS asset_maintenance_occurrences_work_order_uq
  ON hms.asset_maintenance_occurrences(asset_maintenance_id) WHERE asset_maintenance_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS hms.equipment_inspection_requirements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  asset_id uuid REFERENCES hms.assets(id),
  asset_type text,
  record_type text NOT NULL CHECK (record_type IN ('inspection','calibration')),
  requirement_name text NOT NULL,
  configuration jsonb NOT NULL DEFAULT '{}'::jsonb,
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_by_staff_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((asset_id IS NOT NULL) <> (asset_type IS NOT NULL)),
  CHECK (version > 0),
  FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id),
  FOREIGN KEY (asset_id, organization_id, facility_id) REFERENCES hms.assets(id, organization_id, facility_id),
  FOREIGN KEY (created_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS equipment_inspection_requirements_id_org_facility_uq
  ON hms.equipment_inspection_requirements(id, organization_id, facility_id);
CREATE TABLE IF NOT EXISTS hms.equipment_inspections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  asset_id uuid NOT NULL REFERENCES hms.assets(id),
  requirement_id uuid REFERENCES hms.equipment_inspection_requirements(id),
  record_type text NOT NULL CHECK (record_type IN ('inspection','calibration')),
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes text,
  recorded_by_staff_id uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  finalized boolean NOT NULL DEFAULT false,
  finalized_by_staff_id uuid,
  finalized_at timestamptz,
  FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id),
  FOREIGN KEY (asset_id, organization_id, facility_id) REFERENCES hms.assets(id, organization_id, facility_id),
  FOREIGN KEY (requirement_id, organization_id, facility_id) REFERENCES hms.equipment_inspection_requirements(id, organization_id, facility_id),
  FOREIGN KEY (recorded_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id),
  FOREIGN KEY (finalized_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id)
);
CREATE INDEX IF NOT EXISTS equipment_inspections_asset_history_idx
  ON hms.equipment_inspections(organization_id, asset_id, recorded_at DESC);

CREATE OR REPLACE FUNCTION hms.equipment_protect_finalized_inspection()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.finalized THEN
    RAISE EXCEPTION 'Finalized equipment inspection records are immutable.' USING ERRCODE='55000';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS equipment_inspections_finalized_immutable ON hms.equipment_inspections;
CREATE TRIGGER equipment_inspections_finalized_immutable
  BEFORE UPDATE OR DELETE ON hms.equipment_inspections
  FOR EACH ROW EXECUTE FUNCTION hms.equipment_protect_finalized_inspection();

CREATE OR REPLACE FUNCTION hms.equipment_derive_asset_maintenance_scope()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE linked_asset hms.assets%ROWTYPE;
BEGIN
  SELECT * INTO linked_asset FROM hms.assets WHERE id=NEW.asset_id FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Asset not found for maintenance record.' USING ERRCODE='23503'; END IF;
  IF NEW.organization_id IS NOT NULL AND NEW.organization_id <> linked_asset.organization_id THEN
    RAISE EXCEPTION 'Maintenance organization does not match asset.' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' AND NEW.facility_id IS NOT NULL AND NEW.facility_id IS DISTINCT FROM linked_asset.facility_id THEN
    RAISE EXCEPTION 'Maintenance facility does not match asset.' USING ERRCODE='23514';
  END IF;
  NEW.organization_id := linked_asset.organization_id;
  IF TG_OP='INSERT' THEN NEW.facility_id := linked_asset.facility_id; END IF;
  -- Medical Gas creates an already-authorized scheduled shared work record.
  -- Legacy scheduled imports already exist and remain legacy_review.
  IF TG_OP='INSERT' AND NEW.workflow_status='legacy_review' AND NEW.status='scheduled' THEN
    NEW.workflow_status := 'scheduled';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS asset_maintenance_derive_equipment_scope ON hms.asset_maintenance;
CREATE TRIGGER asset_maintenance_derive_equipment_scope
  BEFORE INSERT OR UPDATE OF asset_id, organization_id, facility_id ON hms.asset_maintenance
  FOR EACH ROW EXECUTE FUNCTION hms.equipment_derive_asset_maintenance_scope();

CREATE OR REPLACE FUNCTION hms.equipment_protect_maintenance_history()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Equipment maintenance history cannot be deleted.' USING ERRCODE='55000';
  END IF;
  IF OLD.workflow_status IN ('closed','rejected','cancelled','work_aborted') THEN
    RAISE EXCEPTION 'Terminal equipment maintenance history is immutable.' USING ERRCODE='55000';
  END IF;
  IF OLD.workflow_status='work_completed' AND NEW.workflow_status='verified' AND
     (to_jsonb(NEW) - ARRAY['workflow_status','version','updated_at','verified_by_staff_id','verified_by_user_id','verified_at']) =
     (to_jsonb(OLD) - ARRAY['workflow_status','version','updated_at','verified_by_staff_id','verified_by_user_id','verified_at']) THEN
    RETURN NEW;
  END IF;
  IF OLD.workflow_status='verified' AND NEW.workflow_status='closed' AND
     (to_jsonb(NEW) - ARRAY['workflow_status','version','updated_at','closed_by_staff_id','closed_at']) =
     (to_jsonb(OLD) - ARRAY['workflow_status','version','updated_at','closed_by_staff_id','closed_at']) THEN
    RETURN NEW;
  END IF;
  IF OLD.workflow_status IN ('work_completed','verified') THEN
    RAISE EXCEPTION 'Completed equipment maintenance records cannot be rewritten.' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS asset_maintenance_protect_equipment_history ON hms.asset_maintenance;
CREATE TRIGGER asset_maintenance_protect_equipment_history
  BEFORE UPDATE OR DELETE ON hms.asset_maintenance
  FOR EACH ROW EXECUTE FUNCTION hms.equipment_protect_maintenance_history();

INSERT INTO hms.permissions(code,name,module,description) VALUES
  ('asset_maintenance.authorize','Authorize maintenance','Asset Maintenance','Authorize reported maintenance work orders.'),
  ('asset_maintenance.verify','Verify maintenance','Asset Maintenance','Verify completed work and authorize return to service.'),
  ('asset_maintenance.configure','Configure maintenance','Asset Maintenance','Configure PM plans and inspection requirements.'),
  ('assets.decommission','Decommission equipment','Assets','Decommission or dispose of equipment with retained history.')
ON CONFLICT(code) DO NOTHING;

COMMIT;
