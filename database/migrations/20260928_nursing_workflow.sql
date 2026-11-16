-- Nursing workflow hardening. This migration is forward-only and additive.
-- It must first be applied to a disposable database and reviewed before any production deployment.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF to_regclass('hms.nursing_assessments') IS NULL
     OR to_regclass('hms.nursing_tasks') IS NULL
     OR to_regclass('hms.observations') IS NULL
     OR to_regclass('hms.care_plans') IS NULL
     OR to_regclass('hms.care_plan_goals') IS NULL
     OR to_regclass('hms.medication_administrations') IS NULL
     OR to_regclass('hms.clinical_handovers') IS NULL
     OR to_regclass('hms.admissions') IS NULL
     OR to_regclass('hms.bed_assignments') IS NULL THEN
    RAISE EXCEPTION 'Nursing migration stopped: an expected existing HMS table is missing';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.nursing_tasks
    WHERE status NOT IN ('pending','in_progress','completed','cancelled')
       OR status IS NULL
  ) THEN
    RAISE EXCEPTION 'Nursing migration stopped: nursing_tasks contains an unrecognized status';
  END IF;

END;
$$;

-- Existing assessment rows remain NULL and are treated as legacy-final by the API.
-- New app-created rows explicitly start as draft.
ALTER TABLE hms.nursing_assessments
  ADD COLUMN IF NOT EXISTS workflow_status text,
  ADD COLUMN IF NOT EXISTS finalized_at timestamptz,
  ADD COLUMN IF NOT EXISTS finalized_by_staff_id uuid;
