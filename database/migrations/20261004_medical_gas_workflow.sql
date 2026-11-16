BEGIN;

-- Medical Gas assurance/traceability records.  No service catalog or
-- engineering limits are seeded; each facility must configure its own.

CREATE UNIQUE INDEX IF NOT EXISTS facilities_id_organization_uq
  ON hms.facilities(id, organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS gas_types_id_organization_uq
  ON hms.gas_types(id, organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS assets_id_organization_facility_uq
  ON hms.assets(id, organization_id, facility_id);
CREATE UNIQUE INDEX IF NOT EXISTS locations_id_facility_uq
  ON hms.locations(id, facility_id);
CREATE UNIQUE INDEX IF NOT EXISTS staff_id_organization_uq
  ON hms.staff(id, organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS asset_maintenance_id_asset_uq
  ON hms.asset_maintenance(id, asset_id);

-- Preserve old free-text cylinder statuses as legacy provenance.  All
-- historical cylinder records begin explicitly UNVERIFIED in the controlled
-- workflow; this does not assert availability or physical condition.
ALTER TABLE hms.gas_cylinders RENAME COLUMN status TO legacy_status;
ALTER TABLE hms.gas_cylinders
  ADD COLUMN organization_id uuid,
  ADD COLUMN status text NOT NULL DEFAULT 'unverified',
  ADD COLUMN asset_id uuid,
  ADD COLUMN version integer NOT NULL DEFAULT 1,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN created_by_staff_id uuid,
  ADD COLUMN created_by_user_id uuid,
  ADD CONSTRAINT gas_cylinders_status_v1_check
    CHECK (status IN ('unverified','available','issued','in_use','quarantined','out_of_service','retired')) NOT VALID,
  ADD CONSTRAINT gas_cylinders_version_positive CHECK (version > 0) NOT VALID;

UPDATE hms.gas_cylinders gc
SET organization_id=f.organization_id
FROM hms.facilities f
WHERE f.id=gc.facility_id;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM hms.gas_cylinders WHERE organization_id IS NULL) THEN
    RAISE EXCEPTION 'Medical Gas migration stopped: a cylinder references a missing facility.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM hms.gas_cylinders gc
    JOIN hms.gas_types gt ON gt.id=gc.gas_type_id
    WHERE gt.organization_id<>gc.organization_id
  ) THEN
    RAISE EXCEPTION 'Medical Gas migration stopped: a cylinder gas type belongs to a different organization.';
  END IF;
END $$;

ALTER TABLE hms.gas_cylinders ALTER COLUMN organization_id SET NOT NULL;
ALTER TABLE hms.gas_cylinders
  ADD CONSTRAINT gas_cylinders_facility_organization_fkey
    FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id) NOT VALID,
  ADD CONSTRAINT gas_cylinders_gas_type_organization_fkey
    FOREIGN KEY (gas_type_id, organization_id) REFERENCES hms.gas_types(id, organization_id) NOT VALID,
  ADD CONSTRAINT gas_cylinders_asset_scope_fkey
    FOREIGN KEY (asset_id, organization_id, facility_id) REFERENCES hms.assets(id, organization_id, facility_id) NOT VALID,
  ADD CONSTRAINT gas_cylinders_location_facility_fkey
    FOREIGN KEY (current_location_id, facility_id) REFERENCES hms.locations(id, facility_id) NOT VALID,
  ADD CONSTRAINT gas_cylinders_created_staff_scope_fkey
    FOREIGN KEY (created_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id) NOT VALID;
CREATE UNIQUE INDEX IF NOT EXISTS gas_cylinders_id_scope_uq
  ON hms.gas_cylinders(id, organization_id, facility_id);
CREATE INDEX IF NOT EXISTS gas_cylinders_facility_status_idx
  ON hms.gas_cylinders(organization_id, facility_id, status, cylinder_number);

ALTER TABLE hms.gas_cylinder_movements
  ADD COLUMN organization_id uuid,
  ADD COLUMN facility_id uuid,
  ADD COLUMN actor_user_id uuid,
  ADD COLUMN request_id uuid;

