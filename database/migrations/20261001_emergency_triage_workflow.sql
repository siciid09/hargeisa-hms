BEGIN;

DO $$
DECLARE
  invalid_count bigint;
BEGIN
  IF to_regclass('hms.emergency_events') IS NULL
     OR to_regclass('hms.triage_assessments') IS NULL
     OR to_regclass('hms.encounters') IS NULL
     OR to_regclass('hms.patients') IS NULL
     OR to_regclass('hms.staff') IS NULL
     OR to_regclass('hms.app_users') IS NULL
     OR to_regclass('hms.facilities') IS NULL THEN
    RAISE EXCEPTION 'Emergency/Triage migration stopped: expected HMS baseline relations are missing';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='hms' AND table_name='emergency_events'
      AND column_name='workflow_status'
  ) OR EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='hms' AND table_name='triage_assessments'
      AND column_name='assessment_status'
  ) THEN
    RAISE EXCEPTION 'Emergency/Triage migration stopped: workflow columns already exist; inspect migration history before retrying';
  END IF;

  SELECT count(*) INTO invalid_count
  FROM hms.emergency_events ee
  JOIN hms.encounters e ON e.id=ee.encounter_id
  WHERE ee.patient_id <> e.patient_id;
  IF invalid_count <> 0 THEN
    RAISE EXCEPTION 'Emergency/Triage migration stopped: % emergency patient/encounter pairs need reviewed reconciliation', invalid_count;
  END IF;

  SELECT count(*) INTO invalid_count
  FROM hms.triage_assessments ta
  JOIN hms.encounters e ON e.id=ta.encounter_id
  WHERE ta.patient_id <> e.patient_id;
  IF invalid_count <> 0 THEN
    RAISE EXCEPTION 'Emergency/Triage migration stopped: % triage patient/encounter pairs need reviewed reconciliation', invalid_count;
  END IF;

  SELECT count(*) INTO invalid_count
  FROM hms.emergency_events ee
  JOIN hms.encounters e ON e.id=ee.encounter_id
  JOIN hms.facilities f ON f.id=e.facility_id
  JOIN hms.patients p ON p.id=ee.patient_id
  WHERE p.organization_id <> f.organization_id;
  IF invalid_count <> 0 THEN
    RAISE EXCEPTION 'Emergency/Triage migration stopped: % emergency patient/facility organization pairs need reviewed reconciliation', invalid_count;
  END IF;

  SELECT count(*) INTO invalid_count
  FROM hms.triage_assessments ta
  JOIN hms.encounters e ON e.id=ta.encounter_id
  JOIN hms.facilities f ON f.id=e.facility_id
  JOIN hms.patients p ON p.id=ta.patient_id
  WHERE p.organization_id <> f.organization_id;
  IF invalid_count <> 0 THEN
    RAISE EXCEPTION 'Emergency/Triage migration stopped: % triage patient/facility organization pairs need reviewed reconciliation', invalid_count;
  END IF;

  SELECT count(*) INTO invalid_count
  FROM hms.emergency_events ee
  JOIN hms.encounters e ON e.id=ee.encounter_id
  JOIN hms.facilities f ON f.id=e.facility_id
  JOIN hms.staff s ON s.id=ee.lead_staff_id
  WHERE ee.lead_staff_id IS NOT NULL AND s.organization_id <> f.organization_id;
  IF invalid_count <> 0 THEN
    RAISE EXCEPTION 'Emergency/Triage migration stopped: % emergency staff assignments cross organization boundaries', invalid_count;
  END IF;

  SELECT count(*) INTO invalid_count
  FROM hms.triage_assessments ta
  JOIN hms.encounters e ON e.id=ta.encounter_id
  JOIN hms.facilities f ON f.id=e.facility_id
  JOIN hms.staff s ON s.id=ta.assessed_by_staff_id
  WHERE ta.assessed_by_staff_id IS NOT NULL AND s.organization_id <> f.organization_id;
  IF invalid_count <> 0 THEN
    RAISE EXCEPTION 'Emergency/Triage migration stopped: % triage assessor references cross organization boundaries', invalid_count;
  END IF;

  SELECT count(*) INTO invalid_count
  FROM hms.triage_assessments
  WHERE pain_score IS NOT NULL AND (pain_score < 0 OR pain_score > 10);
  IF invalid_count <> 0 THEN
    RAISE EXCEPTION 'Emergency/Triage migration stopped: % legacy pain scores are outside the approved 0-10 scale', invalid_count;
  END IF;

  SELECT count(*) INTO invalid_count
  FROM hms.emergency_events
  WHERE ended_at IS NOT NULL AND started_at > ended_at;
  IF invalid_count <> 0 THEN
    RAISE EXCEPTION 'Emergency/Triage migration stopped: % legacy event time ranges need reviewed reconciliation', invalid_count;
  END IF;

  SELECT count(*) INTO invalid_count
  FROM hms.patients
  WHERE merged_into_patient_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM hms.patients target
      WHERE target.id=hms.patients.merged_into_patient_id
        AND target.organization_id=hms.patients.organization_id
        AND target.id<>hms.patients.id
    );
  IF invalid_count <> 0 THEN
    RAISE EXCEPTION 'Emergency/Triage migration stopped: % patient identity links cross organization or reference a missing target', invalid_count;
  END IF;