ALTER TABLE hms.nursing_assessments
  ALTER COLUMN workflow_status SET DEFAULT 'draft';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM hms.nursing_assessments
    WHERE workflow_status IS NOT NULL
      AND workflow_status NOT IN ('draft','final','corrected')
  ) THEN
    RAISE EXCEPTION 'Nursing migration stopped: nursing_assessments contains an unrecognized workflow status';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM hms.nursing_assessments na
    JOIN hms.patients p ON p.id=na.patient_id
    JOIN hms.encounters e ON e.id=na.encounter_id
    JOIN hms.facilities f ON f.id=e.facility_id
    LEFT JOIN hms.admissions a ON a.id=na.admission_id
    LEFT JOIN hms.staff s ON s.id=na.assessed_by_staff_id
    WHERE p.organization_id<>f.organization_id
       OR e.patient_id<>na.patient_id
       OR (na.admission_id IS NOT NULL AND
           (a.id IS NULL OR a.patient_id<>na.patient_id OR a.encounter_id<>na.encounter_id))
       OR (s.id IS NOT NULL AND s.organization_id<>p.organization_id)
  ) OR EXISTS (
    SELECT 1
    FROM hms.nursing_tasks nt
    JOIN hms.patients p ON p.id=nt.patient_id
    LEFT JOIN hms.encounters e ON e.id=nt.encounter_id
    LEFT JOIN hms.facilities f ON f.id=e.facility_id
    LEFT JOIN hms.staff assignee ON assignee.id=nt.assigned_to_staff_id
    LEFT JOIN hms.staff creator ON creator.id=nt.created_by_staff_id
    WHERE (nt.encounter_id IS NOT NULL AND
           (e.id IS NULL OR e.patient_id<>nt.patient_id OR f.organization_id<>p.organization_id))
       OR (assignee.id IS NOT NULL AND assignee.organization_id<>p.organization_id)
       OR (creator.id IS NOT NULL AND creator.organization_id<>p.organization_id)
  ) OR EXISTS (
    SELECT 1
    FROM hms.observations o
    JOIN hms.patients p ON p.id=o.patient_id
    LEFT JOIN hms.encounters e ON e.id=o.encounter_id
    LEFT JOIN hms.facilities f ON f.id=e.facility_id
    LEFT JOIN hms.staff s ON s.id=o.recorded_by
    LEFT JOIN hms.service_requests sr ON sr.id=o.requested_service_id
    LEFT JOIN hms.facilities sf ON sf.id=sr.facility_id
    WHERE (o.encounter_id IS NOT NULL AND
           (e.id IS NULL OR e.patient_id<>o.patient_id OR f.organization_id<>p.organization_id))
       OR (o.requested_service_id IS NOT NULL AND
           (sr.id IS NULL OR sr.patient_id<>o.patient_id OR sf.organization_id<>p.organization_id
            OR (sr.encounter_id IS NOT NULL AND sr.encounter_id<>o.encounter_id)))
       OR (s.id IS NOT NULL AND s.organization_id<>p.organization_id)
  ) OR EXISTS (
    SELECT 1
    FROM hms.care_plans cp
    JOIN hms.patients p ON p.id=cp.patient_id
    LEFT JOIN hms.encounters e ON e.id=cp.encounter_id
    LEFT JOIN hms.facilities f ON f.id=e.facility_id
    LEFT JOIN hms.staff s ON s.id=cp.author_staff_id
    WHERE (cp.encounter_id IS NOT NULL AND
           (e.id IS NULL OR e.patient_id<>cp.patient_id OR f.organization_id<>p.organization_id))
       OR (s.id IS NOT NULL AND s.organization_id<>p.organization_id)
  ) OR EXISTS (
    SELECT 1
    FROM hms.medication_administrations ma
    JOIN hms.patients p ON p.id=ma.patient_id
    JOIN hms.encounters e ON e.id=ma.encounter_id
    JOIN hms.facilities f ON f.id=e.facility_id
    LEFT JOIN hms.staff s ON s.id=ma.administered_by_staff_id
    LEFT JOIN hms.medications m ON m.id=ma.medication_id
    LEFT JOIN hms.medication_requests mr ON mr.id=ma.medication_request_id
    LEFT JOIN hms.patients mrp ON mrp.id=mr.patient_id
    LEFT JOIN hms.encounters mre ON mre.id=mr.encounter_id
    LEFT JOIN hms.facilities mrf ON mrf.id=mre.facility_id
    WHERE e.patient_id<>ma.patient_id OR f.organization_id<>p.organization_id
       OR (s.id IS NOT NULL AND s.organization_id<>p.organization_id)
       OR (m.id IS NOT NULL AND m.organization_id<>p.organization_id)
       OR (mr.id IS NOT NULL AND (mr.patient_id<>ma.patient_id OR mrp.organization_id<>p.organization_id
           OR mr.medication_id<>ma.medication_id
           OR (mr.encounter_id IS NOT NULL AND (mr.encounter_id<>ma.encounter_id OR mre.patient_id<>ma.patient_id OR mrf.organization_id<>p.organization_id))))
  ) OR EXISTS (
    SELECT 1
    FROM hms.clinical_handovers ch
    JOIN hms.patients p ON p.id=ch.patient_id
    LEFT JOIN hms.encounters e ON e.id=ch.encounter_id
    LEFT JOIN hms.facilities f ON f.id=e.facility_id
    LEFT JOIN hms.staff sender ON sender.id=ch.from_staff_id
    LEFT JOIN hms.staff recipient ON recipient.id=ch.to_staff_id
    WHERE (ch.encounter_id IS NOT NULL AND
           (e.id IS NULL OR e.patient_id<>ch.patient_id OR f.organization_id<>p.organization_id))
       OR (sender.id IS NOT NULL AND sender.organization_id<>p.organization_id)
       OR (recipient.id IS NOT NULL AND recipient.organization_id<>p.organization_id)
  ) THEN
    RAISE EXCEPTION 'Nursing migration stopped: preflight found a cross-patient or cross-organization relationship';
  END IF;
END;
$$;

ALTER TABLE hms.nursing_tasks
  ADD COLUMN IF NOT EXISTS admission_id uuid;