UPDATE hms.gas_cylinder_movements gm
SET organization_id=gc.organization_id, facility_id=gc.facility_id
FROM hms.gas_cylinders gc
WHERE gc.id=gm.cylinder_id;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM hms.gas_cylinder_movements WHERE organization_id IS NULL OR facility_id IS NULL) THEN
    RAISE EXCEPTION 'Medical Gas migration stopped: a cylinder movement references a missing cylinder.';
  END IF;
END $$;

ALTER TABLE hms.gas_cylinder_movements
  ALTER COLUMN organization_id SET NOT NULL,
  ALTER COLUMN facility_id SET NOT NULL,
  ADD CONSTRAINT gas_cylinder_movements_cylinder_scope_fkey
    FOREIGN KEY (cylinder_id, organization_id, facility_id)
    REFERENCES hms.gas_cylinders(id, organization_id, facility_id) NOT VALID,
  ADD CONSTRAINT gas_cylinder_movements_from_location_scope_fkey
    FOREIGN KEY (from_location_id, facility_id) REFERENCES hms.locations(id, facility_id) NOT VALID,
  ADD CONSTRAINT gas_cylinder_movements_to_location_scope_fkey
    FOREIGN KEY (to_location_id, facility_id) REFERENCES hms.locations(id, facility_id) NOT VALID,
  ADD CONSTRAINT gas_cylinder_movements_actor_scope_fkey
    FOREIGN KEY (moved_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id) NOT VALID;

CREATE TABLE hms.medical_gas_facility_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  service_code text NOT NULL,
  service_name text NOT NULL,
  service_kind text NOT NULL CHECK (service_kind IN ('medical_gas','vacuum','agss','other')),
  gas_type_id uuid,
  verification_state text NOT NULL DEFAULT 'not_verified'
    CHECK (verification_state IN ('not_verified','verified')),
  verified_at timestamptz,
  verified_by_staff_id uuid,
  verification_reference text,
  engineering_reference text,
  notes text,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by_staff_id uuid NOT NULL,
  created_by_user_id uuid NOT NULL,
  updated_by_staff_id uuid NOT NULL,
  updated_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT medical_gas_services_code_key UNIQUE (organization_id, facility_id, service_code),
  CONSTRAINT medical_gas_services_id_scope_key UNIQUE (id, organization_id, facility_id),
  CONSTRAINT medical_gas_services_facility_scope_fkey
    FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id),
  CONSTRAINT medical_gas_services_gas_type_scope_fkey
    FOREIGN KEY (gas_type_id, organization_id) REFERENCES hms.gas_types(id, organization_id),
  CONSTRAINT medical_gas_services_created_staff_scope_fkey
    FOREIGN KEY (created_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id),
  CONSTRAINT medical_gas_services_updated_staff_scope_fkey
    FOREIGN KEY (updated_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id),
  CONSTRAINT medical_gas_services_verifier_scope_fkey
    FOREIGN KEY (verified_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id),
  CONSTRAINT medical_gas_services_verification_fields_check
    CHECK ((verification_state='not_verified' AND verified_at IS NULL AND verified_by_staff_id IS NULL)
      OR (verification_state='verified' AND verified_at IS NOT NULL AND verified_by_staff_id IS NOT NULL AND verification_reference IS NOT NULL))
);

CREATE TABLE hms.medical_gas_systems (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  service_id uuid NOT NULL,
  asset_id uuid,
  system_name text NOT NULL,
  system_role text,
  source_type text,
  operational_state text NOT NULL DEFAULT 'commissioning'
    CHECK (operational_state IN ('commissioning','active','out_of_service','maintenance','isolated','decommissioned')),
  engineering_identifier text,
  documentation_reference text,
  location_label text,
  location_id uuid,
  notes text,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by_staff_id uuid NOT NULL,
  created_by_user_id uuid NOT NULL,
  updated_by_staff_id uuid NOT NULL,
  updated_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT medical_gas_systems_id_scope_key UNIQUE (id, organization_id, facility_id),
  CONSTRAINT medical_gas_systems_service_scope_fkey
    FOREIGN KEY (service_id, organization_id, facility_id)
    REFERENCES hms.medical_gas_facility_services(id, organization_id, facility_id),
  CONSTRAINT medical_gas_systems_asset_scope_fkey
    FOREIGN KEY (asset_id, organization_id, facility_id) REFERENCES hms.assets(id, organization_id, facility_id),
  CONSTRAINT medical_gas_systems_location_scope_fkey
    FOREIGN KEY (location_id, facility_id) REFERENCES hms.locations(id, facility_id),
  CONSTRAINT medical_gas_systems_created_staff_scope_fkey
    FOREIGN KEY (created_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id),
  CONSTRAINT medical_gas_systems_updated_staff_scope_fkey
    FOREIGN KEY (updated_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id)
);
CREATE INDEX medical_gas_systems_facility_service_idx
  ON hms.medical_gas_systems(organization_id, facility_id, service_id, operational_state);
