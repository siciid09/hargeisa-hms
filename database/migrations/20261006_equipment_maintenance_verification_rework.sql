BEGIN;

-- Preserve each verification decision and technician assignment as an
-- append-only record. Failed verification returns work for explicit rework;
-- it does not overwrite the technician's submitted completion.

CREATE UNIQUE INDEX IF NOT EXISTS asset_maintenance_id_organization_v1_uq
  ON hms.asset_maintenance(id, organization_id);

ALTER TABLE hms.asset_maintenance
  DROP CONSTRAINT asset_maintenance_workflow_status_v1_check,
  ADD CONSTRAINT asset_maintenance_workflow_status_v1_check CHECK (workflow_status IN (
    'legacy_review','reported','triaged','authorized','scheduled','in_progress',
    'work_completed','returned_for_rework','verified','closed','rejected','cancelled','work_aborted'
  )) NOT VALID;

CREATE TABLE hms.asset_maintenance_assignment_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  asset_maintenance_id uuid NOT NULL,
  previous_technician_staff_id uuid,
  assigned_technician_staff_id uuid,
  reason text NOT NULL CHECK (length(trim(reason)) > 0),
  work_order_version integer NOT NULL CHECK (work_order_version > 0),
  actor_staff_id uuid NOT NULL,
  actor_user_id uuid NOT NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  CHECK (previous_technician_staff_id IS DISTINCT FROM assigned_technician_staff_id),
  FOREIGN KEY (asset_maintenance_id, organization_id)
    REFERENCES hms.asset_maintenance(id, organization_id),
  FOREIGN KEY (facility_id, organization_id)
    REFERENCES hms.facilities(id, organization_id),
  FOREIGN KEY (previous_technician_staff_id, organization_id)
    REFERENCES hms.staff(id, organization_id),
  FOREIGN KEY (assigned_technician_staff_id, organization_id)
    REFERENCES hms.staff(id, organization_id),
  FOREIGN KEY (actor_staff_id, organization_id)
    REFERENCES hms.staff(id, organization_id),
  FOREIGN KEY (actor_user_id) REFERENCES hms.app_users(id)
);

CREATE INDEX asset_maintenance_assignment_history_order_idx
  ON hms.asset_maintenance_assignment_history(organization_id, asset_maintenance_id, assigned_at DESC);

CREATE TABLE hms.asset_maintenance_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  asset_maintenance_id uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('verified','returned_for_rework')),
  reason text,
  evidence text NOT NULL CHECK (length(trim(evidence)) > 0),
  expected_work_order_version integer NOT NULL CHECK (expected_work_order_version > 0),
  result_work_order_version integer NOT NULL CHECK (result_work_order_version > 0),
  verifier_staff_id uuid NOT NULL,
  verifier_user_id uuid NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT now(),
  CHECK (decision <> 'returned_for_rework' OR length(trim(COALESCE(reason,''))) > 0),
  FOREIGN KEY (asset_maintenance_id, organization_id)
    REFERENCES hms.asset_maintenance(id, organization_id),
  FOREIGN KEY (facility_id, organization_id)
    REFERENCES hms.facilities(id, organization_id),
  FOREIGN KEY (verifier_staff_id, organization_id)
    REFERENCES hms.staff(id, organization_id),
  FOREIGN KEY (verifier_user_id) REFERENCES hms.app_users(id)
);

CREATE INDEX asset_maintenance_verifications_order_idx
  ON hms.asset_maintenance_verifications(organization_id, asset_maintenance_id, verified_at DESC);

CREATE OR REPLACE FUNCTION hms.equipment_reject_history_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Equipment maintenance decision and assignment history is append-only.' USING ERRCODE='55000';
  RETURN NULL;
END;
$$;

CREATE TRIGGER asset_maintenance_assignment_history_immutable
  BEFORE UPDATE OR DELETE ON hms.asset_maintenance_assignment_history
  FOR EACH ROW EXECUTE FUNCTION hms.equipment_reject_history_mutation();

CREATE TRIGGER asset_maintenance_verifications_immutable
  BEFORE UPDATE OR DELETE ON hms.asset_maintenance_verifications
  FOR EACH ROW EXECUTE FUNCTION hms.equipment_reject_history_mutation();

CREATE OR REPLACE FUNCTION hms.equipment_protect_maintenance_history()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Equipment maintenance history cannot be deleted.' USING ERRCODE='55000';
  END IF;
  IF OLD.workflow_status IN ('closed','rejected','cancelled','work_aborted') THEN
    RAISE EXCEPTION 'Terminal equipment maintenance history is immutable.' USING ERRCODE='55000';
  END IF;
  IF OLD.workflow_status='work_completed' AND NEW.workflow_status IN ('verified','returned_for_rework') AND
     (to_jsonb(NEW) - ARRAY['workflow_status','status','version','updated_at','verified_by_staff_id','verified_by_user_id','verified_at']) =
     (to_jsonb(OLD) - ARRAY['workflow_status','status','version','updated_at','verified_by_staff_id','verified_by_user_id','verified_at']) THEN
    RETURN NEW;
  END IF;
  IF OLD.workflow_status='returned_for_rework' AND NEW.workflow_status='in_progress' AND
     (to_jsonb(NEW) - ARRAY['workflow_status','status','version','updated_at','started_at']) =
     (to_jsonb(OLD) - ARRAY['workflow_status','status','version','updated_at','started_at']) THEN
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

COMMIT;