ALTER TABLE hms.care_plans
  ADD COLUMN IF NOT EXISTS owner_staff_id uuid,
  ADD COLUMN IF NOT EXISTS review_due_at timestamptz;
ALTER TABLE hms.care_plan_goals
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS created_by_staff_id uuid;
ALTER TABLE hms.clinical_handovers
  ADD COLUMN IF NOT EXISTS admission_id uuid;
ALTER TABLE hms.medication_administrations
  ADD COLUMN IF NOT EXISTS scheduled_at timestamptz;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM hms.nursing_tasks nt
    JOIN hms.patients p ON p.id=nt.patient_id
    LEFT JOIN hms.admissions a ON a.id=nt.admission_id
    LEFT JOIN hms.encounters e ON e.id=nt.encounter_id
    LEFT JOIN hms.facilities f ON f.id=e.facility_id
    WHERE nt.admission_id IS NOT NULL
      AND (a.id IS NULL OR a.patient_id<>nt.patient_id
           OR (nt.encounter_id IS NOT NULL AND a.encounter_id<>nt.encounter_id)
           OR a.patient_id<>p.id
           OR (e.id IS NOT NULL AND (e.patient_id<>nt.patient_id OR f.organization_id<>p.organization_id)))
  ) THEN
    RAISE EXCEPTION 'Nursing migration stopped: nursing_tasks contains an invalid admission relationship';
  END IF;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.nursing_assessments'::regclass AND conname='nursing_assessments_workflow_status_check') THEN
    ALTER TABLE hms.nursing_assessments ADD CONSTRAINT nursing_assessments_workflow_status_check
      CHECK (workflow_status IS NULL OR workflow_status IN ('draft','final','corrected')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.nursing_assessments'::regclass AND conname='nursing_assessments_finalization_check') THEN
    ALTER TABLE hms.nursing_assessments ADD CONSTRAINT nursing_assessments_finalization_check
      CHECK (workflow_status <> 'final' OR (finalized_at IS NOT NULL AND finalized_by_staff_id IS NOT NULL)) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.nursing_assessments'::regclass AND conname='nursing_assessments_finalized_staff_fkey') THEN
    ALTER TABLE hms.nursing_assessments ADD CONSTRAINT nursing_assessments_finalized_staff_fkey
      FOREIGN KEY (finalized_by_staff_id) REFERENCES hms.staff(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.nursing_tasks'::regclass AND conname='nursing_tasks_status_check') THEN
    ALTER TABLE hms.nursing_tasks ADD CONSTRAINT nursing_tasks_status_check
      CHECK (status IN ('pending','in_progress','completed','cancelled')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.nursing_tasks'::regclass AND conname='nursing_tasks_admission_fkey') THEN
    ALTER TABLE hms.nursing_tasks ADD CONSTRAINT nursing_tasks_admission_fkey
      FOREIGN KEY (admission_id) REFERENCES hms.admissions(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.care_plans'::regclass AND conname='care_plans_owner_staff_fkey') THEN
    ALTER TABLE hms.care_plans ADD CONSTRAINT care_plans_owner_staff_fkey
      FOREIGN KEY (owner_staff_id) REFERENCES hms.staff(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.care_plan_goals'::regclass AND conname='care_plan_goals_created_by_user_fkey') THEN
    ALTER TABLE hms.care_plan_goals ADD CONSTRAINT care_plan_goals_created_by_user_fkey
      FOREIGN KEY (created_by_user_id) REFERENCES hms.app_users(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.care_plan_goals'::regclass AND conname='care_plan_goals_created_by_staff_fkey') THEN
    ALTER TABLE hms.care_plan_goals ADD CONSTRAINT care_plan_goals_created_by_staff_fkey
      FOREIGN KEY (created_by_staff_id) REFERENCES hms.staff(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.clinical_handovers'::regclass AND conname='clinical_handovers_admission_fkey') THEN
    ALTER TABLE hms.clinical_handovers ADD CONSTRAINT clinical_handovers_admission_fkey
      FOREIGN KEY (admission_id) REFERENCES hms.admissions(id) NOT VALID;
  END IF;
END;
$$;

ALTER TABLE hms.nursing_assessments VALIDATE CONSTRAINT nursing_assessments_workflow_status_check;
ALTER TABLE hms.nursing_assessments VALIDATE CONSTRAINT nursing_assessments_finalization_check;
ALTER TABLE hms.nursing_assessments VALIDATE CONSTRAINT nursing_assessments_finalized_staff_fkey;
ALTER TABLE hms.nursing_tasks VALIDATE CONSTRAINT nursing_tasks_status_check;
ALTER TABLE hms.nursing_tasks VALIDATE CONSTRAINT nursing_tasks_admission_fkey;
ALTER TABLE hms.care_plans VALIDATE CONSTRAINT care_plans_owner_staff_fkey;
ALTER TABLE hms.care_plan_goals VALIDATE CONSTRAINT care_plan_goals_created_by_user_fkey;
ALTER TABLE hms.care_plan_goals VALIDATE CONSTRAINT care_plan_goals_created_by_staff_fkey;
ALTER TABLE hms.clinical_handovers VALIDATE CONSTRAINT clinical_handovers_admission_fkey;

CREATE TABLE IF NOT EXISTS hms.nursing_assessment_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id uuid NOT NULL REFERENCES hms.nursing_assessments(id),
  version_number integer NOT NULL CHECK (version_number > 0),
  prior_state jsonb NOT NULL,
  correction_reason text NOT NULL CHECK (length(btrim(correction_reason)) > 0),
  changed_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  changed_by_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  changed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (assessment_id, version_number)
);

CREATE TABLE IF NOT EXISTS hms.nursing_task_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  task_id uuid NOT NULL REFERENCES hms.nursing_tasks(id),
  event_type text NOT NULL CHECK (event_type IN ('created','assigned','reassigned','started','completed','cancelled','dispositioned')),
  from_status text CHECK (from_status IS NULL OR from_status IN ('pending','in_progress','completed','cancelled')),
  to_status text CHECK (to_status IS NULL OR to_status IN ('pending','in_progress','completed','cancelled')),
  previous_assignee_staff_id uuid REFERENCES hms.staff(id),
  next_assignee_staff_id uuid REFERENCES hms.staff(id),
  actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  actor_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  reason text,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hms.nursing_observation_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  observation_id uuid NOT NULL REFERENCES hms.observations(id),
  version_number integer NOT NULL CHECK (version_number > 0),
  prior_state jsonb NOT NULL,
  correction_reason text NOT NULL CHECK (length(btrim(correction_reason)) > 0),
  changed_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  changed_by_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  changed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (observation_id, version_number)
);

CREATE TABLE IF NOT EXISTS hms.care_plan_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  care_plan_id uuid NOT NULL REFERENCES hms.care_plans(id),
  version_number integer NOT NULL CHECK (version_number > 0),
  prior_state jsonb NOT NULL,
  correction_reason text NOT NULL CHECK (length(btrim(correction_reason)) > 0),
  changed_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  changed_by_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  changed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (care_plan_id, version_number)
);

CREATE TABLE IF NOT EXISTS hms.care_plan_goal_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  goal_id uuid NOT NULL REFERENCES hms.care_plan_goals(id),
  version_number integer NOT NULL CHECK (version_number > 0),
  prior_state jsonb NOT NULL,
  correction_reason text NOT NULL CHECK (length(btrim(correction_reason)) > 0),
  changed_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  changed_by_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  changed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (goal_id, version_number)
);

CREATE TABLE IF NOT EXISTS hms.care_plan_interventions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  care_plan_id uuid NOT NULL REFERENCES hms.care_plans(id),
  description text NOT NULL CHECK (length(btrim(description)) > 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','cancelled')),
  assigned_to_staff_id uuid REFERENCES hms.staff(id),
  due_at timestamptz,
  created_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  created_by_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hms.medication_administration_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  medication_administration_id uuid NOT NULL REFERENCES hms.medication_administrations(id),
  version_number integer NOT NULL CHECK (version_number > 0),
  prior_state jsonb NOT NULL,
  correction_reason text NOT NULL CHECK (length(btrim(correction_reason)) > 0),
  changed_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  changed_by_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  changed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (medication_administration_id, version_number)
);

CREATE TABLE IF NOT EXISTS hms.nursing_fluid_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  patient_id uuid NOT NULL REFERENCES hms.patients(id),
  encounter_id uuid NOT NULL REFERENCES hms.encounters(id),
  admission_id uuid REFERENCES hms.admissions(id),
  flow_type text NOT NULL CHECK (flow_type IN ('intake','output')),
  category text NOT NULL CHECK (category IN ('oral','iv','enteral','urine','drain','other')),
  amount numeric NOT NULL CHECK (amount >= 0),
  unit text NOT NULL CHECK (length(btrim(unit)) BETWEEN 1 AND 40),
  recorded_at timestamptz NOT NULL,
  recorded_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  recorded_by_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((flow_type='intake' AND category IN ('oral','iv','enteral','other'))
      OR (flow_type='output' AND category IN ('urine','drain','other')))
);

CREATE TABLE IF NOT EXISTS hms.nursing_fluid_entry_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id uuid NOT NULL REFERENCES hms.nursing_fluid_entries(id),
  version_number integer NOT NULL CHECK (version_number > 0),
  replacement_state jsonb NOT NULL,
  correction_reason text NOT NULL CHECK (length(btrim(correction_reason)) > 0),
  changed_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  changed_by_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  changed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (entry_id, version_number)
);

CREATE TABLE IF NOT EXISTS hms.nursing_wound_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  patient_id uuid NOT NULL REFERENCES hms.patients(id),
  encounter_id uuid NOT NULL REFERENCES hms.encounters(id),
  admission_id uuid REFERENCES hms.admissions(id),
  wound_identifier text NOT NULL CHECK (length(btrim(wound_identifier)) BETWEEN 1 AND 100),
  location text NOT NULL CHECK (length(btrim(location)) BETWEEN 1 AND 200),
  assessment text,
  dimensions jsonb,
  appearance text,
  dressing_intervention text,
  status text NOT NULL CHECK (status IN ('active','healing','resolved')),
  assessed_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  assessed_by_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  assessed_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hms.nursing_wound_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wound_record_id uuid NOT NULL REFERENCES hms.nursing_wound_records(id),
  version_number integer NOT NULL CHECK (version_number > 0),
  prior_state jsonb NOT NULL,
  correction_reason text NOT NULL CHECK (length(btrim(correction_reason)) > 0),
  changed_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  changed_by_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  changed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (wound_record_id, version_number)
);