CREATE UNIQUE INDEX medical_gas_systems_identifier_scope_uq
  ON hms.medical_gas_systems(organization_id, facility_id, engineering_identifier)
  WHERE engineering_identifier IS NOT NULL;

CREATE TABLE hms.medical_gas_components (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  system_id uuid NOT NULL,
  parent_component_id uuid,
  asset_id uuid,
  component_type text NOT NULL CHECK (component_type IN ('source','storage','manifold','distribution','zone','valve_control','terminal','outlet','alarm_point','other')),
  engineering_identifier text,
  location_id uuid,
  location_label text,
  operational_state text NOT NULL DEFAULT 'commissioning'
    CHECK (operational_state IN ('commissioning','active','out_of_service','maintenance','isolated','decommissioned')),
  documentation_reference text,
  notes text,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by_staff_id uuid NOT NULL,
  created_by_user_id uuid NOT NULL,
  updated_by_staff_id uuid NOT NULL,
  updated_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT medical_gas_components_id_scope_key UNIQUE (id, system_id, organization_id, facility_id),
  CONSTRAINT medical_gas_components_system_scope_fkey
    FOREIGN KEY (system_id, organization_id, facility_id)
    REFERENCES hms.medical_gas_systems(id, organization_id, facility_id),
  CONSTRAINT medical_gas_components_parent_scope_fkey
    FOREIGN KEY (parent_component_id, system_id, organization_id, facility_id)
    REFERENCES hms.medical_gas_components(id, system_id, organization_id, facility_id),
  CONSTRAINT medical_gas_components_asset_scope_fkey
    FOREIGN KEY (asset_id, organization_id, facility_id) REFERENCES hms.assets(id, organization_id, facility_id),
  CONSTRAINT medical_gas_components_location_scope_fkey
    FOREIGN KEY (location_id, facility_id) REFERENCES hms.locations(id, facility_id),
  CONSTRAINT medical_gas_components_created_staff_scope_fkey
    FOREIGN KEY (created_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id),
  CONSTRAINT medical_gas_components_updated_staff_scope_fkey
    FOREIGN KEY (updated_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id)
);
CREATE INDEX medical_gas_components_system_type_idx
  ON hms.medical_gas_components(organization_id, facility_id, system_id, component_type);
CREATE UNIQUE INDEX medical_gas_components_identifier_scope_uq
  ON hms.medical_gas_components(organization_id, facility_id, system_id, engineering_identifier)
  WHERE engineering_identifier IS NOT NULL;

CREATE TABLE hms.medical_gas_inspection_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  service_id uuid NOT NULL,
  template_code text NOT NULL,
  template_name text NOT NULL,
  revision text NOT NULL,
  configuration jsonb NOT NULL DEFAULT '{}'::jsonb,
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by_staff_id uuid NOT NULL,
  created_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT medical_gas_templates_code_revision_key UNIQUE (organization_id, facility_id, template_code, revision),
  CONSTRAINT medical_gas_templates_id_scope_key UNIQUE (id, organization_id, facility_id, service_id),
  CONSTRAINT medical_gas_templates_id_facility_scope_key UNIQUE (id, organization_id, facility_id),
  CONSTRAINT medical_gas_templates_service_scope_fkey
    FOREIGN KEY (service_id, organization_id, facility_id)
    REFERENCES hms.medical_gas_facility_services(id, organization_id, facility_id),
  CONSTRAINT medical_gas_templates_created_staff_scope_fkey
    FOREIGN KEY (created_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id)
);