END $$;

-- Patient identity support is additive. Identified-patient registration remains unchanged;
-- provisional rows have no invented name or ordinary MRN.
ALTER TABLE hms.patients
  ALTER COLUMN first_name DROP NOT NULL,
  ALTER COLUMN medical_record_number DROP NOT NULL;

ALTER TABLE hms.patients
  ADD COLUMN identity_status text NOT NULL DEFAULT 'identified',
  ADD COLUMN provisional_identifier text;

UPDATE hms.patients
SET identity_status='merged'
WHERE merged_into_patient_id IS NOT NULL;

ALTER TABLE hms.patients
  ADD CONSTRAINT patients_identity_status_check
    CHECK (identity_status IN ('identified','provisional','merged')) NOT VALID,
  ADD CONSTRAINT patients_identity_shape_check
    CHECK (
      (identity_status='identified' AND first_name IS NOT NULL AND medical_record_number IS NOT NULL
        AND provisional_identifier IS NULL AND merged_into_patient_id IS NULL)
      OR (identity_status='provisional' AND first_name IS NULL AND medical_record_number IS NULL
        AND provisional_identifier IS NOT NULL AND merged_into_patient_id IS NULL)
      OR (identity_status='merged' AND merged_into_patient_id IS NOT NULL)
    ) NOT VALID;

CREATE UNIQUE INDEX patients_provisional_identifier_org_uidx
  ON hms.patients (organization_id, provisional_identifier)
  WHERE provisional_identifier IS NOT NULL;

-- Emergency lifecycle fields. Existing text/outcome/end-time values are retained verbatim.
ALTER TABLE hms.emergency_events
  ADD COLUMN workflow_status text,
  ADD COLUMN requested_disposition text,
  ADD COLUMN disposition text,
  ADD COLUMN disposition_reason text,
  ADD COLUMN closed_at timestamptz,
  ADD COLUMN version integer NOT NULL DEFAULT 1,
  ADD COLUMN cancellation_reason text,
  ADD COLUMN duplicate_of_event_id uuid;

UPDATE hms.emergency_events SET workflow_status='legacy_unclassified';

ALTER TABLE hms.emergency_events
  ALTER COLUMN workflow_status SET DEFAULT 'awaiting_triage',
  ALTER COLUMN workflow_status SET NOT NULL,
  ADD CONSTRAINT emergency_events_workflow_status_check
    CHECK (workflow_status IN ('awaiting_triage','triaged','awaiting_provider','in_care','observation','disposition_pending','closed','cancelled','legacy_unclassified')) NOT VALID,
  ADD CONSTRAINT emergency_events_requested_disposition_check
    CHECK (requested_disposition IS NULL OR requested_disposition IN ('discharged','admitted','transferred','LWBS','LAMA','deceased')) NOT VALID,
  ADD CONSTRAINT emergency_events_disposition_check
    CHECK (disposition IS NULL OR disposition IN ('discharged','admitted','transferred','LWBS','LAMA','deceased')) NOT VALID,
  ADD CONSTRAINT emergency_events_closed_shape_check
    CHECK ((workflow_status='closed' AND disposition IS NOT NULL AND closed_at IS NOT NULL
        AND (disposition NOT IN ('LWBS','LAMA') OR length(trim(coalesce(disposition_reason,'')))>0))
      OR (workflow_status<>'closed' AND disposition IS NULL AND closed_at IS NULL)) NOT VALID,
  ADD CONSTRAINT emergency_events_pending_disposition_check
    CHECK ((workflow_status='disposition_pending' AND requested_disposition IS NOT NULL)
      OR (workflow_status<>'disposition_pending' AND requested_disposition IS NULL)) NOT VALID,
  ADD CONSTRAINT emergency_events_cancel_reason_check
    CHECK (workflow_status<>'cancelled' OR length(trim(coalesce(cancellation_reason,'')))>0) NOT VALID,
  ADD CONSTRAINT emergency_events_version_check CHECK (version > 0) NOT VALID,
  ADD CONSTRAINT emergency_events_duplicate_fk
    FOREIGN KEY (duplicate_of_event_id) REFERENCES hms.emergency_events(id) NOT VALID;