CREATE OR REPLACE FUNCTION hms.reject_nursing_history_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Nursing history is append-only' USING ERRCODE='55000';
END;
$$;

CREATE OR REPLACE FUNCTION hms.enforce_nursing_record_scope()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  record jsonb := to_jsonb(NEW);
  patient_id_value uuid := NULLIF(record->>'patient_id','')::uuid;
  encounter_id_value uuid := NULLIF(record->>'encounter_id','')::uuid;
  admission_id_value uuid := NULLIF(record->>'admission_id','')::uuid;
  requested_service_id_value uuid := NULLIF(record->>'requested_service_id','')::uuid;
  organization_id_value uuid := NULLIF(record->>'organization_id','')::uuid;
  patient_org uuid;
  encounter_patient uuid;
  encounter_org uuid;
  admission_patient uuid;
  admission_encounter uuid;
  service_patient uuid;
  service_org uuid;
  service_encounter uuid;
  staff_key text;
  staff_value uuid;
BEGIN
  SELECT p.organization_id INTO patient_org FROM hms.patients p WHERE p.id=patient_id_value;
  IF NOT FOUND THEN RAISE EXCEPTION 'Nursing patient not found' USING ERRCODE='foreign_key_violation'; END IF;
  IF organization_id_value IS NOT NULL AND organization_id_value <> patient_org THEN
    RAISE EXCEPTION 'Nursing organization does not match patient' USING ERRCODE='check_violation';
  END IF;
  IF encounter_id_value IS NOT NULL THEN
    SELECT e.patient_id, f.organization_id INTO encounter_patient, encounter_org
    FROM hms.encounters e JOIN hms.facilities f ON f.id=e.facility_id
    WHERE e.id=encounter_id_value;
    IF NOT FOUND OR encounter_patient <> patient_id_value OR encounter_org <> patient_org THEN
      RAISE EXCEPTION 'Nursing encounter does not match patient organization' USING ERRCODE='check_violation';
    END IF;
  END IF;
  IF admission_id_value IS NOT NULL THEN
    SELECT a.patient_id, a.encounter_id INTO admission_patient, admission_encounter
    FROM hms.admissions a WHERE a.id=admission_id_value;
    IF NOT FOUND OR admission_patient <> patient_id_value
       OR (encounter_id_value IS NOT NULL AND admission_encounter <> encounter_id_value) THEN
      RAISE EXCEPTION 'Nursing admission does not match patient and encounter' USING ERRCODE='check_violation';
    END IF;
  END IF;
  IF requested_service_id_value IS NOT NULL THEN
    SELECT sr.patient_id, f.organization_id, sr.encounter_id
      INTO service_patient, service_org, service_encounter
    FROM hms.service_requests sr
    JOIN hms.facilities f ON f.id=sr.facility_id
    WHERE sr.id=requested_service_id_value;
    IF NOT FOUND OR service_patient <> patient_id_value OR service_org <> patient_org
       OR (service_encounter IS NOT NULL AND service_encounter <> encounter_id_value) THEN
      RAISE EXCEPTION 'Nursing observation service request does not match patient organization' USING ERRCODE='check_violation';
    END IF;
  END IF;

  FOREACH staff_key IN ARRAY ARRAY[
    'assessed_by_staff_id','created_by_staff_id','assigned_to_staff_id',
    'recorded_by','recorded_by_staff_id','author_staff_id','owner_staff_id',
    'administered_by_staff_id','from_staff_id','to_staff_id','assessed_by_staff_id'
  ] LOOP
    staff_value := NULLIF(record->>staff_key,'')::uuid;
    IF staff_value IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM hms.staff s WHERE s.id=staff_value AND s.organization_id=patient_org
    ) THEN
      RAISE EXCEPTION 'Nursing staff relationship is outside patient organization' USING ERRCODE='check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION hms.enforce_nursing_task_event_scope()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  task_org uuid;
  staff_id_value uuid;