CREATE TABLE hms.medical_gas_inspections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  system_id uuid NOT NULL,
  component_id uuid,
  asset_id uuid,
  template_id uuid,
  inspection_type text NOT NULL,
  template_revision text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','finalized')),
  observed_values jsonb NOT NULL DEFAULT '{}'::jsonb,
  outcome text CHECK (outcome IS NULL OR outcome IN ('passed','failed','requires_action','not_applicable','cancelled')),
  performed_at timestamptz NOT NULL DEFAULT now(),
  performed_by_staff_id uuid NOT NULL,
  reviewer_staff_id uuid,
  finalized_at timestamptz,
  finalized_by_staff_id uuid,
  next_due_at timestamptz,
  documentation_reference text,
  notes text,
  supersedes_inspection_id uuid,
  correction_reason text,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT medical_gas_inspections_id_scope_key UNIQUE (id, system_id, organization_id, facility_id),
  CONSTRAINT medical_gas_inspections_system_scope_fkey
    FOREIGN KEY (system_id, organization_id, facility_id)
    REFERENCES hms.medical_gas_systems(id, organization_id, facility_id),
  CONSTRAINT medical_gas_inspections_component_scope_fkey
    FOREIGN KEY (component_id, system_id, organization_id, facility_id)
    REFERENCES hms.medical_gas_components(id, system_id, organization_id, facility_id),
  CONSTRAINT medical_gas_inspections_asset_scope_fkey
    FOREIGN KEY (asset_id, organization_id, facility_id) REFERENCES hms.assets(id, organization_id, facility_id),
  CONSTRAINT medical_gas_inspections_template_scope_fkey
    FOREIGN KEY (template_id, organization_id, facility_id)
    REFERENCES hms.medical_gas_inspection_templates(id, organization_id, facility_id),
  CONSTRAINT medical_gas_inspections_supersedes_scope_fkey
    FOREIGN KEY (supersedes_inspection_id, system_id, organization_id, facility_id)
    REFERENCES hms.medical_gas_inspections(id, system_id, organization_id, facility_id),
  CONSTRAINT medical_gas_inspections_performer_scope_fkey
    FOREIGN KEY (performed_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id),
  CONSTRAINT medical_gas_inspections_reviewer_scope_fkey
    FOREIGN KEY (reviewer_staff_id, organization_id) REFERENCES hms.staff(id, organization_id),
  CONSTRAINT medical_gas_inspections_finalizer_scope_fkey
    FOREIGN KEY (finalized_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id),
  CONSTRAINT medical_gas_inspections_finalized_fields_check
    CHECK ((status='draft' AND finalized_at IS NULL AND finalized_by_staff_id IS NULL)
      OR (status='finalized' AND finalized_at IS NOT NULL AND finalized_by_staff_id IS NOT NULL AND outcome IS NOT NULL))
);
CREATE INDEX medical_gas_inspections_system_time_idx
  ON hms.medical_gas_inspections(organization_id, facility_id, system_id, performed_at DESC);