-- Triage uses new code columns so legacy free text is not silently reinterpreted.
ALTER TABLE hms.triage_assessments
  ADD COLUMN emergency_event_id uuid,
  ADD COLUMN assessment_status text,
  ADD COLUMN assessment_type text,
  ADD COLUMN supersedes_assessment_id uuid,
  ADD COLUMN revision_sequence integer,
  ADD COLUMN version integer NOT NULL DEFAULT 1,
  ADD COLUMN acuity_level smallint,
  ADD COLUMN arrival_mode_code text,
  ADD COLUMN consciousness_code text,
  ADD COLUMN finalized_at timestamptz,
  ADD COLUMN voided_at timestamptz,
  ADD COLUMN void_reason text,
  ADD COLUMN correction_reason text;

UPDATE hms.triage_assessments ta
SET assessment_status='legacy_unclassified',
    assessment_type='legacy_unclassified',
    revision_sequence=1,
    emergency_event_id=(
      SELECT ee.id FROM hms.emergency_events ee
      WHERE ee.encounter_id=ta.encounter_id AND ee.patient_id=ta.patient_id
      ORDER BY ee.id LIMIT 1
    )
WHERE (SELECT count(*) FROM hms.emergency_events ee
       WHERE ee.encounter_id=ta.encounter_id AND ee.patient_id=ta.patient_id)=1;

UPDATE hms.triage_assessments
SET assessment_status='legacy_unclassified',
    assessment_type='legacy_unclassified',
    revision_sequence=1
WHERE assessment_status IS NULL;

WITH linked AS (
  SELECT id, row_number() OVER (PARTITION BY emergency_event_id ORDER BY assessed_at,id)::integer AS seq
  FROM hms.triage_assessments WHERE emergency_event_id IS NOT NULL
)
UPDATE hms.triage_assessments ta SET revision_sequence=linked.seq
FROM linked WHERE linked.id=ta.id;

ALTER TABLE hms.triage_assessments
  ALTER COLUMN assessment_status SET NOT NULL,
  ALTER COLUMN assessment_type SET NOT NULL,
  ALTER COLUMN revision_sequence SET NOT NULL,
  ADD CONSTRAINT triage_assessment_status_check
    CHECK (assessment_status IN ('draft','finalized','superseded','voided','legacy_unclassified')) NOT VALID,
  ADD CONSTRAINT triage_assessment_type_check
    CHECK (assessment_type IN ('initial','reassessment','correction','legacy_unclassified')) NOT VALID,
  ADD CONSTRAINT triage_assessment_shape_check
    CHECK (
      (assessment_status='finalized' AND finalized_at IS NOT NULL AND acuity_level BETWEEN 1 AND 5 AND assessed_by_staff_id IS NOT NULL)
      OR assessment_status<>'finalized'
    ) NOT VALID,
  ADD CONSTRAINT triage_assessment_void_shape_check
    CHECK (assessment_status<>'voided' OR (voided_at IS NOT NULL AND length(trim(coalesce(void_reason,'')))>0)) NOT VALID,
  ADD CONSTRAINT triage_assessment_supersedes_fk
    FOREIGN KEY (supersedes_assessment_id) REFERENCES hms.triage_assessments(id) NOT VALID,
  ADD CONSTRAINT triage_assessment_emergency_event_fk
    FOREIGN KEY (emergency_event_id) REFERENCES hms.emergency_events(id) NOT VALID,
  ADD CONSTRAINT triage_assessment_version_check CHECK (version > 0 AND revision_sequence > 0) NOT VALID,
  ADD CONSTRAINT triage_assessment_acuity_check CHECK (acuity_level IS NULL OR acuity_level BETWEEN 1 AND 5) NOT VALID,
  ADD CONSTRAINT triage_assessment_pain_check CHECK (pain_score IS NULL OR pain_score BETWEEN 0 AND 10) NOT VALID,
  ADD CONSTRAINT triage_assessment_arrival_mode_check
    CHECK (arrival_mode_code IS NULL OR arrival_mode_code IN ('walk_in','ambulance','private_vehicle','interfacility_transfer','referral','police','other','unknown')) NOT VALID,
  ADD CONSTRAINT triage_assessment_consciousness_check
    CHECK (consciousness_code IS NULL OR consciousness_code IN ('alert','responds_to_voice','responds_to_pain','unresponsive','unable_to_assess')) NOT VALID;