BEGIN
  SELECT p.organization_id INTO task_org
  FROM hms.nursing_tasks nt JOIN hms.patients p ON p.id=nt.patient_id
  WHERE nt.id=NEW.task_id;
  IF NOT FOUND OR task_org <> NEW.organization_id THEN
    RAISE EXCEPTION 'Nursing task event organization does not match task' USING ERRCODE='check_violation';
  END IF;
  FOREACH staff_id_value IN ARRAY ARRAY[NEW.actor_staff_id,NEW.previous_assignee_staff_id,NEW.next_assignee_staff_id] LOOP
    IF staff_id_value IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM hms.staff s WHERE s.id=staff_id_value AND s.organization_id=task_org
    ) THEN
      RAISE EXCEPTION 'Nursing task event staff is outside task organization' USING ERRCODE='check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION hms.enforce_nursing_intervention_scope()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  plan_org uuid;
BEGIN
  SELECT p.organization_id INTO plan_org
  FROM hms.care_plans cp JOIN hms.patients p ON p.id=cp.patient_id
  WHERE cp.id=NEW.care_plan_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Nursing care plan does not exist' USING ERRCODE='foreign_key_violation'; END IF;
  IF NEW.assigned_to_staff_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM hms.staff s WHERE s.id=NEW.assigned_to_staff_id AND s.organization_id=plan_org
  ) THEN
    RAISE EXCEPTION 'Nursing intervention assignee is outside care plan organization' USING ERRCODE='check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM hms.staff s WHERE s.id=NEW.created_by_staff_id AND s.organization_id=plan_org
  ) THEN
    RAISE EXCEPTION 'Nursing intervention creator is outside care plan organization' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION hms.enforce_nursing_history_scope()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  row_data jsonb := to_jsonb(NEW);
  parent_id uuid;
  record_org uuid;
  staff_id_value uuid;