CREATE TABLE hms.medical_gas_faults (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  system_id uuid NOT NULL,
  component_id uuid,
  asset_id uuid,
  fault_type text NOT NULL,
  location_id uuid,
  location_label text,
  status text NOT NULL DEFAULT 'reported' CHECK (status IN ('reported','acknowledged','work_open','resolved','closed')),
  observed_at timestamptz NOT NULL DEFAULT now(),
  description text NOT NULL,
  reported_by_staff_id uuid NOT NULL,
  reported_by_user_id uuid NOT NULL,
  acknowledged_by_staff_id uuid,
  acknowledged_at timestamptz,
  escalated_to text,
  maintenance_id uuid,
  resolution text,
  resolved_by_staff_id uuid,
  resolved_at timestamptz,
  closed_by_staff_id uuid,
  closed_at timestamptz,
  documentation_reference text,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT medical_gas_faults_id_scope_key UNIQUE (id, organization_id, facility_id),
  CONSTRAINT medical_gas_faults_system_scope_fkey
    FOREIGN KEY (system_id, organization_id, facility_id)
    REFERENCES hms.medical_gas_systems(id, organization_id, facility_id),
  CONSTRAINT medical_gas_faults_component_scope_fkey
    FOREIGN KEY (component_id, system_id, organization_id, facility_id)
    REFERENCES hms.medical_gas_components(id, system_id, organization_id, facility_id),
  CONSTRAINT medical_gas_faults_asset_scope_fkey
    FOREIGN KEY (asset_id, organization_id, facility_id) REFERENCES hms.assets(id, organization_id, facility_id) NOT VALID,
  CONSTRAINT medical_gas_faults_location_scope_fkey
    FOREIGN KEY (location_id, facility_id) REFERENCES hms.locations(id, facility_id) NOT VALID,
  CONSTRAINT medical_gas_faults_maintenance_scope_fkey
    FOREIGN KEY (maintenance_id, asset_id) REFERENCES hms.asset_maintenance(id, asset_id),
  CONSTRAINT medical_gas_faults_reporter_scope_fkey
    FOREIGN KEY (reported_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id),
  CONSTRAINT medical_gas_faults_ack_scope_fkey
    FOREIGN KEY (acknowledged_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id),
  CONSTRAINT medical_gas_faults_resolve_scope_fkey
    FOREIGN KEY (resolved_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id),
  CONSTRAINT medical_gas_faults_close_scope_fkey
    FOREIGN KEY (closed_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id),
  CONSTRAINT medical_gas_faults_ack_fields_check
    CHECK ((acknowledged_at IS NULL AND acknowledged_by_staff_id IS NULL) OR (acknowledged_at IS NOT NULL AND acknowledged_by_staff_id IS NOT NULL)),
  CONSTRAINT medical_gas_faults_resolved_fields_check
    CHECK ((resolved_at IS NULL AND resolved_by_staff_id IS NULL) OR (resolved_at IS NOT NULL AND resolved_by_staff_id IS NOT NULL)),
  CONSTRAINT medical_gas_faults_closed_fields_check
    CHECK ((closed_at IS NULL AND closed_by_staff_id IS NULL) OR (closed_at IS NOT NULL AND closed_by_staff_id IS NOT NULL))
);
CREATE INDEX medical_gas_faults_facility_status_idx
  ON hms.medical_gas_faults(organization_id, facility_id, status, observed_at DESC);

CREATE TABLE hms.medical_gas_maintenance_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  system_id uuid NOT NULL,
  component_id uuid,
  fault_id uuid,
  asset_id uuid NOT NULL,
  maintenance_type text NOT NULL,
  details text NOT NULL,
  scheduled_at timestamptz,
  asset_maintenance_id uuid,
  requirement_state text NOT NULL DEFAULT 'reported' CHECK (requirement_state IN ('reported','authorized','cancelled')),
  authorization_reason text,
  authorized_by_staff_id uuid,
  authorized_by_user_id uuid,
  authorized_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  linked_by_staff_id uuid NOT NULL,
  linked_by_user_id uuid NOT NULL,
  linked_at timestamptz NOT NULL DEFAULT now(),
  notes text,
  CONSTRAINT medical_gas_maintenance_links_asset_maintenance_unique UNIQUE (asset_maintenance_id),
  CONSTRAINT medical_gas_maintenance_links_id_scope_key UNIQUE (id, organization_id, facility_id),
  CONSTRAINT medical_gas_maintenance_links_system_scope_fkey
    FOREIGN KEY (system_id, organization_id, facility_id)
    REFERENCES hms.medical_gas_systems(id, organization_id, facility_id),
  CONSTRAINT medical_gas_maintenance_links_component_scope_fkey
    FOREIGN KEY (component_id, system_id, organization_id, facility_id)
    REFERENCES hms.medical_gas_components(id, system_id, organization_id, facility_id),
  CONSTRAINT medical_gas_maintenance_links_fault_scope_fkey
    FOREIGN KEY (fault_id, organization_id, facility_id)
    REFERENCES hms.medical_gas_faults(id, organization_id, facility_id),
  CONSTRAINT medical_gas_maintenance_links_asset_scope_fkey
    FOREIGN KEY (asset_id, organization_id, facility_id) REFERENCES hms.assets(id, organization_id, facility_id),
  CONSTRAINT medical_gas_maintenance_links_work_asset_fkey
    FOREIGN KEY (asset_maintenance_id, asset_id) REFERENCES hms.asset_maintenance(id, asset_id),
  CONSTRAINT medical_gas_maintenance_links_staff_scope_fkey
    FOREIGN KEY (linked_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id),
  CONSTRAINT medical_gas_maintenance_links_authorizer_scope_fkey
    FOREIGN KEY (authorized_by_staff_id, organization_id) REFERENCES hms.staff(id, organization_id),
  CONSTRAINT medical_gas_maintenance_links_authorization_fields_check
    CHECK ((requirement_state<>'authorized' AND authorized_by_staff_id IS NULL AND authorized_at IS NULL AND asset_maintenance_id IS NULL)
      OR (requirement_state='authorized' AND authorized_by_staff_id IS NOT NULL AND authorized_at IS NOT NULL AND asset_maintenance_id IS NOT NULL))
);
CREATE INDEX medical_gas_maintenance_facility_state_idx
  ON hms.medical_gas_maintenance_links(organization_id, facility_id, requirement_state, linked_at DESC);