-- Composite keys/FKs prevent independently valid IDs from forming the wrong clinical pair.
ALTER TABLE hms.encounters
  ADD CONSTRAINT encounters_emergency_id_patient_uk UNIQUE (id,patient_id);
ALTER TABLE hms.emergency_events
  ADD CONSTRAINT emergency_events_encounter_patient_uk UNIQUE (id,encounter_id,patient_id),
  ADD CONSTRAINT emergency_events_patient_encounter_fk
    FOREIGN KEY (encounter_id,patient_id) REFERENCES hms.encounters(id,patient_id) NOT VALID;
ALTER TABLE hms.triage_assessments
  ADD CONSTRAINT triage_assessments_encounter_patient_fk
    FOREIGN KEY (encounter_id,patient_id) REFERENCES hms.encounters(id,patient_id) NOT VALID,
  ADD CONSTRAINT triage_assessments_event_pair_fk
    FOREIGN KEY (emergency_event_id,encounter_id,patient_id)
    REFERENCES hms.emergency_events(id,encounter_id,patient_id) NOT VALID;

CREATE TABLE hms.triage_assessment_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  triage_assessment_id uuid NOT NULL REFERENCES hms.triage_assessments(id),
  emergency_event_id uuid REFERENCES hms.emergency_events(id),
  patient_id uuid NOT NULL REFERENCES hms.patients(id),
  encounter_id uuid NOT NULL REFERENCES hms.encounters(id),
  sequence_number integer NOT NULL CHECK (sequence_number > 0),
  action_type text NOT NULL CHECK (action_type IN ('draft_created','draft_updated','finalized','reassessment_created','correction_created','voided')),
  previous_assessment_id uuid REFERENCES hms.triage_assessments(id),
  old_snapshot jsonb,
  new_snapshot jsonb NOT NULL,
  reason text,
  actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  actor_staff_id uuid REFERENCES hms.staff(id),
  request_id text,
  idempotency_key text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (triage_assessment_id,sequence_number),
  FOREIGN KEY (emergency_event_id,encounter_id,patient_id)
    REFERENCES hms.emergency_events(id,encounter_id,patient_id)
);

CREATE TABLE hms.emergency_action_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  encounter_id uuid NOT NULL REFERENCES hms.encounters(id),
  emergency_event_id uuid REFERENCES hms.emergency_events(id),
  triage_assessment_id uuid REFERENCES hms.triage_assessments(id),
  patient_id uuid REFERENCES hms.patients(id),
  operation text NOT NULL CHECK (operation IN ('create_episode','transition','assignment','disposition','cancel','triage_create','triage_finalize','triage_reassess','triage_correct','triage_void','provisional_patient','identity_reconcile')),
  idempotency_key text NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 150),
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','completed','pending_owner','acknowledged','failed')),
  destination_domain text CHECK (destination_domain IS NULL OR destination_domain IN ('admissions','beds','transfers','discharges','referrals')),
  destination_resource_id uuid,
  result_resource_type text,
  result_resource_id uuid,
  actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  response_status integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (organization_id,operation,idempotency_key)
);

CREATE TABLE hms.patient_identity_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES hms.patients(id),
  canonical_patient_id uuid REFERENCES hms.patients(id),
  action_type text NOT NULL CHECK (action_type IN ('provisional_created','identity_reconciled')),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 2000),
  evidence_reference text,
  actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  request_id text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  CHECK (canonical_patient_id IS NULL OR canonical_patient_id<>patient_id)
);

CREATE FUNCTION hms.prevent_emergency_history_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Clinical history is append-only' USING ERRCODE='55000';
END;
$$;

CREATE TRIGGER triage_assessment_history_immutable
  BEFORE UPDATE OR DELETE ON hms.triage_assessment_history
  FOR EACH ROW EXECUTE FUNCTION hms.prevent_emergency_history_mutation();
CREATE TRIGGER patient_identity_history_immutable
  BEFORE UPDATE OR DELETE ON hms.patient_identity_history
  FOR EACH ROW EXECUTE FUNCTION hms.prevent_emergency_history_mutation();