BEGIN
  parent_id := COALESCE(
    NULLIF(row_data->>'assessment_id','')::uuid,
    NULLIF(row_data->>'observation_id','')::uuid,
    NULLIF(row_data->>'care_plan_id','')::uuid,
    NULLIF(row_data->>'goal_id','')::uuid,
    NULLIF(row_data->>'medication_administration_id','')::uuid,
    NULLIF(row_data->>'entry_id','')::uuid,
    NULLIF(row_data->>'wound_record_id','')::uuid
  );
  CASE TG_TABLE_NAME
    WHEN 'nursing_assessment_revisions' THEN
      SELECT p.organization_id INTO record_org FROM hms.nursing_assessments x JOIN hms.patients p ON p.id=x.patient_id WHERE x.id=parent_id;
    WHEN 'nursing_observation_revisions' THEN
      SELECT p.organization_id INTO record_org FROM hms.observations x JOIN hms.patients p ON p.id=x.patient_id WHERE x.id=parent_id;
    WHEN 'care_plan_revisions' THEN
      SELECT p.organization_id INTO record_org FROM hms.care_plans x JOIN hms.patients p ON p.id=x.patient_id WHERE x.id=parent_id;
    WHEN 'care_plan_goal_revisions' THEN
      SELECT p.organization_id INTO record_org FROM hms.care_plan_goals g JOIN hms.care_plans x ON x.id=g.care_plan_id JOIN hms.patients p ON p.id=x.patient_id WHERE g.id=parent_id;
    WHEN 'medication_administration_revisions' THEN
      SELECT p.organization_id INTO record_org FROM hms.medication_administrations x JOIN hms.patients p ON p.id=x.patient_id WHERE x.id=parent_id;
    WHEN 'nursing_fluid_entry_revisions' THEN
      SELECT x.organization_id INTO record_org FROM hms.nursing_fluid_entries x WHERE x.id=parent_id;
    WHEN 'nursing_wound_revisions' THEN
      SELECT x.organization_id INTO record_org FROM hms.nursing_wound_records x WHERE x.id=parent_id;
  END CASE;
  IF record_org IS NULL THEN RAISE EXCEPTION 'Nursing history parent does not exist' USING ERRCODE='foreign_key_violation'; END IF;
  staff_id_value := COALESCE(NULLIF(row_data->>'changed_by_staff_id','')::uuid,NULLIF(row_data->>'actor_staff_id','')::uuid);
  IF staff_id_value IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM hms.staff s WHERE s.id=staff_id_value AND s.organization_id=record_org
  ) THEN
    RAISE EXCEPTION 'Nursing history actor is outside record organization' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'nursing_assessments','nursing_tasks','observations','care_plans',
    'medication_administrations','clinical_handovers',
    'nursing_fluid_entries','nursing_wound_records'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgrelid=format('hms.%I',table_name)::regclass
        AND tgname=table_name || '_nursing_scope_guard'
        AND NOT tgisinternal
    ) THEN
      EXECUTE format(
        'CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON hms.%I FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_record_scope()',
        table_name || '_nursing_scope_guard', table_name
      );
    END IF;
  END LOOP;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='hms.nursing_task_events'::regclass AND tgname='nursing_task_events_scope_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER nursing_task_events_scope_guard BEFORE INSERT OR UPDATE ON hms.nursing_task_events
      FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_task_event_scope();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='hms.care_plan_interventions'::regclass AND tgname='care_plan_interventions_scope_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER care_plan_interventions_scope_guard BEFORE INSERT OR UPDATE ON hms.care_plan_interventions
      FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_intervention_scope();
  END IF;