CREATE TABLE hms.medical_gas_action_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  actor_user_id uuid NOT NULL,
  operation text NOT NULL,
  idempotency_key text NOT NULL,
  request_hash text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed')),
  outcome jsonb,
  resource_type text,
  resource_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT medical_gas_action_requests_actor_scope_fkey
    FOREIGN KEY (actor_user_id) REFERENCES hms.app_users(id),
  CONSTRAINT medical_gas_action_requests_facility_scope_fkey
    FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id),
  CONSTRAINT medical_gas_action_requests_idempotency_key
    UNIQUE (organization_id, actor_user_id, operation, idempotency_key),
  CONSTRAINT medical_gas_action_requests_completion_check
    CHECK ((status='pending' AND outcome IS NULL AND completed_at IS NULL)
      OR (status='completed' AND outcome IS NOT NULL AND completed_at IS NOT NULL))
);

ALTER TABLE hms.gas_cylinder_movements
  ADD CONSTRAINT gas_cylinder_movements_action_request_fkey
    FOREIGN KEY (request_id) REFERENCES hms.medical_gas_action_requests(id) NOT VALID;

-- Enforce append-only movement and finalized inspection history at the DB edge,
-- including writes from non-API application paths.
CREATE OR REPLACE FUNCTION hms.medical_gas_reject_history_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Medical Gas history records are append-only.' USING ERRCODE='55000';
END;
$$;

CREATE OR REPLACE FUNCTION hms.medical_gas_protect_finalized_inspection()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status='finalized' THEN
    RAISE EXCEPTION 'Finalized Medical Gas inspections are immutable; create an amendment.' USING ERRCODE='55000';
  END IF;
  IF TG_OP='DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS gas_cylinder_movements_immutable ON hms.gas_cylinder_movements;
CREATE TRIGGER gas_cylinder_movements_immutable
  BEFORE UPDATE OR DELETE ON hms.gas_cylinder_movements
  FOR EACH ROW EXECUTE FUNCTION hms.medical_gas_reject_history_mutation();
CREATE TRIGGER medical_gas_inspections_immutable
  BEFORE UPDATE OR DELETE ON hms.medical_gas_inspections
  FOR EACH ROW EXECUTE FUNCTION hms.medical_gas_protect_finalized_inspection();

INSERT INTO hms.permissions(code,name,module,description) VALUES
  ('medical_gas.read','Read Medical Gas','Medical Gas','View facility Medical Gas configuration and records.'),
  ('medical_gas.configure','Configure Medical Gas','Medical Gas','Configure facility services, systems, components and test templates.'),
  ('medical_gas.record','Record Medical Gas events','Medical Gas','Create and update draft Medical Gas operational records.'),
  ('medical_gas.inspect','Finalize Medical Gas inspections','Medical Gas','Finalize or amend Medical Gas inspection/test evidence.'),
  ('medical_gas.acknowledge','Acknowledge Medical Gas faults','Medical Gas','Acknowledge and resolve Medical Gas fault reports.'),
  ('medical_gas.approve','Approve Medical Gas state','Medical Gas','Record configured Medical Gas approvals and controlled state actions.')
ON CONFLICT(code) DO NOTHING;

COMMIT;