CREATE OR REPLACE FUNCTION hms.guard_emergency_tenant_relation() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  encounter_org uuid;
  patient_org uuid;
  encounter_patient uuid;
  staff_org uuid;
  linked_event record;
BEGIN
  SELECT f.organization_id,e.patient_id,p.organization_id
    INTO encounter_org,encounter_patient,patient_org
  FROM hms.encounters e
  JOIN hms.facilities f ON f.id=e.facility_id
  JOIN hms.patients p ON p.id=NEW.patient_id
  WHERE e.id=NEW.encounter_id
  FOR SHARE OF e,f,p;

  IF NOT FOUND OR encounter_patient<>NEW.patient_id THEN
    RAISE EXCEPTION 'Patient and encounter relationship was not found' USING ERRCODE='23503';
  END IF;
  IF patient_org<>encounter_org THEN
    RAISE EXCEPTION 'Patient and encounter organization mismatch' USING ERRCODE='23514';
  END IF;

  IF TG_TABLE_NAME='emergency_events' THEN
    IF NEW.lead_staff_id IS NOT NULL THEN
      SELECT organization_id INTO staff_org FROM hms.staff WHERE id=NEW.lead_staff_id FOR SHARE;
      IF NOT FOUND OR staff_org<>encounter_org THEN
        RAISE EXCEPTION 'Emergency assignee must belong to the encounter organization' USING ERRCODE='23514';
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME='triage_assessments' THEN
    IF NEW.assessed_by_staff_id IS NOT NULL THEN
      SELECT organization_id INTO staff_org FROM hms.staff WHERE id=NEW.assessed_by_staff_id FOR SHARE;
      IF NOT FOUND OR staff_org<>encounter_org THEN
        RAISE EXCEPTION 'Triage assessor must belong to the encounter organization' USING ERRCODE='23514';
      END IF;
    END IF;
    IF NEW.emergency_event_id IS NOT NULL THEN
      SELECT id INTO linked_event FROM hms.emergency_events ee
      WHERE ee.id=NEW.emergency_event_id AND ee.encounter_id=NEW.encounter_id AND ee.patient_id=NEW.patient_id
      FOR SHARE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Triage episode, patient, and encounter must match' USING ERRCODE='23514';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER emergency_events_tenant_guard
  BEFORE INSERT OR UPDATE OF encounter_id,patient_id,lead_staff_id ON hms.emergency_events
  FOR EACH ROW EXECUTE FUNCTION hms.guard_emergency_tenant_relation();
CREATE TRIGGER triage_assessments_tenant_guard
  BEFORE INSERT OR UPDATE OF encounter_id,patient_id,assessed_by_staff_id,emergency_event_id ON hms.triage_assessments
  FOR EACH ROW EXECUTE FUNCTION hms.guard_emergency_tenant_relation();

CREATE FUNCTION hms.guard_emergency_parent_change() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE invalid_count bigint;
BEGIN
  IF TG_TABLE_NAME='encounters' THEN
    SELECT count(*) INTO invalid_count
    FROM (
      SELECT ee.patient_id FROM hms.emergency_events ee WHERE ee.encounter_id=NEW.id
      UNION ALL
      SELECT ta.patient_id FROM hms.triage_assessments ta WHERE ta.encounter_id=NEW.id
    ) child
    JOIN hms.patients p ON p.id=child.patient_id
    JOIN hms.facilities f ON f.id=NEW.facility_id
    WHERE child.patient_id<>NEW.patient_id OR p.organization_id<>f.organization_id;
  ELSIF TG_TABLE_NAME='facilities' THEN
    SELECT count(*) INTO invalid_count FROM hms.encounters e
    JOIN hms.patients p ON p.id=e.patient_id
    WHERE e.facility_id=NEW.id AND p.organization_id<>NEW.organization_id
      AND (EXISTS (SELECT 1 FROM hms.emergency_events ee WHERE ee.encounter_id=e.id)
        OR EXISTS (SELECT 1 FROM hms.triage_assessments ta WHERE ta.encounter_id=e.id));
  ELSIF TG_TABLE_NAME='patients' THEN
    SELECT count(*) INTO invalid_count FROM (
      SELECT ee.encounter_id FROM hms.emergency_events ee WHERE ee.patient_id=NEW.id
      UNION
      SELECT ta.encounter_id FROM hms.triage_assessments ta WHERE ta.patient_id=NEW.id
    ) child
    JOIN hms.encounters e ON e.id=child.encounter_id
    JOIN hms.facilities f ON f.id=e.facility_id
    WHERE f.organization_id<>NEW.organization_id;
  ELSIF TG_TABLE_NAME='staff' THEN
    SELECT count(*) INTO invalid_count FROM (
      SELECT ee.encounter_id FROM hms.emergency_events ee WHERE ee.lead_staff_id=NEW.id
      UNION
      SELECT ta.encounter_id FROM hms.triage_assessments ta WHERE ta.assessed_by_staff_id=NEW.id
    ) child
    JOIN hms.encounters e ON e.id=child.encounter_id
    JOIN hms.facilities f ON f.id=e.facility_id
    WHERE f.organization_id<>NEW.organization_id;
  END IF;

  IF coalesce(invalid_count,0)<>0 THEN
    RAISE EXCEPTION 'Parent change would invalidate Emergency/Triage tenant or patient relationships' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER emergency_guard_encounter_change
  BEFORE UPDATE OF patient_id,facility_id ON hms.encounters
  FOR EACH ROW EXECUTE FUNCTION hms.guard_emergency_parent_change();