END;
$$;

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'nursing_assessment_revisions','nursing_task_events','nursing_observation_revisions',
    'care_plan_revisions','care_plan_goal_revisions','medication_administration_revisions',
    'nursing_fluid_entry_revisions','nursing_wound_revisions'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgrelid=format('hms.%I',table_name)::regclass
        AND tgname=table_name || '_immutable_guard'
        AND NOT tgisinternal
    ) THEN
      EXECUTE format(
        'CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON hms.%I FOR EACH ROW EXECUTE FUNCTION hms.reject_nursing_history_mutation()',
        table_name || '_immutable_guard', table_name
      );
    END IF;
  END LOOP;
END;
$$;

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'nursing_assessment_revisions','nursing_observation_revisions','care_plan_revisions',
    'care_plan_goal_revisions','medication_administration_revisions',
    'nursing_fluid_entry_revisions','nursing_wound_revisions'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgrelid=format('hms.%I',table_name)::regclass
        AND tgname=table_name || '_scope_guard'
        AND NOT tgisinternal
    ) THEN
      EXECUTE format(
        'CREATE TRIGGER %I BEFORE INSERT ON hms.%I FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_history_scope()',
        table_name || '_scope_guard', table_name
      );
    END IF;
  END LOOP;
END;
$$;

CREATE INDEX IF NOT EXISTS nursing_fluid_entries_org_patient_time_idx
  ON hms.nursing_fluid_entries (organization_id, patient_id, recorded_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS nursing_fluid_entries_org_admission_time_idx
  ON hms.nursing_fluid_entries (organization_id, admission_id, recorded_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS nursing_wound_records_org_patient_time_idx
  ON hms.nursing_wound_records (organization_id, patient_id, assessed_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS nursing_task_events_task_time_idx
  ON hms.nursing_task_events (task_id, occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS nursing_assessment_revisions_record_version_idx
  ON hms.nursing_assessment_revisions (assessment_id, version_number DESC);
CREATE INDEX IF NOT EXISTS nursing_observation_revisions_record_version_idx
  ON hms.nursing_observation_revisions (observation_id, version_number DESC);
CREATE INDEX IF NOT EXISTS care_plan_revisions_record_version_idx
  ON hms.care_plan_revisions (care_plan_id, version_number DESC);
CREATE INDEX IF NOT EXISTS care_plan_goal_revisions_record_version_idx
  ON hms.care_plan_goal_revisions (goal_id, version_number DESC);
CREATE INDEX IF NOT EXISTS medication_administration_revisions_record_version_idx
  ON hms.medication_administration_revisions (medication_administration_id, version_number DESC);
CREATE INDEX IF NOT EXISTS nursing_fluid_entry_revisions_record_version_idx
  ON hms.nursing_fluid_entry_revisions (entry_id, version_number DESC);
CREATE INDEX IF NOT EXISTS nursing_wound_revisions_record_version_idx
  ON hms.nursing_wound_revisions (wound_record_id, version_number DESC);

-- Idempotency boundary for request-linked scheduled doses. No schedule is inferred from free-text frequency.
CREATE UNIQUE INDEX IF NOT EXISTS medication_administrations_request_schedule_key
  ON hms.medication_administrations (medication_request_id, scheduled_at)
  WHERE medication_request_id IS NOT NULL AND scheduled_at IS NOT NULL AND status <> 'cancelled';

COMMIT;