CREATE TRIGGER emergency_guard_facility_change
  BEFORE UPDATE OF organization_id ON hms.facilities
  FOR EACH ROW EXECUTE FUNCTION hms.guard_emergency_parent_change();
CREATE TRIGGER emergency_guard_patient_change
  BEFORE UPDATE OF organization_id ON hms.patients
  FOR EACH ROW EXECUTE FUNCTION hms.guard_emergency_parent_change();
CREATE TRIGGER emergency_guard_staff_change
  BEFORE UPDATE OF organization_id ON hms.staff
  FOR EACH ROW EXECUTE FUNCTION hms.guard_emergency_parent_change();

CREATE FUNCTION hms.enforce_emergency_event_lifecycle() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE allowed boolean := false;
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.workflow_status NOT IN ('awaiting_triage','legacy_unclassified') THEN
      RAISE EXCEPTION 'New Emergency episodes must begin in awaiting_triage' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.workflow_status IN ('closed','cancelled') AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Closed or cancelled Emergency episodes are immutable' USING ERRCODE='23514';
  END IF;

  IF NEW.workflow_status IS DISTINCT FROM OLD.workflow_status THEN
    allowed :=
      (OLD.workflow_status='awaiting_triage' AND NEW.workflow_status IN ('triaged','cancelled','disposition_pending')) OR
      (OLD.workflow_status='triaged' AND NEW.workflow_status IN ('awaiting_provider','in_care','observation','disposition_pending')) OR
      (OLD.workflow_status='awaiting_provider' AND NEW.workflow_status IN ('in_care','observation','disposition_pending')) OR
      (OLD.workflow_status='in_care' AND NEW.workflow_status IN ('observation','disposition_pending')) OR
      (OLD.workflow_status='observation' AND NEW.workflow_status IN ('in_care','disposition_pending')) OR
      (OLD.workflow_status='disposition_pending' AND NEW.workflow_status IN ('closed','in_care','observation')) OR
      (OLD.workflow_status='legacy_unclassified' AND NEW.workflow_status='awaiting_triage');
    IF NOT allowed THEN
      RAISE EXCEPTION 'Invalid Emergency episode transition from % to %', OLD.workflow_status, NEW.workflow_status USING ERRCODE='23514';
    END IF;
  END IF;

  IF NEW.workflow_status='cancelled' AND OLD.workflow_status<>'cancelled'
    AND OLD.workflow_status<>'awaiting_triage' THEN
    RAISE EXCEPTION 'Emergency registration can only be cancelled before triage/care' USING ERRCODE='23514';
  END IF;

  IF NEW.workflow_status='closed' AND OLD.workflow_status<>'closed' THEN
    IF NEW.disposition IS NULL OR NEW.closed_at IS NULL THEN
      RAISE EXCEPTION 'A closed Emergency episode requires disposition and close time' USING ERRCODE='23514';
    END IF;
    IF NEW.disposition IN ('admitted','transferred','discharged') AND NOT EXISTS (
      SELECT 1 FROM hms.emergency_action_requests ar
      WHERE ar.emergency_event_id=OLD.id AND ar.operation='disposition'
        AND ar.status='acknowledged' AND ar.destination_domain IS NOT NULL
        AND ar.destination_resource_id IS NOT NULL
        AND ((NEW.disposition='admitted' AND ar.destination_domain IN ('admissions','beds'))
          OR (NEW.disposition='transferred' AND ar.destination_domain='transfers')
          OR (NEW.disposition='discharged' AND ar.destination_domain='discharges'))
    ) THEN
      RAISE EXCEPTION 'Destination-owning workflow must acknowledge before Emergency closure' USING ERRCODE='23514';
    END IF;
    IF NEW.disposition='LWBS' AND (
      OLD.workflow_status<>'disposition_pending'
      OR EXISTS (SELECT 1 FROM hms.triage_assessments ta WHERE ta.emergency_event_id=OLD.id AND ta.assessment_status='finalized')
      OR length(trim(coalesce(NEW.disposition_reason,'')))=0
    ) THEN
      RAISE EXCEPTION 'LWBS requires no finalized triage and a retained reason' USING ERRCODE='23514';
    END IF;
    IF NEW.disposition='LAMA' AND (
      OLD.workflow_status<>'disposition_pending'
      OR length(trim(coalesce(NEW.disposition_reason,'')))=0
      OR NOT EXISTS (SELECT 1 FROM hms.triage_assessments ta WHERE ta.emergency_event_id=OLD.id AND ta.assessment_status='finalized')
    ) THEN
      RAISE EXCEPTION 'LAMA requires finalized triage and a retained reason' USING ERRCODE='23514';
    END IF;
    IF NEW.disposition='deceased' AND NOT EXISTS (
      SELECT 1 FROM hms.patients p WHERE p.id=NEW.patient_id AND p.deceased=true AND p.deceased_at IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'Deceased disposition requires the patient-owned death record' USING ERRCODE='23514';
    END IF;
  END IF;

  IF NEW.workflow_status='disposition_pending' AND NEW.requested_disposition IS NULL THEN
    RAISE EXCEPTION 'Disposition pending requires a requested disposition' USING ERRCODE='23514';
  END IF;
  IF NEW.workflow_status<>'closed' AND NEW.workflow_status<>'cancelled'
     AND NEW.disposition IS NOT NULL THEN
    RAISE EXCEPTION 'Disposition may only be set on a closed episode' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER emergency_events_lifecycle_guard
  BEFORE INSERT OR UPDATE ON hms.emergency_events
  FOR EACH ROW EXECUTE FUNCTION hms.enforce_emergency_event_lifecycle();

CREATE FUNCTION hms.enforce_triage_assessment_lifecycle() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.assessment_status NOT IN ('draft','legacy_unclassified') THEN
      RAISE EXCEPTION 'New triage assessments must begin as draft' USING ERRCODE='23514';
    END IF;
    IF NEW.assessment_status='draft' AND NEW.assessment_type='legacy_unclassified' THEN
      RAISE EXCEPTION 'New triage assessments require an explicit assessment type' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.assessment_status IN ('finalized','superseded','voided','legacy_unclassified')
    AND (to_jsonb(NEW) - 'assessment_status' - 'version' - 'voided_at' - 'void_reason'
         - 'correction_reason' - 'supersedes_assessment_id')
        IS DISTINCT FROM
        (to_jsonb(OLD) - 'assessment_status' - 'version' - 'voided_at' - 'void_reason'
         - 'correction_reason' - 'supersedes_assessment_id') THEN
    RAISE EXCEPTION 'Finalized and retained triage records are immutable' USING ERRCODE='23514';
  END IF;

  IF OLD.assessment_status='draft' AND NEW.assessment_status NOT IN ('draft','finalized','voided') THEN
    RAISE EXCEPTION 'Invalid triage draft transition' USING ERRCODE='23514';
  END IF;
  IF OLD.assessment_status<>'draft' AND NEW.assessment_status IS DISTINCT FROM OLD.assessment_status
    AND NOT (OLD.assessment_status='finalized' AND NEW.assessment_status IN ('superseded','voided')) THEN
    RAISE EXCEPTION 'Invalid triage assessment transition' USING ERRCODE='23514';
  END IF;
  IF NEW.assessment_status='finalized' AND OLD.assessment_status='draft'
    AND (NEW.acuity_level IS NULL OR NEW.assessed_by_staff_id IS NULL OR NEW.finalized_at IS NULL) THEN
    RAISE EXCEPTION 'Finalization requires acuity, authenticated staff attribution, and server finalization time' USING ERRCODE='23514';
  END IF;
  IF NEW.assessment_status='voided' AND length(trim(coalesce(NEW.void_reason,'')))=0 THEN
    RAISE EXCEPTION 'Voiding a triage assessment requires a reason' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER triage_assessments_lifecycle_guard
  BEFORE INSERT OR UPDATE ON hms.triage_assessments
  FOR EACH ROW EXECUTE FUNCTION hms.enforce_triage_assessment_lifecycle();

CREATE INDEX emergency_events_queue_idx
  ON hms.emergency_events (workflow_status,started_at DESC,id);
CREATE INDEX emergency_events_encounter_queue_idx
  ON hms.emergency_events (encounter_id,workflow_status,started_at DESC,id);
CREATE INDEX triage_assessments_event_chain_idx
  ON hms.triage_assessments (emergency_event_id,revision_sequence DESC,id);
CREATE UNIQUE INDEX triage_assessments_event_sequence_uidx
  ON hms.triage_assessments (emergency_event_id,revision_sequence)
  WHERE emergency_event_id IS NOT NULL;
CREATE INDEX triage_assessments_encounter_history_idx
  ON hms.triage_assessments (encounter_id,assessed_at DESC,id);
CREATE INDEX triage_assessments_patient_history_idx
  ON hms.triage_assessments (patient_id,assessed_at DESC,id);
CREATE INDEX triage_assessment_history_timeline_idx
  ON hms.triage_assessment_history (emergency_event_id,occurred_at,id);
CREATE INDEX emergency_action_requests_event_idx
  ON hms.emergency_action_requests (emergency_event_id,created_at DESC);
CREATE INDEX emergency_action_requests_pending_idx
  ON hms.emergency_action_requests (status,created_at)
  WHERE status IN ('processing','pending_owner');
CREATE UNIQUE INDEX triage_assessment_history_idempotency_uidx
  ON hms.triage_assessment_history (emergency_event_id,idempotency_key)
  WHERE idempotency_key IS NOT NULL AND emergency_event_id IS NOT NULL;

ALTER TABLE hms.patients VALIDATE CONSTRAINT patients_identity_status_check;
ALTER TABLE hms.patients VALIDATE CONSTRAINT patients_identity_shape_check;
ALTER TABLE hms.emergency_events VALIDATE CONSTRAINT emergency_events_workflow_status_check;
ALTER TABLE hms.emergency_events VALIDATE CONSTRAINT emergency_events_requested_disposition_check;
ALTER TABLE hms.emergency_events VALIDATE CONSTRAINT emergency_events_disposition_check;
ALTER TABLE hms.emergency_events VALIDATE CONSTRAINT emergency_events_closed_shape_check;
ALTER TABLE hms.emergency_events VALIDATE CONSTRAINT emergency_events_pending_disposition_check;
ALTER TABLE hms.emergency_events VALIDATE CONSTRAINT emergency_events_cancel_reason_check;
ALTER TABLE hms.emergency_events VALIDATE CONSTRAINT emergency_events_version_check;
ALTER TABLE hms.emergency_events VALIDATE CONSTRAINT emergency_events_duplicate_fk;
ALTER TABLE hms.emergency_events VALIDATE CONSTRAINT emergency_events_patient_encounter_fk;
ALTER TABLE hms.triage_assessments VALIDATE CONSTRAINT triage_assessment_status_check;
ALTER TABLE hms.triage_assessments VALIDATE CONSTRAINT triage_assessment_type_check;
ALTER TABLE hms.triage_assessments VALIDATE CONSTRAINT triage_assessment_shape_check;
ALTER TABLE hms.triage_assessments VALIDATE CONSTRAINT triage_assessment_void_shape_check;
ALTER TABLE hms.triage_assessments VALIDATE CONSTRAINT triage_assessment_supersedes_fk;
ALTER TABLE hms.triage_assessments VALIDATE CONSTRAINT triage_assessment_emergency_event_fk;
ALTER TABLE hms.triage_assessments VALIDATE CONSTRAINT triage_assessment_version_check;
ALTER TABLE hms.triage_assessments VALIDATE CONSTRAINT triage_assessment_acuity_check;
ALTER TABLE hms.triage_assessments VALIDATE CONSTRAINT triage_assessment_pain_check;
ALTER TABLE hms.triage_assessments VALIDATE CONSTRAINT triage_assessment_arrival_mode_check;
ALTER TABLE hms.triage_assessments VALIDATE CONSTRAINT triage_assessment_consciousness_check;
ALTER TABLE hms.triage_assessments VALIDATE CONSTRAINT triage_assessments_encounter_patient_fk;
ALTER TABLE hms.triage_assessments VALIDATE CONSTRAINT triage_assessments_event_pair_fk;

COMMIT;
